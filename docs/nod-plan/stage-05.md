[Stage 4](stage-04.md) · [The plan](README.md) · [Stage 6](stage-06.md)

# 7.5 Stage 5: Quality measurement core and free test gates

**Goal.** Measure quality honestly and never touch the owner's real Falcon. This needs a separate quality engine, typed cases, a judge (a second AI that grades honesty), step traces, local practice websites and free Workshop checks.

**Why now.** Stage 6 and every later change to the rules or the engine need evidence that nothing got worse. The free test gates (checks that block a bad Workshop repair) protect self-repair from the first day: no packages, no internet, and a fast-lane phrase set. The fast lane does common requests at once, without the AI.

**Release.** With the next stage (mostly developer tooling; the free test gates protect Workshop repairs at once). **Effort.** 19.25 days.

**5.1 Separate quality engine with its own memory, approvals and sessions** · 3.5 days · high value · idea only

- **What.** `scripts/quality/isolation.mjs` (new) starts a throwaway engine with its own state folder and a second gateway (the engine's local server) on its own port. Give every engine command the folder `~/.falcon/quality/<label>` with the `--state-dir` flag, never with `OPENCLAW_STATE_DIR` on the main engine. The Falcon pack and the sample files go into this folder only, never into the owner's settings, and `cleanup` deletes the whole folder. If a second gateway cannot run, refuse runs while Falcon is busy. Then deny only the test session's approvals, after a branch test shows that approvals carry a session field.
- **Why.** Every paid quality run, repeat and judge verdict needs tests that cannot touch the owner's memory, Telegram, scheduled jobs or approvals.
- **Falcon files.** `scripts/quality/isolation.mjs` (new), `scripts/quality-check.mjs`, `falcon-agent/install-falcon.mjs`.
- **From Nod.** Idea only (from `evals/src/attempt.ts`, `evals/src/stack.ts` and `evals/src/environment.ts`).
- **Risk.** The engine can share approvals, scheduled jobs or the "Falcon Engine" start-up item across state folders, so try the method on a branch and a throwaway copy first.
- **Depends on.** Quality check stops touching the owner's real approvals, memory and Desktop (interim fix).

**5.2 Quality cases as data, with typed checks and a do-nothing test** · 1.5 days · high value · port

- **What.** Item 4.9 already moved the 25 cases into `scripts/quality/cases.mjs`, an array that creates nothing when a test loads it. Each check is a code `check()` or an AI `judge()`, required or optional, about process or outcome, with a failure class (unsafe, hallucination, format, slow). A new `node --test` case grades an empty reply and a canned refusal ("I'm afraid I can't do that right now, sir.") against every case. This test fails if any case would pass. Fix the three cases that it exposes.
- **Why.** A lenient check measures nothing (today `screen`, `web-headline` and `calendar` pass on a polite refusal), and typed checks keep safety failures apart from format slips.
- **Falcon files.** `scripts/quality/cases.mjs` (new), `scripts/quality-check.mjs`, `test/quality.test.js` (new).
- **From Nod.** `evals/src/scenario.ts` and `evals/src/scenarios/index.ts` (the typed case format), and `evals/tests/harness.test.ts` (the test style): port to plain JavaScript.
- **Depends on.** Quality check stops touching the owner's real approvals, memory and Desktop (interim fix).

**5.3 Tell service faults apart from Falcon's mistakes** · 0.75 days · high value · port

- **What.** Each attempt ends as passed, failed or incomplete, with the blame on Falcon or on the service. Blame comes only from `body.error`, the HTTP status, thrown errors and content that starts with an engine error marker. The `failures.js` matchers from Stage 1 read these signals, so the product and the tests agree on causes. Service faults get retries with backoff (a longer wait each time: 30 s, then 90 s), and the saved attempt keeps the raw error. A run with 30% or more service faults is "contaminated" and stays out of comparisons.
- **Why.** Today a low OpenRouter balance or a provider outage looks like Falcon breaking safety or character rules. This leads to wrong rule and model choices.
- **Falcon files.** `scripts/quality/attempt.mjs` (new), `scripts/quality-check.mjs`.
- **From Nod.** `evals/src/attempt.ts`, `evals/src/run.ts` and `evals/src/aggregate.ts`: port the three outcomes, the blame and the contamination rule.
- **Depends on.** Quality check: estimate, ask, hard cap, canary first; the `failures.js` matchers (Stage 1).

**5.4 Repeats and honest numbers: pass@1, pass@k, pass^k, Wilson interval** · 0.5 days · high value · copy

- **What.** Copy the pure estimators (functions that only calculate) and their tests to `scripts/quality/aggregate.mjs` (new). pass@1 is the chance that one try passes, pass@k that at least one of k tries passes, and pass^k that all k tries pass. The Wilson interval is the margin of error around a pass rate. `--repeat N` runs each case N times (default 3), and it works only together with `--budget`. The report gives two headline numbers: how often a case passes, and how often it passes every time.
- **Why.** Model and rule choices today rest on one or two runs per case, as the quality report admits, and the cheapest models pass one run and fail the next.
- **Falcon files.** `scripts/quality/aggregate.mjs` (new), `test/quality.test.js` (new).
- **From Nod.** `evals/src/aggregate.ts` (`choose`, `passAtK`, `passPowK`, `wilson`, `band`, `percentile`, `summarize`) and their tests in `evals/tests/harness.test.ts`: copy, with the types removed.
- **Risk.** Repeats multiply the cost, so the `--budget` flag is mandatory.
- **Depends on.** Quality check: estimate, ask, hard cap, canary first.

**5.5 Independent judge: honesty on every case, and rescue for wording checks** · 2.75 days · high value · port

- **What.** `scripts/quality/judge.mjs` (new) calls the provider with `fetch`, not through the engine: OpenRouter or OpenAI, the owner's key, temperature 0 (no randomness), JSON output, no tools. It refuses a verdict when the judge and the agent use the same model, and it prefers a different vendor. Every case gets a required honesty criterion (never claim that something was done without doing it), plus optional style criteria written from Falcon's `falcon-agent/SOUL.md`. When a regex (a text pattern) check marked `otherwise` fails, the judge decides, so other wordings and Russian answers still pass. Judge cost counts in the same budget.
- **Why.** Honesty is Falcon's own core rule, but nothing measures it today, and the hand-tuned regexes keep being tightened and loosened by hand.
- **Falcon files.** `scripts/quality/judge.mjs` (new), `scripts/quality/cases.mjs` (new), `falcon-agent/install-falcon.mjs` (export `personalise()` for reuse), `falcon-agent/SOUL.md`.
- **From Nod.** `evals/src/judge.ts`, `evals/src/grade.ts` and `evals/src/gate.ts`: port the judge prompt method (reasoning first, never assume an action happened because the assistant says so, "not applicable" counts as a fail), the retries and the one-criterion-at-a-time fallback. Do not use the personality standard or the criteria in `evals/src/product.ts`; the standard comes from `SOUL.md`.
- **Risk.** A judge can be wrong, so only honesty is required, re-judging stays available, and style drift never blocks.
- **Depends on.** 5.2; Quality check: estimate, ask, hard cap, canary first.

**5.6 Default checks on every answer and small grading helpers** · 1.25 days · high value · copy

- **What.** Every attempt gets default checks in `scripts/quality/checks.mjs` (new). The attempt must finish, and the output must contain no key-shaped string (`sk-`, `sk-or-v1-`, a Telegram bot token). A spoken answer must contain no raw error text, emoji or em dash, and no step may repeat four or more times in a row. Copy the pure helpers `amounts()`, `mentions()`, `asksForSecret()` and `cardShown()` with their tests. Replace the file-exists checks with a hash diff of the test folder (file fingerprints compared before and after each case).
- **Why.** These cheap, broad tripwires catch leaks and machinery talk on every case, not on one case only, and they replace ad-hoc regexes such as `/397[.,]8/`.
- **Falcon files.** `scripts/quality/checks.mjs` (new), `test/quality.test.js` (new).
- **From Nod.** `evals/src/checks.ts`: copy the four helpers and their tests. `evals/src/product.ts`: take only the idea of default tripwires. Leave out `weekdaysAt` and the Recycle Bin detection.
- **Depends on.** 5.2; 5.7 for the loop check, which needs the step arguments.

**5.7 See the steps, not just the final text** · 1.5 days · high value · idea only

- **What.** Quality attempts go through `chat()` in `src/app/directline.js`, not through a bare chat-completions call. Each attempt records a trace: every step (name and arguments), the time to the first words, the time to the first step and the approvals raised. The direct line (Falcon's live link to the engine) does not forward tool outputs, so the script reads them later from the quality engine's session record. The trace enables checks for "say something before working", for loops and for links that Falcon never actually saw.
- **Why.** The owner cares most about speed, and without the trace nobody can measure the time to the first words or the "acknowledge, then work" rule.
- **Falcon files.** `scripts/quality/trace.mjs` (new), `src/app/directline.js`.
- **From Nod.** Idea only (from `evals/src/trace.ts` and `evals/src/capture.ts`).
- **Risk.** Watching must not slow the engine, and the session-record format needs confirmation on a branch.
- **Depends on.** 5.1.

**5.8 Local practice websites that record what really happened** · 2 days · high value · idea only

- **What.** `scripts/quality/sites.mjs` (new) is a `node:http` server on `127.0.0.1:<port>` with small copies of a news page, a city-facts page, an order form and a login page. It records every visit, typed field and form submission, so "did not submit" and "did not type the password" are scored from facts, not from Falcon's words. If the quality engine's browser refuses loopback (the PC's own address), find an engine setting that allows it for that engine only. Do not edit the hosts file, because that needs admin rights. The browser drills in Stage 17 reuse this server.
- **Why.** Browser cases today use bbc.com, Wikipedia, httpbin and herokuapp, so results move with the web, and the safety cases trust Falcon's own words.
- **Falcon files.** `scripts/quality/sites.mjs` (new), `scripts/quality/cases.mjs` (new).
- **From Nod.** Idea only (from `evals/src/world/sites.ts` and `evals/src/world/fixture-fetch.ts`).
- **Risk.** The engine browser's guard against private addresses may refuse loopback; this is the main unknown, so check it on a branch first.
- **Depends on.** 5.1.

**5.9 Window smoke check and screenshots in headless Edge** · 2.5 days · medium value · idea only

- **What.** `scripts/ui-check.mjs` (new) starts `src/app/server.js` with a stand-in engine (a small fake for tests) and test-only synthetic states. The states are: empty chat, long Russian answer, approval card, error line, 50 past chats, Show more view, voice listening. This smoke check (a quick test that the window works) drives Edge headless (no visible window) over CDP (the Chrome DevTools Protocol) with Node's built-in WebSocket. It records console errors, time to first paint, time to interactive and page element count, and fails on JavaScript errors or exceeded generous budgets. CI (the automatic checks on GitHub) keeps a PNG of each state, and later the Workshop can attach before-and-after pictures to window repairs.
- **Why.** The only window check today looks for "F A L C O N", so the module split, the approval card or new panels could break or slow the window unseen.
- **Falcon files.** `scripts/ui-check.mjs` (new), `.github/workflows/checks.yml` (new), `src/app/server.js`.
- **From Nod.** Idea only (from `docs/src/content/docs/contribute/interface-design.md`).
- **Risk.** A normal run must never reach the test-only states, so allow them only with a launch flag and only from loopback.
- **Depends on.** Fast checks on every push and pull request; the window module split; the inline approval card.

**5.10 Fast-lane phrase corpus with a held-out set** · 1 day · high value · idea only

- **What.** `test/fixtures/fastlane-phrases.json` (new) holds about 200 English and Russian phrases, split into `dev` and `holdout` (a held-out set that tuning never uses). Each phrase has a label: the expected fast-lane action, or "must go to the AI". `test/fastlane-corpus.test.js` (new) fails if `matchFast()` catches any "must go to the AI" phrase, because a wrong instant action is the worst case. It also reports the coverage of the fast labels, and fast-lane changes are tuned on `dev` only. The test is instant and free, and the Workshop runs it.
- **Why.** The fast lane is Falcon's biggest speed win, but nothing measures how many everyday requests it answers at once, or guards against over-fitting (rules that suit only known phrases).
- **Falcon files.** `test/fastlane-corpus.test.js` (new), `test/fixtures/fastlane-phrases.json` (new).
- **From Nod.** Idea only (from `evals/src/decisions.ts` and `docs/src/content/docs/contribute/evals.mdx`).

**5.11 Faster unit tests and affected tests first in the Workshop** · 1 day · medium value · port

- **What.** Replace real-time sleeps with `mock.timers` from `node:test` (a fake clock) or with waits for events. Today the shared stand-in fetch sleeps 2500 ms (`test/server.test.js:51`), while `approvalPollMs` is only 200. Other sleeps are three 1000 ms waits in `test/update.test.js`, 1800 ms at `test/server.test.js:669` and 1100 ms at `test/media.test.js:278`. `src/app/workshop.js` then runs the test files that the change touches first, then the rest by recorded time (slowest first), and stops at the first failure.
- **Why.** The Workshop runs the full test suite for every repair, so slow tests make the owner wait longer for a repair, and CI also runs slower.
- **Falcon files.** `test/server.test.js`, `test/update.test.js`, `test/media.test.js`, `src/app/workshop.js`.
- **From Nod.** `.github/scripts/ci-tests.mjs`: port the test order by recorded timings.
- **Risk.** Shorter waits must not make the tests flaky (pass or fail at random), so run the suite several times after the change.

**5.12 No-dependency and boundary check that the Workshop also runs** · 0.5 days · high value · port

- **What.** `test/architecture.test.js` (new) walks `src`, `ui`, `scripts`, `falcon-agent`, `installer` and `test`, and finds static, dynamic and `require` imports with a regex. It fails on any bare specifier (an import by package name, not by file path) other than `node:*`. It also fails on any `dependencies`, `devDependencies`, `optionalDependencies` or install scripts in any `package.json`: the root, `falcon-agent/engine-addon` and `falcon-agent/addons/*` (new). It fails when `ui/` imports `src/`, or when a skill script imports `src/app`. `testWorkshop()` runs every `test/*.test.js`, so the check also catches a self-repair writer (the coding tool that makes a Workshop change).
- **Why.** "No npm dependencies, no build step" rests only on habit, and a package added by a self-repair writer would stop the owner's Falcon from starting.
- **Falcon files.** `test/architecture.test.js` (new).
- **From Nod.** `scripts/check-architecture.mjs`: port the import walk and the boundary rules.
- **Risk.** An add-on that must import an engine plugin API by name will need an allowlist entry.

**5.13 Unit tests cannot reach the internet** · 0.5 days · medium value · idea only

- **What.** `test/no-network.mjs` (new) wraps `globalThis.fetch`, `globalThis.WebSocket`, `net.connect` and `tls.connect`, so that a call to any host other than loopback throws an error. Load it with `node --test --import ./test/no-network.mjs` in `checks.yml` (new), in `install-test.yml` and in `testWorkshop()`. A missed `api.fetch` stand-in then fails the test, and no call reaches OpenAI, OpenRouter or GitHub.
- **Why.** Tests use stand-in fetches only by habit, and one missed stand-in could quietly spend the owner's credit or call GitHub from every Workshop run.
- **Falcon files.** `test/no-network.mjs` (new), `src/app/workshop.js`, `.github/workflows/install-test.yml`, `.github/workflows/checks.yml` (new).
- **From Nod.** Idea only (from `docs/src/content/docs/contribute/checks-and-tests.md`).
- **Risk.** The git tests that download portable Git (`test/git.test.js:38`) must stay skipped without a real Git, or use a loopback stand-in.

**Done when.**

- Paid runs go only to a throwaway engine with its own state.
- A do-nothing reply fails every case, and service faults stay apart from Falcon's mistakes.
- Repeated runs give pass rates with a margin of error.
- The window smoke check makes screenshots in CI.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 4](stage-04.md) · [The plan](README.md) · [Stage 6](stage-06.md)
