const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanupQueries, protections, idsToTrash, chunkIds, gmailLabel, labelProblems } = require('../src/cleanup.js');
const { parseSheet } = require('../src/sheet.js');

const RULES_HEAD = ['Name', 'From', 'Subject has', 'Label', 'Keep in inbox', 'On'];
const sheet = ({ rules = [], cleanup = [], never = [] } = {}) => parseSheet({
  Rules: [RULES_HEAD, ...rules],
  Cleanup: [['Label', 'Older than', 'On'], ...cleanup],
  'Never trash': [['Label or sender'], ...never],
});
const BUILT_IN = ['-is:starred', '-in:sent', '-in:drafts',
  '-{subject:receipt subject:invoice subject:"order confirmation" subject:"thank you for your order" subject:"your order" subject:"order #"}'];

test('label names become Gmail search form', () => {
  assert.equal(gmailLabel('Shopping/Food Deals'), 'shopping-food-deals');
});

test('each enabled row becomes label:<gmail-form> older_than:<x> plus protections', () => {
  const q = cleanupQueries(sheet({ cleanup: [['Shopping/Food Deals', '6 months', 'yes']] }), []);
  assert.equal(q.length, 1);
  assert.equal(q[0].row, 2);
  assert.equal(q[0].parts.length, 1);
  assert.ok(q[0].parts[0].startsWith('label:shopping-food-deals older_than:6m '));
});

test('Gmail tab rows use category:promotions', () => {
  const q = cleanupQueries(sheet({ cleanup: [['Promotions', '1 year', 'yes']] }), []);
  assert.ok(q[0].parts[0].startsWith('category:promotions older_than:1y '));
});

test('built-in protections are always present', () => {
  const q = cleanupQueries(sheet({ cleanup: [['Promotions', '1 year', 'yes']] }), []);
  for (const p of BUILT_IN) assert.ok(q[0].parts[0].includes(p), p);
});

test('keep-in-inbox rows protect their label, the labels nested under it, their senders and their subject phrases', () => {
  const parsed = sheet({ rules: [
    ['Money', 'bank.example', 'payment failed', 'Finance', 'yes', ''],
    ['Mine', 'me', '', '', 'yes', ''],
    ['Deals', 'shop.example', '', 'Shopping/Deals', 'no', ''],
  ] });
  const p = protections(parsed, ['Finance', 'Finance/Banking', 'Finance/Banking/Card', 'Financial News', 'Shopping/Deals']);
  for (const want of ['-label:finance', '-label:finance-banking', '-label:finance-banking-card', '-from:bank.example', '-subject:"payment failed"', '-from:me']) {
    assert.ok(p.includes(want), want);
  }
  assert.ok(!p.includes('-label:financial-news'), 'a label that only starts with the same letters is not nested');
  assert.ok(!p.includes('-label:shopping-deals'), 'archive rows are not protected');
  assert.ok(!p.includes('-from:shop.example'));
});

test('Never trash entries become -label: or -from: depending on whether they look like a sender', () => {
  const p = protections(sheet({ never: [['Receipts'], ['bank.example'], ['boss@work.example']] }), ['Receipts', 'Receipts/2024']);
  for (const want of ['-label:receipts', '-label:receipts-2024', '-from:bank.example', '-from:boss@work.example']) assert.ok(p.includes(want), want);
});

test('protections are de-duplicated', () => {
  const p = protections(sheet({ rules: [['A', 'bank.example', '', 'Finance', 'yes', ''], ['B', 'bank.example', '', 'Finance', 'yes', '']], never: [['Finance']] }), ['Finance']);
  assert.equal(p.filter((x) => x === '-label:finance').length, 1);
  assert.equal(p.filter((x) => x === '-from:bank.example').length, 1);
});

test('a query longer than 1500 characters is split into parts that together carry every protection once', () => {
  const senders = Array.from({ length: 120 }, (_, i) => `sender${i}.example`).join(', ');
  const parsed = sheet({ rules: [['Many', senders, '', '', 'yes', '']], cleanup: [['Promotions', '1 year', 'yes']] });
  const all = protections(parsed, []);
  const [{ parts }] = cleanupQueries(parsed, []);
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.ok(part.length <= 1500, `part is ${part.length} chars`);
    assert.ok(part.startsWith('category:promotions older_than:1y '));
  }
  const carried = parts.flatMap((p) => p.split(' ').slice(2).join(' ').match(/-\{[^}]*\}|\S+/g));
  assert.deepEqual([...carried].sort(), [...all].sort());
});

test('ids to trash are those found by every part of a row', () => {
  assert.deepEqual(idsToTrash([['a', 'b', 'c'], ['b', 'c', 'd'], ['c', 'b']]), ['b', 'c']);
  assert.deepEqual(idsToTrash([['a', 'a']]), ['a']);
  assert.deepEqual(idsToTrash([]), []);
});

test('no enabled rows returns []', () => {
  assert.deepEqual(cleanupQueries(sheet({ cleanup: [['Promotions', '1 year', 'no']] }), []), []);
});

test('ids are de-duplicated and split into batchModify-sized chunks', () => {
  const ids = Array.from({ length: 2500 }, (_, i) => 'm' + i).concat(['m0', 'm1']);
  assert.deepEqual(chunkIds(ids).map((c) => c.length), [1000, 1000, 500]);
});

test('review: label names with Gmail search characters become safe search terms', () => {
  assert.equal(gmailLabel('Work (old)'), 'work-old');
  assert.equal(gmailLabel('Bills & "Receipts"'), 'bills-receipts');
  assert.equal(gmailLabel('Café/Menüs'), 'café-menüs');
});

test('a rule with an unclear Keep in inbox value still protects its mail from Cleanup', () => {
  const p = protections(sheet({ rules: [['Work', 'work.example', '', 'Work', 'maybe', '']] }), ['Work']);
  assert.ok(p.includes('-label:work'));
  assert.ok(p.includes('-from:work.example'));
});

test('labels on the Cleanup and Never trash tabs that Gmail does not have are reported', () => {
  const parsed = sheet({
    cleanup: [['Careers/Job alerts', '3 months', 'yes'], ['Old stuff', '1 year', 'yes'], ['Promotions', '1 year', 'yes']],
    never: [['Family'], ['Taxes'], ['bank.example']],
  });
  assert.deepEqual(labelProblems(parsed, ['Careers/Job Alerts', 'Family']), [
    'Cleanup row 3: Gmail has no label "Old stuff", so this row finds nothing',
    'Never trash: Gmail has no label "Taxes", so it protects nothing',
  ]);
});
