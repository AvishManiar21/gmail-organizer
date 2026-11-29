// Builds the importable n8n workflows into workflows/dist/ (or --out <dir>):
// daily-sort.json, sort-old-mail.json, cleanup.json. Code nodes get the tested
// helpers from src/ embedded at their /*NAME_JS*/ markers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8').replace(/\r\n/g, '\n');
const EMBEDS = {
  '/*SHEET_JS*/': read('src', 'sheet.js'),
  '/*RULES_JS*/': read('src', 'rules.js'),
  '/*LABELS_JS*/': read('src', 'labels.js'),
  '/*PIPELINE_JS*/': read('src', 'pipeline.js'),
  '/*CLEANUP_JS*/': read('src', 'cleanup.js'),
};
const outFlag = process.argv.indexOf('--out');
const outDir = outFlag > -1 ? path.resolve(process.argv[outFlag + 1]) : path.join(root, 'workflows', 'dist');
fs.mkdirSync(outDir, { recursive: true });

function embed(wf) {
  for (const node of wf.nodes) {
    let code = node.parameters && node.parameters.jsCode;
    if (typeof code !== 'string') continue;
    for (const [marker, src] of Object.entries(EMBEDS)) code = code.replace(marker, () => src);
    node.parameters.jsCode = code;
  }
  return wf;
}

function write(name, wf) {
  const out = path.join(outDir, name + '.json');
  fs.writeFileSync(out, JSON.stringify(embed(wf), null, 2) + '\n');
  console.log('built', path.relative(root, out));
}

const wf = (f) => import(pathToFileURL(path.join(root, 'workflows', f)).href);
const { dailySort, sortOldMail } = await wf('pipeline.mjs');
const { cleanup } = await wf('cleanup.mjs');
write('daily-sort', dailySort());
write('sort-old-mail', sortOldMail());
write('cleanup', cleanup());
