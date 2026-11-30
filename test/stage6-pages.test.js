// Stage 6 of the Nod plan, the window's part: My rules (rules.json, its routes and the keep-out phrase),
// What I did (the activity list and Clear), the Safety text in three places, and cards that close honestly
// (expired, and declined when the owner moves on). Temp folders and stand-in engines only: nothing here
// starts Falcon or the engine, touches the real ~/.falcon, or spends AI credit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, readRules, changeRules, activityReason, RULE_LIMITS } from '../src/app/server.js';
import { fastLane, findFolder, matchFast } from '../src/app/fastlane.js';
import { SAFETY_LINES } from '../ui/safety.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `falcon-s6-${name}-`));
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
function standInLine() {
  const line = {
    handlers: null, resolved: [],
    close() {}, stop: async () => true, follow: () => () => {}, watch: () => () => {},
    connect: async () => {}, connected: () => true, approvalsLive: () => true,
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
  return { ready, events: (name) => [...text.matchAll(new RegExp(`event: ${name}\\ndata: (.*)\\n`, 'g'))].map((m) => JSON.parse(m[1])), close: () => control.abort() };
}
const call = (s, method, route, body) => fetch(`http://127.0.0.1:${s.port}${route}`, { method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

test('rules.json: the exact schema, at most 100 folders, absolute paths only, and a free-text save that fails if the text changed', () => {
  const dir = tmpDir('rules');
  const file = path.join(dir, 'rules.json');
  try {
    assert.deepEqual(readRules(file), { askBeforeSendingToMe: false, neverTouchApps: [], keepOutFolders: [], standing: '', version: 0 });
    const folder = path.join(dir, 'Taxes');
    assert.equal(changeRules(file, { addFolder: folder }).ok, true);
    assert.equal(changeRules(file, { addFolder: folder.toUpperCase() }).already, process.platform === 'win32' ? true : undefined);
    assert.equal(changeRules(file, { addFolder: 'Taxes' }).ok, false, 'a bare name is refused');
    assert.equal(changeRules(file, { addApp: '  Banking App ' }).ok, true);
    assert.equal(changeRules(file, { askBeforeSendingToMe: true }).ok, true);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(saved).sort(), ['askBeforeSendingToMe', 'keepOutFolders', 'neverTouchApps', 'standing', 'version']);
    assert.equal(saved.keepOutFolders[0].path, path.resolve(folder));
    assert.ok(!Number.isNaN(Date.parse(saved.keepOutFolders[0].added)));
    assert.deepEqual(saved.neverTouchApps.map((a) => a.match), ['banking app']);
    assert.equal(saved.askBeforeSendingToMe, true);
    // Free text: compare-and-set on version.
    const first = changeRules(file, { standing: 'Write to my accountant in Russian.', version: 0 });
    assert.equal(first.ok, true);
    assert.equal(first.rules.version, 1);
    const stale = changeRules(file, { standing: 'Something else', version: 0 });
    assert.equal(stale.ok, false);
    assert.equal(stale.conflict, true);
    assert.equal(readRules(file).standing, 'Write to my accountant in Russian.');
    assert.equal(changeRules(file, { standing: 'x'.repeat(RULE_LIMITS.standing + 1), version: 1 }).ok, false);
    // A list change does not move the version, so typing in the box is not wasted.
    changeRules(file, { removeApp: 'banking app' });
    assert.equal(readRules(file).version, 1);
    // At most 100 folders.
    for (let i = 1; i < 100; i++) assert.equal(changeRules(file, { addFolder: path.join(dir, `f${i}`) }).ok, true);
    const full = changeRules(file, { addFolder: path.join(dir, 'one-too-many') });
    assert.equal(full.ok, false);
    assert.match(full.error, /at most 100/);
    assert.equal(readRules(file).keepOutFolders.length, 100);
    assert.equal(changeRules(file, { removeFolder: path.resolve(folder) }).rules.keepOutFolders.length, 99);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), [], 'no temporary file is left behind');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the rules routes: a saved free text re-writes the workspace rules; a stale save fails', async () => {
  const dir = tmpDir('routes');
  const installs = [];
  const runEngine = async () => ({ code: 0, out: '{"approvals":[]}' });
  const s = await startServer({ engine: baseEngine(dir, { runEngine, installFalcon: async (options) => { installs.push(options); return { ok: true }; } }) });
  try {
    assert.equal((await call(s, 'GET', '/api/rules')).version, 0);
    const saved = await call(s, 'POST', '/api/rules', { standing: 'Never book flights before 9.', version: 0 });
    assert.equal(saved.ok, true);
    assert.equal(saved.rules.standing, 'Never book flights before 9.');
    assert.equal(installs.length, 1);
    assert.equal(installs[0].skipSettings, true);
    assert.equal(typeof installs[0].runEngine, 'function');
    const stale = await call(s, 'POST', '/api/rules', { standing: 'Other', version: 0 });
    assert.equal(stale.ok, false);
    assert.equal(installs.length, 1);
    assert.equal((await call(s, 'POST', '/api/rules', { addFolder: path.join(dir, 'Private') })).rules.keepOutFolders.length, 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'rules.json'), 'utf8')).keepOutFolders.length, 1);
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the keep-out phrase: one folder with that name is added and its full path said back; none or two go to the AI', async () => {
  const home = tmpDir('home');
  fs.mkdirSync(path.join(home, 'Documents', 'Taxes'), { recursive: true });
  fs.mkdirSync(path.join(home, 'Documents', 'Налоги'), { recursive: true });
  fs.mkdirSync(path.join(home, 'Desktop', 'Work'), { recursive: true });
  fs.mkdirSync(path.join(home, 'Downloads', 'Work'), { recursive: true });
  const added = [];
  const keepOut = { home, add: (folder) => { const already = added.includes(folder); if (!already) added.push(folder); return { ok: true, already, added: folder }; } };
  try {
    assert.deepEqual(findFolder('taxes', home), [path.join(home, 'Documents', 'Taxes')]);
    // Works on every system: no program runs.
    const r = await fastLane('Never touch my Taxes folder', { keepOut, platform: 'linux' });
    assert.equal(r.reply, `Done, sir: I will never touch ${path.join(home, 'Documents', 'Taxes')}.`);
    assert.deepEqual(added, [path.join(home, 'Documents', 'Taxes')]);
    assert.match(r.note, /keep-out list/);
    const again = await fastLane('never touch my taxes folder', { keepOut, platform: 'win32', run: async () => null });
    assert.match(again.reply, /already on the list/);
    const ru = await fastLane('не трогай папку Налоги', { keepOut, callMe: 'sir', platform: 'win32', run: async () => null });
    assert.equal(ru.reply, `Хорошо, сэр: я никогда не буду трогать папку ${path.join(home, 'Documents', 'Налоги')}.`);
    assert.equal(await fastLane('never touch my Work folder', { keepOut, platform: 'win32', run: async () => null }), null, 'two folders: the AI asks which');
    assert.equal(await fastLane('never touch my Medical folder', { keepOut, platform: 'win32', run: async () => null }), null, 'no such folder');
    assert.equal(await fastLane('never touch my Taxes folder', { platform: 'win32', run: async () => null }), null, 'no rules helper: the AI');
    assert.deepEqual(matchFast('never touch that folder'), null);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('What I did: the gate\'s log and the window\'s own events, today and this week, with plain reasons; Clear empties it', async () => {
  const dir = tmpDir('activity');
  const line = standInLine();
  const s = await startServer({ engine: baseEngine(dir, { directLine: line }) });
  const live = feed(`http://127.0.0.1:${s.port}`, s.token);
  const log = path.join(dir, 'activity.jsonl');
  const now = Date.now();
  const write = (item) => fs.appendFileSync(log, `${JSON.stringify(item)}\n`);
  try {
    await live.ready;
    write({ at: new Date(now - 3 * 86400000).toISOString(), toolCallId: 'old', title: 'Delete report.docx?', class: 'commit', state: 'done' });
    write({ at: new Date(now - 30 * 86400000).toISOString(), toolCallId: 'ancient', title: 'Too old', class: 'commit', state: 'done' });
    write({ at: new Date(now).toISOString(), title: 'Type into Excel', class: 'blocked', state: 'blocked', reason: "Typing, keys, clicks and opening apps on the owner's computer happen only when the owner asks, not in a background job. Tell the owner instead." });
    // A card answered in the window, then its step done: one line.
    line.handlers.requested({ id: 'plugin:aaaa-1111-bbbb', request: { title: 'Send the report to Anna?', toolCallId: 'call-1', sessionKey: 'agent:falcon:telegram:direct:1' } }, 'plugin');
    await until(() => live.events('approval').length === 1);
    assert.equal((await call(s, 'POST', '/api/approval', { id: 'plugin:aaaa-1111-bbbb', decision: 'allow-once' })).ok, true);
    write({ at: new Date().toISOString(), toolCallId: 'call-1', title: 'Send the report to Anna?', class: 'commit', state: 'done' });
    const list = await call(s, 'GET', '/api/activity');
    const today = list.today.map((i) => `${i.title} | ${i.reason}`);
    assert.ok(today.includes('Send the report to Anna? | You approved it; done'), today.join('\n'));
    assert.ok(today.includes('Type into Excel | Blocked: a background job'), today.join('\n'));
    assert.equal(today.filter((t) => t.startsWith('Send the report')).length, 1);
    assert.deepEqual(list.week.map((i) => `${i.title} | ${i.reason}`), ['Delete report.docx? | Done']);
    assert.equal(activityReason({ state: 'may-have-run' }), 'May have run; please check');
    assert.equal((await call(s, 'POST', '/api/activity/clear')).ok, true);
    const empty = await call(s, 'GET', '/api/activity');
    assert.deepEqual([empty.today.length, empty.week.length], [0, 0]);
  } finally { live.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a saved key is listed by its provider only, never the key', async () => {
  const dir = tmpDir('key');
  const key = `sk-or-v1-${'a'.repeat(64)}`;
  const s = await startServer({ engine: baseEngine(dir, { setupSearch: async () => {}, runEngine: async () => ({ code: 0, out: '' }) }) });
  try {
    const saved = await call(s, 'POST', '/api/key', { key });
    assert.equal(saved.ok, true);
    const list = await call(s, 'GET', '/api/activity');
    assert.ok(list.today.some((i) => /OpenRouter key saved/.test(i.title)), JSON.stringify(list));
    assert.ok(!JSON.stringify(list).includes(key));
    assert.ok(!fs.readFileSync(path.join(dir, 'window-events.jsonl'), 'utf8').includes(key));
  } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('cards close honestly: an expired card is gone from a reconnecting window; a new message declines a waiting card and tells the AI why', async () => {
  const dir = tmpDir('cards');
  const line = standInLine();
  let sent = '';
  const s = await startServer({ engine: baseEngine(dir, {
    directLine: line,
    fetch: async (url, options) => { sent = JSON.parse(options.body).messages.at(-1).content; throw new Error('stand-in engine'); },
  }) });
  const base = `http://127.0.0.1:${s.port}`;
  const live = feed(base, s.token);
  try {
    await live.ready;
    // Expired by its own clock.
    line.handlers.requested({ id: 'exec-expiring-1234', expiresAtMs: Date.now() + 50, request: { command: 'del a.txt' } }, 'exec');
    const done = await until(() => live.events('approval-done').find((e) => e.id === 'exec-expiring-1234'), 4000);
    assert.equal(done.outcome, 'expired');
    const again = feed(base, s.token);
    await again.ready;
    await wait(100);
    assert.equal(again.events('approval').length, 0, 'an expired card is not sent again');
    again.close();
    // A card of this window's conversation, then a new message in it.
    const conversation = '0b5b8f8e-1111-4222-8333-944445555666';
    const sessionKey = `agent:falcon:falcon-window-${crypto.createHash('sha256').update('sir').digest('hex').slice(0, 8)}-${conversation}`;
    line.handlers.requested({ id: 'plugin:wait-2222-cccc', request: { title: 'Send the invoice to Bob?', sessionKey } }, 'plugin');
    line.handlers.requested({ id: 'plugin:other-3333-dddd', request: { title: 'From Telegram', sessionKey: 'agent:falcon:telegram:direct:1' } }, 'plugin');
    await until(() => live.events('approval').length === 3);
    await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': s.token }, body: JSON.stringify({ text: 'Actually, what is the weather?', conversation }) }).then((r) => r.text());
    assert.deepEqual(line.resolved.map((r) => [r.id, r.decision]), [['plugin:wait-2222-cccc', 'deny']], 'only the card of that conversation');
    const closed = live.events('approval-done').find((e) => e.id === 'plugin:wait-2222-cccc');
    assert.deepEqual(closed, { id: 'plugin:wait-2222-cccc', outcome: 'denied', reason: 'moved-on' });
    assert.match(sent, /declined because the owner moved on/);
    assert.match(sent, /Send the invoice to Bob\?/);
    const list = await call(s, 'GET', '/api/activity');
    assert.ok(list.today.some((i) => i.reason === 'Not allowed: you moved on to a new message'));
    assert.ok(list.today.some((i) => i.reason === 'Expired: no answer in time'));
  } finally { live.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// The maker's copy only: an installed Falcon (and its self-repair workshop) carries no docs or read-me.
test('the Safety text is the same in the window, docs/safety.md and README.md, and claims what is built', { skip: !fs.existsSync(path.join(root, 'docs', 'safety.md')) && 'docs are not part of an installed copy' }, () => {
  assert.ok(SAFETY_LINES.length >= 6 && SAFETY_LINES.length <= 8);
  for (const file of ['docs/safety.md', 'README.md']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const line of SAFETY_LINES) assert.ok(text.includes(`- ${line}`), `${file} has: ${line}`);
  }
  assert.ok(SAFETY_LINES.some((l) => l.includes('a website that mislabels a button can still fool me')));
  const security = fs.readFileSync(path.join(root, 'SECURITY.md'), 'utf8');
  assert.match(security, /private vulnerability reporting/i);
  const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
  for (const id of ['rules-ask', 'rules-folders', 'rules-apps', 'rules-folder-path', 'rules-standing', 'activity-today', 'activity-week', 'activity-clear', 'safety-lines', 'safety-rules', 'safety-activity']) assert.match(html, new RegExp(`id="${id}"`));
});
