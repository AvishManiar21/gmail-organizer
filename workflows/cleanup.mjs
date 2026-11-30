// Cleanup: moves old mail named on the sheet's Cleanup tab to Trash.
// Runs only when the user clicks "Execute workflow" in the n8n editor: no web
// link (a link preview or prefetch could trigger it) and no schedule.
// Settings → Cleanup dry run = yes (the default) only reports counts.

import { GMAIL, RETRY, WHY, SHEET_TABS_JS, http, code, ifTrue, sheetChain, labelsNode, link, branch, HEAD_CONNECTIONS } from './common.mjs';

export function cleanup() {
  const nodes = [
    { id: 'run-cleanup', name: 'Run cleanup', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 100], parameters: {} },
    ...sheetChain(220),
    labelsNode('labels', 'Labels', [880, 100]),
    code('queries', 'Queries', [1100, 100], `/*SHEET_JS*/
/*LABELS_JS*/
/*CLEANUP_JS*/
const existing = ($('Labels').first().json.labels || []).map((l) => l.name);
const parsed = alignLabels(parseSheet(${SHEET_TABS_JS}), existing);
const dry = parsed.settings.cleanupDryRun;
const rows = cleanupQueries(parsed, existing);
const labelWarnings = labelProblems(parsed, existing);
if (!rows.length) return [{ json: { none: true, dryRun: dry, labelWarnings } }];
return rows.flatMap((r) => r.parts.map((q, part) => ({ json: { none: false, row: r.row, part, q, dryRun: dry, labelWarnings } })));`),
    ifTrue('any-rows', 'Any rows on?', [1320, 100], '={{ !$json.none }}'),
    {
      id: 'loop', name: 'Loop over parts', type: 'n8n-nodes-base.splitInBatches', typeVersion: 3, position: [1540, 0],
      parameters: { batchSize: 1, options: {} },
    },
    http('list', 'List messages', [1760, -100], {
      method: 'GET', url: GMAIL + '/messages', sendQuery: true,
      queryParameters: { parameters: [{ name: 'q', value: '={{ $json.q }}' }, { name: 'maxResults', value: '500' }] },
      options: {
        pagination: {
          pagination: {
            paginationMode: 'updateAParameterInEachRequest',
            parameters: { parameters: [{ type: 'qs', name: 'pageToken', value: '={{ $response.body.nextPageToken }}' }] },
            paginationCompleteWhen: 'other', completeExpression: '={{ !$response.body.nextPageToken }}',
            limitPagesFetched: true, maxRequests: 100, requestInterval: 200,
          },
        },
      },
    }, RETRY),
    code('collect', 'Collect', [1980, -100], `const cur = $('Loop over parts').first().json;
const ids = $input.all().flatMap((i) => (i.json.messages || []).map((m) => m.id));
return [{ json: { row: cur.row, part: cur.part, dryRun: cur.dryRun, ids } }];`, 'Why Code: gathers every page for one search part into one item tagged with its row.'),
    code('chunk', 'Chunk', [1760, 200], `/*CLEANUP_JS*/
const parts = $input.all().map((i) => i.json);
const byRow = new Map();
for (const p of parts) {
  if (!byRow.has(p.row)) byRow.set(p.row, []);
  byRow.get(p.row).push(p.ids);
}
const rows = [...byRow].map(([row, lists]) => ({ row, ids: idsToTrash(lists) }));
const chunks = chunkIds(rows.flatMap((r) => r.ids));
const found = chunks.reduce((n, c) => n + c.length, 0);
const report = rows.map((r) => ({ row: r.row, found: r.ids.length }));
const dryRun = parts.some((p) => p.dryRun);
if (dryRun || !chunks.length) return [{ json: { trash: false, dryRun, found, rows: report } }];
return chunks.map((ids) => ({ json: { trash: true, dryRun: false, found, rows: report, ids } }));`, WHY),
    ifTrue('anything', 'Anything to trash?', [1980, 200], '={{ $json.trash }}'),
    http('trash', 'Move to Trash', [2200, 100], {
      method: 'POST', url: GMAIL + '/messages/batchModify', sendBody: true, specifyBody: 'json',
      jsonBody: "={{ JSON.stringify({ ids: $json.ids, addLabelIds: ['TRASH'] }) }}",
      options: { batching: { batch: { batchSize: 1, batchInterval: 1000 } } },
    }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 }),
    code('report', 'Report', [2420, 200], `let c = null;
try { c = $('Chunk').first().json; } catch (e) {}
const q = $('Queries').first().json;
const sheetProblems = [...$('Check sheet').first().json.problems, ...(q.labelWarnings || [])];
if (!c) return [{ json: { dryRun: q.dryRun, found: 0, trashed: 0, rows: [], note: 'No Cleanup rows are switched on.', sheetProblems } }];
return [{ json: { dryRun: c.dryRun, found: c.found, trashed: c.trash ? c.found : 0, rows: c.rows, sheetProblems } }];`, 'Why Code: one summary whichever branch ran.'),
  ];
  const connections = {
    'Run cleanup': link('Your sheet link'),
    ...HEAD_CONNECTIONS,
    Labels: link('Queries'),
    Queries: link('Any rows on?'),
    'Any rows on?': branch('Loop over parts', 'Report'),
    // splitInBatches v3: output 0 = done (all collected items), output 1 = next part.
    'Loop over parts': { main: [[{ node: 'Chunk', type: 'main', index: 0 }], [{ node: 'List messages', type: 'main', index: 0 }]] },
    'List messages': link('Collect'),
    Collect: link('Loop over parts'),
    Chunk: link('Anything to trash?'),
    'Anything to trash?': branch('Move to Trash', 'Report'),
    'Move to Trash': link('Report'),
  };
  return { name: 'Gmail Organizer — Cleanup', nodes, connections, settings: { executionOrder: 'v1' } };
}
