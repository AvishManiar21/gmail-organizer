// Fails if a file that would be published contains the owner's personal data.
// Owner-specific terms live in private/personal-terms.txt (git-ignored, one per line).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const termsFile = path.join(root, 'private', 'personal-terms.txt');

function publishedFiles() {
  return execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean)
    .filter((f) => !f.startsWith('docs/superpowers/') && !f.startsWith('private/'))
    .filter((f) => fs.existsSync(path.join(root, f)));
}

test('published files contain no personal data, ids or the course credential', () => {
  const patterns = [/CIS 39\d/i, /\bLabel_\d+\b/, /"googleOAuth2Api"\s*:\s*\{\s*"id"\s*:\s*"[A-Za-z0-9]{16}"/];
  if (fs.existsSync(termsFile)) {
    for (const t of fs.readFileSync(termsFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      patterns.push(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
    }
  }
  const hits = [];
  for (const f of publishedFiles()) {
    if (f === 'test/no-personal-data.test.js') continue;
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    for (const p of patterns) if (p.test(text)) hits.push(`${f}: ${p}`);
  }
  assert.deepEqual(hits, []);
});
