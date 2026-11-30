const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseSheet } = require('../src/sheet.js');
const { classify } = require('../src/rules.js');

const root = path.join(__dirname, '..');
const DIST = path.join(root, 'workflows', 'dist');
const NAMES = ['daily-sort', 'sort-old-mail', 'cleanup'];

execFileSync(process.execPath, [path.join(root, 'scripts', 'build-workflows.mjs')], { cwd: root });
const load = (name) => JSON.parse(fs.readFileSync(path.join(DIST, name + '.json'), 'utf8'));
const node = (wf, name) => wf.nodes.find((n) => n.name === name) || assert.fail(`${wf.name}: no node "${name}"`);
const next = (wf, name, output = 0) => ((wf.connections[name] || { main: [] }).main[output] || []).map((l) => l.node);
const sourcesOf = (wf, target) =>
  Object.entries(wf.connections).filter(([, c]) => c.main.some((out) => (out || []).some((l) => l.node === target))).map(([src]) => src);
const isGoogle = (n) => n.type === 'n8n-nodes-base.httpRequest';
const isGmail = (n) => isGoogle(n) && String(n.parameters.url).includes('gmail.googleapis.com');

// Runs a Code node's jsCode with stubbed n8n helpers. `nodes` maps node name → items (json objects).
function runCode(wf, name, { nodes = {}, input = [], staticData = {} } = {}) {
  const $ = (n) => {
    if (!(n in nodes)) throw new Error(`node "${n}" has not run`);
    const items = nodes[n].map((json) => ({ json }));
    return { first: () => items[0], all: () => items };
  };
  const $input = { all: () => input.map((json) => ({ json })), first: () => ({ json: input[0] }) };
  const fn = new Function('$', '$input', '$getWorkflowStaticData', node(wf, name).parameters.jsCode);
  return fn($, $input, () => staticData).map((i) => i.json);
}

// Fake Sheets API reply built from a small sheet.
const HEAD = ['Name', 'From', 'Subject has', 'Label', 'Keep in inbox', 'On'];
const sheetReply = (tabs) => ({
  statusCode: 200,
  body: { valueRanges: ['Rules', 'Cleanup', 'Never trash', 'Settings'].map((t) => ({ range: t + '!A1:Z1000', values: tabs[t] || [] })) },
});
const RULES = [HEAD, ['Orders', 'shop.example', '', 'Shopping/Orders', 'no', ''], ['Security', '', 'security code', 'Security', 'yes', ''], ['Notes', 'me', 'note', 'Notes', 'no', '']];
const SETTINGS = [['Setting', 'Value'], ['My email', 'me@example.com'], ['Backlog covers', 'all mail'], ['Backlog run', '1']];
const LABELS = { labels: [{ id: 'INBOX', name: 'INBOX' }, { id: 'L1', name: 'Shopping' }, { id: 'L2', name: 'Shopping/Orders' }, { id: 'L3', name: 'Security' }, { id: 'L4', name: 'Notes' }] };

test('build writes the three importable workflows', () => {
  for (const name of NAMES) assert.ok(fs.existsSync(path.join(DIST, name + '.json')), name);
  assert.deepEqual(NAMES.map((n) => load(n).name), ['Gmail Organizer — Daily sort', 'Gmail Organizer — Sort old mail', 'Gmail Organizer — Cleanup']);
});

test('built files in workflows/dist match a fresh build', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gmo-build-'));
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-workflows.mjs'), '--out', tmp], { cwd: root });
  for (const name of NAMES) assert.equal(fs.readFileSync(path.join(tmp, name + '.json'), 'utf8'), fs.readFileSync(path.join(DIST, name + '.json'), 'utf8'), name);
});

test('no embed marker is left in any Code node', () => {
  for (const name of NAMES) {
    for (const n of load(name).nodes.filter((x) => x.type === 'n8n-nodes-base.code')) assert.ok(!/\/\*[A-Z]+_JS\*\//.test(n.parameters.jsCode), `${name}/${n.name}`);
  }
});

test('every workflow reads the sheet before any Gmail call', () => {
  for (const name of NAMES) {
    const wf = load(name);
    const link = node(wf, 'Your sheet link');
    assert.equal(link.type, 'n8n-nodes-base.set');
    assert.match(JSON.stringify(link.parameters), /PASTE YOUR GOOGLE SHEET LINK HERE/);
    assert.deepEqual(next(wf, 'Your sheet link'), ['Read sheet'], name);
    assert.deepEqual(next(wf, 'Read sheet'), ['Check sheet'], name);
    assert.deepEqual(next(wf, 'Check sheet'), ['Labels'], name);
    const read = node(wf, 'Read sheet');
    for (const tab of ['ranges=Rules', 'ranges=Cleanup', 'ranges=%27Never%20trash%27', 'ranges=Settings']) assert.ok(read.parameters.url.includes(tab), `${name}: ${tab}`);
    for (const trigger of wf.nodes.filter((n) => /Trigger$|webhook$/i.test(n.type))) assert.deepEqual(next(wf, trigger.name), ['Your sheet link'], `${name}/${trigger.name}`);
  }
});

test('a wrong sheet link stops the run with a plain message', () => {
  const wf = load('daily-sort');
  assert.throws(() => runCode(wf, 'Check sheet', { nodes: { 'Your sheet link': [{ sheetLink: 'PASTE YOUR GOOGLE SHEET LINK HERE' }], 'Read sheet': [{ statusCode: 404, body: {} }] } }), /Paste the full link/);
});

test('no node references a workflow id, a credential id or the course credential', () => {
  for (const name of NAMES) {
    const wf = load(name);
    assert.ok(!wf.nodes.some((n) => n.type === 'n8n-nodes-base.executeWorkflow'), name);
    for (const n of wf.nodes.filter(isGoogle)) {
      assert.equal(n.parameters.nodeCredentialType, 'googleOAuth2Api', `${name}/${n.name}`);
      assert.ok(!n.credentials || !n.credentials.googleOAuth2Api.id, `${name}/${n.name} carries a credential id`);
    }
    assert.ok(!/CIS 39\d|openAiApi/i.test(JSON.stringify(wf)), name);
    assert.ok(!wf.settings.timezone, `${name} forces a timezone`);
  }
});

test('daily sort has a 09:30 schedule and a Run now webhook', () => {
  const wf = load('daily-sort');
  assert.equal(node(wf, 'Daily 9:30 AM').parameters.rule.interval[0].expression, '30 9 * * *');
  assert.equal(node(wf, 'Run now').parameters.path, 'gmail-organizer-daily-sort');
});

test('sort old mail runs every 10 minutes when active and lists at most 500 messages per run', () => {
  const wf = load('sort-old-mail');
  assert.deepEqual(node(wf, 'Every 10 minutes').parameters.rule.interval[0], { field: 'minutes', minutesInterval: 10 });
  const list = node(wf, 'List messages');
  assert.ok(list.parameters.queryParameters.parameters.some((p) => p.name === 'maxResults' && p.value === '500'));
  assert.ok(!list.parameters.options.pagination);
});

test('missing labels are created before messages are changed', () => {
  for (const name of ['daily-sort', 'sort-old-mail']) {
    const wf = load(name);
    assert.deepEqual(next(wf, 'Labels'), ['Plan labels'], name);
    assert.deepEqual(next(wf, 'Plan labels'), ['Any labels to create?'], name);
    assert.deepEqual(next(wf, 'Any labels to create?', 0), ['Create label'], name);
    assert.deepEqual(next(wf, 'Any labels to create?', 1), ['Labels again'], name);
    assert.deepEqual(next(wf, 'Create label'), ['Labels again'], name);
    assert.equal(node(wf, 'Labels again').executeOnce, true, name);
    assert.match(node(wf, 'Create label').parameters.url, /\/labels$/);
  }
});

test('plan labels asks for each missing label once, parents first', () => {
  const wf = load('daily-sort');
  const out = runCode(wf, 'Plan labels', { nodes: {
    'Read sheet': [sheetReply({ Rules: [HEAD, ['Deals', 'a.example', '', 'Shopping/Deals', 'no', ''], ['Food', 'b.example', '', 'Shopping/Food/Deals', 'no', '']] })],
    Labels: [LABELS],
  } });
  assert.deepEqual(out.map((o) => o.name), ['Shopping/Deals', 'Shopping/Food', 'Shopping/Food/Deals']);
  const none = runCode(wf, 'Plan labels', { nodes: { 'Read sheet': [sheetReply({ Rules: RULES })], Labels: [LABELS] } });
  assert.deepEqual(none, [{ create: false }]);
});

test('commit is reached only after Gmail changes or when there is nothing to change', () => {
  for (const name of ['daily-sort', 'sort-old-mail']) {
    assert.deepEqual(sourcesOf(load(name), 'Commit').sort(), ['Any changes?', 'Anything to do?', 'Apply changes (batchModify)'], name);
  }
});

test('embedded Classify node sorts messages from sheet rows like the module does', () => {
  const wf = load('daily-sort');
  const msg = (id, from, subject) => ({ id, internalDate: '1700000000000', payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }] } });
  const input = [msg('a', 'orders@mail.shop.example', 'Shipped'), msg('b', 'x@y.example', 'Your security code'), msg('c', 'Me <me@example.com>', 'note to self'), msg('d', 'friend@z.example', 'hi')];
  const out = runCode(wf, 'Classify', { input, nodes: { 'Read sheet': [sheetReply({ Rules: RULES, Settings: SETTINGS })], 'Labels again': [LABELS] } });
  const rules = parseSheet({ Rules: RULES }).rules;
  const want = [['orders@mail.shop.example', 'Shipped'], ['x@y.example', 'Your security code'], ['Me <me@example.com>', 'note to self'], ['friend@z.example', 'hi']]
    .map(([from, subject]) => classify({ from, subject }, rules, 'me@example.com'));
  assert.deepEqual(out.map(({ id, ...r }) => r), want);
  assert.deepEqual(out.map((o) => o.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(out[2].addLabels, ['Notes']);
});

test('message fetch asks Gmail for From and Subject in the URL and stays under quota', () => {
  for (const name of ['daily-sort', 'sort-old-mail']) {
    const get = node(load(name), 'Get message');
    assert.ok(get.parameters.url.includes('metadataHeaders=From') && get.parameters.url.includes('metadataHeaders=Subject'), name);
    const { batchSize, batchInterval } = get.parameters.options.batching.batch;
    assert.ok((batchSize * 5) / (batchInterval / 1000) <= 25, name);
  }
});

test('a network outage at 09:30 does not cost the day: Google calls retry 5 times, 5 s apart', () => {
  for (const name of NAMES) {
    for (const n of load(name).nodes.filter(isGoogle).filter((x) => !/batchModify|Create label/.test(x.name + x.parameters.url))) {
      assert.ok(n.retryOnFail && n.maxTries === 5 && n.waitBetweenTries === 5000, `${name}/${n.name}`);
    }
  }
});

test('sort old mail saves its place only after a real run and starts over when Backlog run changes', () => {
  const wf = load('sort-old-mail');
  const sd = {};
  const nodes = { 'Read sheet': [sheetReply({ Rules: RULES, Settings: SETTINGS })], 'Check sheet': [{ problems: [] }] };
  const w1 = runCode(wf, 'Window', { nodes, staticData: sd })[0];
  assert.match(w1.q, /^before:\d+ -in:sent/);
  const got = Array.from({ length: 500 }, (_, k) => ({ id: 'm' + k, internalDate: String((1600000000 - k) * 1000) }));
  const classified = got.map((g, k) => ({ id: g.id, rule: k % 2 ? 'Orders' : 'none', archive: !!(k % 2), addLabels: k % 2 ? ['Shopping/Orders'] : [] }));
  const commitNodes = (win) => ({ ...nodes, Window: [win], Group: [{ summary: { messages: 500, archived: 250, keptInInbox: 250, unmatched: 250, byLabel: {} } }], 'Get message': got, Classify: classified });
  runCode(wf, 'Commit', { nodes: commitNodes(w1), staticData: sd });
  assert.equal(sd.backlog.cursor, 1599999551, 'next run re-reads the last 10% of the page');
  assert.deepEqual([sd.backlog.totals.messages, sd.backlog.totals.archived, sd.backlog.totals.byLabel['Shopping/Orders']], [500, 250, 250]);
  assert.equal(sd.backlog.counted.length, 50, 'the 50 messages the next run re-reads are remembered');
  const w2 = runCode(wf, 'Window', { nodes, staticData: sd })[0];
  assert.match(w2.q, /^before:1599999551 /);
  const dry = runCode(wf, 'Window', { nodes: { ...nodes, 'Run now': [{ query: { dryRun: 'true' } }] }, staticData: sd })[0];
  runCode(wf, 'Commit', { nodes: { ...commitNodes(dry), 'Get message': [{ id: 'x', internalDate: '1000000000000' }], Classify: [{ id: 'x', rule: 'none', archive: false, addLabels: [] }] }, staticData: sd });
  assert.equal(sd.backlog.cursor, 1599999551, 'a dry run does not move the cursor');
  const changed = { ...nodes, 'Read sheet': [sheetReply({ Rules: RULES, Settings: [...SETTINGS.slice(0, 3), ['Backlog run', '2']] })] };
  assert.ok(!runCode(wf, 'Window', { nodes: changed, staticData: sd })[0].q.startsWith('before:1599999551'));
});

test('review: cleanup runs only by hand from the editor: no webhook link, no schedule', () => {
  const wf = load('cleanup');
  assert.ok(!wf.nodes.some((n) => n.type === 'n8n-nodes-base.webhook' || n.type === 'n8n-nodes-base.scheduleTrigger'));
  assert.equal(node(wf, 'Run cleanup').type, 'n8n-nodes-base.manualTrigger');
  assert.deepEqual(next(wf, 'Run cleanup'), ['Your sheet link']);
});

test('review: docker compose only listens on this computer', () => {
  assert.match(fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8'), /"127\.0\.0\.1:5678:5678"/);
});

test('cleanup only ever adds TRASH, reads dry run from Settings, and has no schedule', () => {
  const wf = load('cleanup');
  assert.ok(!wf.nodes.some((n) => n.type === 'n8n-nodes-base.scheduleTrigger'));
  const trash = node(wf, 'Move to Trash');
  assert.ok(trash.parameters.url.endsWith('/messages/batchModify'));
  assert.match(trash.parameters.jsonBody, /addLabelIds: \['TRASH'\]/);
  assert.ok(!trash.parameters.jsonBody.includes('removeLabelIds'));
  assert.deepEqual(sourcesOf(wf, 'Move to Trash'), ['Anything to trash?']);
  for (const n of wf.nodes.filter(isGmail)) assert.ok(n.name === 'Move to Trash' || n.parameters.method === 'GET', n.name);

  const CLEAN = [['Label', 'Older than', 'On'], ['Shopping/Orders', '6 months', 'yes']];
  const nodes = (settings) => ({ 'Read sheet': [sheetReply({ Rules: RULES, Cleanup: CLEAN, Settings: settings })], Labels: [LABELS] });
  const dryDefault = runCode(wf, 'Queries', { nodes: nodes([['Setting', 'Value']]) });
  assert.equal(dryDefault[0].dryRun, true, 'no Settings row means dry run');
  const real = runCode(wf, 'Queries', { nodes: nodes([['Setting', 'Value'], ['Cleanup dry run', 'no']]) });
  assert.equal(real[0].dryRun, false);
  assert.match(real[0].q, /^label:shopping-orders older_than:6m .*-label:security/);
});

test('cleanup trashes only ids every part of a row found, and nothing on a dry run', () => {
  const wf = load('cleanup');
  assert.equal(node(wf, 'Loop over parts').type, 'n8n-nodes-base.splitInBatches');
  assert.deepEqual(next(wf, 'Loop over parts', 1), ['List messages']);
  assert.deepEqual(next(wf, 'List messages'), ['Collect']);
  assert.deepEqual(next(wf, 'Collect'), ['Loop over parts']);
  assert.deepEqual(next(wf, 'Loop over parts', 0), ['Chunk']);
  const parts = [{ row: 2, part: 0, dryRun: false, ids: ['a', 'b', 'c'] }, { row: 2, part: 1, dryRun: false, ids: ['b', 'c', 'd'] }, { row: 3, part: 0, dryRun: false, ids: ['c', 'e'] }];
  const out = runCode(wf, 'Chunk', { input: parts });
  assert.deepEqual(out.flatMap((o) => o.ids).sort(), ['b', 'c', 'e']);
  assert.ok(out.every((o) => o.trash));
  const dry = runCode(wf, 'Chunk', { input: parts.map((p) => ({ ...p, dryRun: true })) });
  assert.deepEqual(dry.map((o) => [o.trash, o.found]), [[false, 3]]);
});

test('cleanup report lists Cleanup and Never trash labels Gmail does not have', () => {
  const wf = load('cleanup');
  const CLEAN = [['Label', 'Older than', 'On'], ['Old stuff', '1 year', 'yes']];
  const queries = runCode(wf, 'Queries', { nodes: { 'Read sheet': [sheetReply({ Rules: RULES, Cleanup: CLEAN, 'Never trash': [['Label or sender'], ['Taxes']] })], Labels: [LABELS] } });
  const report = runCode(wf, 'Report', { nodes: { Queries: queries, 'Check sheet': [{ problems: [] }] } });
  assert.deepEqual(report[0].sheetProblems, [
    'Cleanup row 2: Gmail has no label "Old stuff", so this row finds nothing',
    'Never trash: Gmail has no label "Taxes", so it protects nothing',
  ]);
});

test('docker-compose pins an exact n8n version, so a new n8n release cannot change things unasked', () => {
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /image: docker\.n8n\.io\/n8nio\/n8n:\d+\.\d+\.\d+\s/);
});
