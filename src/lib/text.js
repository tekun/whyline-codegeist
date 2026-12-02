// Text helpers shared by extraction, search and conflict detection.
// Pure functions only: no Forge imports, so everything here is unit-testable.

export const STOPWORDS = new Set(
  (
    'a an the and or but if then else of to in on at by for with from as is are was were be been being ' +
    'it its this that these those we our us you your they their them he she his her i me my mine ' +
    'do does did done have has had will would shall should can could may might must not no yes ' +
    'so than too very just also into over under about after before again more most some any all ' +
    'each other such only own same what which who whom whose why how when where there here ' +
    'up down out off once because while until against between through during above below ' +
    'decide decided decision agree agreed go going went choose chose chosen pick picked use using'
  ).split(/\s+/)
);

/** Lower-case, strip punctuation, split into tokens, drop stopwords, light stemming. */
export function tokenize(text) {
  if (!text) return [];
  return String(text)
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stem);
}

/** Very small suffix stemmer: good enough for keyword matching, no dependencies. */
export function stem(token) {
  if (token.length <= 4) return token;
  if (token.endsWith('ies')) return token.slice(0, -3) + 'y';
  if (token.endsWith('ing') && token.length > 6) return token.slice(0, -3);
  if (token.endsWith('ed') && token.length > 5) return token.slice(0, -2);
  if (token.endsWith('es') && token.length > 5 && /(ss|x|ch|sh)es$/.test(token)) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

/** Split prose into sentences, keeping bullet/line boundaries as sentence breaks. */
export function splitSentences(text) {
  if (!text) return [];
  return String(text)
    .replace(/\r/g, '')
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/)
    .map((s) => s.replace(/^[\s\-*•>]+/, '').trim())
    .filter((s) => s.length > 0);
}

/**
 * Convert Atlassian Document Format (Jira v3 comments/descriptions, Confluence
 * atlas_doc_format) into plain text. Block nodes become line breaks.
 */
export function adfToText(node) {
  if (node == null) return '';
  if (typeof node === 'string') {
    // Confluence returns atlas_doc_format as a JSON string.
    try {
      return adfToText(JSON.parse(node));
    } catch {
      return node;
    }
  }
  if (Array.isArray(node)) return node.map(adfToText).join('');
  switch (node.type) {
    case 'text':
      return node.text || '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return node.attrs?.text || '@user';
    case 'emoji':
      return node.attrs?.text || '';
    case 'inlineCard':
    case 'blockCard':
      return node.attrs?.url ? ` ${node.attrs.url} ` : '';
    default: {
      const inner = adfToText(node.content || []);
      const block = new Set([
        'paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'panel',
        'decisionItem', 'taskItem', 'tableRow', 'rule', 'expand',
      ]);
      return block.has(node.type) ? inner + '\n' : inner;
    }
  }
}

/** Collect Confluence/Jira native decision items (decisionList > decisionItem) from ADF. */
export function collectAdfDecisionItems(node, out = []) {
  if (node == null) return out;
  if (typeof node === 'string') {
    try {
      return collectAdfDecisionItems(JSON.parse(node), out);
    } catch {
      return out;
    }
  }
  if (Array.isArray(node)) {
    node.forEach((n) => collectAdfDecisionItems(n, out));
    return out;
  }
  if (node.type === 'decisionItem') {
    out.push({ text: adfToText(node.content || []).trim(), state: node.attrs?.state || 'DECIDED' });
    return out;
  }
  if (node.content) collectAdfDecisionItems(node.content, out);
  return out;
}

/** Short excerpt suitable for a citation. */
export function excerpt(text, max = 240) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
}

/** Stable short hash (FNV-1a) used for idempotent decision ids. */
export function hashId(input) {
  let h = 0x811c9dc5;
  const s = String(input);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}
