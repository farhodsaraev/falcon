// Sign in with OpenRouter in the browser (Nod plan 7.3). Every request to OpenRouter goes to a stand-in;
// nothing here signs in for real or touches the owner's Falcon folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-orsignin-'));
process.env.USERPROFILE = tmp;
process.env.HOME = tmp;
const { createOpenRouterSignin, challengeFor, signInPage, SIGNIN_TTL_MS } = await import('../src/app/openrouter-signin.js');
const { startServer } = await import('../src/app/server.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const KEY = 'sk-or-' + 'v1-signedin1234567890abcdef';

// A stand-in OpenRouter: the exchange hands out KEY for the code "good", and the key has credit.
function standIn({ exchangeOk = true, credit = 100 } = {}) {
  const asked = [];
  const fetch = async (url, options = {}) => {
    asked.push({ url: String(url), options });
    if (String(url) === 'https://openrouter.ai/api/v1/auth/keys') {
      const body = JSON.parse(options.body);
      if (!exchangeOk || body.code !== 'good') return new Response('{"error":"bad"}', { status: 400 });
      return new Response(JSON.stringify({ key: KEY }), { status: 200 });
    }
    if (String(url) === 'https://openrouter.ai/api/v1/key') return new Response(JSON.stringify({ data: { usage: 0, limit: null, limit_remaining: null } }));
    if (String(url) === 'https://openrouter.ai/api/v1/credits') return new Response(JSON.stringify({ data: { total_credits: credit, total_usage: 0 } }));
    throw new Error(`unexpected request to ${url}`);
  };
  return { fetch, asked };
}

const params = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) for (const x of [].concat(v)) p.append(k, x); return p; };
const stateOf = (url) => new URL(url).searchParams.get('state');

test('the authorize link carries state and an S256 PKCE challenge, and the exchange sends the verifier', async () => {
  const { fetch, asked } = standIn();
  const signin = createOpenRouterSignin({ fetch });
  const { url } = signin.start('http://localhost:47615/api/openrouter/callback');
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://openrouter.ai/auth');
  assert.equal(u.searchParams.get('callback_url'), 'http://localhost:47615/api/openrouter/callback');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('key_label'), 'Falcon');
  assert.match(u.searchParams.get('state'), /^[A-Za-z0-9_-]{43}$/);
  assert.match(u.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  const done = await signin.finish(params({ code: 'good', state: stateOf(url) }));
  assert.deepEqual(done, { ok: true, key: KEY });
  const sent = JSON.parse(asked[0].options.body);
  assert.equal(asked[0].options.method, 'POST');
  assert.equal(sent.code, 'good');
  assert.match(sent.code_verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(challengeFor(sent.code_verifier), u.searchParams.get('code_challenge'));
  assert.equal(challengeFor(sent.code_verifier), crypto.createHash('sha256').update(sent.code_verifier).digest('base64url'));
  assert.ok(!url.includes(sent.code_verifier), 'the verifier never goes to the browser');
});

test('a wrong or doubled state is refused and leaves the attempt waiting; a missing state is accepted', async () => {
  const { fetch, asked } = standIn();
  const signin = createOpenRouterSignin({ fetch });
  const { url } = signin.start('http://localhost:1/api/openrouter/callback');
  assert.equal((await signin.finish(params({ code: 'good', state: 'not-the-one' }))).refused, true);
  assert.equal((await signin.finish(params({ code: 'good', state: [stateOf(url), stateOf(url)] }))).refused, true);
  assert.equal(asked.length, 0, 'nothing is sent to OpenRouter for a refused callback');
  assert.equal(signin.status().state, 'waiting');
  assert.equal((await signin.finish(params({ code: 'good' }))).ok, true);
});

test('an attempt runs out after 10 minutes', async () => {
  let clock = 1000;
  const signin = createOpenRouterSignin({ fetch: standIn().fetch, now: () => clock });
  const { url } = signin.start('http://localhost:1/api/openrouter/callback');
  clock += SIGNIN_TTL_MS + 1;
  assert.equal((await signin.finish(params({ code: 'good', state: stateOf(url) }))).ok, false);
  assert.equal(signin.status().state, 'expired');
});

test('a new attempt cancels the old one, and Cancel stops it', async () => {
  const signin = createOpenRouterSignin({ fetch: standIn().fetch });
  const first = signin.start('http://localhost:1/api/openrouter/callback');
  const second = signin.start('http://localhost:1/api/openrouter/callback');
  assert.equal((await signin.finish(params({ code: 'good', state: stateOf(first.url) }))).refused, true);
  assert.equal(signin.status().state, 'waiting');
  signin.cancel();
  assert.equal(signin.status().state, 'cancelled');
  assert.equal((await signin.finish(params({ code: 'good', state: stateOf(second.url) }))).refused, true);
});

test('a failed exchange or a declined sign-in ends as failed with a plain error', async () => {
  const signin = createOpenRouterSignin({ fetch: standIn({ exchangeOk: false }).fetch });
  let { url } = signin.start('http://localhost:1/api/openrouter/callback');
  assert.equal((await signin.finish(params({ code: 'good', state: stateOf(url) }))).ok, false);
  let now = signin.status();
  assert.equal(now.state, 'failed');
  assert.match(now.error, /^OpenRouter did not hand over a key\. Please try signing in again\.$/);
  ({ url } = signin.start('http://localhost:1/api/openrouter/callback'));
  await signin.finish(params({ error: 'access_denied', state: stateOf(url) }));
  now = signin.status();
  assert.equal(now.state, 'failed');
  assert.match(now.error, /declined/);
  const offline = createOpenRouterSignin({ fetch: async () => { throw new Error('offline'); } });
  ({ url } = offline.start('http://localhost:1/api/openrouter/callback'));
  await offline.finish(params({ code: 'good', state: stateOf(url) }));
  assert.equal(offline.status().state, 'failed');
});

test('the result page has a nonce CSP, no-store and no-referrer, and clears the code from the address', () => {
  const page = signInPage(true);
  const nonce = /'nonce-([^']+)'/.exec(page.headers['Content-Security-Policy'])[1];
  assert.match(page.headers['Content-Security-Policy'], /default-src 'none'/);
  assert.equal(page.headers['Cache-Control'], 'no-store');
  assert.equal(page.headers['Referrer-Policy'], 'no-referrer');
  assert.ok(page.html.includes(`<script nonce="${nonce}">`) && page.html.includes(`<style nonce="${nonce}">`));
  assert.match(page.html, /history\.replaceState\(null, '', location\.pathname\)/);
  assert.match(page.html, /window\.close\(\)/);
  assert.notEqual(/'nonce-([^']+)'/.exec(signInPage(true).headers['Content-Security-Policy'])[1], nonce, 'a new nonce each time');
  assert.ok(!signInPage(false, '<b>x</b>').html.includes('<b>x</b>'), 'the message is escaped');
});

// ---- Through Falcon's server ----

function engineFor(dir, { configured = false, credit = 100 } = {}) {
  const ran = [];
  const opened = [];
  const or = standIn({ credit });
  let ready = configured;
  const engine = {
    findEngine: () => ({ command: 'node', prefix: [] }),
    fastLane: async () => null,
    directLine: null,
    journal: null,
    workspaceDir: () => dir,
    voiceKey: { get: async () => null, set: async () => {} },
    profileFile: () => path.join(dir, 'profile.json'),
    envFile: () => path.join(dir, 'engine.env'),
    readGateway: () => (ready ? { port: 1, token: 'gw' } : null),
    engineReady: async () => ready,
    installEngine: async () => ({ code: 0, out: '' }),
    installFalcon: async () => ({ ok: true }),
    setupSearch: async () => {},
    setupWakeMs: 1,
    wakePatienceMs: 50,
    packStamp: () => 'test',
    openPath: (url) => opened.push(url),
    runEngine: async (args, options = {}) => {
      ran.push({ args, input: options.input });
      if (args[0] === 'onboard') ready = true;
      if (args[0] === 'models' && args[1] === 'status') return { code: 0, out: 'engine/default-model\n' };
      return { code: 0, out: '' };
    },
    fetch: or.fetch,
  };
  return { engine, ran, opened, asked: or.asked };
}

async function serve(options) {
  const dir = fs.mkdtempSync(path.join(tmp, 'srv-'));
  const parts = engineFor(dir, options);
  const s = await startServer({ engine: parts.engine });
  const base = `http://127.0.0.1:${s.port}`;
  const seen = [];   // every JSON body the window got
  const call = async (method, route, body, token = s.token) => {
    const r = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': token }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    seen.push(text);
    return { status: r.status, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
  const callback = (query, host = `localhost:${s.port}`) => new Promise((resolve, reject) => {
    // fetch() will not set Host, so a raw request checks the Host rule.
    import('node:http').then(({ default: http }) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, path: `/api/openrouter/callback?${query}`, headers: { Host: host } }, (res) => {
        let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on('error', reject); req.end();
    });
  });
  const waitFor = async (want) => {
    for (let i = 0; i < 200; i++) { const r = await call('GET', '/api/openrouter/status'); if (r.json.state === want) return r.json; await new Promise((ok) => setTimeout(ok, 10)); }
    throw new Error(`never reached ${want}`);
  };
  return { s, call, callback, waitFor, seen, dir, ...parts };
}

test('the routes need the token; the callback does not, but it keeps the Host check', async () => {
  const t = await serve({ configured: true });
  try {
    assert.equal((await t.call('POST', '/api/openrouter/signin', {}, 'wrong')).status, 401);
    assert.equal((await t.call('GET', '/api/openrouter/status', null, 'wrong')).status, 401);
    assert.equal((await t.call('POST', '/api/openrouter/cancel', {}, 'wrong')).status, 401);
    const started = await t.call('POST', '/api/openrouter/signin', {});
    assert.equal(started.json.ok, true);
    assert.equal(started.json.opened, true);
    assert.deepEqual(t.opened, [started.json.url]);
    assert.equal(new URL(started.json.url).searchParams.get('callback_url'), `http://localhost:${t.s.port}/api/openrouter/callback`);
    const foreign = await t.callback(`code=good&state=${stateOf(started.json.url)}`, 'evil.example:80');
    assert.equal(foreign.status, 403);
    assert.equal(t.asked.length, 0, 'a callback with a wrong Host never reaches OpenRouter');
    const wrong = await t.callback('code=good&state=nope');
    assert.equal(wrong.status, 400);
    assert.equal(wrong.headers['cache-control'], 'no-store');
    assert.equal(wrong.headers['referrer-policy'], 'no-referrer');
    assert.match(wrong.headers['content-security-policy'], /script-src 'nonce-/);
    assert.equal((await t.call('GET', '/api/openrouter/status')).json.state, 'waiting');
    const cancelled = await t.call('POST', '/api/openrouter/cancel', {});
    assert.equal(cancelled.json.ok, true);
    assert.equal((await t.call('GET', '/api/openrouter/status')).json.state, 'cancelled');
  } finally { await t.s.close(); }
});

test('once set up, a signed-in key is saved like a pasted one and never reaches the window', async () => {
  const t = await serve({ configured: true });
  try {
    const started = await t.call('POST', '/api/openrouter/signin', {});
    const page = await t.callback(`code=good&state=${stateOf(started.json.url)}`);
    assert.equal(page.status, 200);
    assert.match(page.text, /OpenRouter is connected/);
    assert.ok(!page.text.includes(KEY), 'the page holds no key');
    const done = await t.waitFor('done');
    assert.deepEqual(done, { state: 'done', credit: 'ok' });
    const pasted = t.ran.find((r) => r.args.join(' ') === 'models auth paste-api-key --provider openrouter');
    assert.equal(pasted.input, `${KEY}\n`, 'the key goes in on standard input');
    assert.ok(!t.ran.some((r) => r.args.some((a) => String(a).includes(KEY))), 'the key is on no command line');
    assert.match(fs.readFileSync(path.join(t.dir, 'engine.env'), 'utf8'), new RegExp(`OPENROUTER_API_KEY=${KEY}`));
    for (const body of t.seen) assert.ok(!body.includes(KEY) && !body.includes('sk-or-' + 'v1-'), 'no JSON the window gets holds the key');
  } finally { await t.s.close(); }
});

test('a new account with no credit is reported as empty', async () => {
  const t = await serve({ configured: true, credit: 0 });
  try {
    const started = await t.call('POST', '/api/openrouter/signin', {});
    await t.callback(`code=good&state=${stateOf(started.json.url)}`);
    assert.deepEqual(await t.waitFor('done'), { state: 'done', credit: 'empty' });
  } finally { await t.s.close(); }
});

test('before setup the key waits in memory, and setup uses it when signed in with OpenRouter', async () => {
  const t = await serve({ configured: false });
  try {
    const started = await t.call('POST', '/api/openrouter/signin', {});
    await t.callback(`code=good&state=${stateOf(started.json.url)}`);
    assert.deepEqual(await t.waitFor('done'), { state: 'done', credit: 'ok' });
    assert.equal(t.ran.length, 0, 'nothing is saved before setup');
    assert.ok(!fs.existsSync(path.join(t.dir, 'engine.env')));
    const r = await t.call('POST', '/api/setup', { accepted: true, openrouterSignedIn: true });
    assert.equal(r.json.ok, true, JSON.stringify(r.json));
    const pasted = t.ran.find((x) => x.args.join(' ') === 'models auth paste-api-key --provider openrouter');
    assert.equal(pasted.input, `${KEY}\n`);
    assert.match(fs.readFileSync(path.join(t.dir, 'engine.env'), 'utf8'), /OPENROUTER_API_KEY=sk-or-v1-/);
    for (const body of t.seen) assert.ok(!body.includes(KEY), 'no JSON the window gets holds the key');
  } finally { await t.s.close(); }
});

test('setup without a sign-in does not pick up a pending key', async () => {
  const t = await serve({ configured: false });
  try {
    const r = await t.call('POST', '/api/setup', { accepted: true, openrouterSignedIn: true });
    assert.equal(r.json.ok, false);
  } finally { await t.s.close(); }
});
