const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { classify, labelsUsed, parseAddress } = require('../src/rules.js');
const { parseSheet } = require('../src/sheet.js');

const ME = 'me@example.com';
const HEAD = ['Name', 'From', 'Subject has', 'Label', 'Keep in inbox', 'On'];
const rows = (...r) => parseSheet({ Rules: [HEAD, ...r] }).rules;

// Template rows, read with a tiny quoted-CSV reader.
function readCsv(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)) {
    const cells = []; let cell = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true; else if (c === ',') { cells.push(cell); cell = ''; } else cell += c;
    }
    cells.push(cell); out.push(cells);
  }
  return out;
}
const TEMPLATE = parseSheet({ Rules: readCsv(path.join(__dirname, '..', 'template', 'rules.csv')) }).rules;
const run = (from, subject, rules = TEMPLATE) => classify({ from, subject }, rules, ME);

function expectFiled(r, label, archive) {
  assert.deepEqual(r.addLabels, label ? [label] : []);
  assert.equal(r.archive, archive);
  assert.deepEqual(r.removeLabels, archive ? ['INBOX'] : []);
}

test('security code stays in inbox under Security', () => {
  expectFiled(run('no-reply@shop.example', 'Your verification code is 123456'), 'Security', false);
});

test('refunded order stays in inbox (subject words match inside longer words)', () => {
  expectFiled(run('help@store.example', 'Your order was Refunded'), 'Shopping/Refunds', false);
});

test('payment declined from any sender stays in inbox', () => {
  expectFiled(run('billing@anything.example', 'Payment declined: update your card'), 'Money', false);
});

test('github notification is archived to Dev/GitHub', () => {
  expectFiled(run('"GitHub" <Notifications@GitHub.com>', 'Re: [repo] fix the build (#12)'), 'Dev/GitHub', true);
});

test('subdomain matches domain; look-alike domain does not', () => {
  expectFiled(run('ship-confirm@email.amazon.com', 'Shipped: your package'), 'Shopping/Orders', true);
  expectFiled(run('deals@notamazon.com', 'Shipped: your package'), '', false);
});

test('full address matches only that address', () => {
  const r = rows(['Bot', 'bot@site.example', '', 'Bots', 'no', '']);
  expectFiled(run('bot@site.example', 'hi', r), 'Bots', true);
  expectFiled(run('person@site.example', 'hi', r), '', false);
});

test('"me" rows match only mail from My email', () => {
  const r = rows(['Notes to self', 'me', 'note', 'Notes', 'no', '']);
  expectFiled(run('Me <ME@example.com>', 'note: buy milk', r), 'Notes', true);
  expectFiled(run('friend@example.org', 'note: buy milk', r), '', false);
  expectFiled(classify({ from: 'me@example.com', subject: 'note' }, r, ''), '', false);
});

test('a row with "me" and other senders matches either', () => {
  const r = rows(['Mine', 'me, work.example', '', 'Mine', 'no', '']);
  expectFiled(run('me@example.com', 'x', r), 'Mine', true);
  expectFiled(run('a@work.example', 'x', r), 'Mine', true);
});

test('first matching row wins', () => {
  const r = rows(['First', 'shop.example', '', 'One', 'yes', ''], ['Second', 'shop.example', '', 'Two', 'no', '']);
  const got = run('a@shop.example', 'x', r);
  expectFiled(got, 'One', false);
  assert.equal(got.rule, 'First');
});

test('From and Subject has together both have to match', () => {
  const r = rows(['Receipts', 'food.example', 'order, receipt', 'Receipts', 'no', '']);
  expectFiled(run('a@food.example', 'Your receipt', r), 'Receipts', true);
  expectFiled(run('a@food.example', '50% off today', r), '', false);
});

test('unmatched mail is untouched', () => {
  assert.deepEqual(run('friend@example.org', 'dinner on friday?'), { rule: 'none', addLabels: [], removeLabels: [], archive: false });
});

test('a row with only Subject has matches any sender', () => {
  expectFiled(run('x@y.example', 'URGENT: past due notice'), 'Money', false);
});

test('a row with no Label keeps or archives without labelling', () => {
  const r = rows(['Drop', 'noise.example', '', '', 'no', '']);
  expectFiled(run('a@noise.example', 'x', r), '', true);
});

test('labelsUsed lists each label once, ignoring rows without one', () => {
  assert.deepEqual(labelsUsed(rows(['a', 'a.example', '', 'X/Y', 'no', ''], ['b', 'b.example', '', 'X/Y', 'no', ''], ['c', 'c.example', '', '', 'no', ''])), ['X/Y']);
});

test('review: common payment and account problems stay in the inbox even from a store that is otherwise archived', () => {
  for (const subject of ['Action needed: update your payment information', 'Your card was declined', "We couldn't process your payment",
    'Unable to process your order payment', 'Your password has been changed', 'There was a problem with your payment method']) {
    const r = run('auto-confirm@amazon.com', subject);
    assert.equal(r.archive, false, subject);
  }
});

test('the real address is the last <...> in From, so a display name cannot pose as a known sender', () => {
  assert.equal(parseAddress('"Amazon <ship@amazon.com>" <crook@bad.example>'), 'crook@bad.example');
  assert.equal(parseAddress('Amazon <ship@amazon.com>'), 'ship@amazon.com');
  const r = classify({ from: '"x <ship@amazon.com>" <crook@bad.example>', subject: 'hi' }, rows(['Orders', 'amazon.com', '', 'Shopping/Orders', 'no', '']), ME);
  assert.equal(r.rule, 'none');
});
