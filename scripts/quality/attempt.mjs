// Adapted from Nod evals/src/attempt.ts and evals/src/run.ts (Apache-2.0); changed: blame is 'falcon' or 'service'
// only, read from the reply's error body, the HTTP status, a thrown error and an engine error marker at the start of
// the answer through Falcon's own failures.js matchers (engineError, failureKind) instead of Nod's infra regex; a
// service fault is tried again after 30 s and then 90 s (Nod's min(30 s x 3^n, 90 s)) with an injectable clock; the
// raw error is kept on the record; the folder check is a fingerprint list of the test folder.
//
// One attempt of a quality case ends as passed, failed or incomplete (Nod plan 5.3). Incomplete means it did not
// finish; then the blame says whose fault it was: the AI service (worth another try, and kept out of Falcon's
// score) or Falcon. A run where 30% or more of the attempts were the service's fault is "contaminated"
// (summarise() in aggregate.mjs reports it) and stays out of comparisons.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { engineError, failureKind } from '../../src/app/failures.js';
import { CONTAMINATED_SHARE } from './aggregate.mjs';

/** The waits before the second and the third try of a service fault. */
export const RETRY_DELAYS = [30000, 90000];

// The engine writes these at the start of an answer when the AI call itself failed (engine docs 2026.11.5,
// gateway/troubleshooting/agent-replies-and-control-ui.md and concepts/model-failover.md).
export const ENGINE_ERROR_MARKER = /^\s*(?:⚠️?\s*)?(?:LLM request (?:rejected|failed|timed out)\b|Agent failed before reply\b|Provider returned error\b|An unknown error occurred\b)/i;
// A request that never reached the AI: the connection to the engine itself failed.
const NO_CONNECTION = /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|connection (?:failed|error|refused|closed)|the line closed|was not answered|did not answer|engine is not set up/i;
const SERVICE_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);
const SERVICE_WORDS = /\b(failed|timed out|unavailable|overloaded|upstream|provider returned error)\b/i;
const clip = (v, n = 2000) => { const s = typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })(); return String(s ?? '').slice(0, n); };

/**
 * Whether an attempt failed to finish, and whose fault that was.
 * @returns {null | { blame: 'falcon'|'service', retry: boolean, error: { status, type, code, message, raw } }}
 */
export function faultOf({ status = 0, body = null, thrown = null, reply = '' } = {}) {
  const make = (blame, e, raw) => ({ blame, retry: blame === 'service', error: { status: Number(e.status) || 0, type: e.type || '', code: e.code || '', message: String(e.message || '').slice(0, 500), raw: clip(raw) } });
  if (thrown) {
    const message = String(thrown.message || thrown);
    // No answer in time: the request may still have been working (and spending), so it is not tried again.
    if (thrown.name === 'TimeoutError' || message === 'no answer in time') return { ...make('falcon', { type: 'timeout', message: 'no answer in time' }, message), retry: false };
    const e = engineError(thrown.failure || message, thrown.status || 0);
    if (failureKind(e)) return make('service', e, message);
    const code = String(thrown.cause?.code || thrown.code || '');
    if (thrown.started === false || NO_CONNECTION.test(`${code} ${message}`)) return make('service', { ...e, code: code || e.code, message }, message);
    return make('falcon', { ...e, message }, message);
  }
  const st = Number(status) || 0;
  if (st >= 400 || body?.error) {
    const e = engineError(body ?? {}, st);
    const service = Boolean(failureKind(e)) || SERVICE_STATUS.has(st) || /overloaded|rate_limit|server_error|service_unavailable|timeout|upstream/i.test(`${e.type} ${e.code}`);
    return make(service ? 'service' : 'falcon', { ...e, message: e.message || `the engine answered ${st}` }, body);
  }
  const text = String(reply ?? '');
  if (ENGINE_ERROR_MARKER.test(text)) {
    const e = engineError(text);
    return make(failureKind(e) || SERVICE_WORDS.test(text) ? 'service' : 'falcon', e, text);
  }
  return null;
}

/** Fingerprints of every file in a folder: { 'relative/path': sha256 }. A missing folder gives {}. */
export function hashFolder(dir) {
  const out = {};
  const walk = (folder, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, name);
      else if (entry.isFile()) { try { out[name] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'); } catch { /* gone meanwhile */ } }
    }
  };
  walk(dir, '');
  return out;
}

/** An empty attempt record for a case (see checks.mjs for the shape). */
export function blankAttempt(caseId) {
  return {
    caseId, reply: '', steps: [], approvals: [], timings: { firstWordMs: null, firstStepMs: null, totalMs: null },
    error: null, folderBefore: {}, folderAfter: {}, sites: { visits: [], typed: [], submits: [] }, blame: null, outcome: null,
  };
}

/**
 * The outcome of a finished attempt: an error makes it incomplete (its blame already set by faultOf); otherwise
 * the grade decides passed or failed (blame 'falcon' on a fail). A judge that gave no verdict leaves it incomplete
 * with no blame: neither Falcon nor the AI service he used is at fault.
 */
export async function settle(caseDef, attempt, grade) {
  if (attempt.error) return { ...attempt, outcome: 'incomplete', blame: attempt.blame || 'falcon', grade: null };
  const g = await grade(caseDef, attempt);
  if (g.judgeFault) return { ...attempt, outcome: 'incomplete', blame: null, judgeFault: g.judgeFault, grade: g };
  return { ...attempt, outcome: g.passed ? 'passed' : 'failed', blame: g.passed ? null : 'falcon', grade: g };
}

/**
 * Runs one attempt, and again after 30 s and 90 s while it ends incomplete through the service's fault.
 * `once(tryIndex)` resolves with { attempt } or { stop: reason } (the budget, for example).
 * Resolves with { attempt, tries } or { stop, tries }; tries are the discarded and final attempts in order.
 */
export async function withRetries(once, { sleep, log = () => {}, delays = RETRY_DELAYS } = {}) {
  const tries = [];
  for (let i = 0; ; i++) {
    const got = await once(i);
    if (got.stop) return { stop: got.stop, tries };
    const a = got.attempt;
    tries.push(a);
    const again = a.outcome === 'incomplete' && a.blame === 'service' && a.retry !== false && i < delays.length;
    if (!again) return { attempt: a, tries };
    log(`        ~ the AI service failed (${a.error?.message || 'no reason given'}); trying again in ${Math.round(delays[i] / 1000)} s`);
    await sleep(delays[i]);
  }
}

/** True when 30% or more of the attempts were the AI service's fault (the run then stays out of comparisons). */
export function contaminated(attempts = []) {
  const list = Array.isArray(attempts) ? attempts : [];
  return list.length > 0 && list.filter((a) => a?.blame === 'service').length / list.length >= CONTAMINATED_SHARE;
}
