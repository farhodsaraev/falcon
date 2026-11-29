// Stage 3 of the Nod plan, the server's part of the approval card and honest Stop: the owner's words and
// the site read on each card, how a card ended, the gate's outcome log ("may have run"), the "acting" flag
// behind Stop, timeout and failure messages, and the gate's kill switch.
// Stand-in engines only: nothing here starts Falcon, the engine, or spends AI credit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/app/server.js';

const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `falcon-s3-${name}-`));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) { const v = check(); if (v) return v; } throw new Error('not seen'); };

function baseEngine(dir, extra = {}) {
  return {
    fastLane: async () => null,
    workspaceDir: () => dir,
    profileFile: () => path.join(dir, 'profile.json'),
    envFile: () => path.join(dir, '.env'),
    voiceKey: { get: async () => null, set: async () => {} },
    readGateway: () => ({ port: 1, token: 'gw' }),
    engineReady: async () => true,
    packStamp: () => 'same',
    installFalcon: async () => ({ ok: true }),
    runEngine: async () => ({ code: 0, out: '{"approvals":[]}' }),
    activityMs: 30,
    ...extra,
  };
}

// A stand-in direct line: the test reports steps and approvals as the engine would.
function standInLine() {
  const line = {
    handlers: null, report: null, resolved: [],
    close() {}, stop: async () => true, follow: () => () => {},
    connect: async () => {}, connected: () => true, approvalsLive: () => true,
    watch(sessionKey, onStep) { line.report = onStep; return () => { line.report = null; }; },
    onApprovals(h) { line.handlers = h; },
    async resolveApproval(answer) { line.resolved.push(answer); return { ok: true }; },
  };
  return line;
}

function feed(base, token) {
  const control = new AbortController();
  let text = '';
  const ready = fetch(`${base}/api/events?token=${token}`, { signal: control.signal }).then((res) => {
    const reader = res.body.getReader();
    (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); } } catch { /* closed */ } })();
  });
  return {
    ready,
    events(name) { return [...text.matchAll(new RegExp(`event: ${name}\\ndata: (.*)\\n`, 'g'))].map((m) => JSON.parse(m[1])); },
    close() { control.abort(); },
  };
}

test('a card asked in a window request carries the owner\'s words and the site read; an acting step is named after a failure', async () => {
  const dir = tmpDir('asked');
  const line = standInLine();
  let finish;
  let sessionKey = '';
  const s = await startServer({ engine: baseEngine(dir, {
    directLine: line,
    fetch: async (url, options) => {
      sessionKey = options.headers['x-openclaw-session-key'];
      await new Promise((resolve) => { finish = resolve; });
      throw new Error('the engine went away');
    },
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const live = feed(base, s.token);
  try {
    await live.ready;
    const chat = fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ text: 'Read the news on bbc.com and send Anna the top headline on WhatsApp' }) }).then((r) => r.text());
    await until(() => sessionKey && line.report);
    line.report({ name: 'web_fetch', args: { url: 'https://www.bbc.com/news' } });
    line.handlers.requested({ id: 'plugin:aaaa-1111-bbbb', request: { title: 'Press Enter in WhatsApp? This sends what is typed.', sessionKey: `agent:falcon:${sessionKey}` } }, 'plugin');
    // A card from elsewhere gets neither.
    line.handlers.requested({ id: 'plugin:cccc-2222-dddd', request: { title: 'Send a message', sessionKey: 'agent:falcon:telegram:direct:1' } }, 'plugin');
    const cards = await until(() => (live.events('approval').length === 2 ? live.events('approval') : null));
    assert.equal(cards[0].asked, 'Read the news on bbc.com and send Anna the top headline on WhatsApp');
    assert.equal(cards[0].afterReading, 'bbc.com');
    assert.equal(cards[1].asked, undefined);
    assert.equal(cards[1].afterReading, undefined);
    // Reading does not count as acting; a step that may send does.
    line.report({ name: 'message', args: { action: 'send' } });
    finish();
    const text = await chat;
    assert.match(text, /event: acting\ndata: {"step":"Sending it to you"}/);
    assert.match(text, /event: error\ndata: .*One step had already started: “Sending it to you”\. Please check it before asking again\./);
  } finally { live.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a timeout with nothing acting says so plainly, and in Russian when asked in Russian', async () => {
  const dir = tmpDir('timeout');
  const line = standInLine();
  const s = await startServer({ engine: baseEngine(dir, {
    directLine: line, chatLimitMs: 200,
    fetch: (url, options) => new Promise((resolve, reject) => {
      line.report?.({ name: 'web_search', args: { query: 'weather' } });
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  }) });
  const ask = (text) => fetch(`http://127.0.0.1:${s.port}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ text }) }).then((r) => r.text());
  try {
    const text = await ask('What is the weather?');
    assert.doesNotMatch(text, /event: acting/);
    assert.match(text, /That took too long, so I stopped\. Nothing was sent, submitted or deleted since your message, sir\. Please ask again/);
    const ru = await ask('Какая погода?');
    assert.match(ru, /С момента вашего сообщения ничего не отправлено, не подтверждено и не удалено, сэр\./);
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the gate\'s outcome log: a committing step sets the flag, and an allowed card shows "may have run"', async () => {
  const dir = tmpDir('activity');
  const line = standInLine();
  const log = path.join(dir, 'activity.jsonl');
  const write = (item) => fs.appendFileSync(log, `${JSON.stringify(item)}\n`);
  fs.writeFileSync(log, 'not json\n');
  let finish;
  let sessionKey = '';
  const s = await startServer({ engine: baseEngine(dir, {
    directLine: line,
    fetch: async (url, options) => {
      sessionKey = options.headers['x-openclaw-session-key'];
      await new Promise((resolve) => { finish = resolve; });
      throw new Error('crashed');
    },
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const post = (route, body) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify(body) }).then((r) => r.json());
  const live = feed(base, s.token);
  try {
    await live.ready;
    const chat = fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ text: 'Delete the old report' }) }).then((r) => r.text());
    await until(() => sessionKey);
    line.handlers.requested({ id: 'plugin:eeee-3333-ffff', request: { title: 'Move to the Recycle Bin: old-report.docx?', sessionKey: `agent:falcon:${sessionKey}` } }, 'plugin');
    await until(() => live.events('approval').length);
    assert.equal((await post('/api/approval', { id: 'plugin:eeee-3333-ffff', decision: 'allow-once' })).ok, true);
    await until(() => live.events('approval-done').find((d) => d.id === 'plugin:eeee-3333-ffff' && d.outcome === 'allowed'));
    // The gate wrote "running", then Falcon's engine restarted: the add-on marks it "may have run".
    write({ at: Date.now(), toolCallId: 'call-1', runId: 'r1', sessionKey: `agent:falcon:${sessionKey}`, title: 'Move to the Recycle Bin: old-report.docx?', class: 'commit', state: 'running' });
    write({ at: new Date().toISOString(), toolCallId: 'call-1', runId: 'r1', sessionKey: `agent:falcon:${sessionKey}`, title: 'Move to the Recycle Bin: old-report.docx?', class: 'commit', state: 'may-have-run' });
    const news = await until(() => live.events('approval-done').find((d) => d.id === 'plugin:eeee-3333-ffff' && d.step === 'may-have-run'));
    assert.deepEqual(news, { id: 'plugin:eeee-3333-ffff', outcome: 'allowed', step: 'may-have-run' });
    finish();
    const text = await chat;
    assert.match(text, /event: acting/);
    assert.match(text, /One step had already started: “Move to the Recycle Bin: old-report\.docx”/);
    // A window that reconnects learns how the card ended.
    const again = feed(base, s.token);
    await again.ready;
    await until(() => again.events('approval-done').find((d) => d.id === 'plugin:eeee-3333-ffff' && d.step === 'may-have-run'));
    again.close();
  } finally { live.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a declined card says so, and the decline does not set the acting flag', async () => {
  const dir = tmpDir('declined');
  const line = standInLine();
  let finish;
  let sessionKey = '';
  const s = await startServer({ engine: baseEngine(dir, {
    directLine: line,
    fetch: async (url, options) => {
      sessionKey = options.headers['x-openclaw-session-key'];
      await new Promise((resolve) => { finish = resolve; });
      throw new Error('crashed');
    },
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const live = feed(base, s.token);
  try {
    await live.ready;
    const chat = fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ text: 'Send it' }) }).then((r) => r.text());
    await until(() => sessionKey);
    line.handlers.requested({ id: 'plugin:9999-4444-aaaa', request: { title: 'Send a message to Anna?', sessionKey: `agent:falcon:${sessionKey}` } }, 'plugin');
    line.handlers.resolved('plugin:9999-4444-aaaa', { decision: 'deny' });
    await until(() => live.events('approval-done').find((d) => d.outcome === 'denied'));
    finish();
    const text = await chat;
    assert.doesNotMatch(text, /event: acting/);
    assert.match(text, /Nothing was sent, submitted or deleted since your message\./);
  } finally { live.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the gate\'s kill switch: on by default, set only by the window with its key, never by a preview', async () => {
  const dir = tmpDir('gate');
  const s = await startServer({ engine: baseEngine(dir, { directLine: null }) });
  const base = `http://127.0.0.1:${s.port}`;
  const call = (method, body, token = s.token) => fetch(`${base}/api/gate`, { method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': token }, body: body && JSON.stringify(body) });
  try {
    assert.deepEqual(await (await call('GET')).json(), { off: false });
    assert.equal((await call('POST', { off: true }, 'wrong')).status, 401);
    assert.equal((await call('GET', undefined, 'wrong')).status, 401);
    assert.ok(!fs.existsSync(path.join(dir, 'gate-off.json')));
    assert.deepEqual(await (await call('POST', { off: 'yes' })).json(), { ok: false });
    assert.deepEqual(await (await call('POST', { off: true })).json(), { ok: true, off: true });
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'gate-off.json'), 'utf8')).off, true);
    assert.deepEqual(await (await call('GET')).json(), { off: true });
    assert.deepEqual(await (await call('POST', { off: false })).json(), { ok: true, off: false });
    assert.deepEqual(await (await call('GET')).json(), { off: false });
  } finally { await s.close(); }
  const preview = await startServer({ engine: baseEngine(dir, { directLine: null, preview: true }) });
  try {
    const r = await (await fetch(`http://127.0.0.1:${preview.port}/api/gate`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': preview.token }, body: JSON.stringify({ off: true }) })).json();
    assert.equal(r.ok, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'gate-off.json'), 'utf8')).off, false);
  } finally { await preview.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
