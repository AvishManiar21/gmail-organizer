// Builds the "Daily sort" and "Sort old mail" workflows. Both share one chain:
// sheet → labels (create missing) → window → list → get → classify → group →
// apply → commit (save progress only after every Gmail change succeeded).

import { GMAIL, RETRY, WHY, READ_QUERY, SHEET_TABS_JS, http, code, ifTrue, webhook, schedule, sheetChain, labelChain, link, branch, HEAD_CONNECTIONS, LABEL_CONNECTIONS } from './common.mjs';

const DAILY = {
  name: 'Gmail Organizer — Daily sort',
  webhookPath: 'gmail-organizer-daily-sort',
  trigger: schedule('daily', 'Daily 9:30 AM', [0, -100], { field: 'cronExpression', expression: '30 9 * * *' }),
  listOptions: {
    // Up to 40 pages of 500: far more than a day of mail.
    pagination: {
      pagination: {
        paginationMode: 'updateAParameterInEachRequest',
        parameters: { parameters: [{ type: 'qs', name: 'pageToken', value: '={{ $response.body.nextPageToken }}' }] },
        paginationCompleteWhen: 'other', completeExpression: '={{ !$response.body.nextPageToken }}',
        limitPagesFetched: true, maxRequests: 40, requestInterval: 200,
      },
    },
  },
  windowCode: `/*PIPELINE_JS*/
${READ_QUERY}
const now = Math.floor(Date.now() / 1000);
const w = liveWindow($getWorkflowStaticData('global'), now);
return [{ json: { ...w, dryRun } }];`,
  commitCode: `const cfg = $('Window').first().json;
let summary = { messages: 0 };
try { summary = $('Group').first().json.summary; } catch (e) {}
const sd = $getWorkflowStaticData('global');
if (!cfg.dryRun) sd.lastRunEpoch = cfg.startEpoch;
return [{ json: { workflow: 'daily-sort', dryRun: cfg.dryRun, query: cfg.q, ...summary, sheetProblems: $('Check sheet').first().json.problems } }];`,
};

const OLD_MAIL = {
  name: 'Gmail Organizer — Sort old mail',
  webhookPath: 'gmail-organizer-sort-old-mail',
  // Turn the workflow on to sort old mail: 500 messages per run, idle once done.
  // Changing Settings → Backlog run starts it over.
  trigger: schedule('every-10', 'Every 10 minutes', [0, -100], { field: 'minutes', minutesInterval: 10 }),
  listOptions: {},
  windowCode: `/*SHEET_JS*/
/*PIPELINE_JS*/
${READ_QUERY}
const now = Math.floor(Date.now() / 1000);
const settings = parseSheet(${SHEET_TABS_JS}).settings;
const step = backlogStep($getWorkflowStaticData('global').backlog, settings, now);
// Finished: ask for mail from next year so the list comes back empty.
const q = step.q || 'after:' + (now + 365 * 86400);
return [{ json: { q, dryRun, done: !step.q, covers: settings.backlogCovers, state: step.state } }];`,
  commitCode: `/*PIPELINE_JS*/
const cfg = $('Window').first().json;
let summary = { messages: 0, archived: 0, keptInInbox: 0, unmatched: 0, byLabel: {} };
try { summary = $('Group').first().json.summary; } catch (e) {}
// Messages in Gmail's list order (Get message keeps the order of the list),
// with what Classify decided for each, so re-read messages count only once.
let messages = [];
try {
  const decided = new Map($('Classify').all().map((i) => [i.json.id, i.json]));
  messages = $('Get message').all().map((i) => ({ ...(decided.get(i.json.id) || { rule: 'none', archive: false, addLabels: [] }),
    id: i.json.id, date: Math.floor(Number(i.json.internalDate) / 1000) }));
} catch (e) {}
const state = cfg.done ? cfg.state : backlogAdvance(cfg.state, messages);
if (!cfg.dryRun) $getWorkflowStaticData('global').backlog = state;
return [{ json: { workflow: 'sort-old-mail', dryRun: cfg.dryRun, covers: cfg.covers, done: state.done,
  thisRun: summary, totals: state.totals, sheetProblems: $('Check sheet').first().json.problems } }];`,
};

function makeWorkflow(spec) {
  const nodes = [
    spec.trigger,
    webhook(spec.webhookPath, [0, 100]),
    ...sheetChain(220),
    ...labelChain(880),
    code('window', 'Window', [1980, 100], spec.windowCode),
    http('list', 'List messages', [2200, 100], {
      method: 'GET', url: GMAIL + '/messages', sendQuery: true,
      queryParameters: { parameters: [{ name: 'q', value: "={{ $('Window').first().json.q }}" }, { name: 'maxResults', value: '500' }] },
      options: { ...spec.listOptions },
    }, RETRY),
    code('ids', 'Message ids', [2420, 100], `const ids = [...new Set($input.all().flatMap((i) => (i.json.messages || []).map((m) => m.id)))];
if (!ids.length) return [{ json: { none: true } }];
return ids.map((id) => ({ json: { id, none: false } }));`, 'Why Code: flattens list pages into one item per message id, de-duplicated.'),
    ifTrue('anything', 'Anything to do?', [2640, 100], '={{ !$json.none }}'),
    http('get', 'Get message', [2860, 0], {
      // Repeated query names must live in the URL: n8n collapses duplicate queryParameters.
      method: 'GET', url: '=' + GMAIL + '/messages/{{ $json.id }}?format=metadata&metadataHeaders=From&metadataHeaders=Subject',
      // messages.get costs 5 quota units; 5 per second stays under Gmail's per-user limit.
      options: { batching: { batch: { batchSize: 5, batchInterval: 1000 } } },
    }, RETRY),
    code('classify', 'Classify', [3080, 0], `/*SHEET_JS*/
/*RULES_JS*/
/*LABELS_JS*/
const existing = ($('Labels again').first().json.labels || []).map((l) => l.name);
const parsed = alignLabels(parseSheet(${SHEET_TABS_JS}), existing);
return $input.all().map((item) => {
  const h = Object.fromEntries(((item.json.payload && item.json.payload.headers) || []).map((x) => [x.name.toLowerCase(), x.value]));
  return { json: { id: item.json.id, ...classify({ from: h.from || '', subject: h.subject || '' }, parsed.rules, parsed.settings.myEmail) } };
});`, "Why Code: applies the sheet's rules (src/rules.js, unit-tested) to each message; edit rules in the sheet, not here."),
    code('group', 'Group', [3300, 0], `/*PIPELINE_JS*/
const cfg = $('Window').first().json;
const nameToId = Object.fromEntries($('Labels again').first().json.labels.map((l) => [l.name, l.id]));
const { groups, summary } = groupChanges($input.all().map((i) => i.json), nameToId);
if (cfg.dryRun || !groups.length) return [{ json: { hasChanges: false, summary } }];
return groups.map((g) => ({ json: { hasChanges: true, summary, ...g } }));`, WHY),
    ifTrue('changes', 'Any changes?', [3520, 0], '={{ $json.hasChanges }}'),
    http('apply', 'Apply changes (batchModify)', [3740, -100], {
      method: 'POST', url: GMAIL + '/messages/batchModify', sendBody: true, specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ ids: $json.ids, addLabelIds: $json.addLabelIds, removeLabelIds: $json.removeLabelIds }) }}',
      options: { batching: { batch: { batchSize: 1, batchInterval: 1000 } } },
    }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 }),
    code('commit', 'Commit', [3960, 100], spec.commitCode, 'Why Code: saves progress (last run time / old-mail position) in workflow static data. Runs only after every batch succeeded.'),
  ];
  const connections = {
    [spec.trigger.name]: link('Your sheet link'),
    'Run now': link('Your sheet link'),
    ...HEAD_CONNECTIONS,
    ...LABEL_CONNECTIONS,
    'Labels again': link('Window'),
    Window: link('List messages'),
    'List messages': link('Message ids'),
    'Message ids': link('Anything to do?'),
    'Anything to do?': branch('Get message', 'Commit'),
    'Get message': link('Classify'),
    Classify: link('Group'),
    Group: link('Any changes?'),
    'Any changes?': branch('Apply changes (batchModify)', 'Commit'),
    'Apply changes (batchModify)': link('Commit'),
  };
  return { name: spec.name, nodes, connections, settings: { executionOrder: 'v1' } };
}

export const dailySort = () => makeWorkflow(DAILY);
export const sortOldMail = () => makeWorkflow(OLD_MAIL);
