// Forge entry points: Rovo/MCP actions, product-event triggers and the UI resolver.

import ResolverPkg from '@forge/resolver';
// package.json has "type": "module", so the bundler hands us the CJS exports object here
// (the class is on .default). Without this, `new Resolver()` throws at module load and
// every action, trigger and UI call of the app fails.
const Resolver = ResolverPkg.default ?? ResolverPkg;
import { createService } from './lib/service.js';
import { createKvsStore, createSources, createGraph } from './forge/adapters.js';

async function serviceFor({ asUser, cloudId } = {}) {
  const sources = await createSources({ asUser }).init();
  return createService({
    store: createKvsStore(),
    sources,
    graph: asUser && cloudId ? createGraph({ cloudId }) : null,
  });
}

const str = (v) => (v == null ? '' : String(v).trim());
const bool = (v) => v === true || v === 'true';

/** Wrap an action so errors come back as readable text for Rovo / MCP clients. */
function action(fn) {
  return async (payload = {}) => {
    try {
      const ctx = payload.context || {};
      const svc = await serviceFor({ asUser: true, cloudId: ctx.cloudId });
      return await fn(svc, payload, ctx);
    } catch (e) {
      console.error('WhyLine action failed', e);
      return { error: e.message || String(e) };
    }
  };
}

const issueKeyFrom = (payload, ctx) => str(payload.issueKey) || str(ctx?.jira?.issueKey);
const pageIdFrom = (payload, ctx) => str(payload.pageId) || str(ctx?.confluence?.contentId);
const actorFrom = (ctx) => (ctx?.accountId ? { accountId: ctx.accountId, name: null } : null);

// ---------------- Rovo agent + MCP tools ----------------

export const whyDecided = action(async (svc, p) => {
  if (!str(p.question)) return { error: 'Please provide a question, e.g. "Why did we pick Postgres?"' };
  return svc.why(str(p.question), { project: str(p.project) || null });
});

export const searchDecisions = action(async (svc, p) => {
  const results = await svc.search(str(p.query), {
    limit: Number(p.limit) || 5,
    includeSuperseded: bool(p.includeSuperseded),
    project: str(p.project) || null,
  });
  return { count: results.length, results };
});

export const getDecisionTrail = action(async (svc, p) => ({ trail: await svc.trail(str(p.decisionId)) }));

export const checkConflicts = action(async (svc, p, ctx) => {
  const key = issueKeyFrom(p, ctx);
  if (str(p.text)) return svc.conflicts(str(p.text));
  if (key) return svc.conflictsForIssue(key);
  return { error: 'Provide text to check or an issueKey.' };
});

export const proposeDecision = action(async (svc, p, ctx) =>
  svc.proposeDecision({
    statement: str(p.statement),
    rationale: str(p.rationale),
    alternatives: str(p.alternatives),
    sourceUrl: str(p.sourceUrl),
    issueKey: issueKeyFrom(p, ctx),
    owner: actorFrom(ctx),
  })
);

export const supersedeDecision = action(async (svc, p, ctx) =>
  svc.supersedeDecision({
    oldDecisionId: str(p.oldDecisionId),
    statement: str(p.statement),
    rationale: str(p.rationale),
    sourceUrl: str(p.sourceUrl),
    owner: actorFrom(ctx),
  })
);

export const scanSource = action(async (svc, p, ctx) => {
  const key = issueKeyFrom(p, ctx);
  const pageId = pageIdFrom(p, ctx);
  const found = key ? await svc.ingestJiraIssue(key) : pageId ? await svc.ingestConfluencePage(pageId) : null;
  if (!found) return { error: 'Provide an issueKey or a pageId to scan.' };
  return { captured: found.length, candidates: found.map(({ id, statement, rationale, status, confidence }) => ({ id, statement, rationale, status, confidence })) };
});

export const getDecisionContext = action(async (svc, p) => svc.context(str(p.decisionId)));

// ---------------- Product-event triggers (asApp) ----------------

export async function onJiraComment(event) {
  const svc = await serviceFor({ asUser: false });
  const saved = await svc.ingestJiraComment(event.issue.key, event.comment.id);
  if (saved.length) console.log(`WhyLine captured ${saved.length} decision candidate(s) from ${event.issue.key}`);
}

export async function onJiraIssueCreated(event) {
  const svc = await serviceFor({ asUser: false });
  await svc.ingestJiraIssue(event.issue.key);
  const result = await svc.conflictsForIssue(event.issue.key);
  if (result.results.length) console.log(`WhyLine: ${event.issue.key} -> ${result.summary}`);
  if (result.whoToAskSummary) console.log(`WhyLine: ${event.issue.key} who to ask -> ${result.whoToAskSummary}`);
}

export async function onConfluencePage(event) {
  const id = event?.content?.id;
  if (!id) return;
  const svc = await serviceFor({ asUser: false });
  await svc.ingestConfluencePage(id);
}

// ---------------- UI resolver (Jira issue panel, global page, Confluence byline) ----------------

const resolver = new Resolver();

const uiSvc = (req) => serviceFor({ asUser: true, cloudId: req.context?.cloudId });

resolver.define('issuePanel', async (req) => {
  const key = req.context?.extension?.issue?.key;
  const svc = await uiSvc(req);
  const [decisions, stored] = await Promise.all([
    svc.forSource(key),
    createKvsStore().getMeta(`conflicts:${key}`),
  ]);
  // The trigger stored the conflict check as the app (no Teamwork Graph there);
  // refresh "who to ask" live with the viewer's Teamwork Graph permissions.
  let conflicts = stored;
  try { conflicts = await svc.refreshWhoToAsk(stored); } catch (e) { console.error('WhyLine whoToAsk refresh failed', e); }
  return { issueKey: key, decisions, conflicts };
});

resolver.define('pagePanel', async (req) => {
  const id = String(req.context?.extension?.content?.id || '');
  return { pageId: id, decisions: await (await uiSvc(req)).forSource(id) };
});

resolver.define('scan', async (req) => {
  const svc = await uiSvc(req);
  const { issueKey, pageId } = req.payload || {};
  const found = issueKey ? await svc.ingestJiraIssue(issueKey) : await svc.ingestConfluencePage(pageId);
  if (issueKey) await svc.conflictsForIssue(issueKey);
  return { captured: found.length };
});

resolver.define('setStatus', async (req) => {
  const { id, status } = req.payload;
  return (await uiSvc(req)).setStatus(id, status, req.context?.accountId || null);
});

resolver.define('register', async (req) => (await uiSvc(req)).register(req.payload || {}));
resolver.define('ask', async (req) => (await uiSvc(req)).why(str(req.payload?.question)));
resolver.define('trail', async (req) => (await uiSvc(req)).trail(str(req.payload?.id)));

export const handler = resolver.getDefinitions();
