import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, newerVersion } from '../src/app/server.js';

test('versions are compared part by part', () => {
  assert.equal(newerVersion('2026.11.5', '2026.11.4'), true);
  assert.equal(newerVersion('2026.11.4', '2026.11.4'), false);
  assert.equal(newerVersion('2026.9.30', '2026.11.4'), false);
  assert.equal(newerVersion('0.3.0', '0.2.9'), true);
  assert.equal(newerVersion('0.10.0', '0.9.0'), true);
  assert.equal(newerVersion('', '0.2.0'), false);
});

// Runs an update on a fake clock (node:test mock.timers): the clock is moved on in small steps while the
// update runs, then past the 0.8 seconds Falcon waits before starting the installer, so a test sees
// whether the installer starts without waiting a real second.
async function withFakeClock(run) {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let settled = null;
    run().then((value) => { settled = { value }; }, (error) => { settled = { error }; });
    for (let i = 0; !settled; i++) {
      if (i > 20000) throw new Error('the update did not finish on the fake clock');
      mock.timers.tick(20);
      await new Promise((resolve) => setImmediate(resolve));
    }
    mock.timers.tick(1000);
    if (settled.error) throw settled.error;
    return settled.value;
  } finally { mock.timers.reset(); }
}

// One Falcon with stand-ins for everything an update touches.
// engineAfter: 'ok' (installed, exit 0), 'stopped' (installed, but the updater reports failure and leaves the
// engine stopped, as seen on a real Windows PC), 'failed' (not installed), 'dead' (installed, never starts again)
async function falcon({ mine, published, engineNow, installed = true, engineAfter = 'ok', offline = false, release = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-update-button-'));
  const did = [];
  let engine = engineNow;
  let running = true;
  const server = await startServer({ engine: {
    fastLane: async () => null,
    directLine: null,
    profileFile: () => path.join(dir, 'profile.json'),
    readGateway: () => ({ port: 1, token: 'gw' }),
    findEngine: () => ({ command: 'node', prefix: [] }),
    engineReady: async () => running,
    updateWakeMs: 1,
    appInfo: () => mine,
    // No published release yet, unless a test gives one: then the newest package.json on main is read.
    latestRelease: async () => (typeof release === 'function' ? release() : release),
    engineVersion: () => engine,
    isInstalledCopy: () => installed,
    runInstaller: () => did.push('installer'),
    packStamp: () => 'stamp',
    installFalcon: async () => { did.push('re-taught'); return { ok: true }; },
    runEngine: async (args, { onLine } = {}) => {
      did.push(args.join(' '));
      if (args[0] === 'update' && args[1] !== 'repair') {
        onLine?.('Installing OpenClaw 2026.11.5');
        running = false;
        if (engineAfter === 'failed') return { code: 1, out: 'npm ERR! network\nOpenClaw update failed' };
        engine = args[2];
        if (engineAfter === 'stopped') return { code: 1, out: 'OpenClaw update failed: state-migrated-no-rollback.\nupdate-owned native commands require Task Scheduler' };
      }
      if (args[0] === 'gateway' && args[1] === 'start' && engineAfter !== 'dead') running = true;
      return { code: 0, out: '' };
    },
    fetch: async (url) => {
      if (offline) throw new Error('offline');
      assert.match(String(url), /raw\.githubusercontent\.com\/farhodsaraev\/falcon\/main\/package\.json$/);
      return new Response(JSON.stringify(published), { status: 200 });
    },
  } });
  const call = (method) => fetch(`http://127.0.0.1:${server.port}/api/update`, { method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': server.token } }).then((r) => r.json());
  return { server, did, status: () => call('GET'), update: () => call('POST') };
}

test('Update: nothing newer means nothing to do, and no internet is said plainly', async () => {
  let f = await falcon({ mine: { version: '0.3.0', falconEngine: '2026.11.5' }, published: { version: '0.3.0', falconEngine: '2026.11.5' }, engineNow: '2026.11.5' });
  try {
    const status = await f.status();
    assert.deepEqual([status.falconNewer, status.engineNewer, status.latest], [false, false, '0.3.0']);
    assert.equal(status.engineTarget, undefined, 'the engine\'s version is not shown to the window');
    assert.deepEqual(await f.update(), { ok: true, restarting: false, engineUpdated: false });
    assert.deepEqual(f.did, []);
  } finally { await f.server.close(); }

  f = await falcon({ mine: { version: '0.3.0', falconEngine: '2026.11.5' }, published: {}, engineNow: '2026.11.5', offline: true });
  try {
    const status = await f.status();
    assert.deepEqual([status.falconNewer, status.engineNewer, status.latest], [false, false, null]);
  } finally { await f.server.close(); }
});

test('Update: the engine goes to the tested version only, Falcon is re-taught, then the installer brings the new Falcon', async () => {
  const f = await falcon({ mine: { version: '0.2.0' }, published: { version: '0.3.0', falconEngine: '2026.11.5' }, engineNow: '2026.11.4' });
  try {
    const status = await f.status();
    assert.deepEqual([status.falconNewer, status.engineNewer, status.canUpdateFalcon], [true, true, true]);
    const result = await withFakeClock(() => f.update());
    assert.deepEqual(result, { ok: true, restarting: true, engineUpdated: true });
    assert.equal(f.did[0], 'update --tag 2026.11.5 --yes --no-restart', 'the tested version, by name, never simply the latest');
    assert.ok(!f.did.includes('update repair --yes'), 'a clean update needs no repair');
    assert.ok(f.did.includes('gateway start'));
    assert.ok(f.did.includes('re-taught'));
    assert.equal(f.did.at(-1), 'installer', 'the installer runs last, because it closes Falcon');
  } finally { await f.server.close(); }
});

test('Update: a copy run from its project folder updates only the engine, and a failed engine update changes nothing else', async () => {
  let f = await falcon({ mine: { version: '0.2.0' }, published: { version: '0.3.0', falconEngine: '2026.11.5' }, engineNow: '2026.11.4', installed: false });
  try {
    assert.deepEqual(await withFakeClock(() => f.update()), { ok: true, restarting: false, engineUpdated: true });
    assert.ok(!f.did.includes('installer'));
  } finally { await f.server.close(); }

  f = await falcon({ mine: { version: '0.2.0' }, published: { version: '0.3.0', falconEngine: '2026.11.5' }, engineNow: '2026.11.4', engineAfter: 'failed' });
  try {
    const result = await withFakeClock(() => f.update());
    assert.equal(result.ok, false);
    assert.match(result.error, /engine could not be updated/);
    assert.doesNotMatch(result.detail, /openclaw/i, 'the engine\'s name stays out of what the window shows');
    assert.ok(!f.did.includes('installer') && !f.did.includes('re-taught'));
  } finally { await f.server.close(); }
});

test('Update: an odd engine version in the published description is ignored, not run', async () => {
  const f = await falcon({ mine: { version: '0.3.0' }, published: { version: '0.3.0', falconEngine: '2026.11.5; calc' }, engineNow: '2026.11.4' });
  try {
    assert.equal((await f.status()).engineNewer, false);
    await f.update();
    assert.deepEqual(f.did, []);
  } finally { await f.server.close(); }
});

test('Update: an engine update that installs but is reported failed and left stopped (as seen on Windows) is finished by Falcon', async () => {
  const f = await falcon({ mine: { version: '0.3.0' }, published: { version: '0.3.0', falconEngine: '2026.11.5' }, engineNow: '2026.11.4', engineAfter: 'stopped' });
  try {
    assert.deepEqual(await f.update(), { ok: true, restarting: false, engineUpdated: true });
    assert.deepEqual(f.did.slice(0, 3), ['update --tag 2026.11.5 --yes --no-restart', 'update repair --yes', 'gateway start'], 'repair, then start: what the user had to do by hand');
    assert.ok(f.did.includes('re-taught'));
  } finally { await f.server.close(); }
});

test('Update: a failed engine update starts the old engine again; one that never wakes says what to do', async () => {
  let f = await falcon({ mine: { version: '0.3.0' }, published: { version: '0.3.0', falconEngine: '2026.11.5' }, engineNow: '2026.11.4', engineAfter: 'failed' });
  try {
    assert.equal((await f.update()).ok, false);
    assert.equal(f.did.at(-1), 'gateway start', 'the old engine is started again');
  } finally { await f.server.close(); }

  f = await falcon({ mine: { version: '0.3.0' }, published: { version: '0.3.0', falconEngine: '2026.11.5' }, engineNow: '2026.11.4', engineAfter: 'dead' });
  try {
    const r = await f.update();
    assert.equal(r.ok, false);
    assert.match(r.error, /did not start again\. Restart the computer/);
    assert.ok(!f.did.includes('re-taught'));
  } finally { await f.server.close(); }
});

test('Update: a published, checksummed release is what is offered, and a broken one offers nothing', async () => {
  const manifest = { version: '0.5.0', engine: '2026.11.5', commit: 'a'.repeat(40), zip: { name: 'falcon-0.5.0.zip', size: 10, sha256: 'b'.repeat(64) }, notes: '' };
  let f = await falcon({ mine: { version: '0.4.1', falconEngine: '2026.11.5' }, published: { version: '9.9.9' }, engineNow: '2026.11.5', release: manifest });
  try {
    const status = await f.status();
    assert.deepEqual([status.falconNewer, status.latest], [true, '0.5.0'], 'the release wins over the newest file on main');
  } finally { await f.server.close(); }
  f = await falcon({ mine: { version: '0.4.1', falconEngine: '2026.11.5' }, published: { version: '9.9.9' }, engineNow: '2026.11.5', release: () => { throw new Error('tampered'); } });
  try {
    const status = await f.status();
    assert.deepEqual([status.falconNewer, status.latest], [false, null], 'nothing is offered from a release that fails its checks');
  } finally { await f.server.close(); }
});
