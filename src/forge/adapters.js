// Forge-specific adapters: KVS store, Jira/Confluence REST sources and the
// Teamwork Graph client. Everything else in the app is plain JavaScript.

import api, { route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { STOPWORDS } from '../lib/text.js';
import { extractFromConfluencePage, extractFromJiraIssue } from '../lib/extract.js';

const EXTRA_STOP = new Set(['instead', 'rather', 'over', 'not', 'won', 'will', 'we\'re', 'let', 'final', 'agreed', 'approved']);

/** A few distinctive words for a product search (CQL / JQL text ~). */
export function searchWords(text, max = 4) {
  const words = String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9+#-]{2,}/g) || [];
  const out = [];
  for (const w of words) {
    if (STOPWORDS.has(w) || EXTRA_STOP.has(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

const DECISION_PREFIX = 'd:';
const META_PREFIX = 'm:';

/** Decision store on Forge Key-Value Storage (values up to 240 KiB each). */
export function createKvsStore() {
  return {
    async get(id) {
      return (await kvs.get(DECISION_PREFIX + id)) || null;
    },
    async put(d) {
      await kvs.set(DECISION_PREFIX + d.id, d);
      return d;
    },
    async list() {
      const out = [];
      let cursor;
      do {
        let q = kvs.query().where('key', WhereConditions.beginsWith(DECISION_PREFIX)).limit(100);
        if (cursor) q = q.cursor(cursor);
        const page = await q.getMany();
        page.results.forEach((r) => out.push(r.value));
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    },
    async getMeta(key) {
      return (await kvs.get(META_PREFIX + key)) ?? null;
    },
    async setMeta(key, value) {
      await kvs.set(META_PREFIX + key, value);
    },
  };
}

async function json(res, what) {
  if (!res.ok) throw new Error(`${what} failed: HTTP ${res.status}`);
  return res.json();
}

// accountId -> displayName cache (per function instance; names rarely change).
const USER_CACHE = new Map();
const USER_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Resolve an Atlassian accountId to a display name. Tries the Jira user API
 * (read:jira-user) and then the Confluence user API (read:confluence-user),
 * both asApp so it also works inside product-event triggers. Returns null when
 * unknown; callers fall back to 'Unknown author'.
 */
export async function getUserName(accountId) {
  if (!accountId) return null;
  const hit = USER_CACHE.get(accountId);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit.name;
  let name = null;
  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
    if (res.ok) name = (await res.json())?.displayName || null;
  } catch { /* product not installed or no access */ }
  if (!name) {
    try {
      const res = await api.asApp().requestConfluence(route`/wiki/rest/api/user?accountId=${accountId}`);
      if (res.ok) name = (await res.json())?.displayName || null;
    } catch { /* ignore */ }
  }
  USER_CACHE.set(accountId, { name, at: Date.now() });
  return name;
}

/**
 * REST sources. `asUser` for user-invoked paths (Rovo actions, UI) so results
 * respect the caller's permissions; `asApp` for product-event triggers.
 */
export function createSources({ asUser = false } = {}) {
  const client = () => (asUser ? api.asUser() : api.asApp());
  const sources = {
    siteUrl: '',
    async init() {
      if (sources.siteUrl) return sources;
      try {
        const info = await json(await client().requestJira(route`/rest/api/3/serverInfo`), 'serverInfo');
        sources.siteUrl = info.baseUrl || '';
      } catch {
        sources.siteUrl = '';
      }
      return sources;
    },
    async getJiraIssue(issueKey) {
      return json(
        await client().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,comment,reporter,created`),
        `Jira issue ${issueKey}`
      );
    },
    async getJiraComment(issueKey, commentId) {
      const [issue, comment] = await Promise.all([
        json(await client().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`), `Jira issue ${issueKey}`),
        json(await client().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`), `Jira comment ${commentId}`),
      ]);
      return { issue, comment };
    },
    async getConfluencePage(pageId) {
      const page = await json(
        await client().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`),
        `Confluence page ${pageId}`
      );
      // Confluence v2 only returns authorId; resolve it so cards show a name.
      if (page?.authorId && !page.authorName) page.authorName = await getUserName(page.authorId);
      return page;
    },
    getUserName,

    /**
     * Cross-product lookup used on Confirm: search Confluence pages (CQL) and Jira
     * work items (JQL) for the decision's key words and extract their decisions.
     * Each product is optional; if a product is not reachable from this
     * installation, it is skipped. Throws only when both searches failed.
     */
    async findDecisionsElsewhere(text) {
      const words = searchWords(text);
      if (!words.length) return [];
      const phrase = words.join(' ').replace(/"/g, '');
      const out = [];
      const errors = [];
      try {
        const cql = `type=page AND text ~ "${phrase}"`;
        const res = await json(await client().requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=3`), 'Confluence search');
        for (const r of res.results || []) {
          const id = r.content?.id;
          if (!id) continue;
          try { out.push(...extractFromConfluencePage(await sources.getConfluencePage(id), sources.siteUrl)); } catch { /* page not readable */ }
        }
      } catch (e) { errors.push(e.message); }
      try {
        const res = await json(await client().requestJira(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ jql: `text ~ "${phrase}"`, maxResults: 3, fields: ['summary', 'description', 'comment', 'reporter', 'created'] }),
        }), 'Jira search');
        for (const issue of res.issues || []) out.push(...extractFromJiraIssue(issue, sources.siteUrl));
      } catch (e) { errors.push(e.message); }
      console.log(`WhyLine cross-product search "${phrase}": ${out.length} decision(s)${errors.length ? `; skipped: ${errors.join(' | ')}` : ''}`);
      if (errors.length === 2) throw new Error(errors.join(' | '));
      return out;
    },
  };
  return sources;
}

// Curated Teamwork Graph queries (persisted, no raw Cypher). Fragment type
// names must be checked against the live SDL (/gateway/api/graphql/twg/schema)
// on the dev site; unknown data simply comes back empty, never as an error.
const Q_PAGE_CONTRIBUTORS = `query whyline_pageContributors($id: ID!) {
  confluencePageContributors(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianUser { id name } } }
  }
}`;
const Q_ISSUE_PRS = `query whyline_issuePullRequests($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 10) {
    edges { node { __typename ... on ExternalPullRequest { id displayName url status } } }
  }
}`;
const Q_USER_TEAMS = `query whyline_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 10) {
    edges { node { __typename ... on AtlassianTeam { id displayName profileUrl } } }
  }
}`;
const Q_PAGE_OWNERS = `query whyline_pageOwners($id: ID!) {
  confluencePageOwners(id: $id, first: 5) {
    edges { node { __typename ... on AtlassianUser { id accountId name } } }
  }
}`;
const Q_TEAM_MEMBERS = `query whyline_teamMembers($teamAri: ID!) {
  atlassianTeamMembers(teamAri: $teamAri, first: 10) {
    edges { node { __typename ... on AtlassianUser { id accountId name } } }
  }
}`;

function nodesOf(json, field) {
  return (json?.data?.[field]?.edges || []).map((e) => e?.node).filter(Boolean);
}

/** Teamwork Graph enrichment (asUser only, per platform rules). */
export function createGraph({ cloudId }) {
  // One graph per request: share identical lookups (several flagged decisions
  // usually have the same decision maker) and retry a failed call once.
  const cache = new Map();
  function run(query, variables) {
    const key = query + JSON.stringify(variables || {});
    if (!cache.has(key)) {
      const p = runOnce(query, variables).catch(() => runOnce(query, variables));
      p.catch(() => cache.delete(key));
      cache.set(key, p);
    }
    return cache.get(key);
  }
  async function runOnce(query, variables) {
    // Teamwork Graph requires a named operation shaped `<company>_<operation>`.
    const operationName = /query\s+(\w+)/.exec(query)?.[1];
    // (@forge/api adds the installation's X-Query-Context automatically.)
    const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
    const body = typeof res?.json === 'function' ? await res.json() : res;
    const allNull = !body?.data || Object.values(body.data).every((v) => v == null);
    if (body?.errors?.length && allNull) throw new Error(body.errors.map((e) => e.message).join('; ').slice(0, 300));
    return body;
  }
  const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;
  const teamUrl = (t) => t.profileUrl || null;
  return {
    /**
     * Who to ask about a decision: page owners/contributors (Confluence source),
     * the decision maker's and confirmer's teams and their team-mates
     * (user -> team -> members: a two-hop Teamwork Graph traversal).
     */
    async whoToAsk(decision) {
      const src = decision.source || {};
      const people = [];
      const teams = new Map();
      const errors = [];
      const safe = async (fn) => { try { return await fn(); } catch (e) { errors.push(e.message); return []; } };
      if (src.type === 'confluence-page' && src.id) {
        const ari = `ari:cloud:confluence:${cloudId}:page/${src.id}`;
        const owners = await safe(async () => nodesOf(await run(Q_PAGE_OWNERS, { id: ari }), 'confluencePageOwners'));
        owners.forEach((n) => people.push({ name: n.name, accountId: n.accountId, role: 'owns the decision page' }));
        const contributors = await safe(async () => nodesOf(await run(Q_PAGE_CONTRIBUTORS, { id: ari }), 'confluencePageContributors'));
        contributors.forEach((n) => people.push({ name: n.name, accountId: n.accountId || null, role: 'contributed to the decision page' }));
      }
      const deciders = [decision.owner?.accountId, typeof decision.reviewedBy === 'string' ? decision.reviewedBy : null].filter(Boolean);
      for (const acc of [...new Set(deciders)]) {
        const ts = await safe(async () => nodesOf(await run(Q_USER_TEAMS, { userId: userAri(acc) }), 'atlassianUserInTeams'));
        ts.forEach((t) => teams.set(t.id, { id: t.id, name: t.displayName, url: teamUrl(t) }));
      }
      for (const t of [...teams.values()].slice(0, 2)) {
        const members = await safe(async () => nodesOf(await run(Q_TEAM_MEMBERS, { teamAri: t.id }), 'atlassianTeamMembers'));
        members.slice(0, 5).forEach((m) => people.push({ name: m.name, accountId: m.accountId || null, role: `member of ${t.name}` }));
      }
      console.log(`WhyLine Teamwork Graph whoToAsk ${decision.id}: ${people.length} people, ${teams.size} teams${errors.length ? `; errors: ${errors.join(' | ').slice(0, 300)}` : ''}`);
      if (!people.length && !teams.size && errors.length) throw new Error(errors[0]);
      return { people: people.filter((p) => p.name), teams: [...teams.values()] };
    },
    async relatedFor(decision) {
      const src = decision.source || {};
      const out = { people: [], pullRequests: [], teams: [], note: 'Teamwork Graph' };
      if (src.type === 'confluence-page' && src.id) {
        const ari = `ari:cloud:confluence:${cloudId}:page/${src.id}`;
        out.people = nodesOf(await run(Q_PAGE_CONTRIBUTORS, { id: ari }), 'confluencePageContributors').map((n) => ({ id: n.id, name: n.name }));
      }
      if ((src.type === 'jira-comment' || src.type === 'jira-issue') && src.issueId) {
        const ari = `ari:cloud:jira:${cloudId}:issue/${src.issueId}`;
        out.pullRequests = nodesOf(await run(Q_ISSUE_PRS, { id: ari }), 'jiraWorkItemLinkedExternalPullRequests').map((n) => ({
          id: n.id, title: n.displayName, url: n.url, status: n.status,
        }));
      }
      if (decision.owner?.accountId) {
        const userAri = `ari:cloud:identity::user/${decision.owner.accountId}`;
        out.teams = nodesOf(await run(Q_USER_TEAMS, { userId: userAri }), 'atlassianUserInTeams').map((n) => ({ id: n.id, name: n.displayName }));
      }
      return out;
    },
  };
}
