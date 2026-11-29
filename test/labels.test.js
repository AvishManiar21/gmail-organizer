const test = require('node:test');
const assert = require('node:assert/strict');
const { normaliseLabel, missingLabels } = require('../src/labels.js');

test('parents are created before children', () => {
  assert.deepEqual(missingLabels(['Shopping/Food/Deals'], []), ['Shopping', 'Shopping/Food', 'Shopping/Food/Deals']);
});

test('existing labels are not recreated, case-insensitive', () => {
  assert.deepEqual(missingLabels(['shopping/deals', 'News'], ['Shopping', 'news']), ['Shopping/deals']);
});

test('each label is planned once even when asked for twice', () => {
  assert.deepEqual(missingLabels(['A/B', 'a/b', 'A'], []), ['A', 'A/B']);
});

test('"Shopping//Deals" and "/News/" normalise; " / " is dropped', () => {
  assert.equal(normaliseLabel('Shopping//Deals'), 'Shopping/Deals');
  assert.equal(normaliseLabel(' /News/ '), 'News');
  assert.equal(normaliseLabel('Shopping / Deals'), 'Shopping/Deals');
  assert.equal(normaliseLabel(' / '), null);
  assert.deepEqual(missingLabels([' / ', '', 'Shopping//Deals'], []), ['Shopping', 'Shopping/Deals']);
});

test('nothing missing returns []', () => {
  assert.deepEqual(missingLabels(['A/B'], ['A', 'A/B']), []);
});

test('alignLabels rewrites sheet labels to the normalised name or the casing Gmail already has', () => {
  const { alignLabels } = require('../src/labels.js');
  const parsed = {
    rules: [{ label: 'news' }, { label: 'Shopping//Deals' }, { label: '' }, { label: ' / ' }],
    cleanup: [{ target: { label: 'shopping/deals' } }, { target: { tab: 'promotions' } }],
    protect: ['finance', 'bank.example'],
  };
  const out = alignLabels(parsed, ['News', 'Finance']);
  assert.deepEqual(out.rules.map((r) => r.label), ['News', 'Shopping/Deals', '', '']);
  assert.deepEqual(out.cleanup.map((c) => c.target), [{ label: 'Shopping/Deals' }, { tab: 'promotions' }]);
  assert.deepEqual(out.protect, ['Finance', 'bank.example']);
});
