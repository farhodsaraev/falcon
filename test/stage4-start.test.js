// Stage 4 of the Nod plan, start-up and setup: setup that survives a closed window (4.3), the system
// certificates (4.4), the gentle quit (4.1) and the files the icon reads to keep the PC awake (4.7).
// A stand-in engine only; nothing here touches the real engine or ~/.falcon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/app/server.js';
import { trustSystemCertificates } from '../src/app/systemca.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = (file) => fs.readFileSync(path.join(here, '..', 'src', 'app', file), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A Falcon whose setup stops at the "manners" step until `release()` is called.
async function falcon(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-stage4-'));
  let configured = false;
  let release;
  const gate = new Promise((r) => { release = r; });
  const quits = [];
  const engine = {
    findEngine: () => ({ command: 'node', prefix: [] }),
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
    setupSearch: async () => {},
    installFalcon: async () => { await gate; return { ok: true }; },
    runEngine: async (args) => {
      if (args[0] === 'onboard') configured = true;
      if (args[0] === 'models' && args[1] === 'status') return { code: 0, out: 'engine/default-model\n' };
      if (args[0] === 'approvals') return { code: 0, out: '{"approvals":[]}' };
      if (args[0] === 'cron' && args[1] === 'list') return { code: 0, out: JSON.stringify({ jobs: extra.jobs || [] }) };
      return { code: 0, out: '{}' };
    },
    fetch: async () => { throw new Error('offline'); },
    ...extra.engine,
  };
  const server = await startServer({ engine, onIdle: (why) => quits.push(why) });
  const call = (method, route, body) => fetch(`http://127.0.0.1:${server.port}${route}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': server.token }, body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json());
  const done = async () => { release(); await server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { server, dir, call, release, quits, done };
}

test('Stage 4.3: a window opened during setup gets the last step, and the end of a setup run without it', async () => {
  const f = await falcon();
  try {
    assert.equal(f.server.busy(), false);
    const running = f.call('POST', '/api/setup', { key: ' "Bearer sk-or-v1-12345678901234567890"\n', accepted: true });
    let state;
    for (let i = 0; i < 100; i++) { state = await f.call('GET', '/api/state'); if (state.setup?.step === 'manners') break; await wait(20); }
    assert.equal(state.ready, false, 'never "ready" in the middle of setup');
    assert.equal(state.setup.running, true);
    assert.equal(state.setup.step, 'manners');
    assert.match(state.setup.text, /manners/);
    assert.ok(state.setup.startedAt <= Date.now() && state.setup.left > 0);
    assert.equal(f.server.busy(), true, 'launch.js keeps serving when the window closes now');
    f.release();
    assert.equal((await running).ok, true, 'the pasted key was cleaned of quotes, "Bearer " and the line break');
    const after = await f.call('GET', '/api/state');
    assert.equal(after.setup, undefined);
    assert.equal(after.ready, true);
  } finally { await f.done(); }
});

test('Stage 4.3: a setup that failed while no window was open is said on the setup screen', async () => {
  const f = await falcon({ engine: { installFalcon: async () => { throw new Error('no network'); } } });
  try {
    const r = await f.call('POST', '/api/setup', { key: 'sk-or-v1-12345678901234567890', accepted: true });
    assert.equal(r.ok, false);
    // configured is true here (onboard ran), so the window goes on as usual; a not-configured failure is kept:
    const g = await falcon({ engine: { runEngine: async () => ({ code: 1, out: 'refused' }) } });
    try {
      assert.equal((await g.call('POST', '/api/setup', { key: 'sk-or-v1-12345678901234567890', accepted: true })).ok, false);
      const state = await g.call('GET', '/api/state');
      assert.equal(state.configured, false);
      assert.equal(state.setup.running, false);
      assert.match(state.setup.error, /could not be connected/);
    } finally { await g.done(); }
  } finally { await f.done(); }
});

test('Stage 4.8: setup names a Google key at once, before installing anything', async () => {
  let installs = 0;
  const f = await falcon({ engine: { findEngine: () => null, installEngine: async () => { installs++; return { code: 0, out: '' }; } } });
  try {
    const r = await f.call('POST', '/api/setup', { key: 'AIzaSyAbcdefghijklmnopqrstuvwxyz0123456', accepted: true });
    assert.equal(r.ok, false);
    assert.match(r.error, /Google key.*Search/);
    assert.equal(installs, 0);
  } finally { await f.done(); }
});

test('Stage 4.1: /api/quit waits while Falcon is busy, then quits; at once when idle', async () => {
  const f = await falcon({ engine: { quitWaitMs: 300 } });
  try {
    const running = f.call('POST', '/api/setup', { key: 'sk-or-v1-12345678901234567890', accepted: true });
    for (let i = 0; i < 100 && !f.server.busy(); i++) await wait(10);
    const started = Date.now();
    const r = await f.call('POST', '/api/quit');
    assert.ok(Date.now() - started >= 280, 'it waited for the work');
    assert.deepEqual(r, { ok: true, busy: true });
    await wait(400);
    assert.deepEqual(f.quits, ['quit']);
    f.release();
    await running;
    const quick = Date.now();
    assert.deepEqual(await f.call('POST', '/api/quit'), { ok: true });
    assert.ok(Date.now() - quick < 250);
  } finally { await f.done(); }
  assert.match(source('server.js'), /const QUIT_WAIT_MS = engine\.quitWaitMs \?\? 15000;/, 'the real wait is 15 s (the installer forces after 20 s)');
});

test('Stage 4.7: the awake switch, the briefing flag and the busy file for the icon by the clock', async () => {
  const f = await falcon({ engine: { busyTickMs: 20, busyAfterMs: 60 }, jobs: [{ id: 'j1', name: 'falcon-morning-briefing', enabled: true, schedule: { expr: '30 7 * * *' } }] });
  const file = (name) => path.join(f.dir, name);
  const read = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8'));
  try {
    assert.deepEqual(await f.call('GET', '/api/awake'), { available: process.platform === 'win32', on: false, failed: false });
    assert.deepEqual(await f.call('POST', '/api/awake', { on: true }), { ok: true, on: true, failed: false });
    assert.deepEqual(read('awake.json'), { on: true });
    fs.writeFileSync(file('awake-state.json'), JSON.stringify({ holding: false, ok: false }));
    assert.equal((await f.call('GET', '/api/awake')).failed, true, 'the window says "Falcon cannot keep this PC awake"');
    await f.call('POST', '/api/awake', { on: 'yes' });
    assert.deepEqual(read('awake.json'), { on: false }, 'only a real true switches it on');

    // The briefing: written whenever it is read or set.
    await f.call('GET', '/api/briefing');
    assert.deepEqual(read('briefing-on.json'), { on: true });
    await f.call('POST', '/api/briefing', { enabled: false });
    assert.deepEqual(read('briefing-on.json'), { on: false });

    // Work longer than a minute (here 60 ms): busy.json, refreshed, and removed when idle.
    const running = f.call('POST', '/api/setup', { key: 'sk-or-v1-12345678901234567890', accepted: true });
    for (let i = 0; i < 100 && !fs.existsSync(file('busy.json')); i++) await wait(20);
    const first = read('busy.json').until;
    assert.ok(first > Date.now() + 4 * 60000 && first <= Date.now() + 5 * 60000);
    await wait(60);
    assert.ok(read('busy.json').until >= first, 'refreshed while the work lasts');
    f.release();
    await running;
    for (let i = 0; i < 100 && fs.existsSync(file('busy.json')); i++) await wait(20);
    assert.equal(fs.existsSync(file('busy.json')), false);
  } finally { await f.done(); }
});

test('Stage 4.4: the system certificates are added to the default list, and old Node is left alone', () => {
  assert.equal(trustSystemCertificates({}), false, 'Node before 24.5 has neither call');
  assert.equal(trustSystemCertificates({ getCACertificates: () => [] }), false);
  let set = null;
  const fake = {
    getCACertificates: (which) => (which === 'system' ? ['not a certificate', 'B'] : ['A', 'B']),
    setDefaultCACertificates: (list) => { set = list; },
  };
  assert.equal(trustSystemCertificates(fake), true);
  assert.deepEqual(set, ['A', 'B', 'not a certificate'], 'kept once each; one that cannot be read is kept, as in the original');
  assert.equal(trustSystemCertificates({ getCACertificates: () => { throw new Error('no store'); }, setDefaultCACertificates: () => {} }), false);
});

test('Stage 4.4: imported first where Falcon starts, and passed to the engine for its start file', () => {
  const firstImport = (text) => /^import [^\n]*$/m.exec(text)?.[0];
  assert.match(firstImport(source('launch.js')), /'\.\/systemca\.js'/);
  assert.match(firstImport(source('preview.mjs')), /'\.\/systemca\.js'/);
  // The watchdog runs from a copy alone in ~/.falcon, so it carries its own copy instead of an import.
  assert.match(source('watchdog.mjs'), /tls\.setDefaultCACertificates/);
  assert.doesNotMatch(source('watchdog.mjs'), /from '\.\//, 'the watchdog depends on nothing in Falcon\'s folder');
  assert.match(source('engine.js'), /NODE_USE_SYSTEM_CA: '1'/);
});
