// Pipeline helpers shared by the Live and Backlog workflows. Embedded into n8n
// Code nodes by scripts/build-workflows.mjs. No require/import.

const DAY = 86400;
// Each backlog run reads the next 500 messages older than its cursor, so runs
// stay small (30-day windows of ~2,600 messages ran n8n out of memory) and
// empty years cost nothing.
const BACKLOG_PAGE = 500;
const MAX_BATCH = 1000; // Gmail batchModify limit

function groupChanges(results, nameToId) {
  const summary = { messages: 0, archived: 0, keptInInbox: 0, unmatched: 0, byLabel: {} };
  const groups = new Map();
  for (const r of results) {
    summary.messages++;
    if (r.archive) summary.archived++; else summary.keptInInbox++;
    if (r.rule === 'none') summary.unmatched++;
    for (const name of r.addLabels) summary.byLabel[name] = (summary.byLabel[name] || 0) + 1;
    if (!r.addLabels.length && !r.removeLabels.length) continue;

    const toId = (name) => {
      const id = nameToId[name];
      if (!id) throw new Error('Gmail label not found: ' + name);
      return id;
    };
    const add = r.addLabels.map(toId);
    const remove = r.removeLabels.map(toId);
    const key = JSON.stringify([add, remove]);
    if (!groups.has(key)) groups.set(key, { addLabelIds: add, removeLabelIds: remove, ids: [] });
    groups.get(key).ids.push(r.id);
  }

  const batches = [];
  for (const g of groups.values()) {
    for (let i = 0; i < g.ids.length; i += MAX_BATCH) {
      batches.push({ addLabelIds: g.addLabelIds, removeLabelIds: g.removeLabelIds, ids: g.ids.slice(i, i + MAX_BATCH) });
    }
  }
  return { groups: batches, summary };
}

function liveWindow(staticData, nowEpoch) {
  const since = (staticData && staticData.lastRunEpoch) || nowEpoch - 2 * DAY;
  return { q: 'in:inbox after:' + since, startEpoch: nowEpoch };
}

const emptyTotals = () => ({ messages: 0, archived: 0, keptInInbox: 0, unmatched: 0, byLabel: {} });

// settings: parseSheet(...).settings. Changing Backlog covers or Backlog run starts over.
function backlogStep(state, settings, nowEpoch) {
  const key = settings.backlogCovers + '|' + settings.backlogRun;
  const reset = !state || state.key !== key;
  const current = reset ? { key, cursor: nowEpoch + DAY, done: false, totals: emptyTotals() } : state;
  const q = current.done ? null
    : (settings.backlogCovers === 'inbox' ? 'in:inbox ' : '') + 'before:' + current.cursor + ' -in:sent -in:drafts -in:chats -in:spam -in:trash';
  return { q, key, reset, state: current };
}

// messages: this run's messages in Gmail's list order, each
// { id, date (internalDate in seconds), rule, archive, addLabels }.
// Gmail lists roughly, not strictly, newest first, so the next run re-reads the
// last 10% of the page instead of jumping past its oldest message; sorting a
// message twice is harmless, and `counted` keeps it out of the totals twice.
// A page shorter than BACKLOG_PAGE is the last one.
function backlogAdvance(state, messages) {
  const totals = { ...state.totals, byLabel: { ...state.totals.byLabel } };
  const already = new Set(state.counted || []);
  for (const m of messages || []) {
    if (already.has(m.id)) continue;
    totals.messages++;
    if (m.archive) totals.archived++; else totals.keptInInbox++;
    if (m.rule === 'none') totals.unmatched++;
    for (const l of m.addLabels || []) totals.byLabel[l] = (totals.byLabel[l] || 0) + 1;
  }
  const seen = (messages || []).map((m) => m.date).filter((d) => d > 0);
  if (seen.length < BACKLOG_PAGE) return { ...state, totals, counted: [], done: true };
  const tail = seen.slice(Math.floor(seen.length * 0.9));
  let cursor = Math.max(...tail) + 1;
  if (cursor >= state.cursor) cursor = Math.min(...seen) + 1;
  // The next run reads mail older than the cursor: these ids it will see again.
  const counted = messages.filter((m) => m.date > 0 && m.date < cursor).map((m) => m.id);
  return { ...state, totals, cursor, counted, done: cursor >= state.cursor };
}

if (typeof module !== 'undefined') module.exports = { groupChanges, liveWindow, backlogStep, backlogAdvance, BACKLOG_PAGE };
