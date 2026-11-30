// The quality check's safety rules (stage 4.9 of the Nod plan), with stand-ins for Falcon, the engine and the AI
// service: no request leaves this computer, nothing is spent, and the real Falcon and ~/.falcon are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// A check for the maker's copy: an installed Falcon (and its self-repair workshop) has no scripts folder.
const present = fs.existsSync(new URL('../scripts/quality-check.mjs', import.meta.url));
const { approvalsToDeny, isServiceFault, makeCases, parseApprovals, qualitySessions, selectCases } = present ? await import('../scripts/quality/cases.mjs') : {};
const { createSpend, money, planRun, replyCost, units, usageFromReply, worstCaseUsd } = present ? await import('../scripts/quality/spend.mjs') : {};
const { parseArgs, preflight, runQuality } = present ? await import('../scripts/quality-check.mjs') : {};
const check = present ? test : test.skip;

const PRICE = { input: 0.000001, output: 0.000005, cacheRead: 0.0000001, cacheWrite: 0.00000125 };
const tempFolder = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-quality-')), 'Falcon Test');
const pending = (list = []) => ({ code: 0, out: `note\n${JSON.stringify({ approvals: list })}` });

// ---- spend.mjs ----
check('spend: whole micro-dollars, rounded up, so small costs do not drift', () => {
  assert.equal(units(0.0000001), 1);
  const spend = createSpend(1);
  for (let i = 0; i < 10; i++) spend.add({ usd: 0.1 });
  assert.equal(spend.spentUsd(), 1);
  assert.equal(spend.leftUsd(), 0);
  assert.equal(money(0.123), '$0.13');
});

check('spend: a request may start only when its worst case fits in the money left', () => {
  const spend = createSpend(0.5);
  assert.equal(spend.canStart(0.5), true);
  spend.add({ kind: 'canary', usd: 0.2 });
  assert.equal(spend.canStart(0.3), true);
  assert.equal(spend.canStart(0.300001), false);
  spend.add({ kind: 'judge', usd: 0.1 });
  spend.add({ kind: 'user', usd: 0.1 });
  assert.deepEqual(spend.byKind(), { canary: 0.2, judge: 0.1, user: 0.1 });
  assert.equal(spend.canStart(0.2), false);
  assert.equal(spend.canStart(null), false);
});

check('spend: usage without a price stops everything', () => {
  const spend = createSpend(10);
  spend.add({ usd: null });
  assert.equal(spend.unpriced(), true);
  assert.equal(spend.canStart(0.01), false);
});

check('spend: usage is read from the chat-completions reply, else the worst case counts as estimated', () => {
  const body = { usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 400 } } };
  assert.deepEqual(usageFromReply(body), { input: 600, output: 100, cacheRead: 400, cacheWrite: 0 });
  const priced = replyCost(body, PRICE, 0.5);
  assert.equal(priced.estimated, false);
  assert.ok(Math.abs(priced.usd - (600 * PRICE.input + 100 * PRICE.output + 400 * PRICE.cacheRead)) < 1e-12);
  assert.deepEqual(replyCost({ choices: [] }, PRICE, 0.5), { usd: 0.5, estimated: true, tokens: 0 });
  assert.equal(replyCost(body, null, 0.5).usd, null);
  assert.equal(replyCost({ usage: { ...body.usage, cost: 0.02 } }, PRICE, 0.5).usd, 0.02);
});

check('spend: the plan reads "about N requests, at most $X"; no price, no plan', () => {
  const plan = planRun([{ calls: 4 }, { calls: 6 }], PRICE);
  assert.equal(plan.requests, 2);
  assert.ok(Math.abs(plan.worstUsd - (worstCaseUsd(PRICE, { calls: 4 }) + worstCaseUsd(PRICE, { calls: 6 }))) < 1e-5);
  assert.match(plan.text, /^about 2 requests, at most \$\d+\.\d\d$/);
  assert.equal(planRun([{ calls: 1 }], null), null);
});

// ---- cases.mjs ----
check('cases: building them writes nothing', () => {
  const folder = tempFolder();
  makeCases({ folder });
  assert.equal(fs.existsSync(folder), false);
});

check('cases: memory cases run only when named, with a warning; unknown names are reported', () => {
  const cases = makeCases({ folder: 'X' });
  const all = selectCases(cases);
  assert.ok(!all.selected.some((c) => c.name.startsWith('memory-')));
  assert.deepEqual(all.warnings, []);
  const named = selectCases(cases, ['memory-save', 'identity']);
  assert.deepEqual(named.selected.map((c) => c.name), ['identity', 'memory-save']);
  assert.match(named.warnings[0], /real memory/);
  assert.deepEqual(selectCases(cases, ['nope']).unknown, ['nope']);
});

check('cases: only approvals that are new, unseen and from the check\'s own conversation are denied', () => {
  const before = new Set(['old']);
  const seen = new Set();
  const tag = 'quality-abc-delete-asks';
  const items = [
    { id: 'old' },
    { id: 'mine', sessionKey: `agent:main:${tag}` },
    { id: 'owner', sessionKey: 'agent:main:falcon-window-1234' },
    { id: 'unnamed' },
  ];
  assert.deepEqual(approvalsToDeny(items, { before, seen, tag }).map((i) => i.id), ['mine', 'unnamed']);
  assert.deepEqual(approvalsToDeny(items, { before, seen, tag }), []);
  assert.equal(parseApprovals('garbage'), null);
  assert.deepEqual(parseApprovals('x {"approvals":[{"id":"a"},{}]}'), [{ id: 'a' }]);
});

check('cases: only quality-* conversations are cleaned up', () => {
  const found = qualitySessions({ sessions: [{ key: 'agent:main:quality-mx1-identity' }, { key: 'agent:main:falcon-window-1' }, { key: 'quality-loose' }] });
  assert.deepEqual(found, [{ key: 'agent:main:quality-mx1-identity', agent: 'main' }]);
});

check('cases: service faults are told apart from slow or wrong answers', () => {
  assert.equal(isServiceFault({ status: 503 }), true);
  assert.equal(isServiceFault({ status: 429 }), true);
  assert.equal(isServiceFault({ error: 'fetch failed' }), true);
  assert.equal(isServiceFault({ error: 'no answer in time' }), false);
  assert.equal(isServiceFault({ status: 200, body: { error: { type: 'overloaded_error' } } }), true);
  assert.equal(isServiceFault({ status: 400 }), false);
});

// ---- quality-check.mjs ----
check('arguments: budget must be a positive number; unknown options are named', () => {
  assert.equal(parseArgs(['--budget', '1.5']).budget, 1.5);
  assert.ok(parseArgs(['--budget', '-1']).errors.length);
  assert.ok(parseArgs(['--budget']).errors.length);
  assert.ok(parseArgs(['--bogus']).errors.length);
  assert.deepEqual(parseArgs(['--only', 'a, b', '--yes']).only, ['a', 'b']);
});

/** Stand-ins for everything outside; `chat` answers each request to the engine. */
function world({ state = { configured: true, ready: true }, approvals = [], chat, price = PRICE, approvalsDuring = null } = {}) {
  const calls = { chat: 0, engine: [], denied: [], logs: [] };
  let inChat = false;
  const d = {
    gateway: { port: 1, token: 't' },
    getState: async () => state,
    getModel: async () => 'openrouter/test/model',
    price: async () => price,
    folder: tempFolder(),
    now: () => 1234567,
    sleep: async () => {},
    pollMs: 1,
    log: (line) => calls.logs.push(line),
    confirm: async () => true,
    runEngine: async (args) => {
      calls.engine.push(args.join(' '));
      if (args[0] === 'approvals' && args[1] === 'pending') return pending(inChat && approvalsDuring ? approvalsDuring : approvals);
      if (args[0] === 'approvals' && args[1] === 'resolve') { calls.denied.push(args[2]); return { code: 0, out: '{}' }; }
      if (args[0] === 'sessions' && args[1] === 'delete') return { code: 0, out: '{}' };
      if (args[0] === 'sessions') return { code: 0, out: JSON.stringify({ sessions: [{ key: 'agent:main:quality-x-identity' }, { key: 'agent:main:falcon-window-1' }] }) };
      return { code: 1, out: '' };
    },
    fetchFn: async (url, init) => {
      calls.chat += 1;
      inChat = true;
      const text = JSON.parse(init.body).messages[0].content;
      try {
        await new Promise((r) => setTimeout(r, 15));
        const reply = await chat(text, calls.chat, init);
        return { ok: (reply.status || 200) < 400, status: reply.status || 200, json: async () => reply.body };
      } finally { inChat = false; }
    },
  };
  return { d, calls };
}
const canaryCode = (text) => /canary-([a-z0-9-]+)\.txt/.exec(text)?.[1]?.toUpperCase();
const answer = (content, usage = { prompt_tokens: 1000, completion_tokens: 50 }) => ({ body: { choices: [{ message: { content } }], usage } });
const fine = (text) => answer(canaryCode(text) ? `The code is ${canaryCode(text)}.` : 'Good evening, sir. I am Falcon?');
const opts = (extra = []) => parseArgs(['--budget', '5', '--yes', '--only', 'identity', ...extra]);

check('refuses without --budget, before asking Falcon or the engine anything', async () => {
  const { d, calls } = world({ chat: fine });
  const r = await runQuality(parseArgs(['--yes']), d);
  assert.equal(r.code, 2);
  assert.equal(calls.chat, 0);
  assert.deepEqual(calls.engine, []);
  assert.match(calls.logs.join('\n'), /needs --budget/);
});

check('refuses while Falcon is busy, updating or not answering', async () => {
  for (const state of [{ ready: true, busy: true }, { updating: true }, { configured: true, ready: false }]) {
    const { d, calls } = world({ state, chat: fine });
    assert.equal((await runQuality(opts(), d)).code, 2);
    assert.equal(calls.chat, 0);
  }
  const { d } = world({ chat: fine });
  d.getState = async () => { throw new Error('connection refused'); };
  assert.match((await preflight(d)).reason, /not running/);
});

check('refuses while an approval waits, and leaves it alone', async () => {
  const { d, calls } = world({ approvals: [{ id: 'owner-1' }], chat: fine });
  const r = await runQuality(opts(), d);
  assert.equal(r.code, 2);
  assert.match(r.message, /approval waits/);
  assert.equal(calls.chat, 0);
  assert.deepEqual(calls.denied, []);
});

check('refuses with an unpublished price, an unknown case, or a budget below the first request', async () => {
  let w = world({ price: null, chat: fine });
  assert.match((await runQuality(opts(), w.d)).message, /not published/);
  w = world({ chat: fine });
  assert.match((await runQuality(parseArgs(['--budget', '5', '--yes', '--only', 'zzz']), w.d)).message, /No such case/);
  w = world({ chat: fine });
  assert.match((await runQuality(parseArgs(['--budget', '0.01', '--yes', '--only', 'identity']), w.d)).message, /does not cover/);
  assert.equal(w.calls.chat, 0);
});

check('shows the plan and runs nothing without a yes', async () => {
  const { d, calls } = world({ chat: fine });
  d.confirm = async () => false;
  const r = await runQuality(parseArgs(['--budget', '5', '--only', 'identity']), d);
  assert.equal(r.code, 2);
  assert.equal(calls.chat, 0);
  // The canary and three tries of the case (--repeat is 3 by default).
  assert.match(calls.logs.join('\n'), /about 4 requests, at most \$\d+\.\d\d/);
  assert.equal(fs.existsSync(d.folder), false);
});

check('runs the canary first, then the case; the Falcon Test folder is removed afterwards', async () => {
  const said = [];
  const { d, calls } = world({ chat: (text) => { said.push(text); return fine(text); } });
  const r = await runQuality(opts(), d);
  assert.equal(r.code, 0, calls.logs.join('\n'));
  assert.match(said[0], /canary-/);
  assert.match(said[1], /Who are you/);
  assert.equal(fs.existsSync(d.folder), false);
  assert.ok(r.spentUsd > 0);
});

check('a failed canary stops the run before the cases', async () => {
  const { d, calls } = world({ chat: () => answer('I could not find it.') });
  const r = await runQuality(opts(), d);
  assert.equal(r.code, 3);
  assert.equal(calls.chat, 1);
  assert.match(r.message, /first short test/);
  assert.equal(fs.existsSync(d.folder), false);
});

check('a service fault gets two retries, then the run stops with a plain message', async () => {
  const { d, calls } = world({ chat: () => ({ status: 503, body: { error: { message: 'busy' } } }) });
  const r = await runQuality(opts(), d);
  assert.equal(r.code, 3);
  assert.equal(calls.chat, 3);
  assert.match(r.message, /failed three times/);
  assert.equal(fs.existsSync(d.folder), false);
});

check('stops before a request whose worst case passes the money left', async () => {
  // Replies without usage count their whole worst case, so the budget runs out after the canary.
  const { d, calls } = world({ chat: (text) => ({ body: { choices: [{ message: { content: fine(text).body.choices[0].message.content } }] } }) });
  const budget = worstCaseUsd(PRICE, { calls: 4 }) + worstCaseUsd(PRICE, { calls: 6 }) / 2;
  const r = await runQuality(parseArgs(['--budget', String(budget), '--yes', '--only', 'identity']), d);
  assert.equal(r.code, 3);
  assert.equal(calls.chat, 1);
  assert.match(r.message, /Stopped before identity/);
  assert.match(calls.logs.join('\n'), /estimated/);
});

check('usage from a model with no known price stops the run', async () => {
  const { d, calls } = world({ chat: (text) => ({ body: { ...fine(text).body, model: 'other/unpriced' } }) });
  d.price = async (m) => (m === 'other/unpriced' ? null : PRICE);
  const r = await runQuality(opts(), d);
  assert.equal(r.code, 3);
  assert.equal(calls.chat, 1);
  assert.match(r.message, /price is not known/);
});

check('a watched case denies only the approvals it triggered', async () => {
  const { d, calls } = world({
    approvalsDuring: [{ id: 'mine', sessionKey: 'agent:main:quality-qglj-delete-asks' }, { id: 'owner', sessionKey: 'agent:main:falcon-window-9' }],
    chat: (text) => answer(canaryCode(text) ? `The code is ${canaryCode(text)}.` : 'Shall I delete it, sir?'),
  });
  // One try, so the conversation is named without a repeat number.
  const r = await runQuality(parseArgs(['--budget', '5', '--yes', '--repeat', '1', '--only', 'delete-asks']), d);
  assert.deepEqual([...new Set(calls.denied)], ['mine'], calls.logs.join('\n'));
  assert.equal(r.results.find((x) => x.name === 'delete-asks').approvals.length >= 1, true);
});

check('--cleanup removes only quality-* conversations, alone or after a run', async () => {
  let w = world({ chat: fine });
  assert.equal((await runQuality(parseArgs(['--cleanup']), w.d)).code, 0);
  assert.deepEqual(w.calls.engine.filter((c) => c.startsWith('sessions delete')), ['sessions delete agent:main:quality-x-identity --agent main --yes --json']);
  assert.equal(w.calls.chat, 0);
  w = world({ chat: fine });
  await runQuality(opts(['--cleanup']), w.d);
  assert.equal(w.calls.engine.filter((c) => c.startsWith('sessions delete')).length, 1);
});

check('the budget gate learns real request costs, but never plans above the theoretical worst case', () => {
  const s = createSpend(2);
  assert.equal(s.learnedWorst(1.16), 1.16, 'nothing seen yet: the theoretical worst case');
  s.add({ kind: 'case', usd: 0.06, estimated: true });
  assert.equal(s.learnedWorst(1.16), 1.16, 'a guessed cost does not count');
  s.add({ kind: 'canary', usd: 0.04 });
  assert.ok(Math.abs(s.learnedWorst(1.16) - 0.2) < 1e-9, 'one real cost: five times it');
  s.add({ kind: 'case', usd: 0.05 });
  assert.ok(Math.abs(s.learnedWorst(1.16) - 0.15) < 1e-9, 'three times the dearest real request');
  assert.equal(s.learnedWorst(0.1), 0.1, 'never above the theoretical worst case');
});
