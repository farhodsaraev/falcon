// Stage 7 of the Nod plan, first run: the engine installs while the owner reads (7.1), ChatGPT sign-in with
// Cancel and "Signed in as" (7.6), and a failed setup that names its step and gives masked details (7.11).
// A stand-in engine only; nothing here touches the real engine or ~/.falcon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/app/server.js';
import { killTree } from '../src/app/engine.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function falcon(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-stage7-'));
  const log = [];
  let installed = Boolean(extra.installed);
  let configured = false;
  let release;
  const gate = new Promise((r) => { release = r; });
  const engine = {
    findEngine: () => (installed ? { command: 'node', prefix: [] } : null),
    fastLane: async () => null,
    directLine: null,
    approvalPollMs: 200,
    setupWakeMs: 1,
    workspaceDir: () => dir,
    voiceKey: { get: async () => null, set: async () => {} },
    profileFile: () => path.join(dir, 'profile.json'),
    envFile: () => path.join(dir, 'engine.env'),
    scoutProgressFile: () => path.join(dir, 'scout.json'),
    readGateway: () => (configured ? { port: 1, token: 'gw' } : null),
    engineReady: async () => configured,
    appInfo: () => ({ version: '0.6.1', falconEngine: '2026.11.5' }),
    setupSearch: async () => {},
    installEngine: async () => { log.push('install-engine'); await gate; if (!extra.installFails) installed = true; return { code: 1, out: 'npm ERR! token sk-or-' + 'v1-abcdefabcdefabcdefabcdef1234\nnetwork down' }; },
    installFalcon: async (options) => { log.push(options.skipSettings ? 'rules' : 'install-falcon'); return { ok: true }; },
    writeUserFile: async () => { log.push('user-file'); },
    runEngine: async (args) => {
      if (args[0] === 'onboard') configured = true;
      if (args[0] === 'models' && args[1] === 'status') return { code: 0, out: 'engine/default-model\n' };
      if (args[0] === 'approvals') return { code: 0, out: '{"approvals":[]}' };
      log.push(args.join(' '));
      return { code: 0, out: '{}' };
    },
    fetch: async () => { throw new Error('offline'); },
    ...extra.engine,
  };
  const server = await startServer({ engine });
  const call = (method, route, body) => fetch(`http://127.0.0.1:${server.port}${route}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': server.token }, body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json());
  const done = async () => { release(); await server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { server, dir, call, log, release, done };
}

test('Stage 7.1: the engine installs once, as soon as the setup screen opens, and setup waits for that same run', async () => {
  const f = await falcon();
  try {
    let r = await f.call('POST', '/api/setup/prepare', {});
    assert.equal(r.state, 'running');
    await f.call('POST', '/api/setup/prepare', {});
    assert.equal(f.server.busy(), true, 'a preparing flag holds updates and repairs');
    const state = await f.call('GET', '/api/state');
    assert.equal(state.configured, false, 'GET /api/state still answers');
    assert.equal((await f.call('POST', '/api/update', {})).ok, false, 'no update while the engine installs');
    // Setup started meanwhile waits for the same run.
    const running = f.call('POST', '/api/setup', { key: 'sk-or-' + 'v1-12345678901234567890', accepted: true });
    for (let i = 0; i < 50 && (await f.call('GET', '/api/state')).setup?.step !== 'engine'; i++) await wait(10);
    assert.equal((await f.call('GET', '/api/state')).setup.step, 'engine');
    f.release();
    r = await running;
    assert.equal(r.ok, true);
    assert.deepEqual(f.log.filter((x) => x === 'install-engine'), ['install-engine'], 'one shared install');
    assert.equal((await f.call('GET', '/api/setup/prepare')).state, 'done');
  } finally { await f.done(); }
});

test('Stage 7.1: an Introduction saved during setup is written once onboarding has made the workspace, not before', async () => {
  const f = await falcon();
  try {
    const running = f.call('POST', '/api/setup', { key: 'sk-or-' + 'v1-12345678901234567890', accepted: true });
    await wait(50);
    const saved = await f.call('POST', '/api/profile', { name: 'Anna', callMe: 'madam', about: 'Agency' });
    assert.equal(saved.ok, true);
    assert.ok(!f.log.includes('user-file'), 'not written while setup runs');
    f.release();
    assert.equal((await running).ok, true);
    const end = f.log.lastIndexOf('user-file');
    assert.ok(end > f.log.indexOf('install-falcon') && f.log.indexOf('onboard --non-interactive --accept-risk --mode local --auth-choice skip --gateway-bind loopback --gateway-auth token --install-daemon --agent-name Falcon') < end);
    assert.equal(f.log.at(-1), 'rules', 'the rules written after USER.md, never beside the setup run');
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, 'profile.json'), 'utf8')).callMe, 'madam');
  } finally { await f.done(); }
});

test('Stage 7.11: a failed setup names its step, and "Copy details" gets masked text only', async () => {
  const f = await falcon({ installFails: true });
  try {
    // A wrong key is said at once, before any install.
    let r = await f.call('POST', '/api/setup', { key: 'sk-or-' + 'v1-123', accepted: true });
    assert.equal(r.failedStep, 'key');
    f.release();
    r = await f.call('POST', '/api/setup', { key: 'sk-or-' + 'v1-12345678901234567890', accepted: true });
    assert.equal(r.ok, false);
    assert.equal(r.failedStep, 'engine');
    const state = await f.call('GET', '/api/state');
    assert.equal(state.setup.failedStep, 'engine');
    const { text } = await f.call('GET', '/api/setup/details');
    assert.match(text, /Falcon \d/);
    assert.match(text, /Setup step: engine/);
    assert.match(text, /Computer: /);
    assert.ok(!text.includes('abcdefabcdefabcdef'), 'the key in the installer output is hidden');
  } finally { await f.done(); }
});

test('Stage 7.11: a failure while learning the rules names the manners step', async () => {
  const f = await falcon({ installed: true, engine: { installFalcon: async () => { throw new Error('rules'); } } });
  try {
    f.release();
    const r = await f.call('POST', '/api/setup', { key: 'sk-or-' + 'v1-12345678901234567890', accepted: true });
    assert.equal(r.failedStep, 'manners');
  } finally { await f.done(); }
});

test('Stage 7.6: Cancel ends the ChatGPT sign-in console, the engine starts again, and "Signed in as" comes from the engine', { skip: process.platform !== 'win32' && 'Windows only for now' }, async () => {
  let signedIn = false;
  let signal = null;
  const f = await falcon({ installed: true, engine: {
    runEngineInWindow: (args, options) => new Promise((resolve) => {
      signal = options.signal;
      if (signedIn) return resolve({ code: 0 });
      options.signal.addEventListener('abort', () => resolve({ code: -1, cancelled: true }));
    }),
  } });
  const listing = { profiles: [{ id: 'openai-codex:default', type: 'oauth', email: 'anna@example.com' }] };
  try {
    f.release();
    const going = f.call('POST', '/api/setup', { accepted: true, chatgpt: true });
    for (let i = 0; i < 100 && !signal; i++) await wait(10);
    assert.ok(signal, 'the sign-in window got a signal');
    assert.equal((await f.call('GET', '/api/state')).setup.signin, true, 'the window shows Cancel');
    assert.deepEqual(await f.call('POST', '/api/chatgpt/cancel', {}), { ok: true, running: true });
    const r = await going;
    assert.equal(r.ok, false);
    assert.equal(r.cancelled, true);
    assert.equal(r.failedStep, 'key');
    assert.ok(f.log.lastIndexOf('gateway start') > f.log.indexOf('gateway stop --force'), 'the engine is started again');
    assert.deepEqual(await f.call('POST', '/api/chatgpt/cancel', {}), { ok: true, running: false });
    // Signed in this time, from Settings: the address the engine lists is shown.
    signedIn = true;
    f.log.length = 0;
    const s2 = await startServer({ engine: { findEngine: () => ({ command: 'node', prefix: [] }), fastLane: async () => null, directLine: null,
      workspaceDir: () => f.dir, profileFile: () => path.join(f.dir, 'profile.json'), envFile: () => path.join(f.dir, 'e.env'),
      voiceKey: { get: async () => null, set: async () => {} }, readGateway: () => ({ port: 1, token: 'gw' }), engineReady: async () => true,
      runEngineInWindow: async () => ({ code: 0 }), fetch: async () => { throw new Error('offline'); },
      runEngine: async (args) => (args.join(' ').startsWith('models auth list') ? { code: 0, out: JSON.stringify(listing) } : { code: 0, out: '{}' }) } });
    try {
      const post = (route) => fetch(`http://127.0.0.1:${s2.port}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s2.token }, body: '{}' }).then((x) => x.json());
      assert.deepEqual(await post('/api/chatgpt/signin'), { ok: true, email: 'anna@example.com' });
      const status = await fetch(`http://127.0.0.1:${s2.port}/api/chatgpt`, { headers: { 'X-Falcon-Token': s2.token } }).then((x) => x.json());
      assert.equal(status.email, 'anna@example.com');
    } finally { await s2.close(); }
  } finally { await f.done(); }
});

test('Stage 7.6: the tree kill never throws on a process that is already gone', () => {
  assert.doesNotThrow(() => killTree(null));
  assert.doesNotThrow(() => killTree({}));
});
