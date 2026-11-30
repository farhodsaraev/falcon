// Runs every test in test/*.test.js and fails on any failure, on any todo test, and on any skipped
// test whose exact title is not in test/allowed-skips.json (the legitimate platform skips).
//   node scripts/check-tests.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testDir = path.join(root, 'test');
const files = fs.readdirSync(testDir).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join('test', f));
const allowed = new Set(JSON.parse(fs.readFileSync(path.join(testDir, 'allowed-skips.json'), 'utf8')));

if (!files.length) { console.error('no test files found in test/'); process.exit(1); }

// test/no-network.mjs makes any call to a host other than this computer throw, so a missed stand-in
// fails the test instead of reaching OpenAI, OpenRouter or GitHub.
const noNetwork = path.join(testDir, 'no-network.mjs');
const guard = fs.existsSync(noNetwork) ? ['--import', pathToFileURL(noNetwork).href] : [];
const started = Date.now();
const child = spawn(process.execPath, ['--test', ...guard, '--test-reporter=tap', ...files], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
let out = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => { out += chunk; process.stdout.write(chunk); });
const code = await new Promise((resolve) => child.on('close', resolve));

// TAP result lines: "ok 3 - title # SKIP reason", "not ok 4 - title # TODO", indented for subtests.
// In titles, the reporter escapes "#" as "\#" and "\" as "\\".
const unescape = (s) => s.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
const problems = [];
const skipped = [];
for (const line of out.split(/\r?\n/)) {
  const m = /^\s*(not ok|ok) \d+ - (.*)$/.exec(line);
  if (!m) continue;
  const rest = m[2];
  const cut = /(?<!\\)((?:\\\\)*) # (SKIP|TODO)\b/i.exec(rest);
  const title = unescape(cut ? rest.slice(0, cut.index + cut[1].length) : rest).trim();
  const directive = cut ? cut[2].toUpperCase() : null;
  if (m[1] === 'not ok' && directive !== 'TODO') problems.push(`failed: ${title}`);
  if (directive === 'TODO') problems.push(`todo test: ${title}`);
  if (directive === 'SKIP') {
    skipped.push(title);
    if (!allowed.has(title)) problems.push(`skipped but not in test/allowed-skips.json: ${title}`);
  }
}

if (code !== 0 && !problems.some((p) => p.startsWith('failed'))) problems.push(`the test run ended with exit code ${code}`);
console.log(`\n${files.length} test files in ${Math.round((Date.now() - started) / 1000)} s${guard.length ? ', with no internet (test/no-network.mjs)' : ''}`);
console.log(`${skipped.length} allowed skip(s)${skipped.length ? ':\n  ' + skipped.join('\n  ') : ''}`);
if (problems.length) {
  console.error(`\ncheck-tests: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('check-tests: all tests passed');
