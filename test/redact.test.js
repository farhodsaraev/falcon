import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  secretTextSpans,
  redactText,
  createRedactor,
  errorDetails,
  redactUrl,
} from '../src/app/redact.js';

// All key values below are made up; only their shapes are real. Each is joined at run time, so GitHub's
// secret scanner does not mistake a fake key in the source for a real one.
const openai = ['sk-proj-', 'Ab3dEf9hIjKlMnOpQrStUvWxYz0123456789_-abcdEFGH'].join('');
const openrouter = ['sk-or-', 'v1-', '0f3a9c2b7d1e4f5a6b8c9d0e1f2a3b4c', '5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a'].join('');
const anthropic = ['sk-ant-', 'api03-', 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0FeDcBa-_ZyXwVuTsRqPo'].join('');
const telegram = '7123456789:AAHk3Jd9sLq0Wm2Xe4Rt6Yu8Io1Pa3Sd5Fg';
const google = ['AIza', 'SyD3x9Kq2Lm8Np4Rs6Tu0Vw1Xy5Za7Bc9De'].join('');
const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';

test('real key shapes are hidden', () => {
  for (const key of [openai, openrouter, anthropic, telegram, google, jwt]) {
    const out = redactText(`here is the key ${key} ok`);
    assert.equal(out, 'here is the key [hidden] ok', key);
  }
});

test('Telegram token inside a bot address is hidden', () => {
  const out = redactText(`GET https://api.telegram.org/bot${telegram}/sendMessage failed`);
  assert.ok(!out.includes('AAHk3J'), out);
  assert.ok(out.includes('/sendMessage failed'));
});

test('Nod field, header and bearer rules still work', () => {
  assert.equal(redactText('password=hunter2xyz next'), 'password=[hidden] next');
  assert.equal(redactText('{"apiKey": "abc123secret"}'), '{"apiKey": [hidden]}');
  assert.equal(redactText('Authorization: Bearer abc.def.ghi'), '[hidden]');
  assert.equal(redactText('TELEGRAM_BOT_TOKEN=whatever-value'), 'TELEGRAM_BOT_TOKEN=[hidden]');
  assert.equal(redactText('use Bearer abcdefgh123 now'), 'use [hidden] now');
  assert.match(redactText('-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY----- after'), /^\[hidden\] after$/);
});

test('known secret is hidden in plain, JSON, URL and form encodings', () => {
  const secret = 'my pass/word"with&odd=chars';
  const knownSecrets = [secret];
  const forms = [
    secret,
    JSON.stringify(secret).slice(1, -1),
    encodeURIComponent(secret),
    encodeURIComponent(secret).toLowerCase().replace(/%[0-9a-f]{2}/g, (c) => c),
    new URLSearchParams({ v: secret }).toString().slice(2),
  ];
  for (const form of forms) {
    const out = redactText(`before ${form} after`, { knownSecrets });
    assert.equal(out, 'before [hidden] after', form);
  }
  // lower-case percent escapes
  const lower = encodeURIComponent(secret).replace(/%[0-9A-F]{2}/g, (c) => c.toLowerCase());
  assert.equal(redactText(`x ${lower} y`, { knownSecrets }), 'x [hidden] y');
});

test('known secrets shorter than 8 characters are ignored', () => {
  assert.equal(redactText('the word apple stays', { knownSecrets: ['apple', '  short  ', null, 42] }), 'the word apple stays');
});

test('Windows home folder becomes ~ in all written forms', () => {
  assert.equal(redactText('C:\\Users\\alex\\Desktop\\a.txt'), '~\\Desktop\\a.txt');
  assert.equal(redactText('C:/Users/alex/Desktop'), '~/Desktop');
  assert.equal(redactText('{"path":"C:\\\\Users\\\\alex\\\\x"}'), '{"path":"~\\\\x"}');
  assert.equal(redactText('/c/Users/alex/x'), '~/x');
  assert.equal(redactText('c:\\users\\John Smith\\Documents'), '~\\Documents');
});

test('e-mail and IP addresses are hidden, loopback stays', () => {
  assert.equal(redactText('mail owner.name+x@example.co.uk now'), 'mail [hidden] now');
  assert.equal(redactText('from 192.168.1.20 and 8.8.8.8'), 'from [hidden] and [hidden]');
  assert.equal(redactText('engine at 127.0.0.1:18789'), 'engine at 127.0.0.1:18789');
  assert.equal(redactText('v6 fe80::1ff:fe23:4567:890a here'), 'v6 [hidden] here');
  assert.equal(redactText('at 12:30:45 today'), 'at 12:30:45 today');
});

test('card numbers are hidden only when they pass the Luhn check', () => {
  assert.equal(redactText('card 4111 1111 1111 1111 ok'), 'card [hidden] ok');
  assert.equal(redactText('card 4111-1111-1111-1112 ok'), 'card 4111-1111-1111-1112 ok');
  assert.equal(redactText('time 1732870000000'), 'time 1732870000000');
});

test('error codes and HTTP status numbers are kept', () => {
  const line = 'Request failed with status 401 (code ECONNREFUSED) HTTP 503 status=500';
  assert.equal(redactText(line), line);
});

test('sign-in lines hide code, code_verifier and state values', () => {
  const out = redactText('OAuth callback code=Xy7bQ9zL state: a1b2c3d4 code_verifier=VeRiFiEr123');
  assert.equal(out, 'OAuth callback code=[hidden] state: [hidden] code_verifier=[hidden]');
  assert.equal(redactText('sign-in failed code=ENOENT'), 'sign-in failed code=ENOENT');
  assert.equal(redactText('https://x.test/cb?code=abc&state=def&ok=1'), 'https://x.test/cb?code=[hidden]&state=[hidden]&ok=1');
});

test('hidden format characters are shown', () => {
  assert.equal(redactText('pay\u200Bnow\u202E'), 'pay\\u{200B}now\\u{202E}');
  const family = '\u{1F468}\u200D\u{1F469}';
  assert.equal(redactText(family), family);
});

test('report mode removes long free text', () => {
  const long = 'word '.repeat(100);
  const out = redactText(`key ${openai}\n${long}\nmsg "${'x'.repeat(80)}"`, { mode: 'report' });
  assert.ok(out.includes('[hidden]'));
  assert.ok(out.includes('[long text removed]'));
  assert.ok(out.includes('"[text removed]"'));
  assert.ok(out.length < 250);
});

test('errorDetails follows up to 3 causes on one redacted line', () => {
  const root = Object.assign(new Error(`connect ECONNREFUSED 10.0.0.5:443 key ${openrouter}`), { code: 'ECONNREFUSED' });
  const c2 = new Error('socket closed', { cause: root });
  const c3 = Object.assign(new Error('upstream said no', { cause: c2 }), { status: 502 });
  const top = new TypeError('fetch failed', { cause: c3 });
  const deeper = new Error('too deep');
  root.cause = deeper;
  const line = errorDetails(top);
  assert.ok(!line.includes('\n'));
  assert.match(line, /^TypeError: fetch failed <- caused by: upstream said no \(HTTP 502\) <- caused by: socket closed <- caused by: connect ECONNREFUSED \[hidden\]:443 key \[hidden\]/);
  assert.ok(!line.includes('too deep'));
  assert.equal(errorDetails('plain text'), 'plain text');
  const loop = new Error('loop'); loop.cause = loop;
  assert.equal(errorDetails(loop), 'loop');
  assert.equal(errorDetails(new Error('pw hunter2hunter2'), { knownSecrets: ['hunter2hunter2'] }), 'pw [hidden]');
});

test('redactUrl hides sensitive parts and user:password', () => {
  const out = redactUrl('https://bob:pa55@example.com/cb?code=abc&state=xyz&code_verifier=v&page=2&X-Amz-Signature=ff&session_id=9#access_token=tok&x=1');
  assert.ok(!out.includes('bob') && !out.includes('pa55'), out);
  for (const raw of ['abc', 'xyz', '=v&', '=ff', '=9#', 'tok']) assert.ok(!out.includes(raw), `${raw} in ${out}`);
  assert.ok(out.includes('page=2') && out.includes('x=1'), out);
  assert.equal(redactUrl('https://example.com/a?key=AAA&password=BBB'), 'https://example.com/a?key=[hidden]&password=[hidden]');
  assert.equal(redactUrl('not a url token=abcdefgh'), 'not a url token=[hidden]');
});

test('deep() returns a redacted copy and add() takes new secrets', () => {
  const r = createRedactor({ knownSecrets: ['voice-key-1234567'] });
  const input = {
    note: 'my key voice-key-1234567',
    nested: [{ password: 'x1', name: 'ok' }, 'C:\\Users\\alex\\a'],
    header: ['Authorization', 'Basic abc'],
    pair: { name: 'api_key', value: 'zzzzzz' },
    json: JSON.stringify({ token: 'abc' }),
    n: 5, b: true, z: null, when: new Date(0),
  };
  const out = r.deep(input);
  assert.deepEqual(out, {
    note: 'my key [hidden]',
    nested: [{ password: '[hidden]', name: 'ok' }, '~\\a'],
    header: ['Authorization', '[hidden]'],
    pair: { name: 'api_key', value: '[hidden]' },
    json: '{"token":"[hidden]"}',
    n: 5, b: true, z: null, when: '1970-01-01T00:00:00.000Z',
  });
  assert.equal(input.note, 'my key voice-key-1234567');
  assert.equal(r.text('later secret-added-999'), 'later secret-added-999');
  r.add('secret-added-999');
  r.add('tiny');
  assert.equal(r.text('later secret-added-999'), 'later [hidden]');
  const cyclic = { a: 1 }; cyclic.self = cyclic;
  assert.deepEqual(r.deep(cyclic), { a: 1, self: '[circular]' });
});

test('never throws on odd input', () => {
  for (const value of [null, undefined, 0, 12345, NaN, true, 10n, Symbol('s'), () => 1, {}, [], { toJSON() { throw new Error('x'); } }]) {
    assert.equal(typeof redactText(value), 'string');
    assert.ok(Array.isArray(secretTextSpans(value)));
    assert.equal(typeof errorDetails(value), 'string');
    assert.equal(typeof redactUrl(value), 'string');
    createRedactor().deep(value);
  }
  assert.equal(redactText(null), '');
  assert.equal(redactText(42), '42');
  assert.equal(redactText('ok', { knownSecrets: 'not an array', mode: 7 }), 'ok');
  const throwing = { toJSON() { throw new Error('boom'); } };
  assert.equal(redactText(throwing), '[hidden]');
  const huge = `${'a'.repeat(2_000_000)} ${openai}`;
  const out = redactText(huge);
  assert.ok(out.endsWith(' [hidden]'));
});

test('spans are sorted, non-overlapping, and the limits give [hidden]', () => {
  const spans = secretTextSpans(`a ${openai} b bob@example.com c ${openai}`);
  assert.deepEqual(spans.map((s) => s.kind), ['secret', 'email', 'secret']);
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i].start >= spans[i - 1].end);
  const many = Array.from({ length: 5000 }, (_, i) => `u${i}@example.com`).join(' ');
  assert.equal(redactText(many), '[hidden]');
  assert.deepEqual(secretTextSpans(many), [{ start: 0, end: many.length, kind: 'error' }]);
  const manyMatches = 'x\u200B'.repeat(9000);
  assert.equal(redactText(manyMatches), '[hidden]');
});

test('module imports nothing', () => {
  const source = fs.readFileSync(new URL('../src/app/redact.js', import.meta.url), 'utf8');
  assert.ok(!/^\s*import\b/m.test(source));
  assert.ok(!/\brequire\(|\bBuffer\b/.test(source.split('\n').slice(1).join('\n')));
  assert.ok(source.startsWith('// Adapted from Nod src/server/redaction.ts'));
});
