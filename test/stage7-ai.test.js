// Stage 7 of the Nod plan, items 7.4, 7.5, 7.7 and 7.8: the AI's health, a withdrawn model replaced, the keys
// Falcon holds, and "which AI does what". Every engine and every AI service here is a stand-in: nothing real
// starts and no AI credit is spent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, judgeHealth, healthView, labelEnding, engineFailureCopy, mayBeEngineFailureCopy, removeEnvKey, HEALTH_TEXT } from '../src/app/server.js';
import { installFalcon } from '../falcon-agent/install-falcon.mjs';

const EXPIRED = 'My AI key has expired or was refused. Paste a new one in Settings, under AI key.';
const OPENAI_KEY = 'sk-proj-' + 'abcdefghijklmnopqrstuvwxyz0123WXYZ';
const OR_KEY = ['sk-or-', 'v1-', 'abcdefghijklmnopqrstuvwxyz0123', 'OR42'].join('');   // built at run time: no key-shaped text in the repo

// What `models status --check --json` says, in the shape of the pinned engine (2026.11.5).
function status({ model = 'openai/gpt-6.1-terra', profiles = [{ profileId: 'openai:api-key', provider: 'openai', type: 'api_key', status: 'static' }], unusable = [], missing = [], issues = [], fallbacks = [] } = {}) {
  return {
    defaultModel: model, resolvedDefault: model, fallbacks,
    auth: {
      missingProvidersInUse: missing, modelRouteIssues: issues, unusableProfiles: unusable,
      providers: [{ provider: 'openai', profiles: { count: 1, labels: ['openai:api-key=sk-proj-...0123WXYZ'] } }],
      oauth: { profiles },
    },
  };
}

test('7.4 judge: each engine verdict becomes one state and one plain reason', () => {
  assert.deepEqual(judgeHealth(0, status()), { state: 'ok', reason: '' });
  assert.deepEqual(judgeHealth(1, status({ missing: ['openai'] })), { state: 'bad', reason: 'no-ai' });
  assert.deepEqual(judgeHealth(0, status({ unusable: [{ profileId: 'openai:api-key', provider: 'openai', kind: 'cooldown', reason: 'auth' }] })), { state: 'bad', reason: 'key-refused' });
  assert.deepEqual(judgeHealth(0, status({ unusable: [{ profileId: 'openai:api-key', provider: 'openai', kind: 'disabled', reason: 'billing' }] })), { state: 'bad', reason: 'no-credit' });
  assert.deepEqual(judgeHealth(0, status({ unusable: [{ profileId: 'openai:api-key', provider: 'openai', kind: 'cooldown', reason: 'rate_limit' }] })), { state: 'warn', reason: 'busy' });
  assert.deepEqual(judgeHealth(1, status({ profiles: [{ profileId: 'openai-codex:me', provider: 'openai-codex', type: 'oauth', status: 'expired' }] })), { state: 'bad', reason: 'signin-expired' });
  assert.deepEqual(judgeHealth(2, status({ profiles: [{ profileId: 'openai-codex:me', provider: 'openai-codex', type: 'oauth', status: 'expiring' }] })), { state: 'warn', reason: 'expiring' });
  assert.deepEqual(judgeHealth(1, status({ issues: [{ kind: 'indeterminate', provider: 'openai', model: 'gpt-6.1-terra', message: 'Auth readiness could not be confirmed for openai/gpt-6.1-terra.' }] })), { state: 'warn', reason: 'unconfirmed' });
  // The codex harness is switched off on purpose for key owners: that "indeterminate" note alone is not a problem.
  assert.deepEqual(judgeHealth(1, status({ issues: [{ kind: 'indeterminate', provider: 'openai', model: 'gpt-6.1-terra', message: 'No enabled plugin owns agent harness codex.' }] })), { state: 'ok', reason: '' });
  assert.deepEqual(judgeHealth(1, status({ issues: [{ kind: 'incompatible', provider: 'openai', model: 'x', message: 'Model not found: openai/x' }] })), { state: 'bad', reason: 'model-gone' });
  assert.deepEqual(judgeHealth(1, null), { state: 'unknown', reason: '' });
  // Another provider's resting key does not make the one in use look bad.
  assert.deepEqual(judgeHealth(0, status({ unusable: [{ profileId: 'openrouter:default', provider: 'openrouter', reason: 'auth' }] })), { state: 'ok', reason: '' });
  const view = healthView({ label: 'GPT-6.1 Terra', state: 'bad', reason: 'key-refused', keyHash: 'abc' });
  assert.deepEqual(view, { label: 'GPT-6.1 Terra', state: 'bad', reason: 'key-refused', text: EXPIRED, fix: true });
  assert.equal(HEALTH_TEXT['key-refused'], EXPIRED);
  assert.equal(healthView({ state: 'warn', reason: 'unconfirmed' }).fix, false, 'no Fix banner for a mere doubt');
});

test('7.4 the engine\'s own failure sentences are recognised, also while they arrive', () => {
  assert.equal(engineFailureCopy('⚠️ The AI service needs a short break. Please try again in a few minutes.'), 'rate_limited');
  assert.equal(engineFailureCopy('The AI service isn\'t accepting your login. Sign in again under Models.'), 'key_rejected');
  assert.equal(engineFailureCopy('The weather today is fine.'), '');
  assert.equal(mayBeEngineFailureCopy('⚠️ The AI ser'), true);
  assert.equal(mayBeEngineFailureCopy('The weather'), false);
  assert.equal(labelEnding('openai:api-key=sk-proj-...0123WXYZ'), 'WXYZ');
  assert.equal(labelEnding('openai-codex:me=OAuth (me@example.com)'), '');
});

test('7.7 removeEnvKey takes out one line and keeps the rest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-env-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'A=1\nOPENROUTER_API_KEY=x\nGEMINI_API_KEY=y\n');
  assert.equal(removeEnvKey(file, 'OPENROUTER_API_KEY'), true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'A=1\nGEMINI_API_KEY=y\n');
  assert.equal(removeEnvKey(file, 'OPENROUTER_API_KEY'), false);
  assert.equal(removeEnvKey(path.join(dir, 'none.env'), 'X'), false);
});

// One Falcon with a stand-in engine. `doc` is what the engine's check says; `chatSays` what the AI streams.
async function falcon({ doc = status(), code = 0, chatSays = null, offered = [], prices = {}, envLines = [`OPENROUTER_API_KEY=${OR_KEY}`], voice = OPENAI_KEY, model = 'openai/gpt-6.1-terra' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-stage7-'));
  fs.writeFileSync(path.join(dir, '.env'), `${envLines.join('\n')}\n`);
  const config = { agents: { defaults: { model: { primary: model, fallbacks: doc.fallbacks || [] }, thinkingDefault: 'low' } } };
  const writeConfig = () => fs.writeFileSync(path.join(dir, 'openclaw.json'), JSON.stringify(config));
  writeConfig();
  let voiceKey = voice;
  const did = [];
  const loggedOut = new Set();
  const check = { doc, code };
  const server = await startServer({ engine: {
    fastLane: async () => null,
    directLine: null,
    healthGapMs: 0,
    profileFile: () => path.join(dir, 'profile.json'),
    envFile: () => path.join(dir, '.env'),
    scoutProgressFile: () => path.join(dir, 'scout.json'),
    readGateway: () => ({ port: 1, token: 'gw' }),
    engineReady: async () => true,
    voiceKey: { get: async () => voiceKey, set: async (k) => { voiceKey = k; }, clear: async () => { voiceKey = null; } },
    setupSearch: async () => { did.push('setup search'); },
    priceFor: async (m) => (m in prices ? { input: prices[m], output: prices[m] } : null),
    runEngine: async (args) => {
      if (args[0] === 'approvals') return { code: 0, out: '{"approvals":[]}' };
      did.push(args.join(' '));
      if (args[2] === 'logout') loggedOut.add(args[3]);
      if (args.join(' ') === 'models status --check --json') return { code: check.code, out: `(node) a warning\n${JSON.stringify(check.doc)}` };
      if (args[0] === 'models' && args[1] === 'set') { config.agents.defaults.model.primary = args[2]; writeConfig(); }
      if (args.join(' ') === 'models fallbacks list --json') return { code: 0, out: JSON.stringify({ fallbacks: config.agents.defaults.model.fallbacks }) };
      if (args[0] === 'models' && args[1] === 'fallbacks' && args[2] === 'remove') config.agents.defaults.model.fallbacks = config.agents.defaults.model.fallbacks.filter((m) => m !== args[3]);
      if (args[0] === 'models' && args[1] === 'fallbacks' && args[2] === 'add') config.agents.defaults.model.fallbacks.push(args[3]);
      if (args.join(' ') === 'models auth list --json') return { code: 0, out: JSON.stringify({ profiles: check.doc.auth.oauth.profiles.filter((p) => !loggedOut.has(p.profileId)) }) };
      return { code: 0, out: '' };
    },
    fetch: async (url) => {
      url = String(url);
      if (url.endsWith('/api/v1/key')) return new Response(JSON.stringify({ data: { limit_remaining: 4 } }));
      if (url.endsWith('/api/v1/credits')) return new Response(JSON.stringify({ data: { total_credits: 10, total_usage: 1 } }));
      if (url === 'https://openrouter.ai/api/v1/models' || url === 'https://api.openai.com/v1/models') return new Response(JSON.stringify({ data: offered.map((id) => ({ id })) }));
      if (url.includes('/v1/chat/completions')) {
        const lines = chatSays || [{ choices: [{ delta: { content: 'Hello, sir.' } }] }];
        return new Response(lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join('') + 'data: [DONE]\n\n', { status: 200 });
      }
      throw new Error(`unexpected ${url}`);
    },
  } });
  const base = `http://127.0.0.1:${server.port}`;
  const call = async (method, route, body) => (await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': server.token }, body: body ? JSON.stringify(body) : undefined })).json();
  const chat = async () => (await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': server.token }, body: JSON.stringify({ text: 'Hi' }) })).text();
  return { server, base, call, chat, did, check, config, dir, voice: () => voiceKey };
}
const spoken = (text) => [...text.matchAll(/event: delta\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]).text).join('');
const errorOf = (text) => JSON.parse((/event: error\ndata: (.*)\n/.exec(text) || [])[1] || 'null');
async function readUntil(reader, pattern, limitMs = 5000) {
  let got = '';
  const until = Date.now() + limitMs;
  while (!pattern.test(got) && Date.now() < until) {
    const next = await Promise.race([reader.read(), new Promise((r) => setTimeout(() => r({ value: new Uint8Array() }), 200))]);
    if (next.done) break;
    got += new TextDecoder().decode(next.value);
  }
  return got;
}

test('7.4 an expired key: the check says so in Falcon\'s words, pushes it, and replays it to a window that connects', async () => {
  const f = await falcon({ doc: status({ unusable: [{ profileId: 'openai:api-key', provider: 'openai', kind: 'cooldown', reason: 'auth' }] }) });
  try {
    const view = await f.call('POST', '/api/model/check');
    assert.deepEqual(view, { label: 'GPT-6.1 Terra', state: 'bad', reason: 'key-refused', text: EXPIRED, fix: true });
    assert.ok(f.did.includes('models status --check --json'));
    assert.ok(!f.did.some((d) => /--probe/.test(d)), 'no live probe: it may cost');
    const events = await fetch(`${f.base}/api/events?token=${f.server.token}`);
    const reader = events.body.getReader();
    const first = await readUntil(reader, /event: model/);
    assert.match(first, /event: model\ndata: .*"reason":"key-refused"/);
    // Fixed: the next check pushes the good news.
    f.check.doc = status();
    await f.call('POST', '/api/model/check');
    const pushed = await readUntil(reader, /"state":"ok"/);
    assert.match(pushed, /event: model\ndata: \{"label":"GPT-6.1 Terra","state":"ok"/);
    await reader.cancel();
  } finally { await f.server.close(); }
});

test('7.4 the engine\'s "short break" answer for an expired key is replaced by the plain sentence', async () => {
  const f = await falcon({
    doc: status({ unusable: [{ profileId: 'openai:api-key', provider: 'openai', kind: 'cooldown', reason: 'auth' }] }),
    chatSays: ['⚠️ The AI ', 'service needs a short break. ', 'Please try again in a few minutes.'].map((t) => ({ choices: [{ delta: { content: t } }] })),
  });
  try {
    const text = await f.chat();
    assert.equal(spoken(text), '', 'the engine\'s sentence never reaches the window');
    assert.match(errorOf(text).text, new RegExp(`^${EXPIRED.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    // An ordinary answer still streams.
    const g = await falcon();
    try { assert.equal(spoken(await g.chat()).trim(), 'Hello, sir.'); } finally { await g.server.close(); }
  } finally { await f.server.close(); }
});

test('7.7 the keys Falcon holds: last 4 characters only, what each is used for, and its state', async () => {
  const f = await falcon({ envLines: [`OPENROUTER_API_KEY=${OR_KEY}`, 'GEMINI_API_KEY=AIzaabcdefghijklmnopqrstuvwxyz0123456G00G'] });
  try {
    const { keys } = await f.call('GET', '/api/keys');
    const raw = JSON.stringify(keys);
    for (const secret of [OPENAI_KEY, OR_KEY, 'AIzaabcdefghij']) assert.ok(!raw.includes(secret), 'never a whole key');
    const openai = keys.find((k) => k.provider === 'openai');
    assert.deepEqual(openai, { provider: 'openai', name: 'OpenAI', ending: 'WXYZ', uses: ['thinking', 'voice', 'coding'], state: 'ok' }, 'the engine\'s key and the voice key are one');
    assert.deepEqual(keys.find((k) => k.provider === 'openrouter'), { provider: 'openrouter', name: 'OpenRouter', ending: 'OR42', uses: [], state: 'ok' });
    assert.deepEqual(keys.find((k) => k.provider === 'google'), { provider: 'google', name: 'Google', ending: 'G00G', uses: ['search'], state: 'ok' });
  } finally { await f.server.close(); }
});

test('7.7 removing the key Falcon thinks with: engine stopped, signed out, key forgotten, a tested model of a remaining key set', async () => {
  const doc = status({ profiles: [
    { profileId: 'openai:api-key', provider: 'openai', type: 'api_key', status: 'static' },
    { profileId: 'openrouter:default', provider: 'openrouter', type: 'api_key', status: 'static' },
  ] });
  const f = await falcon({ doc });
  try {
    assert.equal((await f.call('POST', '/api/keys/remove', { provider: 'chatgpt' })).ok, false, 'a sign-in has its own button');
    assert.equal((await f.call('POST', '/api/keys/remove', { provider: 'x' })).ok, false);
    f.did.length = 0;
    const r = await f.call('POST', '/api/keys/remove', { provider: 'openai' });
    assert.equal(r.ok, true);
    assert.match(r.text, /^OpenAI key removed\. I now think with Claude Haiku 5\.5, on your OpenRouter key\.$/);
    assert.equal(f.did[0], 'gateway stop --force');
    assert.ok(f.did.includes('models auth logout openai:api-key --yes'));
    assert.ok(!f.did.includes('models auth logout openrouter:default --yes'));
    assert.ok(f.did.includes('models set openrouter/anthropic/claude-haiku-5.5'));
    assert.ok(f.did.indexOf('gateway start') > f.did.indexOf('models set openrouter/anthropic/claude-haiku-5.5'));
    assert.equal(f.voice(), null, 'the voice key is forgotten');
    // The OpenRouter key: its line goes from the engine's file and web search is set up again.
    f.did.length = 0;
    const s = await f.call('POST', '/api/keys/remove', { provider: 'openrouter' });
    assert.equal(s.ok, true);
    assert.doesNotMatch(fs.readFileSync(path.join(f.dir, '.env'), 'utf8'), /OPENROUTER_API_KEY/);
    assert.ok(f.did.includes('setup search'));
    assert.match(s.text, /no AI key left/);
  } finally { await f.server.close(); }
});

test('7.5 a withdrawn model: the next tested model the key still offers, never a dearer one, told once', async () => {
  const gone = [{ error: { message: 'model_not_found: The model does not exist', type: 'invalid_request_error', code: 'model_not_found' } }];
  // Thinking with the dearer tested model; the cheaper tested one is still offered: switch.
  const f = await falcon({ model: 'openrouter/openai/gpt-6.1-terra', doc: status({ model: 'openrouter/openai/gpt-6.1-terra' }), chatSays: gone,
    offered: ['anthropic/claude-haiku-5.5'], prices: { 'openrouter/openai/gpt-6.1-terra': 10, 'openrouter/anthropic/claude-haiku-5.5': 1 } });
  try {
    const events = await fetch(`${f.base}/api/events?token=${f.server.token}`);
    const reader = events.body.getReader();
    await f.chat();
    const told = await readUntil(reader, /event: notice/);
    assert.match(told, /no longer offered.*I now think with Claude Haiku 5\.5/);
    assert.ok(f.did.includes('models set openrouter/anthropic/claude-haiku-5.5'));
    await f.chat();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(f.did.filter((d) => d.startsWith('models set')).length, 1, 'once');
    await reader.cancel();
  } finally { await f.server.close(); }
  // Thinking with the cheap one; only the dearer is offered: no switch, the owner is asked to choose.
  const g = await falcon({ model: 'openrouter/anthropic/claude-haiku-5.5', doc: status({ model: 'openrouter/anthropic/claude-haiku-5.5' }), chatSays: gone,
    offered: ['openai/gpt-6.1-terra'], prices: { 'openrouter/openai/gpt-6.1-terra': 10, 'openrouter/anthropic/claude-haiku-5.5': 1 } });
  try {
    const events = await fetch(`${g.base}/api/events?token=${g.server.token}`);
    const reader = events.body.getReader();
    await g.chat();
    assert.match(await readUntil(reader, /event: notice/), /Please choose one in Settings/);
    assert.ok(!g.did.some((d) => d.startsWith('models set')), 'never a dearer model by himself');
    await reader.cancel();
  } finally { await g.server.close(); }
});

test('7.8 which AI does what: everyday, backup, briefing and thinking; the backup is none or one tested model', async () => {
  const f = await falcon({ prices: { 'openai/gpt-6.1-terra': 0.000002 } });
  try {
    const jobs = await f.call('GET', '/api/ai-jobs');
    assert.equal(jobs.everyday.label, 'GPT-6.1 Terra');
    assert.ok(jobs.everyday.options.some((m) => m.model === 'openai/gpt-6.1-terra' && /^Costs \$2\.00 per million tokens read/.test(m.price)));
    assert.ok(jobs.everyday.options.some((m) => m.model.startsWith('openrouter/')), 'an OpenRouter key offers its models too');
    assert.deepEqual({ model: jobs.backup.model, label: jobs.backup.label }, { model: '', label: '' });
    assert.ok(jobs.backup.options.every((m) => m.tested && m.model !== 'openai/gpt-6.1-terra'));
    assert.equal(jobs.briefing.label, 'GPT-6.1 Terra');
    assert.equal(jobs.thinking, 'low');
    assert.equal((await f.call('POST', '/api/ai-jobs', { backup: { model: 'openai/gpt-6.1-sol' } })).ok, false, 'an untested model is no backup');
    assert.equal((await f.call('POST', '/api/ai-jobs', { backup: { model: 'openai/gpt-6.1-terra' } })).ok, false, 'not the model in use');
    const set = await f.call('POST', '/api/ai-jobs', { backup: { model: 'openrouter/anthropic/claude-haiku-5.5' } });
    assert.deepEqual(set, { ok: true, backup: { model: 'openrouter/anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5' } });
    assert.deepEqual(f.config.agents.defaults.model.fallbacks, ['openrouter/anthropic/claude-haiku-5.5']);
    assert.equal((await f.call('POST', '/api/ai-jobs', { backup: { model: '' } })).ok, true);
    assert.deepEqual(f.config.agents.defaults.model.fallbacks, []);
    assert.ok(f.did.includes('models fallbacks remove openrouter/anthropic/claude-haiku-5.5'));
    const everyday = await f.call('POST', '/api/ai-jobs', { everyday: { model: 'openrouter/anthropic/claude-haiku-5.5' } });
    assert.equal(everyday.ok, true);
    assert.equal(everyday.everyday.label, 'Claude Haiku 5.5');
    assert.equal((await f.call('POST', '/api/ai-jobs', { everyday: { model: 'anthropic/claude-haiku-5-5' } })).ok, false, 'no Anthropic key held');
  } finally { await f.server.close(); }
});

test('7.8 the installer keeps an owner\'s "carefully" and otherwise sets the tested "low"', async () => {
  for (const [had, expected] of [['medium', 'medium'], ['high', 'low'], [undefined, 'low']]) {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-think-'));
    const configFile = path.join(ws, 'config.json');
    fs.writeFileSync(configFile, JSON.stringify({ agents: { defaults: had ? { thinkingDefault: had } : {} } }));
    const batch = [];
    const runEngine = async (args) => {
      if (args.includes('--batch-file')) batch.push(...JSON.parse(fs.readFileSync(args[args.indexOf('--batch-file') + 1], 'utf8')));
      if (args[0] === 'approvals' && args[1] === 'get') return { code: 0, out: JSON.stringify({ file: {} }) };
      return { code: 0, out: '' };
    };
    await installFalcon({ workspace: ws, runEngine, profileFile: path.join(ws, 'none.json'), envFile: path.join(ws, 'none.env'), configFile, log: () => {} });
    assert.equal(batch.find((s) => s.path === 'agents.defaults.thinkingDefault').value, expected);
  }
});

test('7.4 the window: chip, banner, panels from the event; no more polling of GET /api/model', () => {
  const ui = (f) => fs.readFileSync(new URL(`../ui/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(ui('bridge.js'), /'\/api\/model'/);
  assert.match(ui('app.js'), /model: showHealth/);
  assert.match(ui('app.js'), /addEventListener\('focus'/);
  const html = ui('index.html');
  for (const id of ['model-banner', 'model-fix', 'mind-state', 'keys-list', 'key-unsaved', 'job-backup', 'job-briefing']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /aria-describedby="key-kind key-message key-unsaved"/);
  assert.doesNotMatch(ui('settings.js'), /innerHTML|\bNod\b/);
});
