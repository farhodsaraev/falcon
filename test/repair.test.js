// Repairs (self-repair plan, stage 3) on a tiny pretend Falcon, with a pretend writer and reviewer:
// no AI is used, nothing is spent, and the real Falcon is never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findGit } from '../src/app/git.js';
import { openHistory } from '../src/app/workshop.js';
import { codexStep, createRepairs, estimate, readDiff } from '../src/app/repair.js';

const git = findGit();
const skip = !git && 'no Git on this computer';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SERVER = `import http from 'node:http';
export async function startServer({ port = 0 } = {}) {
  const server = http.createServer((req, res) => res.end(req.url === '/api/about' ? JSON.stringify({ version: '9.9.9' }) : '<h1>F A L C O N</h1>'));
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { port: server.address().port, token: 't', close: () => new Promise((resolve) => server.close(resolve)) };
}
`;
const NO_PRICE = async () => null;   // no published prices are fetched in the checks
const CHOICE = { provider: 'openrouter', model: 'openai/gpt-6.1-terra', label: 'GPT-6.1 Terra', tool: 'Falcon\'s engine' };

function pretendFalcon(extra = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-repair-'));
  const app = path.join(home, 'app');
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true }); fs.writeFileSync(path.join(app, file), text); };
  put('package.json', '{ "name": "falcon", "version": "9.9.9", "type": "module" }\n');
  put('src/app/server.js', SERVER);
  put('src/app/greeting.js', "export const greeting = () => 'Hello';\n");
  put('test/greeting.test.js', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greeting } from '../src/app/greeting.js';\ntest('greets', () => assert.match(greeting(), /^Hello/));\n");
  for (const [file, text] of Object.entries(extra)) put(file, text);
  let h = null;
  const history = async () => { if (!h) { h = openHistory({ git, appRoot: app, home }); await h.init(); } return h; };
  return { home, app, history };
}

async function until(repairs, phases, ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (phases.includes(repairs.status()?.phase)) return repairs.status();
  throw new Error(`still ${repairs.status()?.phase}`);
}

test('a repair: written in a workshop copy, tested, started, reviewed, then waits for the owner\'s yes', { skip, timeout: 120000 }, async () => {
  const { home, app, history } = pretendFalcon();
  const seen = [];
  let switched = null;
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE, onChange: (s) => seen.push(s.phase),
    write: async ({ dir, step }) => {
      step('Changing greeting.js');
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), "export const greeting = () => 'Hello, Farhod';\n");
      return { ok: true, said: 'He now greets by name.' };
    },
    review: async ({ diff }) => ({ ok: /Farhod/.test(diff), problems: [] }),
    switchTo: async (args) => { switched = args; return { ok: true, commit: 'abc' }; },
  });
  assert.equal(repairs.start('Greet me by name', CHOICE).ok, false, 'not without agreeing to the cost');
  assert.equal(repairs.start('Greet me by name', null, { agreed: true }).ok, false, 'not without a coding key');
  assert.equal(repairs.start('Greet me by name', CHOICE, { agreed: true }).ok, true);
  assert.equal(repairs.start('Something else', CHOICE, { agreed: true }).ok, false, 'one at a time');
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready', done.error);
  assert.equal(done.tests.ok, true);
  assert.equal(done.starts, true);
  assert.equal(done.review.ok, true);
  assert.equal(done.said, 'He now greets by name.');
  assert.deepEqual(done.diff.map((f) => [f.file, f.added, f.removed]), [['src/app/greeting.js', 1, 1]]);
  assert.ok(done.steps.some((s) => s.text === 'Changing greeting.js'));
  assert.ok(['preparing', 'writing', 'testing', 'reviewing', 'ready'].every((p) => seen.includes(p)), seen.join(','));
  assert.equal(fs.readFileSync(path.join(app, 'src', 'app', 'greeting.js'), 'utf8'), "export const greeting = () => 'Hello';\n", 'the Falcon in use is untouched until approved');
  assert.equal(repairs.start('Another', CHOICE, { agreed: true }).ok, false, 'a finished repair waits for a decision first');
  const yes = await repairs.approve({ oldPid: 1 });
  assert.equal(yes.ok, true);
  assert.equal(switched.id, done.id);
  assert.equal(repairs.status().phase, 'approved');
  assert.ok(fs.existsSync(path.join(home, '.falcon', 'repairs', `${done.id}.json`)), 'a record is kept');
});

test('failing tests or a reviewer\'s problem get one correction; still failing, nothing can be approved', { skip, timeout: 120000 }, async () => {
  const { home, history } = pretendFalcon();
  const attempts = [];
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE,
    write: async ({ dir, extra }) => {
      attempts.push(extra);
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), "export const greeting = () => 'Hi';\n");   // breaks the test both times
      return { ok: true, said: 'Changed the greeting.' };
    },
    review: async () => ({ ok: false, problems: ['It no longer says Hello.'] }),
    switchTo: async () => { throw new Error('must not switch'); },
  });
  repairs.start('Say hi', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'failed');
  assert.equal(attempts.length, 2, 'one correction');
  assert.match(attempts[1], /These tests fail: greets/);
  assert.match(attempts[1], /A reviewer found: It no longer says Hello\./);
  assert.equal((await repairs.approve()).ok, false);
  assert.equal(repairs.refuse().ok, true);
  assert.ok(!fs.existsSync(done.dir), 'the workshop copy is thrown away');
});

test('Stop ends the work and throws the copy away', { skip, timeout: 60000 }, async () => {
  const { home, history } = pretendFalcon();
  let release;
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE,
    write: () => new Promise((resolve) => { release = () => resolve({ ok: false, error: 'Stopped.' }); }),
    review: async () => ({ ok: true, problems: [] }),
  });
  repairs.start('Do something long', CHOICE, { agreed: true });
  await until(repairs, ['writing']);
  assert.equal(repairs.stop().ok, true);
  release();
  await sleep(300);
  assert.equal(repairs.status().phase, 'stopped');
  assert.ok(!fs.existsSync(repairs.status().dir));
});

test('Codex\'s commands are named in plain words; the change is read as files and lines; the cost is said plainly', () => {
  assert.equal(codexStep('"powershell.exe" -Command \'node --test test/\''), 'Running the tests');
  assert.equal(codexStep('"powershell.exe" -Command \'rg -n "approve" .\''), 'Searching Falcon\'s code');
  assert.equal(codexStep('"powershell.exe" -Command \'Get-Content src/app/server.js | Select-Object -First 50\''), 'Reading server.js');
  assert.equal(codexStep('"powershell.exe" -Command \'Set-Content -Path src/app/greeting.js -Value x\''), 'Changing greeting.js');
  const files = readDiff('diff --git a/src/x.js b/src/x.js\nindex 1..2 100644\n--- a/src/x.js\n+++ b/src/x.js\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n');
  assert.deepEqual(files, [{ file: 'src/x.js', added: 1, removed: 1, lines: [['@', ''], [' ', 'keep'], ['-', 'old'], ['+', 'new']] }]);
  assert.match(estimate({ model: 'gpt-6.1-terra' }).text, /20 cents to 2 US dollars/);
  assert.match(estimate({ model: 'anthropic/claude-sonnet-5.5' }).text, /50 cents to 3 US dollars/);
});

test('the engine\'s answer is found after its log lines, with what the provider billed', async () => {
  const { lastJson } = await import('../src/app/repair.js');
  const out = '[agent/embedded] {"subsystem":"x"} started\nsomething { odd\n{\n  "ok": true,\n  "final": "Added mute.",\n  "usage": { "cost": { "total": 0.1192 } }\n}\n[state] closed\n';
  const doc = lastJson(out);
  assert.equal(doc.final, 'Added mute.');
  assert.equal(doc.usage.cost.total, 0.1192);
  assert.equal(lastJson('no json here'), null);
});

test('an add-on the writer makes is load-checked; one that does not load gets the reason in its correction', { skip, timeout: 120000 }, async () => {
  const { home, history } = pretendFalcon();
  const attempts = [];
  const checked = [];
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE,
    write: async ({ dir, extra }) => {
      attempts.push(extra);
      const addon = path.join(dir, 'falcon-agent', 'addons', 'coin');
      fs.mkdirSync(addon, { recursive: true });
      fs.writeFileSync(path.join(addon, 'openclaw.plugin.json'), JSON.stringify({ id: 'falcon-coin' }));
      fs.writeFileSync(path.join(addon, 'index.js'), attempts.length === 1 ? 'export default {\n' : 'export default {};\n');
      return { ok: true, said: 'Added a coin to flip.' };
    },
    review: async () => ({ ok: true, problems: [] }),
    check: {
      addons: async ({ dir, only }) => {
        checked.push(only);
        const good = fs.readFileSync(path.join(dir, 'falcon-agent', 'addons', 'coin', 'index.js'), 'utf8').includes('{};');
        return [{ id: 'falcon-coin', ok: good, tools: good ? ['flip_coin'] : [], error: good ? undefined : 'SyntaxError' }];
      },
    },
  });
  repairs.start('Let me flip a coin', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready', done.error);
  assert.equal(attempts.length, 2, 'one correction');
  assert.match(attempts[1], /The add-on falcon-coin does not load in the engine: SyntaxError/);
  assert.deepEqual(checked[0], ['coin'], 'only the add-on the repair touched is checked');
  assert.deepEqual(done.addons.map((a) => a.tools), [['flip_coin']]);
});

test('a change to the engine copy becomes a patch in Falcon, is checked, and gets one correction; a too-large one is refused', { skip, timeout: 120000 }, async () => {
  const { home, history } = pretendFalcon();
  const attempts = [];
  const checked = [];
  let made = null;
  const smallPatch = (word) => `diff --git a/dist/greeting.js b/dist/greeting.js\n--- a/dist/greeting.js\n+++ b/dist/greeting.js\n@@ -1 +1 @@\n-old\n+${word}\n`;
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE,
    write: async ({ dir, extra }) => {
      attempts.push(extra);
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), "export const greeting = () => 'Hello, engine';\n");
      return { ok: true, said: 'Changed the engine greeting.' };
    },
    review: async ({ diff }) => ({ ok: /engine-patches/.test(diff), problems: [] }),
    check: {
      engineCopy: async ({ dir }) => { made = dir; return { ok: true }; },
      patchFrom: async () => smallPatch(attempts.length === 1 ? 'broken' : 'fixed'),
      enginePatch: async ({ file }) => {
        const text = fs.readFileSync(file, 'utf8');
        checked.push(text);
        return /fixed/.test(text) ? { ok: true } : { ok: false, error: 'The engine copy stopped: SyntaxError' };
      },
    },
  });
  repairs.start('Change how the engine greets', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready', done.error);
  assert.ok(made, 'an engine copy was asked for');
  assert.match(attempts[0], /A copy of the engine that Falcon runs on is in the folder \.engine-copy/);
  assert.match(attempts[1], /The change to the engine cannot be used: The engine copy stopped: SyntaxError/);
  assert.equal(checked.length, 2);
  assert.ok(done.diff.some((f) => f.file === `falcon-agent/engine-patches/${done.id}.patch`), 'the patch is part of the change');
  assert.equal(done.enginePatch.ok, true);
  repairs.refuse();

  const big = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE,
    write: async ({ dir }) => { fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), "export const greeting = () => 'Hello, big';\n"); return { ok: true }; },
    review: async () => ({ ok: true, problems: [] }),
    check: {
      engineCopy: async () => ({ ok: true }),
      patchFrom: async () => `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,300 +1,300 @@\n${'-a\n+b\n'.repeat(150)}`,
      enginePatch: async () => { throw new Error('a too-large patch must not be started'); },
    },
  });
  big.start('Rewrite the engine', CHOICE, { agreed: true });
  const refused = await until(big, ['ready', 'failed']);
  assert.equal(refused.phase, 'failed');
  assert.match(refused.error, /changes 300 lines of the engine; at most 200 are permitted/);
});

test('Codex is installed once: a repair started during the background install waits for it', async () => {
  const { codexState, ensureCodex } = await import('../src/app/repair.js');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-codex-'));
  let installs = 0;
  let finish;
  const run = async (command, args) => {
    installs += 1;
    await new Promise((resolve) => { finish = resolve; });
    const prefix = args[args.indexOf('--prefix') + 1];
    const bin = path.join(prefix, 'node_modules', '@openai', 'codex', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'codex.js'), '');
    return { code: 0, out: '' };
  };
  assert.equal(codexState(home), 'missing');
  const background = ensureCodex({ home, run });
  const lines = [];
  const repair = ensureCodex({ home, run, onLine: (l) => lines.push(l) });
  assert.equal(codexState(home), 'installing');
  assert.match(lines.join(), /Waiting for the coding tool \(Codex\)/);
  await sleep(50);
  finish();
  assert.deepEqual([(await background).ok, (await repair).ok], [true, true]);
  assert.equal(installs, 1, 'installed once');
  assert.equal(codexState(home), 'ready');
  assert.equal((await ensureCodex({ home, run })).ok, true);
  assert.equal(installs, 1, 'not again once it is there');
  fs.rmSync(home, { recursive: true, force: true });
});

test('the real cost: worked out from the text used and the published prices when nothing is billed', async () => {
  const { costOf, priceFor } = await import('../src/app/repair.js');
  const published = { data: [{ id: 'openai/gpt-6.1-terra', pricing: { prompt: '0.000001', completion: '0.000005', input_cache_read: '0.00000005', input_cache_write: '0.00000125' } }] };
  const fetchFn = async () => ({ json: async () => published });
  const price = await priceFor('gpt-6.1-terra', { fetchFn });
  assert.deepEqual(price, { input: 0.000001, output: 0.000005, cacheRead: 0.00000005, cacheWrite: 0.00000125 });
  assert.deepEqual(await priceFor('openrouter/openai/gpt-6.1-terra', { fetchFn }), price, 'the same model through OpenRouter');
  assert.equal(await priceFor('openai/unknown-model', { fetchFn }), null);
  // A real step of the engine: billed 0.13011505 US dollars.
  const cost = costOf({ input: 99, output: 4958, cacheRead: 1040471, cacheWrite: 42562 }, price);
  assert.ok(Math.abs(cost - 0.13011505) < 0.0002, String(cost));
  assert.equal(costOf({ input: 5 }, null), null, 'no price: unknown, never free');
});

// ---- The limit for one repair (stage 1, item 1.6) ----
const TERRA = { input: 0.000001, output: 0.000005, cacheRead: 0.00000005, cacheWrite: 0.00000125 };

test('a step is estimated carefully before it runs, in whole micro-dollars; an unknown price uses a dear one', async () => {
  const { DEAR_PRICE, estimateStepUsd, microDollars, overLimitText } = await import('../src/app/repair.js');
  // 1000 bytes = 2000 tokens at twice the input price, plus 32000 tokens of output, and 10% more.
  assert.ok(Math.abs(estimateStepUsd('x'.repeat(1000), TERRA) - (2000 * 0.000002 + 32000 * 0.000005) * 1.1) < 1e-12);
  // The cache price counts when it is dearer than twice the input price.
  const dearCache = { ...TERRA, cacheWrite: 0.00001 };
  assert.ok(Math.abs(estimateStepUsd('x'.repeat(1000), dearCache, { maxOutput: 0 }) - 2000 * 0.00001 * 1.1) < 1e-12);
  assert.equal(estimateStepUsd('abc', null), estimateStepUsd('abc', DEAR_PRICE));
  assert.ok(estimateStepUsd('abc', null) > estimateStepUsd('abc', TERRA), 'an unknown price errs on the safe side');
  assert.equal(microDollars(0.0000011), 2, 'rounded up to whole millionths');
  assert.equal(microDollars(1.8), 1800000);
  assert.equal(overLimitText(1.8, 2), 'This repair has used about $1.80 of its $2 limit, so I stopped before the next step.');
});

test('the limit is checked before each step: a repair that used almost all of it stops before the reviewer', { skip, timeout: 120000 }, async () => {
  const { home, history } = pretendFalcon();
  let reviewed = 0;
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: async () => TERRA,
    write: async ({ dir }) => {
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), "export const greeting = () => 'Hello, Farhod';\n");
      return { ok: true, said: 'Done.', cost: 1.9, estimated: true };
    },
    review: async () => { reviewed += 1; return { ok: true, problems: [] }; },
  });
  repairs.start('Greet me by name', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'failed');
  assert.equal(done.error, 'This repair has used about $1.90 of its $2 limit, so I stopped before the next step.');
  assert.equal(done.limited, true);
  assert.equal(reviewed, 0, 'the reviewer never ran');
  assert.equal(done.cost, 1.9);
  assert.deepEqual(done.spend.map((s) => [s.tag, s.what, s.usd]), [['repair', 'writer', 1.9]], 'repair costs are tagged');
});

test('a limit too small for even the first step stops before the writer runs', { skip, timeout: 60000 }, async () => {
  const { home, history } = pretendFalcon();
  let wrote = 0;
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: async () => TERRA, limitUsd: 0.01,
    write: async () => { wrote += 1; return { ok: true }; },
    review: async () => ({ ok: true, problems: [] }),
  });
  repairs.start('Greet me by name', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'failed');
  assert.match(done.error, /^This repair has used about \$0\.00 of its \$0\.01 limit/);
  assert.equal(wrote, 0);
});

test('a step whose price is unknown shows "price unknown", and the limit counts its upper bound', { skip, timeout: 120000 }, async () => {
  const { home, history } = pretendFalcon();
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE,
    write: async ({ dir }) => {
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), "export const greeting = () => 'Hello, Farhod';\n");
      return { ok: true, said: 'Done.', cost: null, bound: 0.3, estimated: true };
    },
    review: async () => ({ ok: true, problems: [], cost: 0.02 }),
  });
  repairs.start('Greet me by name', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready', done.error);
  assert.equal(done.costUnknown, true);
  assert.equal(done.cost, 0.02, 'only what is known is shown as the cost');
  assert.equal(done.limitUsed, 0.32, 'the limit counts the unknown step at its upper bound');
  assert.equal(done.limit, 2);
});

// ---- Test integrity (stage 1, item 1.13) ----
const OTHER_TEST = "import { test } from 'node:test';\ntest('other part works', () => {});\n";
const NAMED = "export const greeting = (name = '') => (name ? 'Hello, ' + name : 'Hello');\n";
const GOOD_TEST = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greeting } from '../src/app/greeting.js';\ntest('greets by a made-up name', () => assert.equal(greeting('Testname'), 'Hello, Testname'));\n";

function integrityRepair({ request = 'Greet me by name', change, review = async () => ({ ok: true, problems: [] }) }) {
  const { home, history } = pretendFalcon({ 'test/other.test.js': OTHER_TEST });
  let writes = 0;
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: 'k' }), engineCli: () => null, price: NO_PRICE, review,
    write: async ({ dir }) => {
      writes += 1;
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), NAMED);
      change(dir);
      return { ok: true, said: 'Done.' };
    },
  });
  repairs.start(request, CHOICE, { agreed: true });
  return { repairs, writes: () => writes };
}

test('a good new test fails on the code before the change; the reviewer is told exactly what was checked', { skip, timeout: 120000 }, async () => {
  let told = null;
  const { repairs } = integrityRepair({
    change: (dir) => fs.writeFileSync(path.join(dir, 'test', 'named.test.js'), GOOD_TEST),
    review: async ({ checked }) => { told = checked; return { ok: true, problems: [] }; },
  });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready', done.error);
  assert.equal(done.integrity.ok, true);
  assert.ok(told.some((c) => /fail on the code before the change, as they should: test\/named\.test\.js/.test(c)), told.join(' | '));
  assert.ok(told.some((c) => /Passing tests: 2 before the change, 3 after it/.test(c)), told.join(' | '));
  assert.ok(told.includes('No test file was deleted.'));
});

test('a deleted test file is refused, even after the one correction', { skip, timeout: 120000 }, async () => {
  const { repairs, writes } = integrityRepair({ change: (dir) => fs.rmSync(path.join(dir, 'test', 'greeting.test.js'), { force: true }) });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'failed');
  assert.equal(writes(), 2, 'one correction');
  assert.match(done.error, /weakens Falcon's tests.*the test file test\/greeting\.test\.js was deleted/);
  assert.equal((await repairs.approve()).ok, false);
});

test('a test that is removed, skipped or marked as to do is refused', { skip, timeout: 180000 }, async () => {
  const removed = integrityRepair({ change: (dir) => fs.writeFileSync(path.join(dir, 'test', 'other.test.js'), "import { test } from 'node:test';\n") });
  const one = await until(removed.repairs, ['ready', 'failed']);
  assert.equal(one.phase, 'failed');
  assert.match(one.error, /test\/other\.test\.js has fewer tests than before \(1 before, 0 now\)/);

  const skipped = integrityRepair({ change: (dir) => fs.writeFileSync(path.join(dir, 'test', 'other.test.js'), OTHER_TEST.replace("test('other", "test.skip('other")) });
  const two = await until(skipped.repairs, ['ready', 'failed']);
  assert.equal(two.phase, 'failed');
  assert.ok(two.integrity.problems.some((p) => /now skips a test/.test(p)), two.integrity.problems.join(' | '));
  assert.ok(two.integrity.problems.some((p) => /fewer tests pass than before \(2 before, 1 now\)/.test(p)), two.integrity.problems.join(' | '));
  assert.ok(two.integrity.problems.some((p) => /more tests are skipped than before \(0 before, 1 now\)/.test(p)), two.integrity.problems.join(' | '));
});

test('a new test that also passes without the change is refused, so it cannot fake a green light', { skip, timeout: 120000 }, async () => {
  const { repairs } = integrityRepair({ change: (dir) => fs.writeFileSync(path.join(dir, 'test', 'always.test.js'), "import { test } from 'node:test';\ntest('always fine', () => {});\n") });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'failed');
  assert.match(done.error, /test\/always\.test\.js also passes without the change/);
});

test('when the owner asks to remove a test, its removal is allowed and said', { skip, timeout: 120000 }, async () => {
  const { repairs } = integrityRepair({ request: 'Remove the other test', change: (dir) => fs.rmSync(path.join(dir, 'test', 'other.test.js'), { force: true }) });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready', done.error);
  assert.ok(done.integrity.waived.some((p) => /test\/other\.test\.js was deleted/.test(p)));
  assert.ok(done.steps.some((s) => /You asked to change the tests/.test(s.text)));
});

// ---- No keys in a change (stage 1, item 1.12) ----
// Made-up keys only: none of these is a real key.
const OWNER_KEY = 'sk-or-v1-owner0000madeup1111value2222';
const FAKE_KEY = 'sk-or-v1-fake9999pattern8888only7777';
const diffOf = (file, added, removed = []) => `diff --git a/${file} b/${file}\nindex 1..2 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,3 +1,3 @@\n keep\n${removed.map((l) => `-${l}\n`).join('')}${added.map((l) => `+${l}\n`).join('')}`;

test('only added lines are scanned for keys; made-up keys may sit in test fixtures, the owner\'s real key nowhere', async () => {
  const { findSecrets } = await import('../src/app/repair.js');
  const knownSecrets = [OWNER_KEY];
  assert.deepEqual(findSecrets(diffOf('src/app/x.js', [`const k = '${FAKE_KEY}';`]), { knownSecrets }), [{ file: 'src/app/x.js', line: 2, kind: 'secret' }]);
  assert.deepEqual(findSecrets(diffOf('test/fixtures/keys.json', [`{ "key": "${FAKE_KEY}" }`]), { knownSecrets }), [], 'a made-up key in a fixture');
  assert.equal(findSecrets(diffOf('test/fixtures/keys.json', [`{ "key": "${OWNER_KEY}" }`]), { knownSecrets }).length, 1, 'the owner\'s key, even in a fixture');
  assert.equal(findSecrets(diffOf('src/app/x.js', ['const k = 1;'], [`const k = '${FAKE_KEY}';`]), { knownSecrets }).length, 0, 'a removed key is not added');
  assert.equal(findSecrets(diffOf('src/app/x.js', ['return { token: s.token, apiKey: process.env.OPENAI_API_KEY };', 'headers: { authorization: `Bearer ${key}` }']), { knownSecrets }).length, 0, 'code that names a key is not a key');
  assert.equal(findSecrets(diffOf('src/app/x.js', ['const password = "hunter2hunter2x9";']), { knownSecrets }).length, 1, 'a password written as a value');
});

test('the diff is masked before the reviewer and the window see it, and the code stays readable', async () => {
  const { maskDiff } = await import('../src/app/repair.js');
  const masked = maskDiff(diffOf('src/app/x.js', [`const k = '${FAKE_KEY}';`, `const mine = '${OWNER_KEY}';`, 'return { token: s.token };']), { knownSecrets: [OWNER_KEY] });
  assert.ok(!masked.includes(FAKE_KEY) && !masked.includes(OWNER_KEY), masked);
  assert.match(masked, /\[hidden\]/);
  assert.match(masked, /return \{ token: s\.token \};/);
  assert.match(masked, /^diff --git a\/src\/app\/x\.js b\/src\/app\/x\.js$/m);
});

test('a change that holds the owner\'s key waits for a decision but cannot be approved; nobody sees the key', { skip, timeout: 120000 }, async () => {
  const { SECRET_FOUND } = await import('../src/app/repair.js');
  const { home, history } = pretendFalcon();
  let reviewed = 0;
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: OWNER_KEY }), engineCli: () => null, price: NO_PRICE,
    write: async ({ dir }) => {
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), `export const KEY = '${OWNER_KEY}';\nexport const greeting = () => 'Hello, Farhod';\n`);
      return { ok: true, said: `I put ${OWNER_KEY} in greeting.js.` };
    },
    review: async () => { reviewed += 1; return { ok: true, problems: [] }; },
    switchTo: async () => { throw new Error('must not switch'); },
  });
  repairs.start('Greet me by name', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready');
  assert.equal(done.blocked, 'secret');
  assert.equal(done.error, SECRET_FOUND);
  assert.deepEqual(done.secrets.map((s) => [s.file, s.kind]), [['src/app/greeting.js', 'known']]);
  assert.equal(reviewed, 0, 'the change does not go to the reviewer');
  assert.ok(!JSON.stringify(done).includes(OWNER_KEY), 'the key is not in the status the window shows');
  assert.ok(!fs.readFileSync(path.join(home, '.falcon', 'repairs', `${done.id}.json`), 'utf8').includes(OWNER_KEY), 'nor in the saved record');
  const yes = await repairs.approve();
  assert.equal(yes.ok, false);
  assert.equal(yes.error, SECRET_FOUND);
  assert.equal(repairs.refuse().ok, true);
});

test('a made-up key in a test fixture does not stop a good change', { skip, timeout: 120000 }, async () => {
  const { home, history } = pretendFalcon();
  let seen = '';
  const repairs = createRepairs({
    home, history, keys: async () => ({ openrouter: OWNER_KEY }), engineCli: () => null, price: NO_PRICE,
    write: async ({ dir }) => {
      fs.writeFileSync(path.join(dir, 'src', 'app', 'greeting.js'), "export const greeting = () => 'Hello, Farhod';\n");
      fs.mkdirSync(path.join(dir, 'test', 'fixtures'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'test', 'fixtures', 'keys.json'), `{ "openrouter": "${FAKE_KEY}" }\n`);
      return { ok: true, said: 'Done.' };
    },
    review: async ({ diff }) => { seen = diff; return { ok: true, problems: [] }; },
  });
  repairs.start('Greet me by name', CHOICE, { agreed: true });
  const done = await until(repairs, ['ready', 'failed']);
  assert.equal(done.phase, 'ready', done.error);
  assert.equal(done.blocked, undefined);
  assert.ok(!seen.includes(FAKE_KEY), 'the reviewer still sees it masked');
  assert.match(seen, /test\/fixtures\/keys\.json/);
});
