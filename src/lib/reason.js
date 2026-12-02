// Retrieval and reasoning over the decision log: BM25 search, "why did we
// decide X" answers with citations, decision trails and conflict detection.

import { tokenize, excerpt } from './text.js';

const K1 = 1.4;
const B = 0.75;

function docText(d) {
  return [d.statement, d.statement, d.rationale, (d.alternatives || []).join(' '), d.source?.title, (d.tags || []).join(' ')]
    .filter(Boolean)
    .join(' ');
}

/** BM25 ranking of decisions for a free-text query. */
export function searchDecisions(decisions, query, { limit = 5, includeSuperseded = false, project = null, minScore = 0.1 } = {}) {
  const pool = decisions.filter(
    (d) =>
      d.status !== 'rejected' &&
      (includeSuperseded || d.status !== 'superseded') &&
      (!project || d.project === project)
  );
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length || !pool.length) return [];
  const docs = pool.map((d) => tokenize(docText(d)));
  const avgLen = docs.reduce((a, t) => a + t.length, 0) / docs.length || 1;
  const df = new Map();
  for (const toks of docs) for (const t of new Set(toks)) df.set(t, (df.get(t) || 0) + 1);
  const N = docs.length;
  const scored = pool.map((d, i) => {
    const toks = docs[i];
    const tf = new Map();
    toks.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    let score = 0;
    for (const q of qTokens) {
      const f = tf.get(q);
      if (!f) continue;
      const idf = Math.log(1 + (N - df.get(q) + 0.5) / (df.get(q) + 0.5));
      score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * toks.length) / avgLen)));
    }
    // Human-confirmed decisions are more authoritative than raw candidates.
    if (d.status === 'confirmed') score *= 1.25;
    return { decision: d, score };
  });
  return scored
    .filter((s) => s.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function formatCitation(d) {
  const who = d.owner?.name ? ` by ${d.owner.name}` : '';
  const when = d.decidedAt ? ` on ${String(d.decidedAt).slice(0, 10)}` : '';
  const label = d.source?.title || d.source?.id || 'source';
  const kind = { 'jira-comment': 'Jira comment', 'jira-issue': 'Jira issue', 'confluence-page': 'Confluence page', manual: 'Logged manually' }[d.source?.type] || 'Source';
  return d.source?.url ? `[${kind}: ${label}](${d.source.url})${who}${when}` : `${kind}: ${label}${who}${when}`;
}

/** Follow supersedes / supersededBy links into an ordered timeline (oldest first). */
export function getDecisionTrail(decisions, id) {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const start = byId.get(id);
  if (!start) return [];
  const chain = [start];
  const seen = new Set([start.id]);
  let cur = start;
  while (cur.supersedes && byId.has(cur.supersedes) && !seen.has(cur.supersedes)) {
    cur = byId.get(cur.supersedes);
    seen.add(cur.id);
    chain.unshift(cur);
  }
  cur = start;
  while (cur.supersededBy && byId.has(cur.supersededBy) && !seen.has(cur.supersededBy)) {
    cur = byId.get(cur.supersededBy);
    seen.add(cur.id);
    chain.push(cur);
  }
  return chain;
}

/**
 * Answer "why did we decide X?". Returns structured data for the Rovo agent plus
 * a ready-made markdown answer in which every claim carries a citation.
 */
export function answerWhy(decisions, question, opts = {}) {
  const hits = searchDecisions(decisions, question, { limit: opts.limit || 3, includeSuperseded: true, project: opts.project });
  if (!hits.length) {
    return {
      found: false,
      answer:
        'WhyLine has no recorded decision that matches this question. ' +
        'If a decision was made, ask the owner to log it (or run "scan" on the Jira issue / Confluence page where it was discussed).',
      decisions: [],
    };
  }
  // Prefer the current (non-superseded) head of the best trail.
  const best = hits[0].decision;
  const trail = getDecisionTrail(decisions, best.id);
  const current = trail[trail.length - 1];
  const lines = [];
  lines.push(`**Decision:** ${current.statement}${current.status === 'proposed' ? ' _(candidate, not yet confirmed)_' : ''}`);
  lines.push(`**Why:** ${current.rationale || 'No rationale was recorded with this decision.'}`);
  if (current.alternatives?.length) lines.push(`**Alternatives considered:** ${current.alternatives.join(', ')}`);
  lines.push(`**Source:** ${formatCitation(current)}`);
  if (current.alsoRecordedIn?.length) lines.push(`**Also recorded in:** ${formatAlsoRecordedIn(current)}`);
  lines.push(`> ${current.source?.excerpt || excerpt(current.statement)}`);
  if (trail.length > 1) {
    lines.push('**History:**');
    trail.forEach((d, i) =>
      lines.push(`${i + 1}. ${d.status === 'superseded' ? '~~' + d.statement + '~~' : d.statement} (${formatCitation(d)})`)
    );
  }
  const linked = new Set((current.alsoRecordedIn || []).map((l) => l.decisionId).filter(Boolean));
  const others = hits.slice(1).filter((h) => !trail.some((t) => t.id === h.decision.id) && !linked.has(h.decision.id)
    && !(h.decision.alsoRecordedIn || []).some((l) => l.decisionId === current.id));
  if (others.length) {
    lines.push('**Related decisions:**');
    others.forEach((h) => lines.push(`- ${h.decision.statement} (${formatCitation(h.decision)})`));
  }
  return {
    found: true,
    answer: lines.join('\n'),
    decisions: [current, ...others.map((h) => h.decision)].map(publicView),
    trail: trail.map(publicView),
  };
}

const REVERSAL_RE = /\b(switch(es|ing)?|migrat\w*|replac\w*|mov(e|ing)\s+(\w+\s+){0,3}(to|away)|drop(ping)?|instead of|abandon\w*|revert\w*|reconsider\w*|re-?evaluat\w*|stop using|no longer|deprecat\w*|remov(e|ing)|chang(e|ing)\s+(\w+\s+){0,3}to)\b/i;

/**
 * Detect whether a new piece of work (issue summary/description, page draft)
 * touches or contradicts existing decisions ("deja vu" check).
 */
export function checkConflicts(decisions, text, { limit = 5 } = {}) {
  const active = decisions.filter((d) => d.status === 'confirmed' || d.status === 'proposed');
  const hits = searchDecisions(active, text, { limit, minScore: 0.8 });
  const lower = String(text || '').toLowerCase();
  const reversal = REVERSAL_RE.test(text || '');
  const results = hits.map(({ decision, score }) => {
    const reasons = [];
    const altHit = (decision.alternatives || []).find((a) => {
      if (!a) return false;
      const esc = a.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(lower);
    });
    if (altHit) reasons.push(`mentions "${altHit}", an alternative that was rejected`);
    if (reversal) reasons.push('uses change/reversal language');
    const severity = altHit && reversal ? 'conflict' : altHit || reversal ? 'possible-conflict' : 'related';
    return { decision: publicView(decision), score: Number(score.toFixed(2)), severity, reasons, citation: publicView(decision).citation };
  });
  const order = { conflict: 0, 'possible-conflict': 1, related: 2 };
  results.sort((a, b) => order[a.severity] - order[b.severity] || b.score - a.score);
  // The same decision recorded in Jira and Confluence is reported once, with both sources.
  const kept = [];
  for (const r of results) {
    const dup = kept.find((k) => (k.decision.alsoRecordedIn || []).some((l) => l.decisionId === r.decision.id)
      || (r.decision.alsoRecordedIn || []).some((l) => l.decisionId === k.decision.id));
    if (!dup) kept.push(r);
  }
  results.length = 0;
  results.push(...kept);
  const conflicts = results.filter((r) => r.severity !== 'related');
  return {
    summary: conflicts.length
      ? `${conflicts.length} decision(s) may conflict with this work; ${results.length} related in total.`
      : results.length
        ? `${results.length} related decision(s); no conflict detected.`
        : 'No related decisions found.',
    results,
  };
}

/** Mark `oldId` superseded by `newDecision` (returns both updated records). */
export function supersede(oldDecision, newDecision) {
  const updatedOld = { ...oldDecision, status: 'superseded', supersededBy: newDecision.id };
  const updatedNew = { ...newDecision, supersedes: oldDecision.id, status: newDecision.status === 'proposed' ? 'confirmed' : newDecision.status };
  return [updatedOld, updatedNew];
}

/** Trim to what agents / MCP clients need (keeps payloads small). */
export function publicView(d) {
  return {
    id: d.id,
    statement: d.statement,
    rationale: d.rationale,
    alternatives: d.alternatives,
    status: d.status,
    confidence: d.confidence,
    owner: d.owner?.name || (d.owner?.accountId ? 'Unknown author' : null),
    decidedAt: d.decidedAt,
    project: d.project,
    source: d.source,
    supersedes: d.supersedes,
    supersededBy: d.supersededBy,
    alsoRecordedIn: d.alsoRecordedIn || [],
    citation: formatCitation(d) + (d.alsoRecordedIn?.length ? `; also recorded in ${formatAlsoRecordedIn(d)}` : ''),
  };
}

// ---------------- Cross-source linking ("Also recorded in ...") ----------------

function sigTokens(d) {
  return new Set(tokenize([d.statement, (d.alternatives || []).join(' ')].join(' ')));
}

/** Dice coefficient over stemmed statement + alternative tokens (0..1). */
export function decisionSimilarity(a, b) {
  const A = sigTokens(a);
  const B = sigTokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return (2 * inter) / (A.size + B.size);
}

export const SAME_DECISION_THRESHOLD = 0.6;

/** Two records come from the same place (same issue, same page): never "also recorded in". */
function sameSource(a, b) {
  const base = (d) => `${String(d.source?.type || '').split('-')[0]}|${String(d.source?.id || '').split('#')[0]}`;
  if (!a.source?.id || !b.source?.id) return false;
  return base(a) === base(b);
}

/**
 * Find records of the same decision made in another place (e.g. the Jira comment
 * and the Confluence decision record). BM25 picks candidates, a token-overlap
 * similarity decides. Same-source records are never linked.
 */
export function findSameDecision(decisions, d, { threshold = SAME_DECISION_THRESHOLD, limit = 3 } = {}) {
  const pool = decisions.filter((x) => x.id !== d.id && x.status !== 'rejected' && !sameSource(x, d));
  const query = [d.statement, (d.alternatives || []).join(' ')].join(' ');
  return searchDecisions(pool, query, { limit: 10, includeSuperseded: false, minScore: 0.1 })
    .map((h) => ({ decision: h.decision, similarity: decisionSimilarity(d, h.decision) }))
    .filter((h) => h.similarity >= threshold)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

/** Link entry stored on a decision: where else the same decision is recorded. */
export function linkEntry(d, similarity) {
  return {
    decisionId: d.id || null,
    type: d.source?.type || 'manual',
    title: d.source?.title || d.source?.id || 'source',
    url: d.source?.url || null,
    similarity: similarity == null ? null : Number(similarity.toFixed(2)),
  };
}

/** Merge link entries, keyed by url/decisionId so repeated confirms are idempotent. */
export function mergeLinks(existing = [], extra = []) {
  const key = (l) => l.url || l.decisionId || l.title;
  const map = new Map((existing || []).map((l) => [key(l), l]));
  for (const l of extra) if (!map.has(key(l))) map.set(key(l), l);
  return [...map.values()];
}

const KIND = { 'jira-comment': 'Jira comment', 'jira-issue': 'Jira issue', 'confluence-page': 'Confluence page', manual: 'Logged manually' };

export function formatAlsoRecordedIn(d) {
  const links = d.alsoRecordedIn || [];
  if (!links.length) return '';
  return links.map((l) => (l.url ? `[${KIND[l.type] || 'Source'}: ${l.title}](${l.url})` : `${KIND[l.type] || 'Source'}: ${l.title}`)).join(', ');
}

// ---------------- Who to ask ----------------

/** Markdown line for a whoToAsk block (decision record + Teamwork Graph). */
export function formatWhoToAsk(w) {
  if (!w) return '';
  const people = (w.people || []).map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`);
  const teams = (w.teams || []).map((t) => (t.url ? `[${t.name}](${t.url})` : t.name) + ' (team, Teamwork Graph)');
  const all = [...people, ...teams];
  const line = all.length ? `Who to ask: ${all.join('; ')}` : 'Who to ask: nobody is recorded for this decision';
  return w.note ? `${line}. ${w.note}` : line;
}
