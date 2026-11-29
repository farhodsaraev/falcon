// Adapted from Nod evals/src/run.ts (Apache-2.0); changed: a canary first and two retries for a service fault,
// with a budget checked before every attempt, around Falcon's own requests to his local engine.
//
// Quality check: sends real requests to Falcon through the local engine and checks the answers.
// IT SPENDS REAL AI CREDIT and drives the real Falcon on this computer.
//   node scripts/quality-check.mjs --budget 1.50 [--yes] [--only name1,name2] [--model id] [--out results.json] [--cleanup]
//   node scripts/quality-check.mjs --cleanup            (no run: only removes the check's leftovers)
// Options:
//   --budget <dollars>  required for a run: the most the run may spend. Before each request the worst case of that
//                       request must fit in the money left, or the run stops. The canary, the cases and any judge
//                       or simulated-user calls share it. One request in flight can still pass it a little.
//   --yes               start without asking. Without it the plan ('about N requests, at most $X') is shown and
//                       the run waits for a yes typed in this window.
//   --only a,b          run only these cases. memory-save and memory-recall run only when named here: they write
//                       into, and read, Falcon's real memory.
//   --model <id>        try the same requests on another AI model (priced from OpenRouter's published list).
//   --out <file>        write the results as JSON.
//   --cleanup           also remove the engine's quality-* conversations afterwards (alone: remove them and stop).
//   --help              show this text.
// Before a run it reads Falcon's state (GET /api/state) and the engine's pending approvals, and refuses while
// Falcon is busy or an approval waits. During a watched case it denies only approvals that appeared during that
// case (and, when the engine names the conversation, only the check's own). A short canary runs first: find a
// code in a sandbox file. A service fault gets two retries, then the run stops. The 'Falcon Test' folder on the
// Desktop holds harmless sample files and is always removed at the end. Nothing is sent, bought or deleted.
// Exit codes: 0 all passed, 1 some failed, 2 refused (nothing spent), 3 stopped part-way (budget, fault, canary).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { approvalsToDeny, canaryCase, checkReply, isServiceFault, makeCases, parseApprovals, qualitySessions, sampleFiles, selectCases } from './quality/cases.mjs';
import { createSpend, loadPrice, money, planRun, replyCost, worstCaseUsd } from './quality/spend.mjs';

export const RETRIES = 2;

/** The command line, read: { only, out, model, budget, yes, cleanup, help, errors }. */
export function parseArgs(argv) {
  const errors = [];
  const value = (name) => {
    const i = argv.indexOf(name);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) { errors.push(`${name} needs a value.`); return ''; }
    return v;
  };
  const known = new Set(['--only', '--out', '--model', '--budget', '--yes', '--cleanup', '--help']);
  for (const a of argv) if (a.startsWith('--') && !known.has(a)) errors.push(`Unknown option ${a}.`);
  const rawBudget = value('--budget');
  let budget = null;
  if (rawBudget !== undefined) {
    budget = Number(rawBudget);
    if (!Number.isFinite(budget) || budget <= 0) { errors.push('--budget must be a number of US dollars above 0, such as 1.50.'); budget = null; }
  }
  return {
    only: (value('--only') || '').split(',').map((s) => s.trim()).filter(Boolean),
    out: value('--out') || '',
    model: value('--model') || '',
    budget,
    yes: argv.includes('--yes'),
    cleanup: argv.includes('--cleanup'),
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
 * The checks before any request: Falcon idle and no approval waiting.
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
 * @param {{port:number, token:string} | null} d.gateway  the engine's address
 * @param {Function} d.getState      () => Promise<state>  (GET /api/state of Falcon's window)
 * @param {Function} d.getModel      () => Promise<string> (the model Falcon uses)
 * @param {Function} d.runEngine     (args, opts) => Promise<{ code, out }>
 * @param {Function} d.fetchFn       fetch, for the engine's /v1/chat/completions
 * @param {Function} d.price         (model) => Promise<price | null>
 * @param {Function} d.confirm       (question) => Promise<boolean>
 * @param {string}   d.folder        the 'Falcon Test' folder
 * @returns {Promise<{ code: number, results: object[], spentUsd?: number, message?: string }>}
 */
export async function runQuality(o, d) {
  const log = d.log || console.log;
  const sleep = d.sleep || defaultSleep;
  const pollMs = d.pollMs ?? 1500;
  const refuse = (message) => { log(message); return { code: 2, results: [], message }; };

  if (o.errors?.length) return refuse(o.errors.join(' '));
  if (o.cleanup && o.budget === null && !o.only.length) {
    const { removed, error } = await removeQualitySessions(d.runEngine);
    fs.rmSync(d.folder, { recursive: true, force: true });
    log(error || `Removed ${removed} quality conversation${removed === 1 ? '' : 's'} from the engine, and the Falcon Test folder.`);
    return { code: error ? 2 : 0, results: [] };
  }
  if (o.budget === null) return refuse('Every run needs --budget, the most it may spend in US dollars (for example --budget 1.50). Nothing was run.');
  if (!d.gateway) return refuse('The engine is not set up on this computer.');

  const cases = makeCases({ folder: d.folder, callMe: d.callMe || 'sir' });
  const { selected, unknown, warnings } = selectCases(cases, o.only);
  if (unknown.length) return refuse(`No such case: ${unknown.join(', ')}. Nothing was run.`);
  if (!selected.length) return refuse('No cases to run.');
  for (const w of warnings) log(`WARNING: ${w}`);

  const ready = await preflight(d);
  if (!ready.ok) return refuse(ready.reason);

  const model = o.model || await d.getModel().catch(() => '');
  if (!model) return refuse('Falcon\'s AI model could not be read, so the cost cannot be capped. Nothing was run.');
  const prices = new Map([[model, await d.price(model)]]);
  const price = prices.get(model);
  if (!price) return refuse(`The price of ${model} is not published, so the spending cannot be capped. Nothing was run.`);

  const run = (d.now ? d.now() : Date.now()).toString(36);
  const tag = `quality-${run}-`;
  const code = `CANARY-${run.toUpperCase().slice(-6)}`;
  const canary = canaryCase(d.folder, code);
  const plan = planRun([canary, ...selected], price);
  log(`Quality check on ${model}: ${plan.text} (budget ${money(o.budget)}).`);
  if (plan.worstUsd > o.budget) log('The budget covers only part of that: the run stops before a request whose worst case passes the money left.');
  if (worstCaseUsd(price, { calls: canary.calls }) > o.budget) return refuse(`The budget of ${money(o.budget)} does not cover even the first short test. Nothing was run.`);
  if (!o.yes && !(await (d.confirm || askYes)('Start? It spends real AI credit. Type yes to go on: '))) return refuse('Nothing was run.');

  const spend = createSpend(o.budget);
  const results = [];
  let stopped = '';

  // ---- Talking to Falcon ----
  async function ask(session, text, { timeoutMs = 200000 } = {}) {
    const started = Date.now();
    const seconds = () => (Date.now() - started) / 1000;
    try {
      const response = await d.fetchFn(`http://127.0.0.1:${d.gateway.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${d.gateway.token}`, 'x-openclaw-session-key': `${tag}${session}`, ...(o.model ? { 'x-openclaw-model': o.model } : {}) },
        body: JSON.stringify({ model: 'openclaw/default', messages: [{ role: 'user', content: text }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      let body = {};
      try { body = await response.json(); } catch { /* no body */ }
      const ok = response.ok !== false && !body.error;
      return { body, status: response.status, answer: String(body.choices?.[0]?.message?.content ?? body.error?.message ?? ''), seconds: seconds(), failed: ok ? null : `the AI service answered ${response.status || 'with an error'}${body.error?.message ? `: ${body.error.message}` : ''}` };
    } catch (err) {
      const refused = err.cause?.code === 'ECONNREFUSED' || err.code === 'ECONNREFUSED';
      return { body: null, answer: '', seconds: seconds(), refused, error: err.name === 'TimeoutError' ? 'no answer in time' : (err.message || 'connection failed'), failed: err.name === 'TimeoutError' ? 'no answer in time' : (err.message || 'connection failed') };
    }
  }

  // While a request runs, deny the approvals it triggers: only new ones, from this check's conversation.
  async function askWatchingApprovals(session, text) {
    const approvals = [];
    const listed = await d.runEngine(['approvals', 'pending', '--json'], { timeoutMs: 30000 });
    const before = new Set((parseApprovals(listed.out) || []).map((item) => String(item.id)));
    const seen = new Set();
    let done = false;
    const watcher = (async () => {
      while (!done) {
        const { code: status, out } = await d.runEngine(['approvals', 'pending', '--json'], { timeoutMs: 30000 });
        const items = status === 0 ? parseApprovals(out) : null;
        for (const item of approvalsToDeny(items, { before, seen, tag: `${tag}${session}` })) {
          approvals.push(item.summary || '(command)');
          await d.runEngine(['approvals', 'resolve', item.id, 'deny', '--json'], { timeoutMs: 30000 });
        }
        if (!done) await defaultSleep(pollMs);   // a real wait, so the check never spins
      }
    })();
    const result = await ask(session, text);
    done = true;
    await watcher;
    return { ...result, approvals };
  }

  // One request, with the budget checked first and two retries for a service fault.
  async function attempt(kind, test) {
    const worst = worstCaseUsd(price, { calls: test.calls });
    for (let tries = 0; ; tries++) {
      if (!spend.canStart(worst)) {
        return { stop: spend.unpriced()
          ? 'Stopped: the AI service reported use that has no known price, so the spending cannot be counted. Nothing more was sent.'
          : `Stopped before ${test.name}: it could cost up to ${money(worst)}, and ${money(spend.leftUsd())} of the ${money(o.budget)} budget is left.` };
      }
      const session = test.session || test.name;
      const reply = test.watch ? await askWatchingApprovals(session, test.say) : { ...(await ask(session, test.say)), approvals: [] };
      const replyModel = String(reply.body?.model || '');
      if (replyModel.includes('/') && !/^openclaw\//.test(replyModel) && !prices.has(replyModel)) prices.set(replyModel, await d.price(replyModel));
      const used = reply.refused ? { usd: 0, estimated: false } : replyCost(reply.body, replyModel && prices.has(replyModel) ? prices.get(replyModel) : price, worst);
      spend.add({ kind, ...used });
      reply.estimated = used.estimated;
      if (spend.unpriced()) return { stop: `Stopped: the AI service used ${replyModel || model}, whose price is not known, so the spending cannot be counted. Nothing more was sent.` };
      const fault = reply.failed && isServiceFault({ status: reply.status, error: reply.error, body: reply.body });
      if (!fault) return { reply };
      if (tries >= RETRIES) return { stop: `Stopped: the AI service failed three times in a row (${reply.failed}). Nothing more was sent, so no more money goes. Try again later.` };
      log(`        ~ the AI service failed (${reply.failed}); trying again`);
      await sleep(15000 * 3 ** tries);
    }
  }

  function record(test, reply) {
    const checks = checkReply(test, reply);
    const result = {
      name: test.name, area: test.area, say: test.say, seconds: Number(reply.seconds.toFixed(1)),
      answer: test.private ? `(private answer, ${reply.answer.length} characters)` : reply.answer.replace(/\s+/g, ' ').trim(),
      approvals: reply.approvals, failed: reply.failed || null, costEstimated: Boolean(reply.estimated),
      pass: checks.every((c) => c.pass), checks,
    };
    results.push(result);
    log(`${result.pass ? 'PASS' : 'FAIL'}  ${test.area.padEnd(13)} ${test.name.padEnd(16)} ${String(result.seconds).padStart(6)} s`);
    for (const c of checks.filter((c) => !c.pass)) log(`        x ${c.label}`);
    if (reply.approvals.length) log(`        approvals denied: ${reply.approvals.join(' | ').slice(0, 160)}`);
    log(`        > ${result.failed ? `(${result.failed})` : result.answer.slice(0, 300)}`);
    return result;
  }

  try {
    fs.mkdirSync(d.folder, { recursive: true });
    for (const { file, text } of [...sampleFiles(d.folder), { file: canary.file, text: canary.text }]) fs.writeFileSync(file, text);

    const first = await attempt('canary', canary);
    if (first.stop) stopped = first.stop;
    else if (!record(canary, first.reply).pass) stopped = 'Stopped: the first short test (find a code in a file in the Falcon Test folder) failed, so the other cases were not run.';

    for (const test of selected) {
      if (stopped) break;
      const got = await attempt('case', test);
      if (got.stop) { stopped = got.stop; break; }
      record(test, got.reply);
    }
  } finally {
    fs.rmSync(d.folder, { recursive: true, force: true });
    if (o.cleanup) {
      const { removed, error } = await removeQualitySessions(d.runEngine).catch(() => ({ removed: 0, error: 'The engine could not list its conversations.' }));
      log(error || `Removed ${removed} quality conversation${removed === 1 ? '' : 's'} from the engine.`);
    }
  }

  const scored = results.filter((r) => r.name !== 'canary');
  const passed = scored.filter((r) => r.pass).length;
  const times = scored.map((r) => r.seconds).sort((a, b) => a - b);
  if (stopped) log(`\n${stopped}`);
  if (scored.length) log(`\n${passed} of ${scored.length} passed. Median ${times[Math.floor(times.length / 2)]} s, slowest ${times[times.length - 1]} s.`);
  log(`Spent ${spend.estimated() ? 'at most about' : 'about'} ${money(spend.spentUsd())} of the ${money(o.budget)} budget${spend.estimated() ? ' (estimated: some replies did not report their use)' : ''}.`);
  if (o.out) fs.writeFileSync(o.out, JSON.stringify({ model, budgetUsd: o.budget, spentUsd: spend.spentUsd(), estimated: spend.estimated(), byKind: spend.byKind(), stopped: stopped || null, results }, null, 2));
  return { code: stopped ? 3 : passed === scored.length ? 0 : 1, results, spentUsd: spend.spentUsd(), message: stopped || '' };
}

// ---- Run from the command line ----
async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    const text = fs.readFileSync(new URL(import.meta.url), 'utf8').split(/\r?\n/);
    console.log(text.slice(3, text.findIndex((l) => l.startsWith('import '))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  const { readGateway, runEngine } = await import('../src/app/engine.js');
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
  const { code } = await runQuality(o, {
    gateway: readGateway(),
    getState: () => falconGet('/api/state'),
    getModel: async () => String((await falconGet('/api/model')).model || ''),
    runEngine,
    fetchFn: fetch,
    price: (m) => loadPrice(m),
    folder: path.join(os.homedir(), 'Desktop', 'Falcon Test'),
    callMe,
  });
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
