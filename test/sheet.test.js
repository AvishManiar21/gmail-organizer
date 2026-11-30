const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseSheet, sheetIdFromLink, TABS } = require('../src/sheet.js');

const RULES_HEAD = ['Name', 'From', 'Subject has', 'Label', 'Keep in inbox', 'On'];
const rulesTab = (...rows) => ({ Rules: [RULES_HEAD, ...rows] });

// Minimal CSV reader for the template files: quoted fields, "" escapes.
function readCsv(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const templateTabs = () => {
  const dir = path.join(__dirname, '..', 'template');
  const files = { Rules: 'rules.csv', Cleanup: 'cleanup.csv', 'Never trash': 'never-trash.csv', Settings: 'settings.csv' };
  return Object.fromEntries(Object.entries(files).map(([tab, f]) => [tab, readCsv(path.join(dir, f))]));
};

test('the four tabs are named as the guide says', () => {
  assert.deepEqual(TABS, ['Rules', 'Cleanup', 'Never trash', 'Settings']);
});

test('columns are found by header name in any order', () => {
  const a = parseSheet(rulesTab(['Orders', 'amazon.com', '', 'Shopping/Orders', 'no', 'yes']));
  const b = parseSheet({ Rules: [['On', 'Label', 'keep in inbox', 'from', 'NAME', 'Subject has'], ['yes', 'Shopping/Orders', 'no', 'amazon.com', 'Orders', '']] });
  assert.deepEqual(b.rules, a.rules);
  assert.deepEqual(a.rules[0], { row: 2, name: 'Orders', from: ['amazon.com'], me: false, subject: [], label: 'Shopping/Orders', keep: false });
});

test('yes/no accepts Yes, YES, y, true and no, n, false; blank On means on', () => {
  const r = parseSheet(rulesTab(
    ['a', 'a.com', '', '', 'Yes', ''], ['b', 'b.com', '', '', 'YES', 'y'], ['c', 'c.com', '', '', 'true', 'TRUE'],
    ['d', 'd.com', '', '', 'no', 'yes'], ['e', 'e.com', '', '', 'n', 'Yes'], ['f', 'f.com', '', '', 'FALSE', ''],
    ['g', 'g.com', '', '', 'no', 'No'],
  ));
  assert.deepEqual(r.rules.map((x) => [x.name, x.keep]), [['a', true], ['b', true], ['c', true], ['d', false], ['e', false], ['f', false]]);
  assert.deepEqual(r.problems, []);
});

test('rows with neither From nor Subject has are skipped and reported', () => {
  const r = parseSheet(rulesTab(['ok', 'a.com', '', '', 'no', ''], ['empty', ' ', '', 'X', 'no', '']));
  assert.equal(r.rules.length, 1);
  assert.match(r.problems[0], /Rules row 3/);
});

test('a bad Keep in inbox value keeps the mail in the inbox (the safe choice) and reports it', () => {
  const r = parseSheet(rulesTab(['x', 'a.com', '', 'Work', 'maybe', '']));
  assert.equal(r.rules.length, 1);
  assert.equal(r.rules[0].keep, true);
  assert.match(r.problems[0], /Rules row 2: Keep in inbox must be yes or no; keeping this mail in the inbox until it is fixed/);
});

test('a From entry written as @domain counts as the domain', () => {
  const r = parseSheet(rulesTab(['x', '@Amazon.com, @ups.com', '', '', 'no', '']));
  assert.deepEqual(r.rules[0].from, ['amazon.com', 'ups.com']);
});

test('a me rule with My email empty is reported', () => {
  const r = parseSheet({ ...rulesTab(['Mine', 'me', '', 'Notes', 'no', '']), Settings: [['Setting', 'Value'], ['My email', '']] });
  assert.match(r.problems.join(' | '), /Rules row 2: "me" needs your address next to My email on the Settings tab/);
  const ok = parseSheet({ ...rulesTab(['Mine', 'me', '', 'Notes', 'no', '']), Settings: [['Setting', 'Value'], ['My email', 'me@example.com']] });
  assert.deepEqual(ok.problems, []);
});

test('from and subject split on commas, trim, lower-case and drop empties', () => {
  const r = parseSheet(rulesTab(['x', 'Amazon.com, ,UPS.com,', ' Your Order ,Shipped,', '', 'no', '']));
  assert.deepEqual(r.rules[0].from, ['amazon.com', 'ups.com']);
  assert.deepEqual(r.rules[0].subject, ['your order', 'shipped']);
});

test('"me" in From sets me and is removed from the list', () => {
  const r = parseSheet(rulesTab(['notes', 'Me', 'project', 'Dev/System', 'no', '']));
  assert.equal(r.rules[0].me, true);
  assert.deepEqual(r.rules[0].from, []);
});

test('blank rows are ignored without a problem', () => {
  const r = parseSheet(rulesTab([], ['', '', '', '', '', ''], ['x', 'a.com', '', '', 'no', '']));
  assert.equal(r.rules.length, 1);
  assert.equal(r.rules[0].row, 4);
  assert.deepEqual(r.problems, []);
});

test('older than accepts "3 months", "1 year", "10 days", "6m"', () => {
  const r = parseSheet({ Cleanup: [['Label', 'Older than', 'On'],
    ['A', '3 months', 'yes'], ['B', '1 year', 'yes'], ['C', '10 days', 'yes'], ['D', '6m', 'yes'], ['E', '2 Years', 'yes'], ['F', 'soon', 'yes']] });
  assert.deepEqual(r.cleanup.map((c) => c.olderThan), ['3m', '1y', '10d', '6m', '2y']);
  assert.match(r.problems[0], /Cleanup row 7/);
});

test('cleanup target: Promotions/Social/Updates/Forums are Gmail tabs, anything else is a label', () => {
  const r = parseSheet({ Cleanup: [['Label', 'Older than', 'On'], ['Promotions', '1 year', 'yes'], ['social', '1 year', 'yes'], ['Shopping/Deals', '6 months', 'yes']] });
  assert.deepEqual(r.cleanup.map((c) => c.target), [{ tab: 'promotions' }, { tab: 'social' }, { label: 'Shopping/Deals' }]);
});

test('cleanup rows with On = no are left out', () => {
  const r = parseSheet({ Cleanup: [['Label', 'Older than', 'On'], ['A', '3 months', 'no'], ['B', '3 months', 'yes']] });
  assert.deepEqual(r.cleanup.map((c) => c.target.label), ['B']);
});

test('never trash lists labels and senders', () => {
  const r = parseSheet({ 'Never trash': [['Label or sender'], ['Finance'], [' bank.com '], ['']] });
  assert.deepEqual(r.protect, ['Finance', 'bank.com']);
});

test('settings default to dry run yes, backlog all, empty run when the tab is missing', () => {
  assert.deepEqual(parseSheet({}).settings, { myEmail: '', cleanupDryRun: true, backlogCovers: 'all', backlogRun: '' });
});

test('settings are read by name', () => {
  const s = parseSheet({ Settings: [['Setting', 'Value'], ['My email', ' Me@Example.com '], ['Cleanup dry run', 'no'], ['Backlog covers', 'Inbox only'], ['Backlog run', '2']] }).settings;
  assert.deepEqual(s, { myEmail: 'me@example.com', cleanupDryRun: false, backlogCovers: 'inbox', backlogRun: '2' });
});

test('sheetIdFromLink extracts the id and rejects a bare word', () => {
  assert.equal(sheetIdFromLink('https://docs.google.com/spreadsheets/d/1AbC-d_9xyz/edit#gid=0'), '1AbC-d_9xyz');
  assert.throws(() => sheetIdFromLink('PASTE YOUR GOOGLE SHEET LINK HERE'), /Paste the full link of your Google Sheet/);
});

test('the template CSVs parse with no problems and every cleanup row is off', () => {
  const tabs = templateTabs();
  const r = parseSheet(tabs);
  assert.deepEqual(r.problems, []);
  assert.ok(r.rules.length >= 8);
  assert.equal(r.cleanup.length, 0);
  assert.ok(tabs.Cleanup.length > 1, 'template ships example cleanup rows');
  assert.equal(r.settings.cleanupDryRun, true);
});

test('template safe defaults come first and stay in the inbox', () => {
  const r = parseSheet(templateTabs());
  assert.deepEqual(r.rules.slice(0, 3).map((x) => [x.label, x.keep]), [['Security', true], ['Shopping/Refunds', true], ['Money', true]]);
});

test('tabsFromResponse maps batchGet value ranges onto the four tabs in order', () => {
  const { tabsFromResponse } = require('../src/sheet.js');
  const body = { valueRanges: [
    { range: 'Rules!A1:Z1000', values: [['Name']] }, { range: 'Cleanup!A1:Z1000' },
    { range: "'Never trash'!A1:Z1000", values: [['Label or sender']] }, { range: 'Settings!A1:Z1000', values: [['Setting', 'Value']] },
  ] };
  assert.deepEqual(tabsFromResponse({ statusCode: 200, body }), { Rules: [['Name']], Cleanup: [], 'Never trash': [['Label or sender']], Settings: [['Setting', 'Value']] });
});

test('tabsFromResponse explains a wrong link, a missing permission and a missing tab', () => {
  const { tabsFromResponse } = require('../src/sheet.js');
  assert.throws(() => tabsFromResponse({ statusCode: 404, body: {} }), /could not find that sheet/i);
  assert.throws(() => tabsFromResponse({ statusCode: 403, body: { error: { message: 'insufficient authentication scopes' } } }), /permission/i);
  assert.throws(() => tabsFromResponse({ statusCode: 400, body: { error: { message: 'Unable to parse range: Settings' } } }), /Rules, Cleanup, Never trash and Settings/);
});

test('review: a Cleanup row with a blank On stays off (only On = yes trashes)', () => {
  const r = parseSheet({ Cleanup: [['Label', 'Older than', 'On'], ['Careers/Old', '1 year', ''], ['Deals', '6 months', 'yes']] });
  assert.deepEqual(r.cleanup.map((c) => c.target.label), ['Deals']);
});

test('review: a rule label that is a Gmail system label is refused, not applied', () => {
  for (const bad of ['Trash', 'SPAM', 'inbox', 'Sent', 'Drafts', 'draft', 'Starred', 'Important', 'Unread', 'Chats', 'CATEGORY_PROMOTIONS']) {
    const r = parseSheet(rulesTab(['x', 'a.com', '', bad, 'no', '']));
    assert.equal(r.rules.length, 0, bad);
    assert.match(r.problems[0], /Rules row 2: .*Gmail's own/, bad);
  }
  assert.equal(parseSheet(rulesTab(['x', 'a.com', '', 'Trash Talk', 'no', ''])).rules.length, 1);
});

test('review: template Money problems row has a label so Cleanup protects what it keeps', () => {
  const money = parseSheet(templateTabs()).rules.find((x) => /money/i.test(x.name));
  assert.equal(money.label, 'Money');
  assert.equal(money.keep, true);
});
