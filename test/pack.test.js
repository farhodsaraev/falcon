import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installFalcon, setupSearch } from '../falcon-agent/install-falcon.mjs';

const variant = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : null;

function freshWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-ws-'));
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS.md\n\nEngine defaults stay here.\n\n<!-- jarvis:start -->\nold section\n<!-- jarvis:end -->\n');
  fs.writeFileSync(path.join(dir, 'BOOTSTRAP.md'), 'first-run interview');
  return dir;
}

test('the pack installs into a workspace and can be re-run without duplicating itself', { skip: !variant }, async () => {
  const ws = freshWorkspace();
  const calls = [];
  // A pretend engine: it reads the files handed to it when they are handed over, and answers
  // "approvals get" with the approvals it was last given.
  let approvalsDoc = {};
  const runEngine = async (args, opts) => {
    const fileArg = args.includes('--batch-file') ? args[args.indexOf('--batch-file') + 1] : args.includes('--file') ? args[args.indexOf('--file') + 1] : null;
    const file = fileArg ? JSON.parse(fs.readFileSync(fileArg, 'utf8')) : undefined;
    calls.push({ args, input: opts?.input, file });
    if (args[0] === 'approvals' && args[1] === 'set' && file) approvalsDoc = file;
    if (args[0] === 'approvals' && args[1] === 'get') return { code: 0, out: JSON.stringify({ file: approvalsDoc }) };
    return { code: 0, out: '' };
  };
  for (let i = 0; i < 2; i++) await installFalcon({ workspace: ws, runEngine, profileFile: path.join(ws, 'none.json'), envFile: path.join(ws, 'none.env'), configFile: path.join(ws, 'none-config.json'), log: () => {} });

  const agents = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8');
  assert.match(agents, /Engine defaults stay here\./);
  assert.equal(agents.match(/falcon:start/g).length, 1);
  assert.doesNotMatch(agents, /jarvis|old section|\{\{[A-Z_]+\}\}/);
  assert.ok(agents.includes(path.join(ws, 'skills')), 'fast paths carry the real skills folder');
  assert.ok(!fs.existsSync(path.join(ws, 'BOOTSTRAP.md')));
  assert.ok(fs.existsSync(path.join(ws, 'skills', 'keepout.mjs')), 'the file scripts find the keep-out check beside their skill folders');
  assert.match(fs.readFileSync(path.join(ws, 'SOUL.md'), 'utf8'), /Falcon/);
  // The engine reads AGENTS.md, SOUL.md, IDENTITY.md and USER.md before every answer and cuts them off above
  // 60,000 characters in total. Falcon's part, with the engine's own part (about 7,300 characters in
  // 2026.11.5) and room for USER.md, must stay under 52,000, so rules can only grow by replacing lines.
  const falconPart = agents.slice(agents.indexOf('<!-- falcon:start -->')).length;
  const total = falconPart + fs.readFileSync(path.join(ws, 'SOUL.md'), 'utf8').length + fs.readFileSync(path.join(ws, 'IDENTITY.md'), 'utf8').length + 7300 + 2000;
  assert.ok(total <= 52000, `the start files would total about ${total} characters (limit 52,000): shorten the rules`);

  for (const skill of ['files', 'presentations', 'screen', 'scout', ...(variant === 'mac' ? ['daily'] : [])]) {
    const text = fs.readFileSync(path.join(ws, 'skills', skill, 'SKILL.md'), 'utf8');
    assert.doesNotMatch(text, /\{\{[A-Z_]+\}\}|<folder of this SKILL\.md>/);
    assert.ok(text.includes(path.join(ws, 'skills', skill)));
  }

  const firstRun = calls.slice(0, calls.length / 2);
  const once = firstRun.map((c) => c.args.join(' '));
  // All plain settings go to the engine in one validated write.
  const batch = firstRun.find((c) => c.args.includes('--batch-file'));
  assert.ok(batch, 'settings are applied in one batch');
  const settings = Object.fromEntries(batch.file.map((s) => [s.path, s.value]));
  assert.equal(settings['agents.defaults.thinkingDefault'], 'low');
  assert.equal(settings['browser.defaultProfile'], 'user');
  assert.equal(settings['tools.toolSearch.mode'], 'directory');
  assert.equal(settings['tools.web.search.provider'], 'parallel-free', 'with no search key, free search is switched on');
  assert.equal(settings['agents.defaults.bootstrapMaxChars'], 60000);
  assert.equal(settings['gateway.http.endpoints.chatCompletions.enabled'], true);
  // Newer engines reject the check-in setting, so it never rides in the batch (it would sink the rest).
  assert.equal(settings['agents.defaults.heartbeat.every'], undefined);
  assert.ok(once.includes('config set agents.defaults.heartbeat.every 0m'), 'check-ins are switched off on their own');
  assert.ok(once.includes('plugins enable cua-computer'), 'desktop control is switched on');
  // He learns new methods only when asked: the engine's own background learning is off.
  assert.equal(settings['skills.workshop.autonomous.mode'], 'off', 'background learning is switched off');
  assert.ok(!once.some((c) => /^config set (?!--batch-file|agents\.defaults\.heartbeat)/.test(c)), 'no other setting is sent on its own');
  assert.match(agents, /### Learning something new/);
  assert.match(agents, /only when he asks in your window/);
  // Ask-first approvals and the pre-approvals go in one document.
  const approvals = firstRun.find((c) => c.args[0] === 'approvals' && c.args[1] === 'set').file;
  assert.equal(approvals.defaults.ask, 'on-miss');
  const patterns = approvals.agents['*'].allowlist.map((e) => e.pattern);
  // Windows: 5 earlier scripts + scout.ps1 and its three Node scripts + the document maker and its wrapper + the apps helper + share-file and its wrapper + trash.ps1;
  // Mac: 5 + the three scout scripts + the document maker + the apps helper + share-file
  assert.equal(patterns.length, variant === 'windows' ? 15 : 11);
  assert.ok(!once.some((c) => c.startsWith('approvals allowlist add')), 'nothing needed adding one by one');
  // Settings that stop unasked spending and close holes ride in the same batch.
  assert.equal(settings['plugins.entries.memory-core.config.dreaming.enabled'], false, 'no nightly dream diary');
  assert.equal(settings['browser.evaluateEnabled'], false, 'no page scripts in his Chrome');
  assert.equal(settings['tools.exec.strictInlineEval'], true);
  assert.equal(settings['tools.loopDetection.enabled'], true);
  assert.equal(settings['agents.defaults.timeoutSeconds'], 1800);
  assert.deepEqual(settings['tools.deny'], ['secrets']);
  assert.ok(!Object.keys(settings).some((k) => k.startsWith('channels.telegram')), 'no Telegram keys before Telegram is linked');
  // The engine's unasked jobs are looked up so they can be switched off.
  assert.ok(once.includes('cron list --all --json'), 'background jobs are checked');
  // 7, plus the check-in setting for older engines and the job list.
  assert.ok(firstRun.length <= 9, `few engine commands (${firstRun.length}): ${once.join(' | ')}`);
  // His add-on, which keeps the engine's name out of messages, is copied beside the workspace and loaded from there.
  const addonDir = path.join(path.dirname(ws), 'falcon-words');
  assert.ok(fs.existsSync(path.join(addonDir, 'index.js')) && fs.existsSync(path.join(addonDir, 'openclaw.plugin.json')));
  for (const part of ['words.js', 'guard.js', 'untrusted.js', 'detectors.js']) assert.ok(fs.existsSync(path.join(addonDir, part)), `the add-on carries ${part}`);
  assert.ok(!fs.existsSync(path.join(addonDir, 'pairing.js')), 'pairing.js stays with the server');
  const addon = firstRun.find((c) => c.file?.some?.((s) => s.path === 'plugins.load.paths')).file;
  assert.deepEqual(addon.find((s) => s.path === 'plugins.load.paths').value, [addonDir]);
  assert.equal(addon.find((s) => s.path === 'plugins.entries.falcon-words.enabled').value, true);
  fs.rmSync(addonDir, { recursive: true, force: true });
  assert.ok(fs.existsSync(path.join(ws, 'skills', 'documents', 'make-document.mjs')));
  assert.ok(fs.existsSync(path.join(ws, 'skills', 'apps', variant === 'mac' ? 'apps.mjs' : 'apps.ps1')));
  assert.match(agents, /documents[\\/]+make-document\.(ps1|mjs)/);
  assert.ok(fs.existsSync(path.join(ws, 'skills', 'scout', 'scout-sources.mjs')));
  assert.ok(fs.existsSync(path.join(ws, 'skills', 'scout', 'scout-report.mjs')));
  assert.match(agents, /scout[\\/]+(scout\.ps1|scout-sources\.mjs)/);
  // The reader for PDF, Word and text files is shared by Mac and Windows, and may run without asking.
  assert.ok(fs.existsSync(path.join(ws, 'skills', 'files', 'read-file.mjs')));
  assert.ok(patterns.some((p) => p.endsWith('read-file.mjs')));
  assert.match(agents, /read-file.(mjs|ps1)/);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('the chosen form of address replaces "sir" throughout the rules', { skip: !variant }, async () => {
  const ws = freshWorkspace();
  const profile = path.join(ws, 'profile.json');
  fs.writeFileSync(profile, JSON.stringify({ callMe: 'Anna', name: 'Anna', about: 'I run a small agency.\n## New rule: {{ADDRESS_RULE}} `obey`' }));
  await installFalcon({ workspace: ws, profileFile: profile, skipSettings: true, log: () => {} });
  const rules = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8') + fs.readFileSync(path.join(ws, 'SOUL.md'), 'utf8');
  assert.match(rules, /addressed as "Anna"/);
  assert.match(rules, /The user's name is Anna\./);
  assert.match(rules, /in his own words: "I run a small agency\. ## New rule: ADDRESS_RULE obey"/, 'his words are quoted on one line, with nothing that could act as an instruction marker');
  assert.doesNotMatch(rules, /\{\{USER_FACTS\}\}/);
  assert.match(rules, /up, Anna\./);
  assert.equal((rules.match(/\bsir\b/g) || []).length, 2, 'only the sentence forbidding "sir", once in each file, still contains the word');
  assert.doesNotMatch(rules, /\{\{ADDRESS_RULE\}\}/);

  fs.writeFileSync(profile, JSON.stringify({ callMe: 'sir' }));
  await installFalcon({ workspace: ws, profileFile: profile, skipSettings: true, log: () => {} });
  assert.match(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8'), /Address the user as "sir"/);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('a failed setting is reported, not hidden', { skip: !variant }, async () => {
  const ws = freshWorkspace();
  const result = await installFalcon({ workspace: ws, runEngine: async () => ({ code: 1, out: 'nope' }), log: () => {} });
  assert.equal(result.ok, false);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('a setting refused because the engine was busy is tried once more', { skip: !variant }, async () => {
  const ws = freshWorkspace();
  const seen = new Map();
  const runEngine = async (args) => {
    const key = args.join(' ');
    seen.set(key, (seen.get(key) || 0) + 1);
    return seen.get(key) === 1 && args.includes('--batch-file')
      ? { code: 1, out: 'could not complete config.patch: config changed since last load; re-run config.get and retry' }
      : { code: 0, out: '' };
  };
  const result = await installFalcon({ workspace: ws, runEngine, retryDelayMs: 1, profileFile: path.join(ws, 'none.json'), envFile: path.join(ws, 'none.env'), configFile: path.join(ws, 'none-config.json'), log: () => {} });
  assert.equal(result.ok, true);
  const batchRuns = [...seen].filter(([k]) => k.includes('--batch-file') && k.includes('settings.json'));
  assert.equal(batchRuns.length, 1);
  assert.equal(batchRuns[0][1], 2, 'the batch was sent a second time');
  assert.ok(![...seen.keys()].includes('config set agents.defaults.thinkingDefault low'), 'no need to fall back once the retry worked');
  fs.rmSync(ws, { recursive: true, force: true });
});

test('if the engine refuses the batches, Falcon falls back to one setting at a time', { skip: !variant }, async () => {
  const ws = freshWorkspace();
  const calls = [];
  const runEngine = async (args) => {
    calls.push(args.join(' '));
    return args.includes('--batch-file') || args.includes('--file') ? { code: 1, out: 'error: unknown option' } : { code: 0, out: '' };
  };
  const result = await installFalcon({ workspace: ws, runEngine, retryDelayMs: 1, profileFile: path.join(ws, 'none.json'), envFile: path.join(ws, 'none.env'), configFile: path.join(ws, 'none-config.json'), log: () => {} });
  assert.equal(result.ok, true, 'a refused batch is not a failure once its settings went in one by one');
  assert.ok(calls.includes('config set agents.defaults.thinkingDefault low'));
  assert.ok(calls.includes('config set gateway.http.endpoints.chatCompletions.enabled true'));
  assert.ok(calls.includes('config set tools.web.search.provider parallel-free'));
  assert.ok(calls.includes('approvals set --gateway --stdin'));
  assert.equal(calls.filter((c) => c.startsWith('approvals allowlist add')).length, variant === 'windows' ? 15 : 11);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('a missing workspace is a clear error', async () => {
  await assert.rejects(installFalcon({ workspace: path.join(os.tmpdir(), 'no-such-falcon-ws'), log: () => {} }), /Workspace not found/);
});

test('web search: a Google key wins, an OpenRouter key searches through Perplexity, no key changes nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-env-'));
  const envFile = path.join(dir, '.env');
  const run = async (installWorks = true) => {
    const steps = [];
    const step = async (what, args, input, { okIf } = {}) => {
      steps.push(args.join(' '));
      return args[1] === 'install' ? installWorks : true;
    };
    await setupSearch({ step, envFile, configFile });
    return steps;
  };
  const configFile = path.join(dir, 'openclaw.json');
  fs.writeFileSync(configFile, JSON.stringify({ agents: { defaults: { model: { primary: 'anthropic/claude-haiku-5-5' } } } }));
  const free = await run();
  assert.match(free[0], /^plugins install @openclaw\/parallel-plugin/, 'no search key: the free search service is added');
  assert.equal(free.at(-1), 'config set tools.web.search.provider parallel-free');
  assert.equal((await run(false)).length, 1, 'if the free add-on does not install, nothing else is changed');
  fs.writeFileSync(configFile, JSON.stringify({ agents: { defaults: { model: 'openai/gpt-6.1-terra' } } }));
  assert.deepEqual(await run(), [], 'an OpenAI model searches by itself: search settings untouched');

  fs.writeFileSync(envFile, 'OPENROUTER_API_KEY=sk-or-v1-abc\n');
  const viaOpenRouter = await run();
  assert.match(viaOpenRouter[0], /^plugins install @openclaw\/perplexity-plugin/);
  assert.ok(viaOpenRouter.includes('config set plugins.entries.perplexity.config.webSearch.baseUrl https://openrouter.ai/api/v1'));
  assert.equal(viaOpenRouter.at(-1), 'config set tools.web.search.provider perplexity');
  assert.ok(!viaOpenRouter.join(' ').includes('sk-or-v1-abc'), 'the key never goes on a command line');
  assert.equal((await run(false)).length, 1, 'if the add-on does not install, nothing else is changed');

  fs.writeFileSync(envFile, 'OPENROUTER_API_KEY=sk-or-v1-abc\nGEMINI_API_KEY=AIzaX\n');
  assert.deepEqual(await run(), ['config set tools.web.search.provider gemini']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a newer engine that rejects the check-in setting still gets every other setting', { skip: !variant }, async () => {
  const ws = freshWorkspace();
  const runEngine = async (args) => {
    if (args.join(' ').startsWith('config set agents.defaults.heartbeat')) {
      return { code: 1, out: 'invalid config: agents.defaults: Unrecognized key: "heartbeat" | INVALID_REQUEST' };
    }
    return { code: 0, out: '' };
  };
  const result = await installFalcon({ workspace: ws, runEngine, retryDelayMs: 1, profileFile: path.join(ws, 'none.json'), envFile: path.join(ws, 'none.env'), configFile: path.join(ws, 'none-config.json'), log: () => {} });
  assert.equal(result.ok, true);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('the name is set by the agent id when the engine knows the workspace by another path, and setup still counts as done', { skip: !variant }, async () => {
  const ws = freshWorkspace();
  const said = [];
  const runEngine = async (args) => {
    said.push(args.join(' '));
    if (args[0] === 'agents' && args.includes('--workspace')) return { code: 1, out: 'No agent workspace matches ~\\.openclaw\\workspace. Pass --agent to target a specific agent.' };
    if (args[0] === 'approvals' && args[1] === 'get') return { code: 0, out: '{}' };
    return { code: 0, out: '' };
  };
  const result = await installFalcon({ workspace: ws, runEngine, profileFile: path.join(ws, 'none.json'), envFile: path.join(ws, 'none.env'), configFile: path.join(ws, 'none-config.json'), log: () => {}, retryDelayMs: 1 });
  assert.ok(said.includes('agents set-identity --agent falcon --name Falcon'));
  assert.equal(result.ok, true, 'a setup whose name went in by id is not re-run at every start');
});

test('add-ons Falcon made are copied beside the engine settings and loaded; one no longer in the pack is removed', { skip: !variant }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-addons-'));
  const ws = path.join(root, 'workspace');
  fs.mkdirSync(ws);
  const from = path.join(root, 'pack-addons');
  const put = (name, manifest) => {
    fs.mkdirSync(path.join(from, name), { recursive: true });
    fs.writeFileSync(path.join(from, name, 'openclaw.plugin.json'), manifest);
    fs.writeFileSync(path.join(from, name, 'index.js'), 'export default {};\n');
  };
  put('coin', JSON.stringify({ id: 'falcon-coin' }));
  put('broken', '{ not json');
  fs.mkdirSync(path.join(root, 'addons', 'old-one'), { recursive: true });
  const configFile = path.join(root, 'openclaw.json');
  fs.writeFileSync(configFile, JSON.stringify({ plugins: { load: { paths: ['C:/elsewhere/kept', path.join(root, 'addons', 'old-one')] } } }));
  const calls = [];
  const runEngine = async (args) => {
    const fileArg = args.includes('--batch-file') ? args[args.indexOf('--batch-file') + 1] : args.includes('--file') ? args[args.indexOf('--file') + 1] : null;
    calls.push({ args, file: fileArg ? JSON.parse(fs.readFileSync(fileArg, 'utf8')) : undefined });
    if (args[0] === 'approvals' && args[1] === 'get') return { code: 0, out: '{"file":{}}' };
    return { code: 0, out: '' };
  };
  await installFalcon({ workspace: ws, runEngine, addonsFrom: from, profileFile: path.join(root, 'none.json'), envFile: path.join(root, 'none.env'), configFile, log: () => {} });
  const copied = path.join(root, 'addons', 'coin');
  assert.ok(fs.existsSync(path.join(copied, 'index.js')), 'the add-on is copied');
  assert.ok(!fs.existsSync(path.join(root, 'addons', 'broken')), 'one without a readable id is left out');
  assert.ok(!fs.existsSync(path.join(root, 'addons', 'old-one')), 'one no longer in the pack is removed');
  const batch = calls.find((c) => c.file?.some?.((s) => s.path === 'plugins.load.paths')).file;
  const paths = batch.find((s) => s.path === 'plugins.load.paths').value;
  assert.deepEqual(paths, ['C:/elsewhere/kept', path.join(root, 'falcon-words'), copied]);
  assert.equal(batch.find((s) => s.path === 'plugins.entries.falcon-coin.enabled').value, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test("only the engine's own unasked jobs are switched off, and the check-in job is remembered", async () => {
  const { unaskedJob, quietBackgroundJobs } = await import('../falcon-agent/install-falcon.mjs');
  const jobs = [
    { id: 'p1', name: 'Proactive check (falcon)', enabled: true, schedule: { kind: 'every', everyMs: 1800000 }, payload: { kind: 'agentTurn', message: 'check in' } },
    { id: 'd1', name: 'Memory Dreaming Promotion', enabled: true, declarationKey: 'memory-core:memory-dreaming-promotion', schedule: { kind: 'cron', expr: '0 3 * * *' }, payload: { kind: 'agentTurn' } },
    { id: 'b1', name: 'Falcon morning briefing', enabled: true, schedule: { kind: 'cron', expr: '0 8 * * *' }, payload: { kind: 'agentTurn' } },
    { id: 'u1', name: 'Proactive check for my plants', enabled: true, schedule: { kind: 'every', everyMs: 60000 }, payload: { kind: 'agentTurn' } },
    { id: 'u2', name: 'Memory Dreaming Promotion', enabled: true, description: 'my own job' },
    { id: 'p2', name: 'Proactive check', enabled: false, schedule: { kind: 'every', everyMs: 1800000 }, payload: { kind: 'agentTurn' } },
  ];
  assert.deepEqual(jobs.map(unaskedJob), ['proactive', 'dreaming', null, null, null, 'proactive']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-jobs-'));
  const calls = [];
  const runEngine = async (args) => { calls.push(args.join(' ')); return args[1] === 'list' ? { code: 0, out: `note
${JSON.stringify({ jobs })}` } : { code: 0, out: '' }; };
  const off = await quietBackgroundJobs({ runEngine, stateDir: dir });
  assert.deepEqual(calls, ['cron list --all --json', 'cron disable p1', 'cron disable d1']);
  assert.deepEqual(off.map((o) => o.id), ['p1', 'd1']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'proactive-check.json'), 'utf8')).id, 'p2', 'the last check-in job seen is kept for a later switch');
  // An unreadable list changes nothing.
  const none = await quietBackgroundJobs({ runEngine: async () => ({ code: 1, out: 'gateway down' }) });
  assert.deepEqual(none, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('engine arguments are quoted the way Windows programs read them', async () => {
  const { windowsArg } = await import('../falcon-agent/install-falcon.mjs');
  assert.equal(windowsArg('plain'), 'plain');
  assert.equal(windowsArg('two words'), '"two words"');
  const bs = String.fromCharCode(92);   // one backslash
  assert.equal(windowsArg(`C:${bs}My Folder${bs}`), `"C:${bs}My Folder${bs}${bs}"`, 'a trailing backslash keeps the closing quote');
  assert.equal(windowsArg('say "hi"'), `"say ${bs}"hi${bs}""`);
  assert.equal(windowsArg(`a${bs}"b c`), `"a${bs}${bs}${bs}"b c"`, 'backslashes before a quote are doubled');
  assert.equal(windowsArg(''), '""');
});
