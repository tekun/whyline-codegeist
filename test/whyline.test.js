import { test } from 'node:test';
import assert from 'node:assert/strict';

import { tokenize, adfToText, collectAdfDecisionItems, splitSentences } from '../src/lib/text.js';
import {
  scoreSentence, extractFromText, extractFromJiraIssue, extractFromJiraComment, extractFromConfluencePage, findAlternatives,
} from '../src/lib/extract.js';
import { searchDecisions, answerWhy, checkConflicts, getDecisionTrail } from '../src/lib/reason.js';
import { createService, createMemoryStore } from '../src/lib/service.js';
import {
  SITE, pricingIssue, paymentsComment, launchPlanPage, conflictingIssueText, unrelatedText, nonDecisions,
} from './fixtures/sample-data.js';

const fakeSources = {
  siteUrl: SITE,
  async getJiraIssue(key) {
    if (key === pricingIssue.key) return pricingIssue;
    if (key === 'LAUNCH-99') return { id: '10099', key, fields: { summary: conflictingIssueText, description: null, comment: { comments: [] } } };
    throw new Error('not found');
  },
  async getJiraComment() { return paymentsComment; },
  async getConfluencePage() { return launchPlanPage; },
};

async function seededService() {
  const svc = createService({ store: createMemoryStore(), sources: fakeSources, now: () => '2026-12-02T00:00:00.000Z' });
  await svc.ingestJiraIssue('LAUNCH-12');
  await svc.ingestJiraComment('LAUNCH-20', '20050');
  await svc.ingestConfluencePage('98765');
  return svc;
}

// ---------- text ----------
test('tokenize drops stopwords and stems', () => {
  assert.deepEqual(tokenize('We decided to use the Payments APIs'), ['payment', 'apis']);
});

test('adfToText and native decision items', () => {
  const adf = JSON.parse(launchPlanPage.body.atlas_doc_format.value);
  assert.match(adfToText(adf), /Launch Aurora publicly on 15 October/);
  const items = collectAdfDecisionItems(adf);
  assert.equal(items.length, 3);
  assert.equal(items.filter((i) => i.state === 'DECIDED').length, 2);
});

test('splitSentences keeps sentences apart', () => {
  assert.equal(splitSentences('We agreed on A. Then B happened.\n- bullet').length, 3);
});

// ---------- extraction ----------
test('non-decisions are ignored', () => {
  for (const s of nonDecisions) assert.equal(extractFromText(s, { type: 'manual', id: 'x' }).length, 0, s);
});

test('strong decision sentence scores high', () => {
  assert.ok(scoreSentence('We decided to go with per-seat pricing because finance needs predictability.') >= 0.9);
  assert.equal(scoreSentence('Should we go with per-seat pricing?'), 0);
});

test('alternatives are detected', () => {
  assert.deepEqual(findAlternatives('We will use Adyen rather than Stripe since it supports EU methods'), ['Stripe']);
});

test('Jira issue: decision captured from comment with rationale, alternative and citation', () => {
  const ds = extractFromJiraIssue(pricingIssue, SITE);
  assert.equal(ds.length, 1, JSON.stringify(ds, null, 2));
  const d = ds[0];
  assert.match(d.statement, /per-seat pricing/);
  assert.match(d.rationale, /predictable revenue/);
  assert.ok(d.alternatives.some((a) => /usage-based/.test(a)));
  assert.equal(d.owner.name, 'Maya Chen');
  assert.equal(d.source.url, `${SITE}/browse/LAUNCH-12?focusedCommentId=20002`);
  assert.equal(d.status, 'proposed');
});

test('Jira comment with "Decision:" prefix', () => {
  const [d] = extractFromJiraComment(paymentsComment.comment, paymentsComment.issue, SITE);
  assert.match(d.statement, /Adyen/);
  assert.deepEqual(d.alternatives, ['Stripe']);
  assert.match(d.rationale, /local EU payment methods/);
});

test('Confluence page: native decision items + prose decision, undecided skipped', () => {
  const ds = extractFromConfluencePage(launchPlanPage, SITE);
  const statements = ds.map((d) => d.statement).join(' | ');
  assert.equal(ds.length, 3, statements);
  assert.ok(ds.some((d) => d.native && /webinar/.test(d.statement)));
  assert.ok(!/free tier/.test(statements));
  assert.ok(!/localise/.test(statements));
  assert.ok(ds.every((d) => d.source.url.startsWith(`${SITE}/wiki/spaces/MKT`)));
});

test('extraction ids are stable (idempotent re-scans)', () => {
  const a = extractFromJiraIssue(pricingIssue, SITE).map((d) => d.id);
  const b = extractFromJiraIssue(pricingIssue, SITE).map((d) => d.id);
  assert.deepEqual(a, b);
});

// ---------- reasoning ----------
test('search ranks the right decision first', async () => {
  const svc = await seededService();
  const [top] = await svc.search('payment provider Stripe');
  assert.match(top.statement, /Adyen/);
});

test('why answer contains decision, rationale and citation link', async () => {
  const svc = await seededService();
  const res = await svc.why('Why did we choose per-seat pricing?');
  assert.equal(res.found, true);
  assert.match(res.answer, /per-seat pricing/);
  assert.match(res.answer, /predictable revenue/);
  assert.match(res.answer, /\(https:\/\/honeyloft-dev\.atlassian\.net\/browse\/LAUNCH-12\?focusedCommentId=20002\)/);
  assert.match(res.answer, /Maya Chen/);
});

test('why answer reports when nothing is known', async () => {
  const svc = await seededService();
  const res = await svc.why('Why did we pick the office coffee machine?');
  assert.equal(res.found, false);
});

test('conflict check flags re-introducing a rejected alternative', async () => {
  const svc = await seededService();
  const res = await svc.conflicts(conflictingIssueText);
  assert.equal(res.results[0].severity, 'conflict', JSON.stringify(res, null, 2));
  assert.match(res.results[0].decision.statement, /per-seat/);
  const none = await svc.conflicts(unrelatedText);
  assert.equal(none.results.length, 0);
});

test('conflictsForIssue stores the result for the issue panel', async () => {
  const store = createMemoryStore();
  const svc = createService({ store, sources: fakeSources });
  await svc.ingestJiraIssue('LAUNCH-12');
  await svc.conflictsForIssue('LAUNCH-99');
  const saved = await store.getMeta('conflicts:LAUNCH-99');
  assert.equal(saved.results[0].severity, 'conflict');
});

test('human review: confirm and reject; re-scan does not undo review', async () => {
  const svc = await seededService();
  const [d] = await svc.forSource('LAUNCH-12');
  await svc.setStatus(d.id, 'confirmed', 'acc-maya');
  await svc.ingestJiraIssue('LAUNCH-12');
  const [again] = await svc.forSource('LAUNCH-12');
  assert.equal(again.status, 'confirmed');
  const rejected = (await svc.forSource('98765'))[0];
  await svc.setStatus(rejected.id, 'rejected');
  assert.ok(!(await svc.register()).some((x) => x.id === rejected.id && x.status !== 'rejected'));
});

test('supersede keeps a linked trail and answers with history', async () => {
  const svc = await seededService();
  const [launch] = await svc.search('launch date webinar');
  const { current, superseded } = await svc.supersedeDecision({
    oldDecisionId: launch.id,
    statement: 'Launch Aurora publicly on 5 November with a webinar.',
    rationale: 'The SOC 2 report will only be ready at the end of October and enterprise buyers require it.',
  });
  assert.equal(superseded.status, 'superseded');
  const trail = await svc.trail(launch.id);
  assert.deepEqual(trail.map((t) => t.id), [launch.id, current.id]);
  const res = await svc.why('When do we launch Aurora publicly?');
  assert.match(res.answer, /5 November/);
  assert.match(res.answer, /History/);
  assert.match(res.answer, /~~Launch Aurora publicly on 15 October/);
});

test('trail is safe against cycles', () => {
  const a = { id: 'a', statement: 'A', supersedes: 'b', supersededBy: 'b' };
  const b = { id: 'b', statement: 'B', supersedes: 'a', supersededBy: 'a' };
  assert.equal(getDecisionTrail([a, b], 'a').length, 2);
});

test('proposeDecision validates and stores manual decisions', async () => {
  const svc = await seededService();
  await assert.rejects(() => svc.proposeDecision({ statement: '' }));
  const d = await svc.proposeDecision({ statement: 'Support hours are 8am to 6pm CET', rationale: 'Matches EU customer base', alternatives: '24/7, US hours', issueKey: 'LAUNCH-30' });
  assert.deepEqual(d.alternatives, ['24/7', 'US hours']);
  const [hit] = await svc.search('support hours');
  assert.equal(hit.id, d.id);
});

test('graph enrichment degrades gracefully', async () => {
  const store = createMemoryStore();
  const broken = { async relatedFor() { throw new Error('scope missing'); } };
  const svc = createService({ store, sources: fakeSources, graph: broken });
  const [d] = await svc.ingestJiraIssue('LAUNCH-12');
  const ctx = await svc.context(d.id);
  assert.match(ctx.related.note, /scope missing/);
});

test('searchDecisions excludes superseded unless asked', () => {
  const ds = [
    { id: '1', statement: 'Use Postgres for storage', status: 'superseded' },
    { id: '2', statement: 'Use Postgres with read replicas for storage', status: 'confirmed' },
  ];
  assert.equal(searchDecisions(ds, 'postgres').length, 1);
  assert.equal(searchDecisions(ds, 'postgres', { includeSuperseded: true }).length, 2);
  assert.equal(answerWhy(ds, 'postgres').found, true);
  assert.equal(checkConflicts(ds, 'nothing in common').results.length, 0);
});

test('conflict check: rejected alternative "US" only matches as a whole word (regression)', () => {
  const ds = [{
    id: 'eu', statement: 'Launch Aurora support tooling in the EU first', rationale: 'data residency',
    alternatives: ['US'], status: 'confirmed',
  }];
  const noWord = checkConflicts(ds, 'Support tooling for Aurora: because we use customer tickets, pick a helpdesk focused on the EU first');
  assert.ok(noWord.results.length > 0, 'decision should be related');
  assert.ok(noWord.results.every((r) => !r.reasons.some((x) => x.includes('"US"'))), 'substring "us" in because/use/customer must not count');
  const whole = checkConflicts(ds, 'Aurora support tooling: because we use US-only hosting, launch in the US first not the EU');
  assert.ok(whole.results.some((r) => r.reasons.some((x) => x.includes('"US"'))), 'whole word "US" must count');
});

test('Confluence author accountId is resolved to a display name, with "Unknown author" fallback', async () => {
  const names = { 'acc-sofia': 'Sofia Rossi' };
  let calls = 0;
  const sources = { ...fakeSources, async getUserName(id) { calls += 1; return names[id] || null; } };
  const svc = createService({ store: createMemoryStore(), sources, now: () => '2026-12-02T00:00:00.000Z' });
  await svc.ingestConfluencePage('98765');
  const pageDecisions = await svc.forSource('98765');
  assert.ok(pageDecisions.length > 0);
  assert.ok(pageDecisions.every((d) => d.owner === 'Sofia Rossi'), JSON.stringify(pageDecisions.map((d) => d.owner)));
  assert.ok(calls > 0);

  const svc2 = createService({ store: createMemoryStore(), sources: { ...fakeSources, async getUserName() { return null; } } });
  await svc2.ingestConfluencePage('98765');
  assert.ok((await svc2.forSource('98765')).every((d) => d.owner === 'Unknown author'));
  // Without a resolver the raw accountId is never shown either.
  const svc3 = createService({ store: createMemoryStore(), sources: fakeSources });
  await svc3.ingestConfluencePage('98765');
  assert.ok((await svc3.forSource('98765')).every((d) => d.owner === 'Unknown author'));
});

// ---------- cross-source linking ("Also recorded in ...") ----------

const pricingRecordPage = {
  id: '77001',
  title: 'Pricing and payments decision record',
  spaceId: '555',
  authorId: 'acc-sofia',
  authorName: 'Sofia Rossi',
  version: { createdAt: '2026-08-15T08:00:00.000Z' },
  _links: { webui: '/spaces/MKT/pages/77001/Pricing' },
  body: { atlas_doc_format: { value: JSON.stringify({ type: 'doc', version: 1, content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'We decided to use per-seat pricing instead of usage-based pricing because finance needs predictable revenue.' }] },
  ] }) } },
};

function linkingService(extra = {}) {
  const sources = {
    ...fakeSources,
    async getConfluencePage(id) { return id === '77001' ? pricingRecordPage : launchPlanPage; },
    ...extra,
  };
  return createService({ store: createMemoryStore(), sources, now: () => '2026-12-02T00:00:00.000Z' });
}

test('same decision in Jira and Confluence: candidate shows the link, Confirm links both ways', async () => {
  const svc = linkingService();
  await svc.ingestConfluencePage('77001');
  const [jiraCandidate] = (await svc.ingestJiraIssue('LAUNCH-12')).filter((d) => /per-seat/.test(d.statement));
  assert.ok(jiraCandidate.alsoRecordedIn.some((l) => l.type === 'confluence-page'), 'candidate should already point to the Confluence record');
  const [page] = await svc.forSource('77001');
  await svc.setStatus(page.id, 'confirmed', 'acc-sofia');
  await svc.setStatus(jiraCandidate.id, 'confirmed', 'acc-maya');
  const [pageAfter] = await svc.forSource('77001');
  assert.ok(pageAfter.alsoRecordedIn.some((l) => /LAUNCH-12/.test(l.url)), JSON.stringify(pageAfter.alsoRecordedIn));
  const res = await svc.why('Why did we pick per-seat pricing?');
  assert.match(res.answer, /Also recorded in/);
  assert.match(res.answer, /LAUNCH-12/);
  assert.match(res.answer, /pages\/77001/);
  // Conflict check reports the decision once (with both sources), not twice.
  const c = await svc.conflicts(conflictingIssueText);
  assert.equal(c.results.filter((r) => /per-seat/.test(r.decision.statement)).length, 1);
  assert.match(c.results[0].citation, /also recorded in/);
});

test('different decisions are not linked (no false "also recorded in")', async () => {
  const svc = linkingService();
  await svc.ingestConfluencePage('77001');
  const saved = await svc.ingestJiraComment('LAUNCH-20', '20050'); // Adyen vs Stripe
  assert.ok(saved.every((d) => !d.alsoRecordedIn.length));
});

test('Confirm links decisions found in the other product; failures are reported, not thrown', async () => {
  const remote = extractFromConfluencePage(pricingRecordPage, SITE);
  const svc = linkingService({ async findDecisionsElsewhere() { return remote; } });
  const [d] = (await svc.ingestJiraIssue('LAUNCH-12')).filter((x) => /per-seat/.test(x.statement));
  const confirmed = await svc.setStatus(d.id, 'confirmed', 'acc-maya');
  assert.ok(confirmed.alsoRecordedIn.some((l) => l.type === 'confluence-page' && /77001/.test(l.url)));

  const broken = linkingService({ async findDecisionsElsewhere() { throw new Error('Confluence not reachable'); } });
  const [d2] = (await broken.ingestJiraIssue('LAUNCH-12')).filter((x) => /per-seat/.test(x.statement));
  const c2 = await broken.setStatus(d2.id, 'confirmed', 'acc-maya');
  assert.equal(c2.status, 'confirmed');
  assert.match(c2.linkNote, /not reachable/);
});

// ---------- who to ask (Teamwork Graph in the conflict flow) ----------

test('conflict results carry "who to ask" from the decision record and the Teamwork Graph', async () => {
  const graph = {
    async whoToAsk() {
      return {
        people: [{ name: 'Priya Shah', accountId: 'acc-priya', role: 'member of Monetization' }],
        teams: [{ id: 'ari:cloud:identity::team/t1', name: 'Monetization', url: 'https://example.invalid/people/team/t1' }],
      };
    },
  };
  const sources = { ...fakeSources, async getUserName(id) { return { 'acc-lena': 'Lena Novak' }[id] || null; } };
  const svc = createService({ store: createMemoryStore(), sources, graph });
  const [d] = (await svc.ingestJiraIssue('LAUNCH-12')).filter((x) => /per-seat/.test(x.statement));
  await svc.setStatus(d.id, 'confirmed', 'acc-lena');
  const res = await svc.conflicts(conflictingIssueText);
  const w = res.results[0].whoToAsk;
  assert.ok(w, JSON.stringify(res.results[0]));
  assert.deepEqual(w.people.map((p) => p.name), ['Maya Chen', 'Lena Novak', 'Priya Shah']);
  assert.equal(w.people[0].role, 'made the decision');
  assert.equal(w.teams[0].name, 'Monetization');
  assert.match(res.whoToAskSummary, /Who to ask: Maya Chen \(made the decision\)/);
  assert.match(w.note, /Teamwork Graph: 1 connected person/);
  // Related-only results get no who-to-ask block.
  assert.ok(res.results.filter((r) => r.severity === 'related').every((r) => !r.whoToAsk));
});

test('who to ask falls back honestly when the graph is empty, failing or unavailable', async () => {
  for (const [graph, re] of [
    [{ async whoToAsk() { return { people: [], teams: [] }; } }, /returned no connected people or teams/],
    [{ async whoToAsk() { throw new Error('scope read:graph:team:atlassian not granted'); } }, /lookup failed \(scope/],
    [null, /needs a signed-in user/],
  ]) {
    const svc = createService({ store: createMemoryStore(), sources: fakeSources, graph });
    await svc.ingestJiraIssue('LAUNCH-12');
    const res = await svc.conflicts(conflictingIssueText);
    const w = res.results[0].whoToAsk;
    assert.match(w.note, re);
    assert.deepEqual(w.people.map((p) => p.name), ['Maya Chen'], 'only the recorded decision maker, never invented people');
    assert.equal(w.teams.length, 0);
  }
});

test('issue panel refresh adds who to ask to a stored (trigger-time) conflict check', async () => {
  const store = createMemoryStore();
  const graph = { async whoToAsk() { return { people: [], teams: [{ id: 't', name: 'Growth' }] }; } };
  const trigger = createService({ store, sources: fakeSources }); // asApp: no graph
  await trigger.ingestJiraIssue('LAUNCH-12');
  await trigger.conflictsForIssue('LAUNCH-99');
  const stored = await store.getMeta('conflicts:LAUNCH-99');
  assert.match(stored.results[0].whoToAsk.note, /signed-in user/);
  const ui = createService({ store, sources: fakeSources, graph });
  const live = await ui.refreshWhoToAsk(stored);
  assert.equal(live.results[0].whoToAsk.teams[0].name, 'Growth');
  const ctx = await ui.context(live.results[0].decision.id);
  assert.ok(ctx.whoToAsk.people.length >= 1);
});

test('meeting-context prefix is stripped from the statement', () => {
  const [d] = extractFromText('After the review with sales, we agreed to keep the beta waitlist open until launch day since it is our best lead source.', { type: 'jira-comment', id: 'x', url: 'https://x' });
  assert.ok(d, 'decision captured');
  assert.equal(d.statement.startsWith('We agreed to keep the beta waitlist open'), true, d.statement);
});

test('who to ask skips bot accounts returned by the Teamwork Graph', async () => {
  const store = createMemoryStore();
  const graph = { whoToAsk: async () => ({ people: [{ name: 'config-fy26-bot', accountId: 'b1' }, { name: 'Max Taylor', accountId: 'm1', role: 'member of Team Pulse' }], teams: [] }) };
  const svc = createService({ store, graph });
  const d = await svc.proposeDecision({ statement: 'Use per-seat pricing', rationale: 'predictable revenue', owner: { name: 'Maya', accountId: 'u1' } });
  const w = await svc.whoToAsk(d.id);
  assert.deepEqual(w.people.map((p) => p.name), ['Maya', 'Max Taylor']);
});
