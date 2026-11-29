// Pieces shared by every workflow: the sheet chain (Your sheet link → Read sheet
// → Check sheet), Gmail label nodes and small node builders. Code nodes get
// src/*.js embedded at /*SHEET_JS*/, /*RULES_JS*/, /*LABELS_JS*/, /*PIPELINE_JS*/
// and /*CLEANUP_JS*/ by scripts/build-workflows.mjs.

export const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
// No id: n8n asks the user to pick their own Google credential after import.
export const GOOGLE_CRED = { googleOAuth2Api: { id: '', name: 'Google account' } };
export const RETRY = { retryOnFail: true, maxTries: 5, waitBetweenTries: 5000 };
export const WHY = 'Why Code: wraps tested helpers from src/ (unit-tested outside n8n); edit there and rebuild.';

export const http = (id, name, pos, params, extra = {}) => ({
  id, name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos, credentials: GOOGLE_CRED, ...extra,
  parameters: { authentication: 'predefinedCredentialType', nodeCredentialType: 'googleOAuth2Api', ...params },
});

export const code = (id, name, pos, jsCode, notes = WHY) => ({
  id, name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, notes, parameters: { mode: 'runOnceForAllItems', jsCode },
});

export const ifTrue = (id, name, pos, expr) => ({
  id, name, type: 'n8n-nodes-base.if', typeVersion: 2.2, position: pos,
  parameters: {
    conditions: {
      options: { caseSensitive: true, typeValidation: 'loose', version: 2 }, combinator: 'and',
      conditions: [{ id: id + '-c', leftValue: expr, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
    },
  },
});

export const webhook = (path, pos) => ({
  id: 'run-now', name: 'Run now', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: pos,
  webhookId: path, parameters: { path, httpMethod: 'GET', responseMode: 'lastNode' },
});

export const schedule = (id, name, pos, interval) => ({
  id, name, type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: pos, parameters: { rule: { interval: [interval] } },
});

// Reads the webhook's ?dryRun=true; scheduled runs have no "Run now" data.
export const READ_QUERY = `let query = {};
try { query = $('Run now').first().json.query || {}; } catch (e) {}
const dryRun = String(query.dryRun) === 'true';`;

export const SHEET_TABS_JS = `tabsFromResponse($('Read sheet').first().json)`;

export function sheetChain(x) {
  return [
    {
      id: 'sheet-link', name: 'Your sheet link', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: [x, 100],
      notes: 'Paste the link of your copy of the Gmail Organizer sheet here (the whole address from the browser).',
      parameters: { mode: 'manual', assignments: { assignments: [{ id: 'sheet-link-v', name: 'sheetLink', value: 'PASTE YOUR GOOGLE SHEET LINK HERE', type: 'string' }] }, options: {} },
    },
    http('read-sheet', 'Read sheet', [x + 220, 100], {
      method: 'GET',
      // Repeated query names must live in the URL: n8n collapses duplicate queryParameters.
      url: "={{ 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent((String($json.sheetLink).match(/\\/d\\/([A-Za-z0-9_-]+)/) || ['', 'not-a-sheet-link'])[1]) + '/values:batchGet?ranges=Rules&ranges=Cleanup&ranges=%27Never%20trash%27&ranges=Settings' }}",
      // Keep the status so Check sheet can explain 400/403/404 in plain words.
      options: { response: { response: { neverError: true, fullResponse: true } } },
    }, RETRY),
    code('check-sheet', 'Check sheet', [x + 440, 100], `/*SHEET_JS*/
sheetIdFromLink($('Your sheet link').first().json.sheetLink);
const parsed = parseSheet(${SHEET_TABS_JS});
return [{ json: { problems: parsed.problems, rules: parsed.rules.length } }];`, 'Why Code: stops the run with a plain-English message before Gmail is touched when the sheet link, permission or tabs are wrong.'),
  ];
}

export const labelsNode = (id, name, pos, extra = {}) => http(id, name, pos, { method: 'GET', url: GMAIL + '/labels' }, { ...RETRY, ...extra });

// Labels → Plan labels → Any labels to create? → Create label → Labels again.
export function labelChain(x) {
  return [
    labelsNode('labels', 'Labels', [x, 100]),
    code('plan-labels', 'Plan labels', [x + 220, 100], `/*SHEET_JS*/
/*RULES_JS*/
/*LABELS_JS*/
const existing = ($('Labels').first().json.labels || []).map((l) => l.name);
const parsed = alignLabels(parseSheet(${SHEET_TABS_JS}), existing);
const toCreate = missingLabels(labelsUsed(parsed.rules), existing);
if (!toCreate.length) return [{ json: { create: false } }];
return toCreate.map((name) => ({ json: { create: true, name } }));`),
    ifTrue('any-labels', 'Any labels to create?', [x + 440, 100], '={{ $json.create }}'),
    http('create-label', 'Create label', [x + 660, 0], {
      method: 'POST', url: GMAIL + '/labels', sendBody: true, specifyBody: 'json',
      jsonBody: "={{ JSON.stringify({ name: $json.name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }) }}",
      options: { batching: { batch: { batchSize: 1, batchInterval: 1000 } } },
    }),
    labelsNode('labels-again', 'Labels again', [x + 880, 100], { executeOnce: true }),
  ];
}

export const link = (to) => ({ main: [[{ node: to, type: 'main', index: 0 }]] });
export const branch = (yes, no) => ({ main: [[{ node: yes, type: 'main', index: 0 }], [{ node: no, type: 'main', index: 0 }]] });

export const HEAD_CONNECTIONS = {
  'Your sheet link': link('Read sheet'),
  'Read sheet': link('Check sheet'),
  'Check sheet': link('Labels'),
};
export const LABEL_CONNECTIONS = {
  Labels: link('Plan labels'),
  'Plan labels': link('Any labels to create?'),
  'Any labels to create?': branch('Create label', 'Labels again'),
  'Create label': link('Labels again'),
};
