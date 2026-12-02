// Decision extraction: turns Jira comments / issues and Confluence pages into
// structured "decision candidates" with rationale, alternatives and a citation.
// Deterministic heuristics (no LLM cost); the Rovo agent can refine wording later
// and a human confirms every candidate with one click.

import { splitSentences, adfToText, collectAdfDecisionItems, excerpt, hashId } from './text.js';

// Strong cues: explicit statements that something has been decided.
const STRONG_CUES = [
  /\b(we|team|they|i|leadership|legal|the group|everyone)\s+(have\s+|has\s+)?(decided|agreed|chose|settled on|signed off on|approved)\b/i,
  /\b(we|team)\s*(are|'re|will)\s+(going|go)\s+(with|ahead with)\b/i,
  /\b(we|team)\s+will\s+(use|adopt|standardi[sz]e on|move to|switch to)\b/i,
  /\bdecision\s*(made)?\s*[:\-–]/i,
  /\b(final|agreed)\s+(call|decision|approach)\b/i,
  /\blet'?s\s+go\s+with\b/i,
  /\bit\s+was\s+(decided|agreed)\b/i,
  /\b(approved|signed off)\s*[:\-–]/i,
  // Casual / terse wording seen in real comments ("Going with Adyen.", "Done deal: ...").
  /^\s*(ok(ay)?\s*,?\s*(so\s+)?)?going\s+with\b/i,
  /^\s*(final answer|done deal|verdict|the call|bottom line)\s*[:\-–]/i,
  /\b([Aa]pproved|[Ss]igned off|[Aa]greed)\s+by\s+[A-Z][\w.-]*(\s+[A-Z][\w.-]*)?\s*[:\-–]/,
  /^\s*agreed\s+(with\s+[\w ]{1,30}?\s+)?(to|on)\b/i,
  // Firm negative decisions ("We won't support IE11 anymore", "we're NOT moving to ...").
  /\b(we|team|i)\s+(won['’]?t|will not|will no longer|are not going to|aren['’]?t going to)\s+(support|use|ship|offer|build|launch|keep|allow|accept|sell|do)\b/i,
  /\bwe\s*(['’]re|\s+are)\s+not\s+(moving|switching|going|migrating)\b/i,
];

// Weak cues: plausible decisions that need more evidence (rationale) to count.
const WEAK_CUES = [
  /\bgoing forward\b/i,
  /\bfrom now on\b/i,
  /\bwe('ll| will)\s+(stick with|keep|drop|stop|deprecate)\b/i,
  /\b(conclusion|outcome|resolution)\s*[:\-–]/i,
  /\bconsensus\b/i,
];

// Cues that the text is still an open question, not a decision.
const NEGATIVE_CUES = [
  /\?\s*$/,
  /\b(should|shall|could)\s+we\b/i,
  /\b(not|haven'?t|hasn'?t|yet to be|still to be|to be)\s+(decided|agreed|approved)\b/i,
  /\b(tbd|tbc|undecided|open question|proposal:|proposing|suggest(ion)?:?)\b/i,
  /\bwhat if\b/i,
  // "we decided nothing", "nothing was agreed"
  /\b(decided|agreed|settled)\s+(on\s+)?nothing\b|\bnothing\s+(was\s+)?(decided|agreed)\b/i,
  // A decision that was later cancelled is history, not a current decision.
  /\b(was|were|has been|have been|got)\s+(reversed|cancel+ed|overturned|rolled back|revoked|scrapped|called off|withdrawn)\b/i,
  /\bback to (tbd|square one)\b|\bno longer stands\b/i,
];

const RATIONALE_RE = /\b(because|since|due to|so that|as it|given that|the reason|rationale|this (lets|allows|means|avoids)|in order to)\b\s*[:\-]?\s*(.+)$/i;
const ALTERNATIVE_RES = [
  /\b(?:instead of|rather than|over|not)\s+([A-Za-z0-9+#.\- ]{2,40}?)(?=[,.;)]|\s+(?:because|since|due|as|for|and|but)\b|$)/gi,
  /\b(?:rejected|ruled out|dropped|decided against|declined)\s+([A-Za-z0-9+#.\- ]{2,40}?)(?=[,.;)]|\s+(?:because|since|due|as|for|and|but)\b|$)/gi,
];

/** Score a single sentence for "decision-ness". Returns 0..1. */
export function scoreSentence(sentence) {
  let score = 0;
  if (STRONG_CUES.some((re) => re.test(sentence))) score += 0.7;
  else if (WEAK_CUES.some((re) => re.test(sentence))) score += 0.4;
  if (score === 0) return 0;
  if (RATIONALE_RE.test(sentence)) score += 0.2;
  if (ALTERNATIVE_RES.some((re) => { re.lastIndex = 0; return re.test(sentence); })) score += 0.1;
  if (NEGATIVE_CUES.some((re) => re.test(sentence))) score -= 0.6;
  return Math.max(0, Math.min(1, Math.round(score * 100) / 100));
}

export function findAlternatives(text) {
  const found = new Set();
  for (const re of ALTERNATIVE_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const alt = m[1].trim().replace(/^(the|a|an)\s+/i, '');
      if (alt && alt.split(/\s+/).length <= 5) found.add(alt);
    }
  }
  return [...found];
}

export function findRationale(sentence, nextSentence) {
  const m = sentence.match(RATIONALE_RE);
  if (m) return m[0].replace(/^\s*(the reason|rationale)\s*[:\-]?\s*/i, '').trim();
  if (nextSentence && /^(because|since|this|that|the reason|rationale|reason|why)\b/i.test(nextSentence)) {
    return nextSentence.trim();
  }
  return '';
}

// Evidence words that make a trailing clause read like a reason ("usage is under 0.5%",
// "Mongo was a pain to operate", "cheaper leads last quarter").
const EVIDENCE_RE = /\d|\b(was|were|is|are|killed|kills|too|cheaper|faster|slower|costs?|lacks?|less|more|better|worse|slipped|terrible|pain|broke|broken|fails?|failed|expensive|risky|unreliable|churn)\b/i;
const CLAUSE_STOP_RE = /^(and|but|or|then|so|which|thoughts|right|ok|please|if|unless|when)\b/i;
const NOT_A_NAME = new Set(['The', 'This', 'That', 'It', 'We', 'They', 'Our', 'Their', 'Its', 'Everyone', 'Nobody', 'Usage', 'Churn', 'Cost', 'Costs', 'Budget', 'Finance', 'Legal', 'Sales']);

/**
 * Reason given without a "because": a trailing clause after ";" or "," that carries
 * evidence. Returns { head, rationale } or null.
 */
export function splitImplicitRationale(sentence) {
  const text = sentence.replace(/[.!\s]+$/, '');
  const semi = text.lastIndexOf(';');
  const comma = text.lastIndexOf(', ');
  const idx = semi > 0 ? semi : comma;
  if (idx <= 0) return null;
  const head = text.slice(0, idx).trim();
  const clause = text.slice(idx + 1).trim();
  if (clause.split(/\s+/).length < 3 || CLAUSE_STOP_RE.test(clause)) return null;
  if (semi <= 0 && !EVIDENCE_RE.test(clause)) return null;
  if (head.split(/\s+/).length < 2) return null;
  return { head, rationale: clause };
}

/** "Stripe's EU fees killed the margin" -> "Stripe" (a named option, not in the statement). */
export function alternativeFromReason(reason, statement) {
  const m = String(reason || '').match(/^([A-Z][A-Za-z0-9+#.\-]*(?:\s+[A-Z][A-Za-z0-9+#.\-]*)?)(?:['’]s)?\b/);
  if (!m) return null;
  const name = m[1].replace(/['’]s$/, '');
  if (NOT_A_NAME.has(name.split(/\s+/)[0])) return null;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\b${esc}\\b`, 'i').test(statement)) return null;
  return name;
}

/** Strip the cue words to keep a crisp decision statement. */
export function normalizeStatement(sentence) {
  return sentence
    .replace(/^\s*(scratch that|ok(ay)?(\s+so)?|alright|update)\b[\s,:\-–]+/i, '')
    // Leading meeting context ("After the review with sales, we agreed to ...").
    .replace(/^\s*(after|following|during|in|at)\b[^,]{3,80},\s*(?=we\s+(have\s+)?(all\s+)?(agreed|decided)\b)/i, '')
    .replace(/^\s*(decision|final decision|final answer|done deal|verdict|bottom line|agreed|outcome|conclusion|resolution|approved|signed off)(\s+(made|by\s+[A-Z][\w.-]*(\s+[A-Z][\w.-]*)?))?\s*[:\-–]\s*/i, '')
    .replace(RATIONALE_RE, '')
    .replace(/[\s,;:.!\-]+$/, '')
    .trim()
    .replace(/^[a-z]/, (c) => c.toUpperCase());
}

const MIN_SCORE = 0.5;

/**
 * Extract decision candidates from plain text.
 * @param {string} text
 * @param {object} source  {type, id, url, title, author, createdAt, project}
 */
export function extractFromText(text, source) {
  const sentences = splitSentences(text);
  const out = [];
  sentences.forEach((s, i) => {
    const score = scoreSentence(s);
    if (score < MIN_SCORE) return;
    let rationale = findRationale(s, sentences[i + 1]);
    let head = s;
    let implicitReason = '';
    if (!rationale) {
      // No "because": try a reason clause in the same sentence, then a terse
      // decision followed by a plain reason sentence ("Going with Adyen. Stripe's fees ...").
      const split = splitImplicitRationale(s);
      const next = sentences[i + 1];
      if (split) {
        head = split.head;
        rationale = implicitReason = split.rationale;
      } else if (next && (s.split(/\s+/).length <= 8 || EVIDENCE_RE.test(next)) && !/\?\s*$/.test(next)
        && !CLAUSE_STOP_RE.test(next) && scoreSentence(next) === 0 && next.length < 200) {
        // Short decision + any plain follow-up, or a longer decision + a follow-up that
        // carries evidence ("Newsletter sponsorships were 3x the cost per lead.").
        rationale = implicitReason = next.trim();
      }
    }
    const statement = normalizeStatement(head);
    if (statement.length < 8) return;
    const alternatives = findAlternatives(head);
    const implicitAlt = implicitReason ? alternativeFromReason(implicitReason, statement) : null;
    if (implicitAlt && !alternatives.includes(implicitAlt)) alternatives.push(implicitAlt);
    out.push(buildDecision({
      statement,
      rationale,
      alternatives,
      confidence: Number(score.toFixed(2)),
      quote: s,
      source,
    }));
  });
  return dedupe(out);
}

/** Extract from ADF: native decision items are high-confidence, prose goes through heuristics. */
export function extractFromAdf(adf, source) {
  const out = [];
  const nativeItems = collectAdfDecisionItems(adf).filter((d) => d.state === 'DECIDED' && d.text);
  const text = adfToText(adf);
  const sentences = splitSentences(text);
  for (const item of nativeItems) {
    // Rationale for a native decision: nearest sentence that explains it.
    const idx = sentences.findIndex((s) => s.includes(item.text.slice(0, 30)));
    const rationale = findRationale(item.text, idx >= 0 ? sentences[idx + 1] : undefined);
    out.push(buildDecision({
      statement: normalizeStatement(item.text),
      rationale,
      alternatives: findAlternatives(item.text),
      confidence: 0.95,
      quote: item.text,
      source,
      native: true,
    }));
  }
  const nativeTexts = new Set(nativeItems.map((d) => d.text));
  const prose = sentences.filter((s) => !nativeTexts.has(s)).join('\n');
  out.push(...extractFromText(prose, source));
  return dedupe(out);
}

function buildDecision({ statement, rationale, alternatives, confidence, quote, source, native = false }) {
  const id = hashId(`${source?.type}|${source?.id}|${statement.toLowerCase()}`);
  return {
    id,
    statement,
    rationale: rationale || '',
    alternatives: alternatives || [],
    status: 'proposed',
    confidence,
    native,
    owner: source?.author || null,
    decidedAt: source?.createdAt || null,
    project: source?.project || null,
    source: {
      type: source?.type || 'manual',
      id: source?.id || null,
      issueId: source?.issueId || null,
      url: source?.url || null,
      title: source?.title || null,
      excerpt: excerpt(quote),
    },
    supersedes: null,
    supersededBy: null,
  };
}

function dedupe(list) {
  const seen = new Map();
  for (const d of list) {
    const prev = seen.get(d.id);
    if (!prev || d.confidence > prev.confidence) seen.set(d.id, d);
  }
  return [...seen.values()];
}

/** Adapters for the raw REST payload shapes. */
export function extractFromJiraComment(comment, issue, siteUrl = '') {
  const body = comment.body;
  const source = {
    type: 'jira-comment',
    issueId: issue.id || null,
    id: `${issue.key}#${comment.id}`,
    url: `${siteUrl}/browse/${issue.key}?focusedCommentId=${comment.id}`,
    title: `${issue.key}: ${issue.fields?.summary || ''}`.trim(),
    author: comment.author ? { accountId: comment.author.accountId, name: comment.author.displayName } : null,
    createdAt: comment.created || null,
    project: issue.key.split('-')[0],
  };
  return typeof body === 'object' ? extractFromAdf(body, source) : extractFromText(body, source);
}

export function extractFromJiraIssue(issue, siteUrl = '') {
  const source = {
    type: 'jira-issue',
    issueId: issue.id || null,
    id: issue.key,
    url: `${siteUrl}/browse/${issue.key}`,
    title: `${issue.key}: ${issue.fields?.summary || ''}`.trim(),
    author: issue.fields?.reporter ? { accountId: issue.fields.reporter.accountId, name: issue.fields.reporter.displayName } : null,
    createdAt: issue.fields?.created || null,
    project: issue.key.split('-')[0],
  };
  const desc = issue.fields?.description;
  const fromDesc = typeof desc === 'object' && desc ? extractFromAdf(desc, source) : extractFromText(desc || '', source);
  const comments = issue.fields?.comment?.comments || [];
  const fromComments = comments.flatMap((c) => extractFromJiraComment(c, issue, siteUrl));
  return dedupe([...fromDesc, ...fromComments]);
}

export function extractFromConfluencePage(page, siteUrl = '') {
  const source = {
    type: 'confluence-page',
    id: String(page.id),
    url: page._links?.webui ? `${siteUrl}/wiki${page._links.webui}` : `${siteUrl}/wiki/pages/viewpage.action?pageId=${page.id}`,
    title: page.title,
    author: page.authorId ? { accountId: page.authorId, name: page.authorName || null } : null,
    createdAt: page.version?.createdAt || page.createdAt || null,
    project: page.spaceId ? `space:${page.spaceId}` : null,
  };
  const adf = page.body?.atlas_doc_format?.value ?? page.body?.atlas_doc_format;
  return adf ? extractFromAdf(adf, source) : extractFromText(page.body?.storage?.value?.replace(/<[^>]+>/g, '\n') || '', source);
}
