// Stage 2 of the Nod plan, the server's part: push approvals and their catch-up, kept panel state, the
// checked rule for window files, saving chats without blocking, Telegram voice notes and USER.md.
// Stand-in engines only: nothing here starts Falcon, the engine, or spends AI credit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/app/server.js';
import { installFalcon, setupVoiceNotes, userFileText, profileLines } from '../falcon-agent/install-falcon.mjs';

const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `falcon-s2-${name}-`));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function baseEngine(dir, extra = {}) {
  return {
    directLine: null,
    fastLane: async () => null,
    workspaceDir: () => dir,
    profileFile: () => path.join(dir, 'profile.json'),
    envFile: () => path.join(dir, '.env'),
    voiceKey: { get: async () => null, set: async () => {} },
    readGateway: () => ({ port: 1, token: 'gw' }),
    engineReady: async () => true,
    packStamp: () => 'same',
    installFalcon: async () => ({ ok: true }),
    runEngine: async () => ({ code: 0, out: '{}' }),
    ...extra,
  };
}

// Reads a live feed until `pattern` has been seen (or gives up), and keeps everything read.
function feed(base, token) {
  const control = new AbortController();
  let text = '';
  const ready = fetch(`${base}/api/events?token=${token}`, { signal: control.signal }).then((res) => {
    const reader = res.body.getReader();
    (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); } } catch { /* closed */ } })();
  });
  return {
    ready,
    text: () => text,
    async until(pattern, ms = 2000) {
      await ready;
      for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (pattern.test(text)) return text;
      throw new Error(`not seen: ${pattern} in ${text}`);
    },
    events(name) { return [...text.matchAll(new RegExp(`event: ${name}\\ndata: (.*)\\n`, 'g'))].map((m) => JSON.parse(m[1])); },
    close() { control.abort(); },
  };
}

function rawGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('window files: a checked rule serves ui/ and ui/lib/, and nothing hidden, outside or of another kind', async () => {
  const dir = tmpDir('ui');
  const ui = path.join(dir, 'ui');
  fs.mkdirSync(path.join(ui, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(ui, '.git'), { recursive: true });
  fs.writeFileSync(path.join(ui, 'index.html'), '<title>F A L C O N</title>');
  fs.writeFileSync(path.join(ui, 'workshop.html'), 'Workshop');
  fs.writeFileSync(path.join(ui, 'style.css'), 'body{}');
  fs.writeFileSync(path.join(ui, 'falcon.png'), 'png');
  fs.writeFileSync(path.join(ui, 'lib', 'follow.js'), 'export const follow = 1;');
  fs.writeFileSync(path.join(ui, '.hidden.js'), 'secret');
  fs.writeFileSync(path.join(ui, '.git', 'config.js'), 'secret');
  fs.writeFileSync(path.join(ui, 'notes.txt'), 'secret');
  fs.writeFileSync(path.join(ui, 'data.json'), '{"secret":1}');
  fs.writeFileSync(path.join(dir, 'outside.js'), 'secret');
  const s = await startServer({ engine: baseEngine(dir, { uiDir: ui }) });
  try {
    const served = {
      '/': ['F A L C O N', 'text/html; charset=utf-8'],
      '/workshop': ['Workshop', 'text/html; charset=utf-8'],
      '/style.css': ['body{}', 'text/css; charset=utf-8'],
      '/falcon.png': ['png', 'image/png'],
      '/lib/follow.js': ['export const follow = 1;', 'text/javascript; charset=utf-8'],
    };
    for (const [route, [body, type]] of Object.entries(served)) {
      const r = await rawGet(s.port, route);
      assert.equal(r.status, 200, route);
      assert.ok(r.body.includes(body), route);
      assert.equal(r.type, type, route);
      assert.equal(r.headers['cache-control'], 'no-store');
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
    }
    for (const route of ['/.hidden.js', '/.git/config.js', '/notes.txt', '/data.json', '/../outside.js', '/..%2foutside.js', '/lib/..%2f..%2foutside.js',
      '/%2e%2e/outside.js', '/lib/%2e%2e%2f..%2foutside.js', '/lib/', '/lib', '/missing.js', '/lib/FOLLOW.JS.', '/lib%5cfollow.js', '/style.css%00.js', '/index.html::$DATA']) {
      const r = await rawGet(s.port, route);
      assert.equal(r.status, 404, `refused: ${route}`);
      assert.doesNotMatch(r.body, /secret/, route);
    }
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('approvals arrive over the direct line, are replayed to each new window, and go when answered, settled elsewhere or expired', async () => {
  const dir = tmpDir('approvals');
  const asked = [];
  const resolved = [];
  let handlers = null;
  let live = true;
  const directLine = {
    close() {}, watch: () => () => {}, stop: async () => true, follow: () => () => {},
    connect: async () => {}, connected: () => live, approvalsLive: () => live,
    onApprovals(h) { handlers = h; },
    async resolveApproval(answer) { resolved.push(answer); return { applied: true }; },
  };
  const s = await startServer({ engine: baseEngine(dir, {
    directLine,
    runEngine: async (args) => { asked.push(args.join(' ')); return { code: 0, out: '{"approvals":[]}' }; },
    fetch: async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Done, sir.' } }] })}\n\ndata: [DONE]\n\n`),
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const post = (route, body) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify(body) }).then((r) => r.json());
  const first = feed(base, s.token);
  try {
    await first.ready;
    assert.ok(handlers, 'the server listens to the line for approvals');
    handlers.requested({ id: 'plugin:7d1e-aaaa-bbbb', request: { title: 'Send a payment', description: 'Pay 5 USD to Ali', severity: 'critical', sessionKey: 'agent:falcon:telegram:direct:1', allowedDecisions: ['allow-once', 'allow-always', 'deny'] }, expiresAtMs: Date.now() + 60000 }, 'plugin');
    handlers.requested({ id: '0f3c9e2a-1111-2222', request: { command: 'whoami', sessionKey: 'agent:falcon:falcon-window-ab' }, createdAtMs: Date.now() }, 'exec');
    handlers.requested({ id: '0f3c9e2a-1111-2222', request: { command: 'whoami' } }, 'exec');   // announced twice, shown once
    await first.until(/0f3c9e2a/);
    const shown = first.events('approval');
    assert.equal(shown.length, 2);
    assert.deepEqual(shown[0], { id: 'plugin:7d1e-aaaa-bbbb', kind: 'plugin', summary: 'Send a payment', title: 'Send a payment', description: 'Pay 5 USD to Ali', severity: 'critical',
      sessionKey: 'agent:falcon:telegram:direct:1', allowedDecisions: ['allow-once', 'deny'] });
    assert.deepEqual(shown[1], { id: '0f3c9e2a-1111-2222', kind: 'exec', summary: 'whoami', title: '', description: '', severity: '', sessionKey: 'agent:falcon:falcon-window-ab', allowedDecisions: ['allow-once', 'deny'] });

    // A window that opens (or reloads) now gets every waiting approval at once.
    const second = feed(base, s.token);
    await second.until(/0f3c9e2a/);
    assert.deepEqual(second.events('approval').map((a) => a.id), ['plugin:7d1e-aaaa-bbbb', '0f3c9e2a-1111-2222']);

    // While the line pushes approvals, a request does not start the slow command-line check.
    await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ text: 'hello there' }) }).then((r) => r.text());
    assert.ok(!asked.some((a) => a.startsWith('approvals pending')), 'no polling while the line carries approvals');

    // Answered over the line with the engine's kind-agnostic method; gone from every window.
    assert.equal((await post('/api/approval', { id: 'plugin:7d1e-aaaa-bbbb', decision: 'allow-once' })).ok, true);
    assert.deepEqual(resolved.at(-1), { id: 'plugin:7d1e-aaaa-bbbb', kind: 'plugin', decision: 'allow-once' });
    await first.until(/event: approval-done\ndata: {"id":"plugin:7d1e-aaaa-bbbb","outcome":"allowed"}/);
    await second.until(/event: approval-done\ndata: {"id":"plugin:7d1e-aaaa-bbbb","outcome":"allowed"}/);
    // The command line's display id is accepted and turned back into the engine's own id.
    const display = `id64_${Buffer.from('0f3c9e2a-1111-2222').toString('base64url')}`;
    assert.equal((await post('/api/approval', { id: display, decision: 'deny' })).ok, true);
    assert.deepEqual(resolved.at(-1), { id: '0f3c9e2a-1111-2222', kind: 'exec', decision: 'deny' });
    await first.until(/approval-done\ndata: {"id":"0f3c9e2a-1111-2222","outcome":"denied"}/);
    assert.ok(!asked.some((a) => a.startsWith('approvals resolve')), 'the command line was not needed');

    // Settled elsewhere (on the phone), or its time ran out: gone too.
    handlers.requested({ id: 'abcd1234-elsewhere', request: { command: 'dir' } }, 'exec');
    handlers.resolved('abcd1234-elsewhere');
    await first.until(/approval-done\ndata: {"id":"abcd1234-elsewhere","outcome":"gone"}/);
    handlers.requested({ id: 'abcd1234-short', request: { command: 'dir' }, expiresAtMs: Date.now() + 30 }, 'exec');
    await first.until(/approval-done\ndata: {"id":"abcd1234-short","outcome":"expired"}/, 2500);
    // When the line reopens it says which still wait; the rest were settled meanwhile.
    handlers.requested({ id: 'abcd1234-stale', request: { command: 'dir' } }, 'exec');
    handlers.synced(new Set());
    await first.until(/approval-done\ndata: {"id":"abcd1234-stale","outcome":"gone"}/);
    const third = feed(base, s.token);
    await third.ready;
    await wait(100);
    assert.equal(third.events('approval').length, 0, 'nothing answered is replayed');
    // ...but how the cards answered lately ended is, so a card left "working" in the history settles.
    assert.ok(third.events('approval-done').some((d) => d.id === 'plugin:7d1e-aaaa-bbbb' && d.outcome === 'allowed'));
    third.close(); second.close();

    // With the line down, the engine's command line answers instead, and odd ids are refused.
    live = false;
    assert.equal((await post('/api/approval', { id: 'plugin:9999-aaaa-bbbb', decision: 'deny' })).ok, true);
    assert.ok(asked.includes('approvals resolve plugin:9999-aaaa-bbbb deny --json'));
    for (const id of ['x; calc', 'plugin:../../x', 'id64_', 'short']) assert.equal((await post('/api/approval', { id, decision: 'deny' })).ok, false, id);
  } finally { first.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('with the line down, approvals are polled while Falcon works, and the window keeps the same contract', async () => {
  const dir = tmpDir('poll');
  let pending = [{ id: 'abcd1234-poll', kind: 'exec', summary: 'Remove-Item notes.txt', expiresAtMs: Date.now() + 60000 }];
  let release;
  const s = await startServer({ engine: baseEngine(dir, {
    approvalPollMs: 30,
    runEngine: async (args) => (args[1] === 'pending' ? { code: 0, out: JSON.stringify({ approvals: pending }) } : { code: 0, out: '{}' }),
    fetch: () => new Promise((resolve) => { release = () => resolve(new Response('data: [DONE]\n\n')); }),
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const live = feed(base, s.token);
  try {
    await live.ready;
    const chat = fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ text: 'tidy up' }) }).then((r) => r.text());
    await live.until(/abcd1234-poll/);
    assert.deepEqual(live.events('approval')[0], { id: 'abcd1234-poll', kind: 'exec', summary: 'Remove-Item notes.txt', title: '', description: '', severity: '', sessionKey: '', allowedDecisions: ['allow-once', 'deny'] });
    pending = [];                                  // answered on the phone
    await live.until(/approval-done\ndata: {"id":"abcd1234-poll","outcome":"gone"}/);
    release();
    await chat;
  } finally { live.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('panel state is kept for a minute: one engine check for many visits, a quiet refresh with a push, cleared by a change', async () => {
  const dir = tmpDir('cache');
  let lists = 0;
  let telegram = false;
  const s = await startServer({ engine: baseEngine(dir, {
    cacheMs: 150,
    runEngine: async (args) => {
      if (args[0] === 'channels' && args[1] === 'list') { lists += 1; await wait(40); return { code: 0, out: JSON.stringify({ chat: telegram ? { telegram: ['default'] } : {} }) }; }
      return { code: 0, out: '{}' };
    },
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const get = () => fetch(`${base}/api/connections`, { headers: { 'X-Falcon-Token': s.token } }).then((r) => r.json());
  const live = feed(base, s.token);
  try {
    await live.ready;
    assert.deepEqual(await Promise.all([get(), get(), get()]), [{ telegram: false }, { telegram: false }, { telegram: false }]);
    assert.equal(lists, 1, 'a request already on its way is shared');
    await get();
    assert.equal(lists, 1, 'kept within the minute');

    // After the minute: the last value at once, a fresh check behind it, and the change pushed to the window.
    telegram = true;
    await wait(170);
    assert.deepEqual(await get(), { telegram: false }, 'answered at once with the last value');
    await live.until(/event: cache\ndata: {"key":"connections","value":{"telegram":true}}/);
    assert.equal(lists, 2);
    assert.deepEqual(await get(), { telegram: true });

    // A window that (re)connects gets the kept values at once.
    const next = feed(base, s.token);
    await next.until(/event: cache\ndata: {"key":"connections","value":{"telegram":true}}/);
    next.close();

    // A Telegram change clears it, even when it fails early.
    await fetch(`${base}/api/telegram/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ token: 'not a token' }) });
    await get();
    assert.equal(lists, 3, 'asked afresh after a change');
  } finally { live.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a failed engine check is not kept', async () => {
  const dir = tmpDir('cache-fail');
  let lists = 0;
  const s = await startServer({ engine: baseEngine(dir, { runEngine: async (args) => { if (args[1] === 'list') lists += 1; return { code: 1, out: 'busy' }; } }) });
  const get = () => fetch(`http://127.0.0.1:${s.port}/api/connections`, { headers: { 'X-Falcon-Token': s.token } }).then((r) => r.json());
  try {
    assert.deepEqual(await get(), { telegram: false });
    await get();
    assert.equal(lists, 2);
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('chats are saved without blocking: one write at a time, the newest kept, and a failed save is reported', async () => {
  const dir = tmpDir('chats');
  const file = path.join(dir, 'chats.json');
  const s = await startServer({ engine: baseEngine(dir, { chatsFile: () => file }) });
  const save = (chats) => fetch(`http://127.0.0.1:${s.port}/api/chats`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ chats }) });
  try {
    const history = (n) => [{ id: `c${n}`, title: `Chat ${n} sk-or-v1-abcdefghijklmnopqrstuvwxyz0123`, exchanges: [{ question: 'q', answer: 'x'.repeat(20000) }] }];
    const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => save(history(i))));
    assert.ok(answers.every((r) => r.status === 200), 'every save is answered');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.match(saved[0].id, /^c\d$/);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /sk-or-v1-abcdef/, 'keys are still hidden before writing');
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no half-written files are left');
    assert.equal((await save(history(9))).status, 200);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[0].id, 'c9', 'the last save wins');
  } finally { await s.close(); }
  // A folder that cannot be made: the window hears that the save failed.
  fs.writeFileSync(path.join(dir, 'blocker'), 'a file, not a folder');
  const broken = await startServer({ engine: baseEngine(dir, { chatsFile: () => path.join(dir, 'blocker', 'chats.json') }) });
  try {
    const r = await fetch(`http://127.0.0.1:${broken.port}/api/chats`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': broken.token }, body: JSON.stringify({ chats: [] }) });
    assert.equal(r.status, 500);
  } finally { await broken.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Telegram voice notes: offered with an OpenRouter key only, saved in the profile without losing the rest, and applied in their own batch', async () => {
  const dir = tmpDir('voicenotes');
  fs.writeFileSync(path.join(dir, '.env'), 'OPENROUTER_API_KEY=sk-or-v1-test\n');
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ name: 'Anna', callMe: 'boss', language: 'auto', about: '', skipped: false }));
  const batches = [];
  let openaiKey = null;
  const s = await startServer({ engine: baseEngine(dir, {
    voiceKey: { get: async () => openaiKey, set: async () => {} },
    runEngine: async (args) => {
      if (args.includes('--batch-file')) batches.push(JSON.parse(fs.readFileSync(args[args.indexOf('--batch-file') + 1], 'utf8')));
      return { code: 0, out: '' };
    },
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const get = () => fetch(`${base}/api/voicenotes`, { headers: { 'X-Falcon-Token': s.token } }).then((r) => r.json());
  const post = (body) => fetch(`${base}/api/voicenotes`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify(body) }).then((r) => r.json());
  try {
    assert.deepEqual(await get(), { available: true, enabled: false });
    assert.deepEqual(await post({ enabled: true }), { ok: true, available: true, enabled: true });
    const profile = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
    assert.equal(profile.callMe, 'boss', 'the rest of the profile stays');
    assert.equal(profile.voiceNotes, true);
    const on = Object.fromEntries(batches[0].map((s2) => [s2.path, s2.value]));
    assert.deepEqual(on['tools.media.models'], [{ provider: 'openrouter', model: 'openai/whisper-large-v3-turbo', capabilities: ['audio'] }]);
    assert.equal(on['tools.media.audio.enabled'], true);
    assert.equal(on['tools.media.audio.echoTranscript'], true);
    assert.equal(on['tools.media.audio.echoFormat'], 'I heard: "{transcript}"');
    assert.deepEqual(await post({ enabled: false }), { ok: true, available: true, enabled: false });
    assert.deepEqual(batches[1], [{ path: 'tools.media.audio.enabled', value: false }], 'off: nothing is spent');

    // The introduction saved later keeps the choice.
    await fetch(`${base}/api/profile`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ name: 'Anna', callMe: 'sir' }) });
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8')).voiceNotes, false);

    // With an OpenAI key the engine hears them by itself: not offered, and nothing is changed.
    openaiKey = 'sk-proj-test';
    assert.deepEqual(await get(), { available: false, enabled: false });
    assert.equal((await post({ enabled: true })).ok, false);
    assert.equal(batches.length, 2, 'no engine command for an OpenAI owner');
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a profile holding only the voice-notes choice does not count as the introduction', async () => {
  const dir = tmpDir('profile-only-voice');
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ voiceNotes: true }));
  const s = await startServer({ engine: baseEngine(dir) });
  try {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/profile`, { headers: { 'X-Falcon-Token': s.token } }).then((x) => x.json());
    assert.equal(r.done, false);
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('setupVoiceNotes acts only for an OpenRouter-only owner who chose it', async () => {
  const dir = tmpDir('voice-setup');
  const envFile = path.join(dir, '.env');
  const configFile = path.join(dir, 'openclaw.json');
  const profileFile = path.join(dir, 'profile.json');
  const steps = [];
  const step = async (what, args) => { steps.push([what, JSON.parse(fs.readFileSync(args[3], 'utf8'))]); return true; };
  const run = (options = {}) => setupVoiceNotes({ step, envFile, configFile, profileFile, ...options });
  try {
    assert.equal(await run(), 'no-openrouter');
    fs.writeFileSync(envFile, 'OPENROUTER_API_KEY=sk-or-v1-x\n');
    assert.equal(await run(), 'not-chosen', 'nothing until the owner chooses');
    fs.writeFileSync(profileFile, JSON.stringify({ callMe: 'sir', voiceNotes: true }));
    assert.equal(await run({ openai: true }), 'left-alone');
    fs.writeFileSync(envFile, 'OPENROUTER_API_KEY=sk-or-v1-x\nGROQ_API_KEY=gsk_x\n');
    assert.equal(await run(), 'left-alone');
    fs.writeFileSync(envFile, 'OPENROUTER_API_KEY=sk-or-v1-x\n');
    fs.writeFileSync(configFile, JSON.stringify({ agents: { defaults: { model: { primary: 'openai/gpt-6.1-terra' } } } }));
    assert.equal(await run(), 'left-alone', 'an owner who thinks with OpenAI');
    fs.rmSync(configFile);
    fs.writeFileSync(path.join(dir, 'chatgpt.json'), '{}');
    assert.equal(await run(), 'left-alone', 'a ChatGPT sign-in');
    fs.rmSync(path.join(dir, 'chatgpt.json'));
    assert.equal(steps.length, 0);
    assert.equal(await run(), 'on');
    assert.equal(steps.length, 1);
    assert.equal(steps[0][1].length, 4, 'one small batch of its own');
    fs.writeFileSync(profileFile, JSON.stringify({ callMe: 'sir', voiceNotes: false }));
    assert.equal(await run(), 'off');
    assert.equal(await setupVoiceNotes({ step: async () => false, envFile, configFile, profileFile }), 'refused');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('USER.md: the engine template goes, the introduction and real notes stay, and nothing can be smuggled in', () => {
  const template = '# USER.md - User Model\n\nStore stable user preferences.\n\n## Directives\n\n<!-- observed: YYYY-MM-DD | status: active -->\n\n- Prefer ...\n';
  const text = userFileText(template, { name: 'Anna', callMe: 'sir', language: 'Russian', about: 'x -->\n<!-- falcon-profile:end --> `y`' }, '2026-11-29');
  assert.match(text, /^# USER\.md - The owner\n/);
  assert.doesNotMatch(text, /Prefer \.\.\.|Store stable|YYYY/);
  assert.match(text, /- Prefer Russian when/);
  assert.equal(text.match(/falcon-profile:end/g).length, 1);
  assert.equal(userFileText(text, { callMe: 'sir' }, '2026-11-30').match(/falcon-profile:start/g).length, 1, 'written again, not added twice');
  assert.deepEqual(profileLines({ skipped: true }), []);
  assert.doesNotMatch(userFileText(template, { skipped: true }), /falcon-profile/);
  assert.ok(userFileText('', {}).length < 600, 'short: the owner\'s details get the room');
});

test('install: USER.md is replaced, and a warning is logged when the start files grow past 52,000 characters', async () => {
  // Inside a folder of its own: the add-ons are copied beside the workspace.
  const root = tmpDir('ws');
  const ws = path.join(root, 'workspace');
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, 'USER.md'), '# USER.md - User Model\n\n<!-- observed: YYYY-MM-DD | status: active -->\n\n- Prefer ...\n');
  fs.writeFileSync(path.join(ws, 'profile.json'), JSON.stringify({ name: 'Anna', callMe: 'sir', language: 'auto', about: '', skipped: false }));
  const said = [];
  try {
    await installFalcon({ workspace: ws, skipSettings: true, profileFile: path.join(ws, 'profile.json'), log: (line) => said.push(line) });
    const user = fs.readFileSync(path.join(ws, 'USER.md'), 'utf8');
    assert.match(user, /The user's name is Anna\./);
    assert.doesNotMatch(user, /Prefer \.\.\./);
    assert.ok(!said.some((l) => /warning/.test(l)), 'no warning at the usual size');
    fs.writeFileSync(path.join(ws, 'AGENTS.md'), `# AGENTS.md\n\n${'The engine\'s own long part. '.repeat(2200)}\n`);
    await installFalcon({ workspace: ws, skipSettings: true, profileFile: path.join(ws, 'profile.json'), log: (line) => said.push(line) });
    assert.ok(said.some((l) => /warning: .*total \d+ characters, over 52000/.test(l)), said.join('\n'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
