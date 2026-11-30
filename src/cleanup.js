// Builds the Gmail searches for the sheet's Cleanup tab: old mail that moves to
// Trash (Gmail keeps Trash for 30 days, so mistakes can be restored).
// Embedded verbatim into n8n Code nodes by scripts/build-workflows.mjs.
// No require/import: this file must run as-is inside an n8n Code node.

// Never trashed, whatever the sheet says.
const BUILT_IN_PROTECT = [
  '-is:starred', '-in:sent', '-in:drafts',
  '-{subject:receipt subject:invoice subject:"order confirmation" subject:"thank you for your order" subject:"your order" subject:"order #"}',
];
const MAX_QUERY = 1500; // Gmail rejects very long searches

// Gmail's search form of a label: lower case, every run of spaces, slashes or
// punctuation becomes '-', so no character can break the search.
const gmailLabel = (name) => String(name).trim().toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, '-').replace(/^-+|-+$/g, '');
const looksLikeSender = (s) => s.includes('@') || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s);
const quote = (s) => '"' + String(s).replace(/"/g, '') + '"';

// A label plus every existing label nested under it.
function withNested(label, existing) {
  const lower = label.toLowerCase();
  const nested = (existing || []).filter((n) => n.toLowerCase().startsWith(lower + '/'));
  return [label, ...nested];
}

function protections(parsed, existingLabels) {
  const out = [...BUILT_IN_PROTECT];
  const add = (p) => { if (!out.includes(p)) out.push(p); };
  for (const r of parsed.rules || []) {
    if (!r.keep) continue;
    if (r.label) for (const l of withNested(r.label, existingLabels)) add('-label:' + gmailLabel(l));
    if (r.me) add('-from:me');
    for (const f of r.from) add('-from:' + f);
    for (const s of r.subject) add('-subject:' + quote(s));
  }
  for (const p of parsed.protect || []) {
    if (looksLikeSender(p)) add('-from:' + p.toLowerCase());
    else for (const l of withNested(p, existingLabels)) add('-label:' + gmailLabel(l));
  }
  return out;
}

// One entry per enabled Cleanup row. A row whose search would be too long is
// split into parts; mail is trashed only if every part finds it (idsToTrash).
function cleanupQueries(parsed, existingLabels) {
  const guard = protections(parsed, existingLabels);
  return (parsed.cleanup || []).map((c) => {
    const base = (c.target.tab ? 'category:' + c.target.tab : 'label:' + gmailLabel(c.target.label)) + ' older_than:' + c.olderThan;
    const parts = [];
    let current = base;
    for (const p of guard) {
      if (current !== base && current.length + 1 + p.length > MAX_QUERY) { parts.push(current); current = base; }
      current += ' ' + p;
    }
    parts.push(current);
    return { row: c.row, parts };
  });
}

// Names on the Cleanup and Never trash tabs that Gmail has no label for: the
// row would quietly find (or protect) nothing, so say so in the run result.
function labelProblems(parsed, existingLabels) {
  const have = new Set((existingLabels || []).map((n) => n.toLowerCase()));
  const out = [];
  for (const c of parsed.cleanup || []) {
    if (c.target.label && !have.has(c.target.label.toLowerCase())) out.push(`Cleanup row ${c.row}: Gmail has no label "${c.target.label}", so this row finds nothing`);
  }
  for (const p of parsed.protect || []) {
    if (!looksLikeSender(p) && !have.has(p.toLowerCase())) out.push(`Never trash: Gmail has no label "${p}", so it protects nothing`);
  }
  return out;
}

function idsToTrash(partResults) {
  if (!partResults.length) return [];
  const [first, ...rest] = partResults.map((ids) => new Set(ids));
  return [...first].filter((id) => rest.every((s) => s.has(id)));
}

function chunkIds(ids, size = 1000) {
  const unique = [...new Set(ids)];
  const out = [];
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size));
  return out;
}

if (typeof module !== 'undefined') module.exports = { cleanupQueries, protections, labelProblems, idsToTrash, chunkIds, gmailLabel, BUILT_IN_PROTECT };
