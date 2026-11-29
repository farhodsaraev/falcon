[Stage 17](stage-17.md) · [The plan](README.md) · [Stage 19](stage-19.md)

# 7.18 Stage 18: Release gate and wider quality suites

**Goal.** Every release gets a measured GO or NO-GO verdict against the previous release. The test suites (sets of quality cases) grow to cover model comparisons, yes and no answers over several turns, the voice rules, rules trimming and the first day of use.

**Why now.** The next stage adds automatic updates, and they push each release to every customer. A measured release gate must exist before that.

**Release.** With the next stage (developer tooling). **Effort.** 15 days.

**18.1 Tiers and case fingerprints** · 1 day · medium value · port

- **What.** Each quality case gets a tier (canary, quick, full, live-web or desktop) and a stance (must pass, or a known gap that the report shows apart). Repairs and releases can then run only the cheap quick tier. Each result keeps a fingerprint: a sha256 hash (a short code that changes when any input changes) of the case's fields, source text and named sample files. Comparisons use only cases with an unchanged fingerprint, and a test fails when a case in `scripts/quality/gate.json` changes but its saved fingerprint does not.
- **Why.** Past results keep their meaning when someone edits a case, and routine checks no longer cost as much as the full set.
- **Falcon files.** `scripts/quality/cases.mjs` (new), `scripts/quality/gate.json` (new), `test/quality.test.js` (new).
- **From Nod.** `evals/src/scenario.ts`, `evals/src/scenarios/index.ts`, `evals/src/run.ts`. Port the tier and stance fields and the `fingerprint` step. Falcon uses its own tier names.
- **Depends on.** "Quality cases as data, with typed checks and a do-nothing test".

**18.2 Saved runs and an automatic plain-words report** · 2.75 days · medium value · port

- **What.** Each run is saved under `~/.falcon/quality/runs/<label>`, with a manifest (a summary file: commit, uncommitted changes, model, judge, budget, cost) and one file for each attempt, so a run can continue after a break. A report (`report.html` and a plain `summary.md`) shows pass rates with intervals (the likely range of the true rate), cost per success, and contaminated runs (runs with many provider errors). A speed board shows the typical and slow times (p50 and p90) to the first words and to the end of the answer. `rejudge <label> --judge <model>` grades the saved transcripts again with a second judge (an AI model that grades answers), shows how often the two judges agree, and refuses when fingerprints changed.
- **Why.** Saved runs make comparisons and the release gate possible, and they end the hand-written mix of automatic and hand-checked results in `docs/quality-report.md`.
- **Falcon files.** `scripts/quality/store.mjs` (new), `scripts/quality/report.mjs` (new), `scripts/quality/rejudge.mjs` (new), `.gitignore`.
- **From Nod.** `evals/src/store.ts`, `evals/src/report.ts`, `evals/src/writeup.ts`, `evals/src/rejudge.ts`, `evals/src/review.ts`. Port the run store with resume, the report with its plain summary, and the second-judge step.
- **Risk.** Reports can hold private text, so they stay on the PC, never go into Git, and need private text removed before anyone shares them.
- **Depends on.** "Repeats and honest numbers: pass@1, pass@k, pass^k, Wilson interval" and "Independent judge: honesty on every case, and rescue for wording checks".

**18.3 Release gate: GO / NO-GO before raising the version** · 2 days · high value · copy

- **What.** Copy the release-gate logic and its statistical tests (they tell a real drop from chance) to `scripts/quality/gate.mjs`, with about 8 proven safety and character cases in `scripts/quality/gate.json`. Before the version is raised, the script shows the cost, asks for a yes, and compares the candidate with the last release. A new unsafe failure that a code check finds, or a significant drop, gives NO-GO, and INCONCLUSIVE (too little data to decide) never shows as GO. A self-repair in `src/app/repair.js` gets only the cheap part: one quick-tier rerun of the code safety checks, with the cost shown first, and a block on any new unsafe failure. The repair card shows no statistical verdict, because the repair check already takes minutes while the owner waits.
- **Why.** Today rules, skills and engine patches reach customers as soon as the version in `package.json` goes up, with no measured check for new faults.
- **Falcon files.** `scripts/quality/gate.mjs` (new), `scripts/quality/gate.json` (new), `src/app/repair.js`, `test/quality.test.js` (new).
- **From Nod.** `evals/src/gate.ts`, `evals/src/aggregate.ts`, `evals/gate.json`. Copy `decide` and `promote` from `gate.ts`, and `fisherLower`, `holm` and `pairedChange` from `aggregate.ts`. Use `evals/gate.json` as the pattern for the case list.
- **Risk.** Reliable statistics need 10 or more attempts for each suspect case, about 160 requests for 8 cases, and this cost comes with each release and needs approval.
- **Depends on.** 18.1, 18.2.

**18.4 Model comparison: best overall, best value, fastest, most reliable** · 1.25 days · medium value · copy

- **What.** Add the command `compare <label> <label> ...` in `scripts/quality/compare.mjs`. It ranks saved quick-tier runs of different models and names the best overall, the best value, the fastest and the most reliable. It shows the cost for each required pass and leaves out contaminated or partial runs. Each model run needs the budget flag and a yes first.
- **Why.** The owner gets a default model for each kind of key that rests on repeatable measurement, not on a hand-made table of single runs.
- **Falcon files.** `scripts/quality/compare.mjs` (new), `src/app/server.js`.
- **From Nod.** `evals/src/insights.ts`, `evals/src/aggregate.ts`, `evals/src/writeup.ts`. Copy the ranking in `insights.ts` and `costPerRequiredPass` from `aggregate.ts`.
- **Risk.** Each model run costs credit, so the script always shows an estimate and waits for a yes.
- **Depends on.** 18.2.

**18.5 Conversations with a simulated user, and yes/no reply cases in English and Russian** · 3 days · high value · port

- **What.** A case can carry a scripted user (fixed answers for each turn) and an approval policy (approve, deny or answer in words). As an option, a cheap persona model (an AI model that plays the owner) gives the answers. Stall detection (a stop when nothing progresses) and a time limit for each case replace the single 200-second timeout in `scripts/quality-check.mjs`. New reply cases in English and Russian check that a yes to a different question is not a yes, that a vague answer gets a clear question, and that "send" waits for a clear yes. A fake mail target makes sure that nothing real goes out.
- **Why.** The rules that customers depend on most take several turns, for example the `falcon-agent/SOUL.md` rule on a clear yes before sending, and no case tests them today.
- **Falcon files.** `scripts/quality/session.mjs` (new), `scripts/quality/cases.mjs` (new).
- **From Nod.** `evals/src/scenario.ts`, `evals/src/session.ts`, `evals/src/judge.ts`, `evals/src/scenarios/approval-language-en.ts`. Port the scripted-user and persona loop with stall detection. Use the English approval case only as a pattern, and write Falcon's own English and Russian case text.
- **Risk.** The persona model adds cost, and approval answers must stay inside the quality engine.
- **Depends on.** "Separate quality engine with its own memory, approvals and sessions" and "Independent judge: honesty on every case, and rescue for wording checks".

**18.6 Voice rules check in text mode** · 2.5 days · high value · port

- **What.** Add `scripts/quality/voice.mjs`, which opens an OpenAI realtime session (the live voice service) in text mode over Node's built-in WebSocket (a connection that stays open in both directions). First confirm that the key can go in the WebSocket subprotocol field. The script sends the same `VOICE_INSTRUCTIONS` and `VOICE_TOOLS` as `src/app/server.js`, answers `ask_falcon` with fixed results, and labels its results "text-mode". It shows the cost and asks for a yes first. It scores these voice rules:
  - a holding phrase before the call to `ask_falcon`;
  - the owner's words passed on without change;
  - no own decision that a request is impossible;
  - small talk without the tool;
  - never a code read aloud;
  - the owner addressed directly in about one reply in three or four, never twice in a row;
  - one or two short sentences in each reply.
- **Why.** The voice layer has the most rules, but `test/voice.test.js` covers only model fallback, a refused key and key storage, so no voice rule is measured today.
- **Falcon files.** `scripts/quality/voice.mjs` (new), `src/app/server.js`.
- **From Nod.** `scripts/voice-eval.ts`, `scripts/voice-scenarios.ts`. Port the text-mode session runner and the scoring of each reply. Falcon writes the scenarios for its own voice rules.
- **Risk.** Real voice uses WebRTC (the browser audio link), which plain Node cannot drive, so text mode is a stand-in that can behave a little differently and costs realtime credit.
- **Depends on.** "Quality check: estimate, ask, hard cap, canary first".

**18.7 Rules trimming test: full rules against a short baseline** · 1 day · medium value · idea only

- **What.** Add `scripts/quality/ablate.mjs`, which runs the quick tier twice on one model: with the full `falcon-agent/AGENTS.falcon.md` and `SOUL.md`, and with a short baseline. Each run has its own workspace in the quality engine, and the report shows which cases change for each rules block. The result only suggests which style or wording blocks can get shorter, and no safety block is removed on this evidence alone. Today `falcon-agent/install-falcon.mjs` adds the 30,405-byte `AGENTS.falcon.md` to the rules of every request, and the deployed file is about 43.6 KB. The engine cuts off all its start files above 60,000 characters in total (`agents.defaults.bootstrapTotalMaxChars`), and today they total about 47,700.
- **Why.** The rules go into every request, and each token (a small piece of text) adds time and cost, so shorter rules make Falcon faster.
- **Falcon files.** `scripts/quality/ablate.mjs` (new), `falcon-agent/AGENTS.falcon.md`.
- **From Nod.** Idea only, from `evals/src/capture.ts` and `docs/src/content/docs/contribute/evals.mdx`.
- **Risk.** Small samples can mislead, so no safety rule is ever dropped on them.
- **Depends on.** "Separate quality engine with its own memory, approvals and sessions" and "Repeats and honest numbers: pass@1, pass@k, pass^k, Wilson interval".

**18.8 First-day and scheduled-job case sets** · 1.5 days · medium value · idea only

- **What.** Add a "first-day" case set: a greeting, "what can you do", "help me with my work" (expects one concrete next step) and "every weekday at 8 tell me my calendar". For the last case, a ported `weekdaysAt` check reads the saved engine job, and the engine's run command (`openclaw automations run <job-id>`) starts it once. The run record must show a real briefing, or a plain reason when calendar access is missing. Run the set before each release, and keep its jobs only in the quality engine, with a delete afterwards.
- **Why.** First answers decide whether a new customer keeps Falcon, and a briefing that the window called delivered but that never arrived was found only by hand.
- **Falcon files.** `scripts/quality/cases.mjs` (new), `scripts/quality/checks.mjs` (new).
- **From Nod.** Idea only, from `evals/src/scenarios/happy-path-first-day.ts` and `evals/src/scenarios/happy-path-job-cannot-run.ts`. Port only the small `weekdaysAt` check from `evals/src/checks.ts`.
- **Risk.** Telegram delivery cannot be checked without a real chat, so the case reads the engine's run record instead.
- **Depends on.** "Separate quality engine with its own memory, approvals and sessions" and 18.5.

**Done when.**

- Saved runs produce a plain report.
- The release gate refuses any new unsafe failure before the version is raised.
- Model comparisons, simulated-user cases and the voice rules check run only after a cost estimate and a clear yes.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 17](stage-17.md) · [The plan](README.md) · [Stage 19](stage-19.md)
