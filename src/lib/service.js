// Application service: orchestrates extraction, storage and reasoning.
// All Forge-specific I/O is injected (store, sources, graph) so the whole
// flow runs in unit tests with in-memory fakes.

import { extractFromJiraComment, extractFromJiraIssue, extractFromConfluencePage } from './extract.js';
import {
  searchDecisions, answerWhy, checkConflicts, getDecisionTrail, supersede, publicView,
  findSameDecision, linkEntry, mergeLinks, decisionSimilarity, SAME_DECISION_THRESHOLD, formatWhoToAsk,
} from './reason.js';
import { hashId, excerpt, adfToText } from './text.js';

/** True when decision d came from the given source id (issue key or page id). */
function fromSource(d, sourceId) {
  const id = String(d.source?.id || '');
  return id === String(sourceId) || id.startsWith(`${sourceId}#`);
}

/** In-memory store used by tests and as a reference for the KVS adapter. */
export function createMemoryStore(seed = []) {
  const map = new Map(seed.map((d) => [d.id, d]));
  const meta = new Map();
  return {
    async get(id) { return map.get(id) || null; },
    async put(d) { map.set(d.id, d); return d; },
    async list() { return [...map.values()]; },
    async getMeta(key) { return meta.get(key) ?? null; },
    async setMeta(key, value) { meta.set(key, value); },
  };
}

export const UNKNOWN_AUTHOR = 'Unknown author';

/**
 * Wrap a store so decisions whose owner only has an accountId (e.g. Confluence
 * pages, which return authorId only) get a display name via
 * sources.getUserName (cached in the adapter). Falls back to 'Unknown author'.
 */
function withOwnerNames(rawStore, sources) {
  if (typeof sources.getUserName !== 'function') return rawStore;
  async function enrich(d) {
    if (!d || !d.owner?.accountId || (d.owner.name && d.owner.name !== UNKNOWN_AUTHOR)) return d;
    let name = null;
    try { name = await sources.getUserName(d.owner.accountId); } catch { name = null; }
    return { ...d, owner: { ...d.owner, name: name || UNKNOWN_AUTHOR } };
  }
  return {
    ...rawStore,
    async get(id) { return enrich(await rawStore.get(id)); },
    async list() { return Promise.all((await rawStore.list()).map(enrich)); },
  };
}

export function createService({ store: rawStore, sources = {}, graph = null, now = () => new Date().toISOString() }) {
  const store = withOwnerNames(rawStore, sources);
  /** Save candidates without clobbering human decisions already taken on them. */
  async function upsertCandidates(candidates) {
    const saved = [];
    const all = await store.list();
    for (const c of candidates) {
      const existing = await store.get(c.id);
      if (existing && existing.status !== 'proposed') {
        saved.push(existing);
        continue;
      }
      // Same decision already recorded elsewhere (other issue / page)? Show it on the
      // candidate so the reviewer sees "Also recorded in ..." before confirming.
      const same = findSameDecision(all, c).map((h) => linkEntry(h.decision, h.similarity));
      const alsoRecordedIn = mergeLinks(existing?.alsoRecordedIn, same);
      saved.push(await store.put({ ...c, alsoRecordedIn, capturedAt: existing?.capturedAt || now() }));
    }
    return saved;
  }

  const sourceBase = (x) => `${String(x.source?.type || '').split('-')[0]}|${String(x.source?.id || '').split('#')[0]}`;

  /**
   * On Confirm: link the decision with records of the same decision in this
   * store (both directions) and, when the adapter can reach the other product
   * (Jira <-> Confluence search), with matching decisions found there.
   */
  async function linkSameDecision(d) {
    const local = findSameDecision(await store.list(), d);
    let links = mergeLinks(d.alsoRecordedIn, local.map((h) => linkEntry(h.decision, h.similarity)));
    for (const h of local) {
      const other = await store.get(h.decision.id);
      if (other) await store.put({ ...other, alsoRecordedIn: mergeLinks(other.alsoRecordedIn, [linkEntry(d, h.similarity)]) });
    }
    let linkNote = null;
    if (typeof sources.findDecisionsElsewhere === 'function') {
      try {
        const found = await sources.findDecisionsElsewhere(`${d.statement} ${(d.alternatives || []).join(' ')}`);
        const remote = (found || [])
          .filter((x) => sourceBase(x) !== sourceBase(d))
          .map((x) => ({ x, sim: decisionSimilarity(d, x) }))
          .filter((h) => h.sim >= SAME_DECISION_THRESHOLD)
          .sort((a, b) => b.sim - a.sim)
          .slice(0, 3)
          .map((h) => ({ ...linkEntry(h.x, h.sim), decisionId: null }));
        links = mergeLinks(links, remote);
      } catch (e) {
        linkNote = `Cross-product search unavailable: ${e.message}`;
      }
    }
    const updated = { ...(await store.get(d.id)), alsoRecordedIn: links };
    if (linkNote) updated.linkNote = linkNote;
    return store.put(updated);
  }

  /**
   * "Who to ask" for a decision: the decision maker and confirmer from the
   * decision record, plus people and teams from the Teamwork Graph. Never
   * invents people: when the graph has nothing, it says so.
   */
  async function whoToAsk(d) {
    const people = [];
    const seen = new Set();
    const add = (p) => {
      const k = p.accountId || p.name;
      if (!p.name || seen.has(k)) return;
      // Skip automation/service accounts ("config-fy26-bot"): nobody to ask.
      if (p.from === 'Teamwork Graph' && /(^|[-_\s])bot([-_\s]|$)|automation for/i.test(p.name)) return;
      seen.add(k);
      people.push(p);
    };
    if (d.owner?.name || d.owner?.accountId) {
      add({ name: d.owner.name || UNKNOWN_AUTHOR, accountId: d.owner.accountId || null, role: 'made the decision', from: 'decision record' });
    }
    const reviewer = typeof d.reviewedBy === 'string' ? d.reviewedBy : d.reviewedBy?.accountId;
    if (reviewer && d.status === 'confirmed' && typeof sources.getUserName === 'function') {
      let name = null;
      try { name = await sources.getUserName(reviewer); } catch { name = null; }
      if (name) add({ name, accountId: reviewer, role: 'confirmed it in WhyLine', from: 'decision record' });
    }
    let teams = [];
    let note;
    if (!graph) {
      note = 'Teamwork Graph needs a signed-in user (open the issue panel or ask the WhyLine agent); showing the decision record only.';
    } else {
      try {
        const g = (typeof graph.whoToAsk === 'function' ? await graph.whoToAsk(d) : null) || {};
        (g.people || []).forEach((p) => add({ ...p, from: 'Teamwork Graph' }));
        teams = (g.teams || []).map((t) => ({ ...t, from: 'Teamwork Graph' }));
        const graphPeople = people.filter((p) => p.from === 'Teamwork Graph').length;
        note = graphPeople || teams.length
          ? `Teamwork Graph: ${graphPeople} connected person(s), ${teams.length} team(s).`
          : 'Teamwork Graph returned no connected people or teams for this decision (no team membership or page contributors found); showing the decision record only.';
      } catch (e) {
        note = `Teamwork Graph lookup failed (${e.message}); showing the decision record only.`;
      }
    }
    const out = { people, teams, note };
    out.text = formatWhoToAsk(out);
    return out;
  }

  /** Add whoToAsk to flagged (conflict / possible-conflict) results. */
  async function withWhoToAsk(result) {
    const lines = [];
    for (const r of result.results) {
      if (r.severity === 'related') continue;
      const d = await store.get(r.decision.id);
      if (!d) continue;
      // Stored (trigger-time) results may predate later links or reviews.
      r.decision = publicView(d);
      r.whoToAsk = await whoToAsk(d);
      lines.push(`"${r.decision.statement}": ${r.whoToAsk.text}`);
    }
    if (lines.length) result.whoToAskSummary = lines.join('\n');
    return result;
  }

  return {
    // ---------- ingestion ----------
    async ingestJiraComment(issueKey, commentId) {
      const { issue, comment } = await sources.getJiraComment(issueKey, commentId);
      return upsertCandidates(extractFromJiraComment(comment, issue, sources.siteUrl || ''));
    },
    async ingestJiraIssue(issueKey) {
      const issue = await sources.getJiraIssue(issueKey);
      return upsertCandidates(extractFromJiraIssue(issue, sources.siteUrl || ''));
    },
    async ingestConfluencePage(pageId) {
      const page = await sources.getConfluencePage(pageId);
      return upsertCandidates(extractFromConfluencePage(page, sources.siteUrl || ''));
    },

    // ---------- human-in-the-loop ----------
    async setStatus(id, status, actor) {
      if (!['confirmed', 'rejected', 'proposed'].includes(status)) throw new Error(`Invalid status ${status}`);
      const d = await store.get(id);
      if (!d) throw new Error(`Decision ${id} not found`);
      const saved = await store.put({ ...d, status, reviewedBy: actor || null, reviewedAt: now() });
      return status === 'confirmed' ? linkSameDecision(saved) : saved;
    },
    async proposeDecision({ statement, rationale = '', alternatives = '', sourceUrl = '', issueKey = '', owner = null, confirmed = false }) {
      if (!statement || statement.trim().length < 5) throw new Error('A decision statement is required.');
      const d = {
        id: hashId(`manual|${issueKey}|${statement.toLowerCase()}`),
        statement: statement.trim(),
        rationale: rationale.trim(),
        alternatives: String(alternatives).split(/[,;]/).map((s) => s.trim()).filter(Boolean),
        status: confirmed ? 'confirmed' : 'proposed',
        confidence: 1,
        native: false,
        owner,
        decidedAt: now(),
        project: issueKey ? issueKey.split('-')[0] : null,
        source: { type: 'manual', id: issueKey || null, url: sourceUrl || null, title: issueKey || 'Logged via WhyLine', excerpt: excerpt(statement) },
        supersedes: null,
        supersededBy: null,
        capturedAt: now(),
      };
      return publicView(await store.put(d));
    },
    async supersedeDecision({ oldDecisionId, statement, rationale = '', sourceUrl = '', owner = null }) {
      const old = await store.get(oldDecisionId);
      if (!old) throw new Error(`Decision ${oldDecisionId} not found`);
      const fromJira = String(old.source?.type || '').startsWith('jira');
      const fresh = await this.proposeDecision({ statement, rationale, sourceUrl, issueKey: fromJira ? String(old.source.id).split('#')[0] : '', owner, confirmed: true });
      const stored = await store.get(fresh.id);
      if (!fromJira) stored.project = old.project;
      if (!sourceUrl) stored.source = { ...stored.source, title: `Change logged in WhyLine (replaces ${old.source?.title || 'an earlier decision'})` };
      const [o, n] = supersede(old, stored);
      await store.put(o);
      await store.put(n);
      return { superseded: publicView(o), current: publicView(n) };
    },

    // ---------- retrieval ----------
    async search(query, opts) {
      return searchDecisions(await store.list(), query, opts).map((h) => ({ ...publicView(h.decision), score: Number(h.score.toFixed(2)) }));
    },
    async why(question, opts) {
      return answerWhy(await store.list(), question, opts);
    },
    async trail(id) {
      return getDecisionTrail(await store.list(), id).map(publicView);
    },
    async conflicts(text) {
      return withWhoToAsk(checkConflicts(await store.list(), text));
    },
    async conflictsForIssue(issueKey) {
      const issue = await sources.getJiraIssue(issueKey);
      const text = `${issue.fields?.summary || ''}\n${adfToText(issue.fields?.description)}`;
      const all = (await store.list()).filter((d) => !fromSource(d, issueKey));
      const result = await withWhoToAsk(checkConflicts(all, text));
      await store.setMeta(`conflicts:${issueKey}`, { ...result, checkedAt: now() });
      return result;
    },
    /** Refresh "who to ask" on a stored conflict result with the caller's (user) graph view. */
    async refreshWhoToAsk(result) {
      if (!result?.results) return result;
      return withWhoToAsk({ ...result, results: result.results.map((r) => ({ ...r })) });
    },
    async whoToAsk(id) {
      const d = await store.get(id);
      if (!d) throw new Error(`Decision ${id} not found`);
      return whoToAsk(d);
    },
    async register({ status = null, project = null } = {}) {
      return (await store.list())
        .filter((d) => (!status || d.status === status) && (!project || d.project === project))
        .sort((a, b) => String(b.decidedAt || '').localeCompare(String(a.decidedAt || '')))
        .map(publicView);
    },
    async forSource(sourcePrefix) {
      return (await store.list()).filter((d) => fromSource(d, sourcePrefix)).map(publicView);
    },

    // ---------- Teamwork Graph enrichment ----------
    async context(id) {
      const d = await store.get(id);
      if (!d) throw new Error(`Decision ${id} not found`);
      let related = { people: [], pullRequests: [], pages: [], note: 'Teamwork Graph not available' };
      if (graph) {
        try {
          related = await graph.relatedFor(d);
        } catch (e) {
          related = { ...related, note: `Teamwork Graph lookup failed: ${e.message}` };
        }
      }
      return { decision: publicView(d), related, whoToAsk: await whoToAsk(d) };
    },
  };
}
