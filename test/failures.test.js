import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engineError, failureDetails, failureKind, failureMessage } from '../src/app/failures.js';

// Sample errors in the shapes the AI services send through the engine (made-up values).
const SAMPLES = [
  ['{"error":{"type":"authentication_error","message":"Incorrect API key provided: sk-proj-****abcd"}}', 401, 'key_rejected'],
  ['{"error":{"type":"permission_error","message":"Your key may not use this model"}}', 403, 'key_rejected'],
  ['{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}', 429, 'out_of_credit'],
  ['{"error":{"message":"This request requires more credits. You can only afford 1200 tokens.","code":402}}', 402, 'out_of_credit'],
  ['{"error":{"type":"rate_limit_error","message":"Rate limit reached"}}', 429, 'rate_limited'],
  ['{"error":{"type":"overloaded_error","message":"Overloaded"}}', 529, 'rate_limited'],
  ['{"error":{"code":"context_length_exceeded","message":"maximum context length is 128000 tokens"}}', 400, 'too_long'],
  ['{"error":{"code":"model_not_found","message":"The model gpt-9 does not exist"}}', 404, 'model_unavailable'],
  ['{"error":{"type":"api_error","message":"Internal server error"}}', 500, 'provider_down'],
  ['Bad Gateway', 502, 'provider_down'],
];

test('each AI service error is named by its cause', () => {
  for (const [body, status, kind] of SAMPLES) assert.equal(failureKind(engineError(body, status)), kind, body);
  assert.equal(failureKind(engineError('{"error":{"type":"session_expired","message":"token expired, sign in again"}}', 401), { chatgpt: true }), 'signin_expired');
  assert.equal(failureKind(engineError('something odd', 418)), '', 'an unknown error keeps the old sentence');
  assert.equal(failureKind(null), '');
});

test('each kind has a plain sentence in English and Russian that never names the engine', () => {
  for (const kind of ['key_rejected', 'signin_expired', 'out_of_credit', 'rate_limited', 'too_long', 'model_unavailable', 'provider_down']) {
    const en = failureMessage(kind, { name: 'sir' });
    const ru = failureMessage(kind, { name: 'сэр', russian: true });
    assert.match(en, /sir/);
    assert.match(ru, /[а-яё]/i);
    assert.doesNotMatch(`${en} ${ru}`, /open ?claw|engine/i);
  }
  assert.equal(failureMessage('nonsense'), '');
});

test('the details line is short, masked and keeps the status', () => {
  const err = engineError(`{"error":{"type":"authentication_error","message":"Bad key sk-proj-${'a'.repeat(40)} for OpenClaw ${'x'.repeat(300)}"}}`, 401);
  const line = failureDetails(err, (t) => t.replace(/sk-proj-\w+/g, '[hidden]'));
  assert.match(line, /^HTTP 401 · authentication_error · Bad key \[hidden\] for engine/);
  assert.ok(line.length <= 200);
  assert.equal(failureDetails(null), '');
});

test('a stream error line and a plain string are both read', () => {
  assert.deepEqual(engineError({ error: { type: 'api_error', message: 'boom' } }), { type: 'api_error', code: '', message: 'boom', status: 0 });
  assert.equal(engineError('plain words', 503).message, 'plain words');
});
