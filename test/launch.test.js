// Stage 4.3 of the Nod plan: one Falcon at a time. The helpers launch.js uses, checked without starting
// Falcon: Falcon's own answer on the saved port, the lock file for the first seconds, the kept port.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FALCON_PORT, falconAnswers, portChoices, readWindowInfo, takeStartLock } from '../src/app/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const launch = fs.readFileSync(path.join(here, '..', 'src', 'app', 'launch.js'), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-launch-'));

async function serve(handler) {
  const s = http.createServer(handler);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { port: s.address().port, close: () => new Promise((r) => { s.closeAllConnections?.(); s.close(r); }) };
}

test('launch: only Falcon\'s own page counts as a running Falcon, and only within the time allowed', async () => {
  const falcon = await serve((req, res) => res.end('<title>F A L C O N</title>'));
  const other = await serve((req, res) => res.end('<title>Another program</title>'));
  const slow = await serve((req, res) => setTimeout(() => res.end('F A L C O N'), 800));
  try {
    assert.equal(await falconAnswers(falcon.port), true);
    assert.equal(await falconAnswers(other.port), false, 'a stale window.json may name another program\'s port');
    assert.equal(await falconAnswers(slow.port, { timeoutMs: 200 }), false);
    assert.equal(await falconAnswers(undefined), false);
    assert.equal(await falconAnswers('47615'), false, 'only a real port number');
  } finally { await Promise.all([falcon.close(), other.close(), slow.close()]); }
  const closed = await serve(() => {});
  await closed.close();
  assert.equal(await falconAnswers(closed.port), false, 'nobody there');
});

test('launch: window.json is read safely, and a port chosen once is kept', () => {
  const dir = tmp();
  const file = path.join(dir, 'window.json');
  assert.equal(readWindowInfo(file), null);
  fs.writeFileSync(file, '{broken');
  assert.equal(readWindowInfo(file), null);
  fs.writeFileSync(file, JSON.stringify({ port: 50123, token: 't', preferredPort: 50123, pid: 7, openedAt: 1 }));
  assert.equal(readWindowInfo(file).preferredPort, 50123);
  assert.deepEqual(portChoices(null), [FALCON_PORT, 0]);
  assert.deepEqual(portChoices({ preferredPort: 50123 }), [50123, FALCON_PORT, 0], 'the kept port first, so the window keeps its choices');
  assert.deepEqual(portChoices({ preferredPort: FALCON_PORT }), [FALCON_PORT, 0]);
  assert.deepEqual(portChoices({ preferredPort: 'x' }), [FALCON_PORT, 0]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('launch: the start lock is made only when absent, and a dead or old holder is taken over', () => {
  const dir = tmp();
  const lock = path.join(dir, 'start.lock');
  const release = takeStartLock(lock, { pid: 100, alive: () => true });
  assert.equal(typeof release, 'function');
  assert.equal(takeStartLock(lock, { pid: 200, alive: () => true }), null, 'a second start a moment later waits');
  const taken = takeStartLock(lock, { pid: 300, alive: () => false });
  assert.equal(typeof taken, 'function', 'the holder is gone (a crash): the lock is taken over');
  assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, 300);
  release();
  assert.equal(fs.existsSync(lock), true, 'only the holder removes its lock');
  const old = Date.now() / 1000 - 600;
  fs.utimesSync(lock, old, old);
  assert.equal(typeof takeStartLock(lock, { pid: 400, alive: () => true }), 'function', 'an old lock (a reused process id) is taken over');
  taken();
  assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, 400);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('launch: the start-up wiring (single instance, kept port, fallbacks, setup that survives a closed window)', () => {
  assert.match(launch, /if \(await falconAnswers\(savedWindow\?\.port\)\) \{\s*await bringForward\(savedWindow\);[\s\S]*?process\.exit\(0\);/);
  assert.ok(launch.indexOf('falconAnswers(savedWindow') < launch.indexOf('startServer({ port'), 'a running Falcon is found before a second server starts');
  assert.match(launch, /takeStartLock\(path\.join\(FALCON_DIR, 'start\.lock'\)\)/);
  assert.match(launch, /portChoices\(savedWindow\)/);
  assert.match(launch, /preferredPort \? \{ preferredPort \} : \{\}/, 'the kept port is written into window.json');
  assert.ok(launch.includes('JSON.stringify({ port: server.port, token: server.token, ...extra })'), 'window.json keeps port and token');
  assert.ok(launch.includes('saveWindowInfo({ pid: window.pid, openedAt: started })'), 'and the window\'s process id');
  assert.match(launch, /spawn\('explorer\.exe', \[address\]/, 'the default browser, with the token after #');
  assert.match(launch, /setTimeout\(instead, 30000\)/, 'no window on the live feed after 30 s');
  assert.match(launch, /MessageBox\]::Show/, 'the last resort says where the log is');
  assert.match(launch, /if \(server\.busy\(\)\) return;/, 'setup carries on when the window closes');
  assert.match(launch, /SetForegroundWindow/, 'the same calls as the icon by the clock');
});
