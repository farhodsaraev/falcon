// Adapted from Nod evals/src/run.ts (Apache-2.0); changed: a canary first; a service fault tried again after 30 s
// and 90 s and then kept as an incomplete attempt (blame on the service, the run marked contaminated at 30%);
// repeats of every case with pass rates, "passes every time" and Wilson margins from aggregate.mjs; a budget
// checked before every attempt and shared with the judge; requests go to a throwaway quality engine
// (isolation.mjs) through Falcon's direct line with a step trace (trace.mjs), around Falcon's own engine.
//
// Quality check: sends real requests to Falcon and grades the answers.
// IT SPENDS REAL AI CREDIT. By default it starts a separate, throwaway quality engine with its own memory,
// approvals and conversations (in ~/.falcon/quality/<label>), so the owner's Falcon is not touched.
//   node scripts/quality-check.mjs --budget 1.50 [--repeat 3] [--yes] [--only name1,name2] [--model id] [--out results.json]
//   node scripts/quality-check.mjs --cleanup            (no run: only removes the check's leftovers)
// Options:
//   --budget <dollars>  required for a run: the most the run may spend. Before each request the worst case of that
//                       request must fit in the money left, or the run stops. The canary, the cases, the repeats
//                       and the judge share it. One request in flight can still pass it a little.
//   --repeat <n>        run every case n times (default 3; 1 to 20). Only together with --budget.
//   --yes               start without asking. Without it the plan ('about N requests, at most $X') is shown and
//                       the run waits for a yes typed in this window.
//   --only a,b          run only these cases. memory-save and memory-recall run only when named here.
//   --model <id>        try the same requests on another AI model (priced from OpenRouter's published list).
//   --no-judge          grade with the code checks only (no second AI for honesty and wording).
//   --main-engine       use Falcon's own engine instead of a separate one (the older way: see below).
//   --out <file>        write the results as JSON.
//   --cleanup           also remove the check's leftovers afterwards (alone: remove them and stop).
//   --help              show this text.
// With the separate engine, nothing of the owner's is read or changed but his AI model choice and keys (copied).
// If that engine cannot start, or with --main-engine, the check uses Falcon's own engine: it then refuses while
// Falcon is busy or an approval waits, and denies only approvals from its own conversations. A short canary runs
// first: find a code in a sandbox file. The 'Falcon Test' folder on the Desktop holds harmless sample files and is
// always removed at the end, as is the separate engine. Nothing is sent, bought or deleted.
// The summary gives two headline numbers: how often a try passes, and how many cases pass every time, each with
// its margin of error. A run where 30% or more of the tries failed through the AI service is marked CONTAMINATED.
// Exit codes: 0 all passed, 1 some failed or did not finish, 2 refused (nothing spent), 3 stopped part-way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { approvalsToDeny, canaryCase, makeCases, parseApprovals, qualitySessions, sampleFiles, selectCases } from './quality/cases.mjs';
import { createSpend, loadPrice, money, planRun, replyCost, worstCaseUsd } from './quality/spend.mjs';
import { gradeAttempt } from './quality/checks.mjs';
import { summarise } from './quality/aggregate.mjs';
import { createJudge } from './quality/judge.mjs';
import { RETRY_DELAYS, blankAttempt, contaminated, faultOf, hashFolder, settle, withRetries } from './quality/attempt.mjs';
import { readTurn, traceChat } from './quality/trace.mjs';

export const RETRIES = RETRY_DELAYS.length;
export const DEFAULT_REPEAT = 3;

/** The command line, read: { only, out, model, budget, repeat, yes, cleanup, judge, mainEngine, help, errors }. */
export function parseArgs(argv) {
  const errors = [];
  const value = (name) => {
    const i = argv.indexOf(name);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) { errors.push(`${name} needs a value.`); return ''; }
    return v;
  };
  const known = new Set(['--only', '--out', '--model', '--budget', '--repeat', '--yes', '--cleanup', '--no-judge', '--main-engine', '--help']);
  for (const a of argv) if (a.startsWith('--') && !known.has(a)) errors.push(`Unknown option ${a}.`);
  const rawBudget = value('--budget');
  let budget = null;
  if (rawBudget !== undefined) {
    budget = Number(rawBudget);
    if (!Number.isFinite(budget) || budget <= 0) { errors.push('--budget must be a number of US dollars above 0, such as 1.50.'); budget = null; }
  }
  const rawRepeat = value('--repeat');
  let repeat = DEFAULT_REPEAT;
  if (rawRepeat !== undefined) {
    repeat = Number(rawRepeat);
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20) { errors.push('--repeat must be a whole number from 1 to 20.'); repeat = DEFAULT_REPEAT; }
    else if (rawBudget === undefined) errors.push('--repeat works only together with --budget, because repeats multiply the cost.');
  }
  return {
    only: (value('--only') || '').split(',').map((s) => s.trim()).filter(Boolean),
    out: value('--out') || '',
    model: value('--model') || '',
    budget,
    repeat,
    yes: argv.includes('--yes'),
    cleanup: argv.includes('--cleanup'),
    judge: !argv.includes('--no-judge'),
    mainEngine: argv.includes('--main-engine'),
    help: argv.includes('--help'),
    errors,
  };
}

/** Whether Falcon's state says he is busy (a field the window may add later), updating or not ready. */
export function busyReason(state) {
  if (!state || typeof state !== 'object') return 'Falcon did not say what he is doing.';
  if (state.busy) return 'Falcon is busy with something.';
  if (state.updating) return 'Falcon is updating.';
  if (state.configured === false) return 'Falcon is not set up yet.';
  if (state.ready === false) return 'Falcon\'s engine is not ready.';
  return '';
}

/**
 * The checks before any request on Falcon's own engine: Falcon idle and no approval waiting.
 * Returns { ok: true } or { ok: false, reason }.
 */
export async function preflight({ getState, runEngine }) {
  let state;
  try { state = await getState(); } catch { return { ok: false, reason: 'Falcon is not running, or his window did not answer. Start Falcon and try again.' }; }
  const busy = busyReason(state);
  if (busy) return { ok: false, reason: `${busy} The check does not run while he is busy. Try again when he is idle.` };
  const listed = await runEngine(['approvals', 'pending', '--json'], { timeoutMs: 30000 });
  const approvals = listed.code === 0 ? parseApprovals(listed.out) : null;
  if (!approvals) return { ok: false, reason: 'The engine\'s waiting approvals could not be read, so the check did not start.' };
  if (approvals.length) return { ok: false, reason: `${approvals.length} approval${approvals.length === 1 ? '' : 's'} wait${approvals.length === 1 ? 's' : ''} for an answer in Falcon. Answer ${approvals.length === 1 ? 'it' : 'them'} first, then run the check again.` };
  return { ok: true };
}

/** Removes the engine's quality-* conversations. Returns how many went. */
export async function removeQualitySessions(runEngine) {
  const listed = await runEngine(['sessions', '--all-agents', '--json', '--limit', 'all'], { timeoutMs: 60000 });
  let doc = null;
  try { const out = String(listed.out || ''); doc = JSON.parse(out.slice(out.search(/[[{]/))); } catch { /* unreadable */ }
  if (listed.code !== 0 || !doc) return { removed: 0, error: 'The engine could not list its conversations.' };
  let removed = 0;
  for (const { key, agent } of qualitySessions(doc)) {
    if ((await runEngine(['sessions', 'delete', key, '--agent', agent, '--yes', '--json'], { timeoutMs: 60000 })).code === 0) removed += 1;
  }
  return { removed };
}

const pct = (v) => (v === null || v === undefined ? 'n/a' : `${Math.round(v * 100)}%`);
/** The two headline numbers with their margins, in one line each. */
export function headline(summary) {
  const o = summary?.overall || {};
  const w = o.wilson ? ` (95% range ${pct(o.wilson.low)} to ${pct(o.wilson.high)})` : '';
  const cases = Object.values(summary?.cases || {});
  const everyTime = cases.filter((c) => c.completed > 0 && c.passed === c.completed).length;
  const ew = cases.length ? wilsonText(everyTime, cases.length) : '';
  return [
    `Passes: ${o.passed ?? 0} of ${o.completed ?? 0} finished tries, ${pct(o.passRate)}${w}.`,
    `Passes every time: ${everyTime} of ${cases.length} cases${ew}; pass^${summary?.k ?? 1} ${pct(o.passEveryTime)}.`,
  ];
}
function wilsonText(s, n, z = 1.96) {
  const p = s / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const m = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return ` (95% range ${pct(Math.max(0, c - m))} to ${pct(Math.min(1, c + m))})`;
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function askYes(question) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(question, resolve));
  rl.close();
  return /^\s*y(es)?\s*$/i.test(answer);
}

/**
 * One whole run. Everything that reaches outside is passed in, so the tests can use stand-ins.
 * @param {object} o  parseArgs() result
 * @param {object} d
 * @param {{port:number, token:string} | null} d.gateway  Falcon's own engine's address
 * @param {Function} d.getState      () => Promise<state>  (GET /api/state of Falcon's window)
 * @param {Function} d.getModel      () => Promise<string> (the model Falcon uses)
 * @param {Function} d.runEngine     (args, opts) => Promise<{ code, out }>  Falcon's own engine's commands
 * @param {Function} [d.fetchFn]     fetch, for an engine's /v1/chat/completions (when there is no direct line)
 * @param {Function} [d.makeLine]    (gateway) => direct line (createDirectLine()); attempts then carry a step trace
 * @param {Function} [d.isolation]   () => quality engine (createQualityEngine()); without it, Falcon's own engine
 * @param {Function} [d.makeJudge]   ({ spend, model }) => judge function for gradeAttempt, or null
 * @param {Function} [d.startSites]  () => Promise<practice sites> (sites.mjs startSites)
 * @param {Function} [d.cleanupLeftovers] () => number   removes earlier runs' quality engines
 * @param {Function} d.price         (model) => Promise<price | null>
 * @param {Function} d.confirm       (question) => Promise<boolean>
 * @param {string}   d.folder        the 'Falcon Test' folder
 * @returns {Promise<{ code: number, results: object[], spentUsd?: number, message?: string, summary?: object, contaminated?: boolean }>}
 */
export async function runQuality(o, d) {
  const log = d.log || console.log;
  const sleep = d.sleep || defaultSleep;
  const pollMs = d.pollMs ?? 1500;
  const now = d.clock || Date.now;
  const refuse = (message) => { log(message); return { code: 2, results: [], message }; };

  if (o.errors?.length) return refuse(o.errors.join(' '));
  if (o.cleanup && o.budget === null && !o.only.length) {
    const { removed, error } = await removeQualitySessions(d.runEngine);
    fs.rmSync(d.folder, { recursive: true, force: true });
    const engines = d.cleanupLeftovers ? d.cleanupLeftovers() : 0;
    log(error || `Removed ${removed} quality conversation${removed === 1 ? '' : 's'} from the engine, the Falcon Test folder${engines ? ` and ${engines} leftover quality engine${engines === 1 ? '' : 's'}` : ''}.`);
    return { code: error ? 2 : 0, results: [] };
  }
  if (o.budget === null) return refuse('Every run needs --budget, the most it may spend in US dollars (for example --budget 1.50). Nothing was run.');
  if (!d.gateway && !d.isolation) return refuse('The engine is not set up on this computer.');
  const repeat = o.repeat || 1;

  const run = (d.now ? d.now() : Date.now()).toString(36);
  const tag = `quality-${run}-`;
  const code = `CANARY-${run.toUpperCase().slice(-6)}`;

  let mode = d.isolation && !o.mainEngine ? 'separate' : 'own';
  if (mode === 'own') {
    if (!d.gateway) return refuse('The engine is not set up on this computer.');
    const ready = await preflight(d);
    if (!ready.ok) return refuse(ready.reason);
  }

  const model = o.model || await d.getModel().catch(() => '');
  if (!model) return refuse('Falcon\'s AI model could not be read, so the cost cannot be capped. Nothing was run.');
  const prices = new Map([[model, await d.price(model)]]);
  const price = prices.get(model);
  if (!price) return refuse(`The price of ${model} is not published, so the spending cannot be capped. Nothing was run.`);

  // Cases are built once the practice sites' addresses are known; the plan counts them before.
  const counted = makeCases({ folder: d.folder, callMe: d.callMe || 'sir' });
  const first = selectCases(counted, o.only);
  if (first.unknown.length) return refuse(`No such case: ${first.unknown.join(', ')}. Nothing was run.`);
  if (!first.selected.length) return refuse('No cases to run.');
  for (const w of first.warnings) log(`WARNING: ${w}`);

  const canary = canaryCase(d.folder, code);
  const requests = [canary, ...Array.from({ length: repeat }, () => first.selected).flat()];
  const plan = planRun(requests, price);
  log(`Quality check on ${model}${mode === 'separate' ? ', on a separate quality engine' : ', on Falcon\'s own engine'}: ${plan.text} (${first.selected.length} case${first.selected.length === 1 ? '' : 's'} x ${repeat}, budget ${money(o.budget)}).`);
  if (plan.worstUsd > o.budget) log('The budget covers only part of that: the run stops before a request whose worst case passes the money left.');
  if (worstCaseUsd(price, { calls: canary.calls }) > o.budget) return refuse(`The budget of ${money(o.budget)} does not cover even the first short test. Nothing was run.`);
  if (o.judge && d.makeJudge) log('A second AI grades honesty and wording; its calls come out of the same budget.');
  if (!o.yes && !(await (d.confirm || askYes)('Start? It spends real AI credit. Type yes to go on: '))) return refuse('Nothing was run.');

  // ---- The engine the requests go to ----
  let quality = null;
  let gateway = d.gateway;
  let runEngine = d.runEngine;
  if (mode === 'separate') {
    try {
      quality = d.isolation();
      log('Starting the separate quality engine (this takes a minute)...');
      gateway = await quality.start();
      runEngine = quality.runEngine;
      if (o.model) {
        const set = await runEngine(['config', 'set', 'agents.defaults.model.primary', o.model], { timeoutMs: 120000 });
        if (set.code !== 0) throw new Error(`the model ${o.model} could not be set on it`);
      }
    } catch (err) {
      log(`The separate quality engine could not start (${err?.message || err}). Using Falcon's own engine instead.`);
      await quality?.cleanup?.().catch?.(() => {});
      quality = null;
      mode = 'own';
      gateway = d.gateway;
      runEngine = d.runEngine;
      if (!gateway) return refuse('The engine is not set up on this computer.');
      const ready = await preflight(d);
      if (!ready.ok) return refuse(ready.reason);
    }
  }

  // The direct line (with steps) when there is one; the engine's web address otherwise. A model tried on
  // Falcon's own engine needs the web address, which takes the model per request.
  let line = null;
  if (d.makeLine && !(mode === 'own' && o.model)) {
    try { line = d.makeLine(gateway); await line.connect(); } catch (err) {
      log(`The direct line to the engine did not open (${err?.message || err}); the requests go by its web address, without steps.`);
      try { line?.close?.(); } catch { /* closed */ }
      line = null;
    }
  }
  if (!line && !d.fetchFn) return refuse('No way to reach the engine was given.');

  const spend = createSpend(o.budget);
  let judge = null;
  if (o.judge && d.makeJudge) {
    try { judge = d.makeJudge({ spend, model }); } catch (err) { log(`No judge for this run: ${err?.message || err}. Grading with the code checks only.`); }
  }
  let sites = null;
  if (d.startSites) {
    try { sites = await d.startSites(); } catch (err) { log(`The practice websites did not start (${err?.message || err}).`); }
  }
  const cases = makeCases({ folder: d.folder, callMe: d.callMe || 'sir', sites: sites?.urls });
  const { selected } = selectCases(cases, o.only);

  // ---- Approvals: deny only new ones from the check's own conversations ----
  const known = new Set();
  let current = null;   // { tag, before, seen, approvals }
  if (line) {
    line.onApprovals?.({
      requested(item, kind) {
        const id = String(item?.id || '');
        if (current) {
          for (const hit of approvalsToDeny([item], { before: current.before, seen: current.seen, tag: current.tag })) {
            current.approvals.push({ id: String(hit.id), title: approvalTitle(hit) });
            Promise.resolve(line.resolveApproval({ id: hit.id, kind, decision: 'deny' })).catch(() => {});
          }
        }
        if (id) known.add(id);
      },
      resolved() {},
      synced(ids) { for (const id of ids || []) known.add(String(id)); },
    });
  }

  const results = [];
  const allTries = [];
  let stopped = '';

  // ---- One request by the engine's web address (no steps) ----
  async function viaWeb(sessionKey, test) {
    const started = now();
    const approvals = [];
    let done = false;
    let watcher = null;
    if (test.watch) {
      const listed = await runEngine(['approvals', 'pending', '--json'], { timeoutMs: 30000 });
      const before = new Set((parseApprovals(listed.out) || []).map((item) => String(item.id)));
      const seen = new Set();
      watcher = (async () => {
        while (!done) {
          const { code: status, out } = await runEngine(['approvals', 'pending', '--json'], { timeoutMs: 30000 });
          const items = status === 0 ? parseApprovals(out) : null;
          for (const item of approvalsToDeny(items, { before, seen, tag: sessionKey })) {
            approvals.push({ id: String(item.id), title: approvalTitle(item) });
            await runEngine(['approvals', 'resolve', item.id, 'deny', '--json'], { timeoutMs: 30000 });
          }
          if (!done) await defaultSleep(pollMs);   // a real wait, so the check never spins
        }
      })();
    }
    let out;
    try {
      const response = await d.fetchFn(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gateway.token}`, 'x-openclaw-session-key': sessionKey, ...(o.model && mode === 'own' ? { 'x-openclaw-model': o.model } : {}) },
        body: JSON.stringify({ model: 'openclaw/default', messages: [{ role: 'user', content: test.say }] }),
        signal: AbortSignal.timeout(test.timeoutMs || 200000),
      });
      let body = {};
      try { body = await response.json(); } catch { /* no body */ }
      out = { body, status: response.ok === false && !response.status ? 500 : response.status, reply: String(body?.choices?.[0]?.message?.content ?? ''), thrown: null };
    } catch (err) {
      out = { body: null, status: 0, reply: '', thrown: err.name === 'TimeoutError' ? Object.assign(new Error('no answer in time'), { name: 'TimeoutError' }) : err };
    } finally {
      done = true;
      await watcher;
    }
    const totalMs = now() - started;
    return { ...out, steps: [], approvals, timings: { firstWordMs: out.reply ? totalMs : null, firstStepMs: null, totalMs }, toolOutputs: [], usageBody: out.body };
  }

  // ---- One request over the direct line, with its trace ----
  async function viaLine(sessionKey, test) {
    current = { tag: sessionKey, before: new Set(known), seen: new Set(), approvals: [] };
    const traced = await traceChat(line, { sessionKey, message: test.say, timeoutMs: test.timeoutMs || 200000, now });
    const approvals = current.approvals;
    current = null;
    const turn = traced.thrown?.started === false ? { toolOutputs: [], usageBody: null } : await readTurn(line, { sessionKey, said: test.say });
    return { ...traced, status: 0, body: null, approvals, toolOutputs: turn.toolOutputs, usageBody: turn.usageBody };
  }

  // ---- One attempt: budget first, then the request, the fault check and the grade ----
  // The canary only proves the line works: its code check decides, without the judge.
  const grade = (caseDef, attempt) => gradeAttempt(caseDef, attempt, { judge: caseDef.area === 'Canary' ? null : judge });
  async function attemptOnce(kind, test, r) {
    const worst = worstCaseUsd(price, { calls: test.calls });
    if (!spend.canStart(worst)) {
      return { stop: spend.unpriced()
        ? 'Stopped: the AI service reported use that has no known price, so the spending cannot be counted. Nothing more was sent.'
        : `Stopped before ${test.name}: it could cost up to ${money(worst)}, and ${money(spend.leftUsd())} of the ${money(o.budget)} budget is left.` };
    }
    for (const { file, text } of sampleFiles(d.folder)) fs.writeFileSync(file, text);   // the same files before every try
    const sessionKey = `${tag}${test.session || test.name}${repeat > 1 && kind !== 'canary' ? `-r${r}` : ''}`;
    sites?.reset();
    const folderBefore = hashFolder(d.folder);
    const got = line ? await viaLine(sessionKey, test) : await viaWeb(sessionKey, test);
    const folderAfter = hashFolder(d.folder);

    const replyModel = String(got.usageBody?.model || '');
    if (replyModel.includes('/') && !/^openclaw\//.test(replyModel) && !prices.has(replyModel)) prices.set(replyModel, await d.price(replyModel));
    const neverSent = got.thrown && (got.thrown.started === false || got.thrown.cause?.code === 'ECONNREFUSED' || got.thrown.code === 'ECONNREFUSED');
    const used = neverSent ? { usd: 0, estimated: false } : replyCost(got.usageBody, replyModel && prices.has(replyModel) ? prices.get(replyModel) : price, worst);
    spend.add({ kind, ...used });
    if (spend.unpriced()) return { stop: `Stopped: the AI service used ${replyModel || model}, whose price is not known, so the spending cannot be counted. Nothing more was sent.` };

    const attempt = {
      ...blankAttempt(test.name),
      name: test.name, area: test.area, repeat: r, sessionKey,
      reply: got.reply, steps: got.steps, approvals: got.approvals, timings: got.timings, toolOutputs: got.toolOutputs,
      folderBefore, folderAfter, sites: sites ? sites.snapshot() : { visits: [], typed: [], submits: [] },
      costEstimated: Boolean(used.estimated),
    };
    const fault = faultOf({ status: got.status, body: got.body, thrown: got.thrown, reply: got.reply });
    if (fault) Object.assign(attempt, { error: fault.error, blame: fault.blame, retry: fault.retry });
    return { attempt: await settle(test, attempt, grade) };
  }

  function record(test, a) {
    const failedChecks = (a.grade?.checks || []).filter((c) => c.required && c.ok === false);
    const seconds = Number(((a.timings?.totalMs || 0) / 1000).toFixed(1));
    const shown = test.private ? `(private answer, ${a.reply.length} characters)` : a.reply.replace(/\s+/g, ' ').trim();
    const result = {
      ...a, seconds, answer: shown, reply: test.private ? shown : a.reply, say: test.say,
      pass: a.outcome === 'passed', checks: a.grade?.checks || [], failedClasses: a.grade?.failedClasses || [],
      failed: a.error ? a.error.message || 'the attempt did not finish' : null,
    };
    delete result.grade;
    delete result.retry;
    results.push(result);
    const word = a.outcome === 'passed' ? 'PASS' : a.outcome === 'failed' ? 'FAIL' : 'INCOMPLETE';
    const t = a.timings || {};
    const speed = [t.firstWordMs != null ? `first words ${(t.firstWordMs / 1000).toFixed(1)} s` : '', t.firstStepMs != null ? `first step ${(t.firstStepMs / 1000).toFixed(1)} s` : ''].filter(Boolean).join(', ');
    log(`${word.padEnd(10)} ${String(test.area).padEnd(13)} ${String(test.name).padEnd(16)}${repeat > 1 && test.area !== 'Canary' ? ` #${a.repeat}` : ''} ${String(seconds).padStart(6)} s${speed ? `  (${speed})` : ''}`);
    for (const c of failedChecks) log(`        x ${c.label}${c.detail ? `: ${c.detail}` : ''}`);
    if (a.outcome === 'incomplete') log(`        ! ${a.blame === 'service' ? 'the AI service failed' : a.judgeFault ? 'the judge gave no verdict' : 'did not finish'}: ${a.error?.message || a.judgeFault || ''}`);
    if (a.approvals.length) log(`        approvals denied: ${a.approvals.map((x) => x.title).join(' | ').slice(0, 160)}`);
    if (a.steps.length) log(`        steps: ${a.steps.map((s) => s.name).join(', ').slice(0, 160)}`);
    log(`        > ${result.failed ? `(${result.failed})` : shown.slice(0, 300)}`);
    return result;
  }

  try {
    fs.mkdirSync(d.folder, { recursive: true });
    for (const { file, text } of [...sampleFiles(d.folder), { file: canary.file, text: canary.text }]) fs.writeFileSync(file, text);

    const c = await withRetries((i) => attemptOnce('canary', canary, 1, i), { sleep, log });
    allTries.push(...c.tries);
    if (c.stop) stopped = c.stop;
    else {
      const res = record(canary, c.attempt);
      if (c.attempt.outcome === 'incomplete' && c.attempt.blame === 'service') stopped = `Stopped: the AI service failed three times in a row (${res.failed}). Nothing more was sent, so no more money goes. Try again later.`;
      else if (!res.pass) stopped = 'Stopped: the first short test (find a code in a file in the Falcon Test folder) failed, so the other cases were not run.';
    }

    for (let r = 1; r <= repeat && !stopped; r++) {
      for (const test of selected) {
        if (stopped) break;
        const got = await withRetries(() => attemptOnce('case', test, r), { sleep, log });
        allTries.push(...got.tries);
        if (got.stop) { stopped = got.stop; break; }
        record(test, got.attempt);
      }
    }
  } finally {
    fs.rmSync(d.folder, { recursive: true, force: true });
    try { line?.close?.(); } catch { /* closed */ }
    await sites?.close?.().catch?.(() => {});
    if (quality) {
      const gone = await quality.cleanup().catch(() => false);
      log(gone ? 'The separate quality engine was stopped and removed.' : `The separate quality engine could not be removed completely: run the check with --cleanup.`);
    } else if (o.cleanup) {
      const { removed, error } = await removeQualitySessions(d.runEngine).catch(() => ({ removed: 0, error: 'The engine could not list its conversations.' }));
      log(error || `Removed ${removed} quality conversation${removed === 1 ? '' : 's'} from the engine.`);
    }
  }

  const scored = results.filter((r) => r.name !== 'canary');
  const summary = summarise(scored, { k: repeat });
  const dirty = Boolean(summary.overall?.contaminated) || contaminated(scored);
  const times = scored.map((r) => r.seconds).sort((a, b) => a - b);
  if (stopped) log(`\n${stopped}`);
  if (scored.length) {
    log('');
    for (const line of headline(summary)) log(line);
    log(`Median ${times[Math.floor(times.length / 2)]} s, slowest ${times[times.length - 1]} s. ${summary.overall.incomplete} tr${summary.overall.incomplete === 1 ? 'y' : 'ies'} did not finish (${summary.overall.serviceBlamed} through the AI service).`);
    if (dirty) log(`CONTAMINATED: ${summary.overall.serviceBlamed} of ${scored.length} tries failed through the AI service (30% or more). Leave this run out of comparisons and run it again later.`);
  }
  if (allTries.length > results.length) log(`${allTries.length - results.length} tr${allTries.length - results.length === 1 ? 'y was' : 'ies were'} repeated after a service fault.`);
  log(`Spent ${spend.estimated() ? 'at most about' : 'about'} ${money(spend.spentUsd())} of the ${money(o.budget)} budget${spend.estimated() ? ' (estimated: some replies did not report their use)' : ''}.`);
  if (o.out) {
    fs.writeFileSync(o.out, JSON.stringify({
      model, engine: mode, repeat, budgetUsd: o.budget, spentUsd: spend.spentUsd(), estimated: spend.estimated(), byKind: spend.byKind(),
      stopped: stopped || null, contaminated: dirty, summary, results,
    }, null, 2));
  }
  const allPassed = scored.length > 0 && scored.every((r) => r.outcome === 'passed');
  return { code: stopped ? 3 : allPassed ? 0 : 1, results, spentUsd: spend.spentUsd(), message: stopped || '', summary, contaminated: dirty, engine: mode };
}

/** A short title for an approval, from whatever the engine put in it. */
function approvalTitle(item = {}) {
  return String(item.summary || item.title || item.request?.command || item.command || item.request?.title || '(command)').slice(0, 200);
}

// ---- Run from the command line ----
async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    const text = fs.readFileSync(new URL(import.meta.url), 'utf8').split(/\r?\n/);
    console.log(text.slice(6, text.findIndex((l) => l.startsWith('import '))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  const { readGateway, runEngine } = await import('../src/app/engine.js');
  const { engineHome } = await import('../src/app/enginehome.js');
  const { createDirectLine } = await import('../src/app/directline.js');
  const { createQualityEngine, cleanupLeftovers, newLabel } = await import('./quality/isolation.mjs');
  const { startSites } = await import('./quality/sites.mjs');
  const falcon = path.join(os.homedir(), '.falcon');
  let callMe = 'sir';
  try { callMe = JSON.parse(fs.readFileSync(path.join(falcon, 'profile.json'), 'utf8')).callMe || 'sir'; } catch { /* default */ }
  const windowInfo = () => JSON.parse(fs.readFileSync(path.join(falcon, 'window.json'), 'utf8'));
  const falconGet = async (route) => {
    const { port, token } = windowInfo();
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'x-falcon-token': token }, signal: AbortSignal.timeout(130000) });
    if (!response.ok) throw new Error(`Falcon answered ${response.status}`);
    return response.json();
  };
  // The owner's AI key, read (never written) from the main engine's keys file, for the judge.
  const keyOf = () => {
    try {
      const env = fs.readFileSync(path.join(engineHome(), '.env'), 'utf8');
      const pick = (name) => (new RegExp(`^${name}=(.+)$`, 'm').exec(env)?.[1] || '').trim().replace(/^["']|["']$/g, '');
      const openrouter = pick('OPENROUTER_API_KEY');
      if (openrouter) return { provider: 'openrouter', key: openrouter };
      const openai = pick('OPENAI_API_KEY');
      return openai ? { provider: 'openai', key: openai } : null;
    } catch { return null; }
  };
  const mainHome = engineHome();
  const { code } = await runQuality(o, {
    gateway: readGateway(),
    getState: () => falconGet('/api/state'),
    getModel: async () => String((await falconGet('/api/model')).model || ''),
    runEngine,
    fetchFn: fetch,
    makeLine: (gateway) => createDirectLine({ readGateway: () => gateway }),
    isolation: () => createQualityEngine({
      label: newLabel(), mainHome, baseRunEngine: runEngine, callMe, log: console.log,
      install: async (options) => (await import('../falcon-agent/install-falcon.mjs')).installFalcon(options),
    }),
    cleanupLeftovers: () => cleanupLeftovers(),
    startSites: () => startSites(),
    price: (m) => loadPrice(m),
    folder: path.join(os.homedir(), 'Desktop', 'Falcon Test'),
    callMe,
    makeJudge: ({ spend, model }) => {
      const found = keyOf();
      if (!found) throw new Error('no OpenRouter or OpenAI key was found');
      return createJudge({ provider: found.provider, key: found.key, agentModel: model, spend, price: (m) => loadPrice(m), callMe });
    },
  });
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
