// Reads the user's Google Sheet (values from the Sheets API, one array of rows
// per tab, first row = headers) into rules, cleanup rows, protections and
// settings. Embedded into n8n Code nodes by scripts/build-workflows.mjs.
// No require/import: this file must run as-is inside an n8n Code node.

const TABS = ['Rules', 'Cleanup', 'Never trash', 'Settings'];
const GMAIL_TABS = ['promotions', 'social', 'updates', 'forums'];
// Gmail's own labels: a rule must never add these (Trash would bypass every Cleanup protection).
const SYSTEM_LABELS = /^(inbox|spam|trash|sent|drafts?|starred|important|unread|chats?|category_\w+)$/i;

const clean = (v) => String(v == null ? '' : v).trim();
const key = (v) => clean(v).toLowerCase().replace(/\s+/g, ' ');

// yes/no cell → true/false; blank → fallback; anything else → null.
function yesNo(v, fallback) {
  const s = key(v);
  if (!s) return fallback;
  if (['yes', 'y', 'true', 'on'].includes(s)) return true;
  if (['no', 'n', 'false', 'off'].includes(s)) return false;
  return null;
}

const list = (v) => clean(v).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

// Rows as objects keyed by lower-cased header; keeps the sheet row number.
function table(rows) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const head = (rows[0] || []).map(key);
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i] || [];
    if (!cells.some((c) => clean(c))) continue;
    const obj = { row: i + 1 };
    head.forEach((h, j) => { if (h) obj[h] = cells[j]; });
    out.push(obj);
  }
  return out;
}

function olderThan(v) {
  const m = key(v).match(/^(\d+)\s*(d|day|days|m|month|months|y|year|years)$/);
  return m ? m[1] + m[2][0] : null;
}

function parseSheet(tabs) {
  tabs = tabs || {};
  const problems = [];

  const rules = [];
  for (const r of table(tabs.Rules)) {
    const where = `Rules row ${r.row}`;
    // '@amazon.com' means the domain amazon.com.
    const from = list(r.from).map((f) => f.replace(/^@+/, '')).filter(Boolean);
    const me = from.includes('me');
    let keep = yesNo(r['keep in inbox'], true);
    const on = yesNo(r.on, true);
    if (on === null) { problems.push(`${where}: On must be yes or no`); continue; }
    if (!on) continue;
    // Unclear: keep the mail in the inbox (and protected from Cleanup) rather than archive it.
    if (keep === null) { problems.push(`${where}: Keep in inbox must be yes or no; keeping this mail in the inbox until it is fixed`); keep = true; }
    const subject = list(r['subject has']);
    if (!from.length && !subject.length) { problems.push(`${where}: fill in From or Subject has`); continue; }
    if (SYSTEM_LABELS.test(clean(r.label))) { problems.push(`${where}: "${clean(r.label)}" is one of Gmail's own labels; pick another name`); continue; }
    rules.push({ row: r.row, name: clean(r.name) || `Row ${r.row}`, from: from.filter((f) => f !== 'me'), me, subject, label: clean(r.label), keep });
  }

  const cleanup = [];
  for (const r of table(tabs.Cleanup)) {
    const where = `Cleanup row ${r.row}`;
    // Blank means off here: only rows the user switched on may trash mail.
    const on = yesNo(r.on, false);
    if (on === null) { problems.push(`${where}: On must be yes or no`); continue; }
    if (!on) continue;
    const name = clean(r.label);
    const age = olderThan(r['older than']);
    if (!name) { problems.push(`${where}: fill in Label`); continue; }
    if (!age) { problems.push(`${where}: Older than must look like 3 months, 1 year or 10 days`); continue; }
    const target = GMAIL_TABS.includes(name.toLowerCase()) ? { tab: name.toLowerCase() } : { label: name };
    cleanup.push({ row: r.row, target, olderThan: age });
  }

  const protect = table(tabs['Never trash']).map((r) => clean(r['label or sender'])).filter(Boolean);

  const values = {};
  for (const r of table(tabs.Settings)) values[key(r.setting)] = clean(r.value);
  const dry = yesNo(values['cleanup dry run'], true);
  const settings = {
    myEmail: (values['my email'] || '').toLowerCase(),
    cleanupDryRun: dry !== false,
    backlogCovers: /inbox/i.test(values['backlog covers'] || '') ? 'inbox' : 'all',
    backlogRun: values['backlog run'] || '',
  };

  if (!settings.myEmail) {
    for (const r of rules) if (r.me) problems.push(`Rules row ${r.row}: "me" needs your address next to My email on the Settings tab`);
  }

  return { rules, cleanup, protect, settings, problems };
}

function sheetIdFromLink(link) {
  const m = clean(link).match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/) || clean(link).match(/\/d\/([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('Paste the full link of your Google Sheet (it looks like https://docs.google.com/spreadsheets/d/...) into the "Your sheet link" node.');
  return m[1];
}

// Turns the Sheets API values:batchGet reply (n8n full response) into tabs, or
// stops the run with a message the user can act on.
function tabsFromResponse(res) {
  const status = Number(res && res.statusCode);
  const detail = (res && res.body && res.body.error && res.body.error.message) || '';
  if (status === 404) throw new Error('Could not find that sheet. Check the link in the "Your sheet link" node.');
  if (status === 401 || status === 403) throw new Error('n8n has no permission to read the sheet. Sign in again on the Google credential with the Sheets permission, and use a sheet that Google account can open. (' + detail + ')');
  if (status === 400) throw new Error('The sheet needs four tabs named exactly Rules, Cleanup, Never trash and Settings. (' + detail + ')');
  if (status !== 200) throw new Error('Google Sheets answered ' + status + ': ' + detail);
  const ranges = (res.body && res.body.valueRanges) || [];
  return Object.fromEntries(TABS.map((t, i) => [t, (ranges[i] && ranges[i].values) || []]));
}

if (typeof module !== 'undefined') module.exports = { parseSheet, sheetIdFromLink, tabsFromResponse, TABS };
