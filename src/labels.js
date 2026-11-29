// Works out which Gmail labels the sheet needs that do not exist yet, and
// lines the sheet's label names up with what Gmail has. Embedded into n8n Code
// nodes by scripts/build-workflows.mjs. No require/import.

function normaliseLabel(name) {
  const parts = String(name == null ? '' : name).split('/').map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts.join('/') : null;
}

// Labels to create, each parent before its child; compared case-insensitively.
function missingLabels(wanted, existing) {
  const have = new Map((existing || []).map((n) => [String(n).toLowerCase(), String(n)]));
  const out = [];
  for (const raw of wanted || []) {
    const name = normaliseLabel(raw);
    if (!name) continue;
    let path = '';
    for (const part of name.split('/')) {
      const next = path ? path + '/' + part : part;
      const known = have.get(next.toLowerCase());
      if (known) { path = known; continue; } // keep the casing Gmail already uses
      path = next;
      have.set(path.toLowerCase(), path);
      out.push(path);
    }
  }
  return out;
}

// Rewrites rule labels, cleanup labels and label-looking protections to the
// normalised name, using Gmail's own casing when the label already exists.
function alignLabels(parsed, existing) {
  // Gmail's names win; otherwise the first spelling met in the sheet wins.
  const byLower = new Map((existing || []).map((n) => [String(n).toLowerCase(), n]));
  const fix = (name) => {
    const n = normaliseLabel(name);
    if (!n) return '';
    if (!byLower.has(n.toLowerCase())) byLower.set(n.toLowerCase(), n);
    return byLower.get(n.toLowerCase());
  };
  const isSender = (s) => s.includes('@') || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s);
  return {
    ...parsed,
    rules: (parsed.rules || []).map((r) => ({ ...r, label: fix(r.label) })),
    cleanup: (parsed.cleanup || []).map((c) => (c.target.label ? { ...c, target: { label: fix(c.target.label) } } : c)),
    protect: (parsed.protect || []).map((p) => (isSender(p) ? p : fix(p))),
  };
}

if (typeof module !== 'undefined') module.exports = { normaliseLabel, missingLabels, alignLabels };
