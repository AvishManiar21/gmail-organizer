const test = require('node:test');
const assert = require('node:assert/strict');
const { groupChanges, liveWindow, backlogStep, backlogAdvance, BACKLOG_PAGE } = require('../src/pipeline.js');

const NAME_TO_ID = { INBOX: 'INBOX', Shopping: 'L11', 'Shopping/Orders': 'L10', 'Careers/Job Alerts': 'L3', Security: 'L8' };

test('messages with the same change are grouped into one batch', () => {
  const r = groupChanges([
    { id: 'a', rule: 'orders', addLabels: ['Shopping/Orders'], removeLabels: ['INBOX'], archive: true },
    { id: 'b', rule: 'orders', addLabels: ['Shopping/Orders'], removeLabels: ['INBOX'], archive: true },
    { id: 'c', rule: 'security', addLabels: ['Security'], removeLabels: [], archive: false },
  ], NAME_TO_ID);
  assert.equal(r.groups.length, 2);
  const orders = r.groups.find((g) => g.addLabelIds[0] === 'L10');
  assert.deepEqual(orders.ids, ['a', 'b']);
  assert.deepEqual(orders.removeLabelIds, ['INBOX']);
});

test('unmatched messages produce no change', () => {
  const r = groupChanges([{ id: 'a', rule: 'none', addLabels: [], removeLabels: [], archive: false }], NAME_TO_ID);
  assert.equal(r.groups.length, 0);
  assert.equal(r.summary.unmatched, 1);
});

test('summary counts messages per label, archived and kept', () => {
  const r = groupChanges([
    { id: 'a', rule: 'orders', addLabels: ['Shopping/Orders'], removeLabels: ['INBOX'], archive: true },
    { id: 'b', rule: 'security', addLabels: ['Security'], removeLabels: [], archive: false },
    { id: 'c', rule: 'none', addLabels: [], removeLabels: [], archive: false },
  ], NAME_TO_ID);
  assert.deepEqual(r.summary, { messages: 3, archived: 1, keptInInbox: 2, unmatched: 1, byLabel: { 'Shopping/Orders': 1, Security: 1 } });
});

test('batches never exceed 1000 ids', () => {
  const many = Array.from({ length: 2500 }, (_, i) => ({ id: 'm' + i, rule: 'orders', addLabels: ['Shopping/Orders'], removeLabels: ['INBOX'], archive: true }));
  const r = groupChanges(many, NAME_TO_ID);
  assert.deepEqual(r.groups.map((g) => g.ids.length), [1000, 1000, 500]);
});

test('a label missing in Gmail fails loudly instead of being skipped', () => {
  assert.throws(() => groupChanges([{ id: 'a', rule: 'x', addLabels: ['Nope'], removeLabels: [], archive: false }], NAME_TO_ID), /Nope/);
});


test('live window starts 2 days back on first run', () => {
  const w = liveWindow({}, 1_000_000);
  assert.equal(w.q, 'in:inbox after:' + (1_000_000 - 2 * 86400));
  assert.equal(w.startEpoch, 1_000_000);
});

test('live window resumes from the last successful run', () => {
  assert.equal(liveWindow({ lastRunEpoch: 900_000 }, 1_000_000).q, 'in:inbox after:900000');
});

const ALL = { backlogCovers: 'all', backlogRun: '1' };
const TAIL = ' -in:sent -in:drafts -in:chats -in:spam -in:trash';
const sum = (messages, archived = 0) => ({ messages, archived, keptInInbox: messages - archived, unmatched: 0, byLabel: { News: archived } });

test('backlog reads 500 messages per run', () => {
  assert.equal(BACKLOG_PAGE, 500);
});

test('first step starts from tomorrow', () => {
  const s = backlogStep(undefined, ALL, 1_000_000_000);
  assert.equal(s.q, 'before:' + (1_000_000_000 + 86400) + TAIL);
  assert.equal(s.reset, true);
  assert.equal(s.state.key, 'all|1');
});

test('inbox only adds in:inbox', () => {
  assert.match(backlogStep(undefined, { backlogCovers: 'inbox', backlogRun: '1' }, 0).q, /^in:inbox before:/);
});

test('changing Backlog run or Backlog covers starts over', () => {
  const state = { key: 'all|1', cursor: 5000, done: true, totals: sum(10) };
  assert.equal(backlogStep(state, ALL, 1_000_000).reset, false);
  for (const settings of [{ backlogCovers: 'all', backlogRun: '2' }, { backlogCovers: 'inbox', backlogRun: '1' }]) {
    const s = backlogStep(state, settings, 1_000_000);
    assert.equal(s.reset, true);
    assert.equal(s.state.cursor, 1_000_000 + 86400);
    assert.equal(s.state.done, false);
    assert.equal(s.state.totals.messages, 0);
  }
});

// Dates (seconds) in Gmail's list order: newest first, but not strictly.
const page = (n, start, step = 10) => Array.from({ length: n }, (_, k) => start - k * step);

test('advance re-reads the last 10% of a full page, since Gmail order is only roughly by date', () => {
  const { state } = backlogStep(undefined, ALL, 1_000_000);
  const dates = page(500, 900_000);
  dates[497] = dates[440]; // an out-of-order message near the end of the page
  const a = backlogAdvance(state, dates, sum(500, 200));
  assert.equal(a.cursor, Math.max(...dates.slice(450)) + 1);
  assert.ok(a.cursor > Math.min(...dates) + 1, 'overlaps the page instead of jumping to its oldest message');
  assert.equal(a.done, false);
  assert.equal(a.totals.messages, 500);
  assert.equal(backlogStep(a, ALL, 1_000_000).q, 'before:' + a.cursor + TAIL);
});

test('a page shorter than 500 is the last one', () => {
  const { state } = backlogStep(undefined, ALL, 1_000_000);
  assert.equal(backlogAdvance(state, page(120, 900_000), sum(120)).done, true);
});

test('an empty batch marks done; done state queries nothing new', () => {
  const { state } = backlogStep(undefined, ALL, 1_000_000);
  const done = backlogAdvance(state, [], sum(0));
  assert.equal(done.done, true);
  assert.equal(backlogStep(done, ALL, 1_000_000).q, null);
});

test('when the overlap would not move the cursor, it falls back to the oldest message, then stops', () => {
  const state = { key: 'all|1', cursor: 900_001, done: false, totals: sum(0) };
  const tailAtCursor = page(500, 900_000, 1).map((d, k) => (k >= 450 ? 900_000 : d));
  const a = backlogAdvance(state, tailAtCursor, sum(500));
  assert.equal(a.cursor, Math.min(...tailAtCursor) + 1);
  assert.equal(a.done, false);
  assert.equal(backlogAdvance({ ...state, cursor: 900_001 }, Array(500).fill(900_000), sum(500)).done, true);
});

test('totals add up across runs', () => {
  const { state } = backlogStep(undefined, ALL, 1_000_000);
  const a = backlogAdvance(state, page(500, 900_000), sum(500, 200));
  const b = backlogAdvance(a, page(100, a.cursor - 1), sum(100, 50));
  assert.equal(b.totals.messages, 600);
  assert.equal(b.totals.archived, 250);
  assert.equal(b.totals.byLabel.News, 250);
});
