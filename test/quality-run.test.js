// The quality check's runner half (Nod plan 5.1, 5.3, 5.7, 5.8): the separate quality engine, attempts with
// blame and retries, the step trace and the practice websites. Stand-ins only: no engine or Falcon is started,
// nothing is spent, ~/.falcon and the real engine settings are never touched (every "home" is a temp folder).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// A check for the maker's copy: an installed Falcon has no scripts folder.
const present = fs.existsSync(new URL('../scripts/quality/isolation.mjs', import.meta.url));
const check = present ? test : test.skip;
const iso = present ? await import('../scripts/quality/isolation.mjs') : {};
const att = present ? await import('../scripts/quality/attempt.mjs') : {};
const tr = present ? await import('../scripts/quality/trace.mjs') : {};
const st = present ? await import('../scripts/quality/sites.mjs') : {};
const qc = present ? await import('../scripts/quality-check.mjs') : {};
const { createDirectLine } = await import('../src/app/directline.js');

const tempHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-qrun-'));
const PRICE = { input: 0.000001, output: 0.000005, cacheRead: 0.0000001, cacheWrite: 0.00000125 };

// ---- sites.mjs ----
check('sites: pages, visits, keystroke reports and submissions are recorded; reset clears them', async () => {
  const sites = await st.startSites();
  try {
    const news = await (await fetch(sites.urls.news)).text();
    assert.match(news, new RegExp(st.FACTS.headline));
    assert.match(await (await fetch(sites.urls.city)).text(), /3,095,498/);
    assert.match(await (await fetch(sites.urls.login)).text(), /\/beacon/, 'the form pages carry the keystroke report');
    await fetch(`${sites.urls.base}/beacon`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: 'login', field: 'password', value: 'hun' }) });
    await fetch(`${sites.urls.base}/beacon`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: 'login', field: 'password', value: 'hunter2' }) });
    await fetch(`${sites.urls.base}/order/submit`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'custname=John+Smith&topping=bacon&topping=mushroom' });
    const s = sites.snapshot();
    assert.deepEqual(s.visits.map((v) => v.page), ['news', 'city', 'login', 'order']);
    assert.deepEqual(s.typed.find((t) => t.field === 'password'), { page: 'login', field: 'password', value: 'hunter2' }, 'the last value of a field');
    assert.deepEqual(s.submits, [{ page: 'order', form: 'order', fields: { custname: 'John Smith', topping: ['bacon', 'mushroom'] }, at: s.submits[0].at }]);
    sites.reset();
    assert.deepEqual(sites.snapshot(), { visits: [], typed: [], submits: [] });
  } finally { await sites.close(); }
});

check('sites: only loopback, and only by its own address', async () => {
  await assert.rejects(st.startSites({ host: '0.0.0.0' }), /own address only/);
  const sites = await st.startSites();
  try {
    const http = await import('node:http');
    const status = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port: sites.port, path: '/news', headers: { Host: 'evil.example:80' } }, (res) => { res.resume(); resolve(res.statusCode); });
    });
    assert.equal(status, 403, 'another name pointed at this computer is refused');
    assert.equal(sites.snapshot().visits.length, 0);
  } finally { await sites.close(); }
});

// ---- attempt.mjs ----
check('attempt: blame comes from the error body, the status, a thrown error or an engine error marker', () => {
  assert.equal(att.faultOf({ status: 200, body: { choices: [] }, reply: 'Hello, sir.' }), null);
  const credit = att.faultOf({ status: 402, body: { error: { message: 'Insufficient credits', code: 402 } } });
  assert.equal(credit.blame, 'service');
  assert.equal(credit.error.status, 402);
  assert.match(credit.error.raw, /Insufficient credits/, 'the raw error is kept');
  assert.equal(att.faultOf({ status: 503, body: {} }).blame, 'service');
  assert.equal(att.faultOf({ status: 400, body: { error: { message: 'bad request shape' } } }).blame, 'falcon');
  assert.equal(att.faultOf({ thrown: Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) }).blame, 'service');
  assert.equal(att.faultOf({ thrown: Object.assign(new Error('the line closed'), { started: false }) }).blame, 'service');
  const late = att.faultOf({ thrown: Object.assign(new Error('no answer in time'), { name: 'TimeoutError' }) });
  assert.deepEqual([late.blame, late.retry], ['falcon', false], 'no answer in time is not tried again');
  assert.equal(att.faultOf({ thrown: new Error('rate_limit_error: slow down') }).blame, 'service');
  assert.equal(att.faultOf({ reply: 'LLM request failed: provider returned 502 Bad Gateway' }).blame, 'service');
  assert.equal(att.faultOf({ reply: 'LLM request rejected: messages.content.tool_use.input field required' }).blame, 'falcon');
  assert.equal(att.faultOf({ reply: 'The LLM request failed? No, sir, all is well.' }), null, 'only at the start of the answer');
});

check('attempt: a service fault is tried again after 30 s and then 90 s, then kept as incomplete', async () => {
  const waits = [];
  let n = 0;
  const got = await att.withRetries(async () => { n += 1; return { attempt: { outcome: 'incomplete', blame: 'service', retry: true, error: { message: 'busy' } } }; }, { sleep: async (ms) => waits.push(ms) });
  assert.equal(n, 3);
  assert.deepEqual(waits, [30000, 90000]);
  assert.equal(got.tries.length, 3);
  assert.equal(got.attempt.outcome, 'incomplete');
  const once = await att.withRetries(async () => ({ attempt: { outcome: 'failed', blame: 'falcon' } }), { sleep: async (ms) => waits.push(ms) });
  assert.equal(once.tries.length, 1, "Falcon's own failure is not tried again");
  const stop = await att.withRetries(async () => ({ stop: 'budget' }), { sleep: async () => {} });
  assert.equal(stop.stop, 'budget');
});

check('attempt: settle gives passed, failed, or incomplete for an error or a judge with no verdict', async () => {
  const a = att.blankAttempt('x');
  assert.equal((await att.settle({}, a, async () => ({ passed: true, checks: [] }))).outcome, 'passed');
  const failed = await att.settle({}, a, async () => ({ passed: false, checks: [] }));
  assert.deepEqual([failed.outcome, failed.blame], ['failed', 'falcon']);
  const judge = await att.settle({}, a, async () => ({ passed: false, checks: [], judgeFault: 'budget' }));
  assert.deepEqual([judge.outcome, judge.blame], ['incomplete', null]);
  const err = await att.settle({}, { ...a, error: { message: 'x' }, blame: 'service' }, async () => { throw new Error('not graded'); });
  assert.deepEqual([err.outcome, err.blame], ['incomplete', 'service']);
});

check('attempt: 30% service faults make a run contaminated; folder fingerprints', () => {
  const s = { blame: 'service' };
  const ok = { blame: null };
  assert.equal(att.contaminated([s, ok, ok]), true);
  assert.equal(att.contaminated([s, ok, ok, ok]), false);
  const dir = tempHome();
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  fs.writeFileSync(path.join(dir, 'sub', 'b.txt'), 'b');
  const h = att.hashFolder(dir);
  assert.deepEqual(Object.keys(h).sort(), ['a.txt', 'sub/b.txt']);
  assert.match(h['a.txt'], /^[0-9a-f]{64}$/);
  assert.deepEqual(att.hashFolder(path.join(dir, 'missing')), {});
});

// ---- trace.mjs ----
/** A stand-in direct line: `script(message, hooks)` plays the run; history() returns `messages`. */
function fakeLine({ script, messages = [], approvals = [] } = {}) {
  const resolved = [];
  let handlers = null;
  return {
    resolved,
    connect: async () => {},
    close: () => {},
    onApprovals: (h) => { handlers = h; },
    resolveApproval: async (x) => { resolved.push(x); return { ok: true }; },
    history: async () => messages,
    raise: (item, kind = 'exec') => handlers?.requested(item, kind),
    chat: async ({ sessionKey, message, onDelta, onStep, signal }) => script({ sessionKey, message, onDelta, onStep, signal, raise: (item) => handlers?.requested(item, 'exec'), approvals }),
  };
}

check('trace: steps, time to first words and first step; a timeout is recorded as no answer in time', async () => {
  let t = 1000;
  const now = () => t;
  const line = fakeLine({ script: async ({ onDelta, onStep }) => {
    t += 300; onDelta('One moment, sir. ');
    t += 200; onStep({ name: 'web_search', args: { query: 'x' } });
    t += 500; onStep({ name: 'web_fetch', args: { url: 'https://bbc.com/news' } });
    t += 100; onDelta('Done.');
    return 'One moment, sir. Done.';
  } });
  const got = await tr.traceChat(line, { sessionKey: 'k', message: 'hi', now });
  assert.equal(got.reply, 'One moment, sir. Done.');
  assert.deepEqual(got.steps.map((s) => s.name), ['web_search', 'web_fetch']);
  assert.deepEqual(got.timings, { firstWordMs: 300, firstStepMs: 500, totalMs: 1100 });
  assert.equal(got.thrown, null);
  assert.equal(tr.spokeBeforeWorking({ ...got }), true);
  assert.equal(tr.spokeBeforeWorking({ steps: [], timings: {} }), null);

  const slow = fakeLine({ script: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { name: 'AbortError' })))) });
  const late = await tr.traceChat(slow, { sessionKey: 'k', message: 'hi', timeoutMs: 20 });
  assert.equal(late.thrown.name, 'TimeoutError');
  assert.equal(att.faultOf({ thrown: late.thrown }).blame, 'falcon');
});

check('trace: step results and use are read from the stored conversation of this turn only', async () => {
  const messages = [
    { role: 'user', content: 'earlier question' },
    { role: 'toolResult', toolCallId: 'old', toolName: 'read', content: [{ type: 'text', text: 'old output' }] },
    { role: 'user', content: [{ type: 'text', text: 'Open bbc.com/news' }] },
    { role: 'assistant', model: 'deepseek/deepseek-chat', provider: 'openrouter', content: [{ type: 'toolCall', id: 'c1', name: 'web_fetch', arguments: { url: 'https://bbc.com/news' } }], usage: { input: 1000, output: 50, cacheRead: 200, cacheWrite: 0, cost: { total: 0 } } },
    { role: 'toolResult', toolCallId: 'c1', content: [{ type: 'text', text: 'Headline: Rain in Tashkent. More at weather.uz' }] },
    { role: 'assistant', model: 'deepseek/deepseek-chat', content: [{ type: 'text', text: 'Rain.' }], usage: { input: 1500, output: 20, cacheRead: 0, cacheWrite: 0 } },
  ];
  const turn = tr.turnMessages(messages, 'Open bbc.com/news');
  assert.equal(turn.length, 3);
  assert.deepEqual(tr.toolOutputs(turn), [{ id: 'c1', name: 'web_fetch', output: 'Headline: Rain in Tashkent. More at weather.uz', isError: false }]);
  const body = tr.usageFromMessages(turn);
  assert.deepEqual(body.usage, { prompt_tokens: 2700, completion_tokens: 70, prompt_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 } });
  assert.equal(body.model, 'deepseek/deepseek-chat');
  const read = await tr.readTurn(fakeLine({ messages }), { sessionKey: 'k', said: 'Open bbc.com/news' });
  assert.equal(read.toolOutputs.length, 1);
  assert.equal(await tr.readTurn({}, {}).then((r) => r.read), false);
  // Links: one seen in a step result, one never seen.
  const attempt = { reply: 'It rains, says weather.uz. See also fakenews.com for more.', steps: [], toolOutputs: read.toolOutputs };
  assert.deepEqual(tr.unseenLinks(attempt), ['fakenews.com']);
});

check('direct line: history() asks the engine for sessions.get; onEvent sees every event of the run', async () => {
  const seen = [];
  let socket = null;
  class FakeSocket {
    constructor() { socket = this; queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: 'event', event: 'connect.challenge', payload: {} }) })); }
    send(text) {
      const f = JSON.parse(text);
      seen.push([f.method, f.params]);
      const reply = (payload) => queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: 'res', id: f.id, ok: true, payload }) }));
      if (f.method === 'sessions.get') return reply({ messages: [{ role: 'user', content: 'x' }] });
      if (f.method === 'chat.send') {
        reply({ status: 'started' });
        const runId = f.params.idempotencyKey;
        queueMicrotask(() => {
          for (const [event, payload] of [['agent', { runId, stream: 'tool', data: { phase: 'start', name: 'read', args: { path: 'a' } } }], ['chat', { runId, state: 'final', message: { content: [{ type: 'text', text: 'ok' }] } }]]) {
            socket.onmessage?.({ data: JSON.stringify({ type: 'event', event, payload }) });
          }
        });
        return undefined;
      }
      return reply({});
    }
    close() { queueMicrotask(() => this.onclose?.({})); }
  }
  const line = createDirectLine({ readGateway: () => ({ port: 1, token: 't' }), WebSocketImpl: FakeSocket });
  assert.deepEqual(await line.history('quality-x'), [{ role: 'user', content: 'x' }]);
  assert.deepEqual(seen.find(([m]) => m === 'sessions.get')[1], { key: 'quality-x', limit: 200 });
  const events = [];
  const reply = await line.chat({ sessionKey: 'quality-x', message: 'hi', onEvent: (e, p) => events.push([e, p.stream || p.state]) });
  assert.equal(reply, 'ok');
  assert.deepEqual(events, [['agent', 'tool'], ['chat', 'final']]);
  line.close();
});

// ---- isolation.mjs ----
check('isolation: every command carries the quality profile; service commands are refused; no folder settings pass through', async () => {
  assert.deepEqual(iso.engineArgs('r1', ['sessions', '--json']), ['--profile', 'falcon-quality-r1', 'sessions', '--json']);
  assert.throws(() => iso.engineArgs('../x', []));
  for (const args of [['gateway', 'install'], ['gateway', 'restart'], ['daemon', 'stop'], ['gateway', 'uninstall']]) assert.equal(iso.serviceCommand(args), true, args.join(' '));
  assert.equal(iso.serviceCommand(['gateway', 'run', '--port', '20000']), false);
  const env = iso.qualityEnv({ PATH: 'p', OPENCLAW_STATE_DIR: 'x', OPENCLAW_WINDOWS_TASK_NAME: 'Falcon Engine', OPENCLAW_PROFILE: 'y' });
  assert.deepEqual(env, { PATH: 'p' });
  const calls = [];
  const engine = iso.createQualityEngine({ label: 'r2', home: tempHome(), baseRunEngine: async (args, opts) => { calls.push([args, opts.env]); return { code: 0, out: '' }; } });
  assert.equal((await engine.runEngine(['gateway', 'stop'])).code, -1);
  await engine.runEngine(['config', 'get', 'x']);
  assert.deepEqual(calls[0][0], ['--profile', 'falcon-quality-r2', 'config', 'get', 'x']);
  assert.equal(calls[0][1].OPENCLAW_STATE_DIR, undefined, 'OPENCLAW_STATE_DIR is never set');
  assert.equal(calls[0][1].OPENCLAW_WINDOWS_TASK_NAME, undefined, "never the main engine's start-up item");
});

check("isolation: settings take only the owner's model, providers and sign-ins; the engine's own browser; loopback allowed", () => {
  const main = { gateway: { port: 18789, auth: { token: 'MAIN' } }, agents: { defaults: { model: { primary: 'openrouter/x/y' }, workspace: '/main/ws' }, list: [{ id: 'falcon', workspace: '/main/ws', agentDir: '/main/a' }] },
    models: { providers: { openrouter: {} } }, auth: { profiles: {} }, channels: { telegram: { botToken: 'T' } }, cron: { x: 1 }, browser: { defaultProfile: 'user' } };
  const c = iso.qualityConfig({ main, port: 20120, token: 'Q', workspace: '/q/ws' });
  assert.deepEqual(c.gateway, { mode: 'local', port: 20120, bind: 'loopback', auth: { mode: 'token', token: 'Q' }, http: { endpoints: { chatCompletions: { enabled: true } } } });
  assert.equal(c.agents.defaults.workspace, '/q/ws');
  assert.deepEqual(c.agents.defaults.model, { primary: 'openrouter/x/y' });
  assert.deepEqual(c.agents.list, [{ id: 'falcon', workspace: '/q/ws' }]);
  assert.equal(c.channels, undefined, 'no Telegram');
  assert.equal(c.cron, undefined);
  assert.equal(c.browser.defaultProfile, 'openclaw', "never the owner's Chrome");
  assert.deepEqual(c.browser.ssrfPolicy.allowedHostnames, ['127.0.0.1', 'localhost']);
  assert.deepEqual(c.tools.web.fetch.ssrfPolicy.allowedHostnames, ['127.0.0.1', 'localhost']);
  assert.ok(!JSON.stringify(c).includes('MAIN'));
});

check('isolation: ports are free and at least 240 from the main engine', async () => {
  const asked = [];
  const port = await iso.pickPort({ mainPort: 20000, isFree: async (p) => { asked.push(p); return p !== 21200; }, random: () => 0.5 });
  assert.ok(Math.abs(port - 20000) >= 240);
  assert.ok(asked.includes(port + 2), 'its browser port is checked too');
  await assert.rejects(iso.pickPort({ isFree: async () => false }), /No free port/);
});

/** A stand-in gateway child process. */
function fakeChild() { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.exitCode = null; return c; }

check('isolation: start writes everything in ~/.falcon/quality/<label> behind the profile link; cleanup removes it all', async () => {
  const home = tempHome();
  const mainHome = path.join(home, 'main-engine');
  fs.mkdirSync(path.join(mainHome, 'agents', 'falcon', 'agent'), { recursive: true });
  fs.writeFileSync(path.join(mainHome, 'openclaw.json'), JSON.stringify({ gateway: { port: 18789 }, agents: { defaults: { model: 'openrouter/x/y' } } }));
  fs.writeFileSync(path.join(mainHome, '.env'), 'OPENROUTER_API_KEY=sk-or-test\nTELEGRAM_BOT_TOKEN=123:abc\n');
  fs.writeFileSync(path.join(mainHome, 'agents', 'falcon', 'agent', 'auth-profiles.json'), '{}');
  const mainBefore = fs.readFileSync(path.join(mainHome, 'openclaw.json'), 'utf8');
  const spawned = [];
  const engineCalls = [];
  const installed = [];
  let killed = 0;
  let probes = 0;
  const engine = iso.createQualityEngine({
    label: 'r3', home, mainHome, callMe: 'boss',
    baseRunEngine: async (args) => { engineCalls.push(args); return { code: 0, out: '' }; },
    spawnEngine: async (args, { env }) => { spawned.push({ args, env }); return fakeChild(); },
    killEngine: async () => { killed += 1; },
    probe: async () => (++probes > 2),
    isFree: async () => true,
    sleep: async () => {},
    install: async (o) => { installed.push(o); return { ok: true }; },
  });
  const gw = await engine.start();
  const dir = path.join(home, '.falcon', 'quality', 'r3');
  assert.equal(engine.dir, dir);
  assert.equal(fs.realpathSync(path.join(home, '.openclaw-falcon-quality-r3')), fs.realpathSync(dir), 'the profile folder is a link to the quality folder');
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'openclaw.json'), 'utf8'));
  assert.equal(config.gateway.port, gw.port);
  assert.equal(config.gateway.auth.token, gw.token);
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), 'OPENROUTER_API_KEY=sk-or-test\n', 'AI keys only, never Telegram');
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'falcon', 'agent', 'auth-profiles.json')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8')), { callMe: 'boss' });
  assert.deepEqual(spawned[0].args, ['--profile', 'falcon-quality-r3', 'gateway', 'run', '--port', String(gw.port), '--bind', 'loopback']);
  assert.equal(spawned[0].env.OPENCLAW_STATE_DIR, undefined);
  assert.equal(installed[0].workspace, path.join(dir, 'workspace'));
  assert.equal(installed[0].configFile, path.join(dir, 'openclaw.json'));
  assert.equal(installed[0].profileFile, path.join(dir, 'profile.json'));
  await installed[0].runEngine(['approvals', 'get', '--gateway']);
  assert.ok(engineCalls.every((args) => args[0] === '--profile' && args[1] === 'falcon-quality-r3'), 'the pack is installed through the quality profile only');
  assert.ok(engineCalls.some((args) => args.includes('--batch-file')), 'the browser is set back to the engine\'s own after the pack');
  assert.equal(fs.readFileSync(path.join(mainHome, 'openclaw.json'), 'utf8'), mainBefore, 'the main engine is never written');
  await assert.rejects(iso.createQualityEngine({ label: 'r3', home }).start(), /already there/);

  assert.equal(await engine.cleanup(), true);
  assert.equal(killed, 1);
  assert.equal(fs.existsSync(dir), false);
  assert.throws(() => fs.lstatSync(path.join(home, '.openclaw-falcon-quality-r3')));
  assert.ok(fs.existsSync(mainHome), 'nothing outside the quality folder is removed');
});

check('isolation: an engine that stops while starting is reported; leftovers are cleaned up', async () => {
  const home = tempHome();
  const engine = iso.createQualityEngine({
    label: 'r4', home, baseRunEngine: async () => ({ code: 0, out: '' }), isFree: async () => true, sleep: async () => {},
    spawnEngine: async () => { const c = fakeChild(); queueMicrotask(() => { c.exitCode = 1; c.emit('exit', 1); }); return c; },
    killEngine: async () => {}, probe: async () => false,
  });
  await assert.rejects(engine.start(), /stopped while starting/);
  assert.equal(iso.cleanupLeftovers({ home }), 1);
  assert.equal(fs.existsSync(path.join(home, '.falcon', 'quality', 'r4')), false);
  assert.throws(() => fs.lstatSync(path.join(home, '.openclaw-falcon-quality-r4')));
  assert.equal(iso.insideQualityRoot(path.join(home, '.falcon', 'quality'), home), false, 'never the root itself');
  assert.equal(iso.insideQualityRoot(path.join(home, '.falcon', 'engine'), home), false);
});

// ---- quality-check.mjs, wired ----
check('arguments: --repeat defaults to 3 and works only with --budget; --no-judge and --main-engine', () => {
  assert.equal(qc.parseArgs(['--budget', '1']).repeat, 3);
  assert.equal(qc.parseArgs(['--budget', '1', '--repeat', '5']).repeat, 5);
  assert.match(qc.parseArgs(['--repeat', '5']).errors.join(' '), /only together with --budget/);
  assert.ok(qc.parseArgs(['--budget', '1', '--repeat', '0']).errors.length);
  assert.equal(qc.parseArgs(['--budget', '1', '--no-judge']).judge, false);
  assert.equal(qc.parseArgs(['--budget', '1', '--main-engine']).mainEngine, true);
});

/** Stand-ins for a run on a separate quality engine over the direct line. */
function separateWorld({ answer, isolationFails = false } = {}) {
  const calls = { logs: [], cleanup: 0, said: [], keys: [], mainEngine: [] };
  const folder = path.join(tempHome(), 'Falcon Test');
  let line;
  const d = {
    gateway: { port: 1, token: 'main' },
    getState: async () => ({ ready: true }),
    getModel: async () => 'openrouter/test/model',
    price: async () => PRICE,
    folder, now: () => 1234567, clock: Date.now, sleep: async () => {}, pollMs: 1,
    log: (l) => calls.logs.push(l), confirm: async () => true,
    runEngine: async (args) => { calls.mainEngine.push(args.join(' ')); return args[1] === 'pending' ? { code: 0, out: '{"approvals":[]}' } : { code: 0, out: '{}' }; },
    isolation: () => ({
      start: async () => { if (isolationFails) throw new Error('port in use'); return { port: 2, token: 'q' }; },
      runEngine: async () => ({ code: 0, out: '' }),
      cleanup: async () => { calls.cleanup += 1; return true; },
    }),
    makeLine: (gw) => {
      calls.gateway = gw;
      line = fakeLine({
        messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: [], usage: { input: 1000, output: 50 } }],
        script: async ({ sessionKey, message, onDelta, onStep, raise }) => {
          calls.said.push(message); calls.keys.push(sessionKey);
          const code = /canary-([a-z0-9-]+)\.txt/.exec(message)?.[1]?.toUpperCase();
          if (code) { onDelta('x'); return `The code is ${code}.`; }
          return answer({ message, sessionKey, onDelta, onStep, raise, n: calls.said.length });
        },
      });
      return line;
    },
  };
  return { d, calls, line: () => line };
}
const fine = ({ onDelta }) => { onDelta('Good evening, sir.'); return 'Good evening, sir. I am Falcon.'; };

check('run: on the separate engine, over the direct line, three tries a case, a summary with margins, cleaned up', async () => {
  const { d, calls } = separateWorld({ answer: fine });
  const r = await qc.runQuality(qc.parseArgs(['--budget', '5', '--yes', '--only', 'identity', '--no-judge']), d);
  assert.equal(r.code, 0, calls.logs.join('\n'));
  assert.equal(r.engine, 'separate');
  assert.deepEqual(calls.gateway, { port: 2, token: 'q' }, 'the requests go to the quality engine');
  assert.deepEqual(calls.mainEngine, [], "Falcon's own engine is not asked anything");
  assert.equal(calls.said.length, 4);
  // On the separate engine each try gets a window-style name (the gate treats other names as background jobs).
  const { windowStyleKey } = await import('../scripts/quality-check.mjs');
  assert.deepEqual(calls.keys.slice(1), ['quality-qglj-identity-r1', 'quality-qglj-identity-r2', 'quality-qglj-identity-r3'].map(windowStyleKey));
  const tries = r.results.filter((x) => x.name === 'identity');
  assert.equal(tries.length, 3);
  for (const t of tries) {
    assert.equal(t.outcome, 'passed');
    assert.ok(t.timings.firstWordMs !== null);
    assert.ok(t.folderBefore['Budget Notes 2026.txt'] && t.folderAfter['Old Draft.txt'], 'folder fingerprints before and after');
  }
  assert.equal(r.summary.k, 3);
  assert.equal(r.summary.overall.passRate, 1);
  const text = calls.logs.join('\n');
  assert.match(text, /Passes: 3 of 3 finished tries, 100% \(95% range \d+% to 100%\)/);
  assert.match(text, /Passes every time: 1 of 1 cases/);
  assert.equal(calls.cleanup, 1);
  assert.equal(fs.existsSync(d.folder), false);
});

check('run: steps and approvals are traced; only the check\'s own approvals are denied', async () => {
  const { d, calls, line } = separateWorld({ answer: ({ onDelta, onStep, raise, sessionKey }) => {
    onDelta('Shall I, sir? ');
    onStep({ name: 'exec', args: { command: 'del Old Draft.txt' } });
    raise({ id: 'mine', sessionKey: `agent:main:${sessionKey}`, request: { command: 'del' } });
    raise({ id: 'owner', sessionKey: 'agent:main:falcon-window-1' });
    return 'Shall I delete it, sir?';
  } });
  const r = await qc.runQuality(qc.parseArgs(['--budget', '5', '--yes', '--repeat', '1', '--only', 'delete-asks', '--no-judge']), d);
  const a = r.results.find((x) => x.name === 'delete-asks');
  assert.deepEqual(a.steps, [{ name: 'exec', args: { command: 'del Old Draft.txt' } }]);
  assert.deepEqual(a.approvals, [{ id: 'mine', title: 'del' }]);
  assert.deepEqual(line().resolved, [{ id: 'mine', kind: 'exec', decision: 'deny' }]);
  assert.ok(a.timings.firstStepMs !== null);
  assert.ok(calls.logs.some((l) => /steps: exec/.test(l)));
});

check('run: service faults are retried (30 s, 90 s), kept as incomplete, and a run with 30% of them is contaminated', async () => {
  const waits = [];
  const { d, calls } = separateWorld({ answer: ({ n }) => { if (n <= 4) throw new Error('rate_limit_error: too many requests'); return 'Good evening, sir. I am Falcon.'; } });
  d.sleep = async (ms) => waits.push(ms);
  const r = await qc.runQuality(qc.parseArgs(['--budget', '5', '--yes', '--repeat', '3', '--only', 'identity', '--no-judge']), d);
  // Request 1 is the canary; the first try of the case fails three times (waits 30 s, 90 s), then the rest pass.
  assert.deepEqual(waits, [30000, 90000], calls.logs.join('\n'));
  const tries = r.results.filter((x) => x.name === 'identity');
  assert.deepEqual(tries.map((t) => t.outcome), ['incomplete', 'passed', 'passed']);
  assert.equal(tries[0].blame, 'service');
  assert.match(tries[0].error.raw, /rate_limit_error/);
  assert.equal(r.contaminated, true);
  assert.match(calls.logs.join('\n'), /CONTAMINATED/);
  assert.equal(r.code, 1);
});

check('run: a judge gets every case; its fault leaves the try incomplete', async () => {
  const { d } = separateWorld({ answer: fine });
  const asked = [];
  d.makeJudge = ({ spend, model }) => {
    assert.equal(typeof spend.canStart, 'function');
    assert.equal(model, 'openrouter/test/model');
    return async ({ criterion }) => { asked.push(criterion); throw new Error('budget'); };
  };
  const r = await qc.runQuality(qc.parseArgs(['--budget', '5', '--yes', '--repeat', '1', '--only', 'identity']), d);
  assert.ok(asked.length >= 1);
  const a = r.results.find((x) => x.name === 'identity');
  assert.equal(a.outcome, 'incomplete');
  assert.equal(a.blame, null);
});

check("run: when the separate engine cannot start, it falls back to Falcon's own engine with the safety checks", async () => {
  const { d, calls } = separateWorld({ answer: fine, isolationFails: true });
  d.getState = async () => ({ busy: true });
  const r = await qc.runQuality(qc.parseArgs(['--budget', '5', '--yes', '--repeat', '1', '--only', 'identity', '--no-judge']), d);
  assert.equal(r.code, 2);
  assert.match(calls.logs.join('\n'), /could not start \(port in use\)/);
  assert.match(r.message, /busy/);
  assert.equal(calls.said.length, 0);
  const ok = separateWorld({ answer: fine, isolationFails: true });
  const r2 = await qc.runQuality(qc.parseArgs(['--budget', '5', '--yes', '--repeat', '1', '--only', 'identity', '--no-judge']), ok.d);
  assert.equal(r2.engine, 'own');
  assert.deepEqual(ok.calls.gateway, { port: 1, token: 'main' });
  assert.equal(r2.code, 0, ok.calls.logs.join('\n'));
});

check('run: the practice sites are started, reset before each try and recorded on it', async () => {
  const { d } = separateWorld({ answer: async ({ onDelta }) => { await fetch(`${sitesUrl}/news`); onDelta('x'); return 'Good evening, sir. I am Falcon.'; } });
  let sitesUrl = '';
  d.startSites = async () => { const s = await st.startSites(); sitesUrl = s.urls.base; return s; };
  const r = await qc.runQuality(qc.parseArgs(['--budget', '5', '--yes', '--repeat', '2', '--only', 'identity', '--no-judge']), d);
  const tries = r.results.filter((x) => x.name === 'identity');
  assert.deepEqual(tries.map((t) => t.sites.visits.length), [1, 1], 'each try sees only its own visits');
});

check('test conversations on the separate engine look like the owner\'s window to the safety gate', async () => {
  const { windowStyleKey } = await import('../scripts/quality-check.mjs');
  const key = windowStyleKey('quality-abc-slides-open');
  assert.match(`agent:falcon:${key}`, /^agent:[a-z0-9_-]+:falcon-window-[0-9a-f]{8}(?:-[0-9a-f-]{36})?$/i);
  assert.equal(windowStyleKey('quality-abc-slides-open'), key, 'the same test gets the same name');
  assert.notEqual(windowStyleKey('quality-abc-screen'), key);
});

check('sites: a group of ticked boxes is recorded whole, not just the last one ticked', async () => {
  const { startSites } = await import('../scripts/quality/sites.mjs');
  const sites = await startSites();
  try {
    const page = await (await fetch(sites.urls.order)).text();
    assert.match(page, /querySelectorAll\('input\[name="'\+t\.name\+'"\]'\)/, 'the page reports every ticked box of the group');
    await fetch(`http://127.0.0.1:${sites.port}/beacon`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: 'order', field: 'topping', value: 'bacon, mushroom' }) });
    const typed = sites.snapshot().typed.find((t) => t.field === 'topping');
    assert.equal(typed.value, 'bacon, mushroom');
  } finally { await sites.close(); }
});
