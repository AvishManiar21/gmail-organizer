// Gmail Organizer rule engine. The rules themselves come from the user's
// Google Sheet (parsed by src/sheet.js); this file only applies them.
// Embedded verbatim into n8n Code nodes by scripts/build-workflows.mjs.
// No require/import: this file must run as-is inside an n8n Code node.

function parseAddress(from) {
  const s = String(from || '');
  // The real address is the last <...>: a display name may contain its own.
  const all = [...s.matchAll(/<([^<>]+)>/g)];
  return (all.length ? all[all.length - 1][1] : s).trim().toLowerCase();
}

// A domain matches itself and its subdomains; a full address matches only itself.
function senderMatches(address, patterns) {
  const domain = address.split('@')[1] || '';
  return patterns.some((p) => {
    p = p.toLowerCase();
    if (p.includes('@')) return address === p;
    return domain === p || domain.endsWith('.' + p);
  });
}

// rules: parseSheet(...).rules, checked top to bottom; first match wins.
function classify({ from, subject }, rules, selfAddress) {
  const address = parseAddress(from);
  const subj = String(subject || '').toLowerCase();
  const self = String(selfAddress || '').trim().toLowerCase();
  const isSelf = !!self && address === self;

  for (const rule of rules) {
    if (rule.me || rule.from.length) {
      const fromOk = (rule.me && isSelf) || (rule.from.length > 0 && senderMatches(address, rule.from));
      if (!fromOk) continue;
    }
    if (rule.subject.length && !rule.subject.some((p) => subj.includes(p))) continue;
    return { rule: rule.name, addLabels: rule.label ? [rule.label] : [], removeLabels: rule.keep ? [] : ['INBOX'], archive: !rule.keep };
  }
  return { rule: 'none', addLabels: [], removeLabels: [], archive: false };
}

function labelsUsed(rules) {
  return [...new Set(rules.map((r) => r.label).filter(Boolean))];
}

if (typeof module !== 'undefined') module.exports = { classify, labelsUsed, parseAddress, senderMatches };
