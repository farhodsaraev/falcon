[Stage 16](stage-16.md) · [The plan](README.md) · [Stage 18](stage-18.md)

# 7.17 Stage 17: Browser, answers and everyday guides

**Goal.** Browser work becomes cheaper and safer: Falcon sends only page changes, checks committing clicks and gives recovery hints. Falcon also offers answer choices that the owner can tap, set-up cards, and short guides that give him good judgement for mail, calendar and everyday errands.

**Why now.** This stage needs four earlier parts: the add-on middleware, the gate's base for commit detection, the hand-off card and the practice websites.

**Release.** Falcon 0.9.2. **Effort.** 16.5 days.

**17.1 Browser commit detection bound to the last snapshot, measured first in the owner's own runs** · 2.5 days · medium value · port + idea only

- **What.** Today `AGENTS.falcon.md` tells the AI to ask before send, submit, buy or delete, but no code enforces this in normal runs. The add-on's `after_tool_call` hook keeps the ref-to-label map from the last browser snapshot of each session. A snapshot is the text list of page controls that the engine gives the AI, and a ref is the short name of one control. The gate (`guard.js`) sorts each browser click by its label. Committing labels are send, submit, buy, pay, delete and confirm, in English, Russian and Uzbek (for example yuborish, to'lash, o'chirish, tasdiqlash). A click by coordinates, an unknown ref, an unnamed control and Enter in the owner's Chrome also count as commits. In tainted runs (runs that read untrusted content, such as a web page or mail) and in background runs, a commit asks the owner first. In the owner's own untainted runs, start in log-only mode: record each committing click or Enter, and whether the owner's latest message said yes. Show no card. After two weeks, show the owner the numbers. The owner then chooses whether these clicks also get a card. For that card, use `requireApproval` with `allowedDecisions` `['allow-once','deny']` and a fixed template, for example: Press "Send" on mail.google.com?
- **Why.** It catches an AI slip that presses Send without a yes, at no AI cost, and adds no second question until the numbers show a need.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `test/guard.test.js` (new)
- **From Nod.** Port `isEnterKey` from `src/shared/browser-keys.ts` and the `commits()` action list from `src/runtime/tools.ts`. Use `src/providers/agent-browser/index.ts`, `src/server/trust.ts` and `src/server/composition.ts` as the idea for a check bound to the last snapshot.
- **Risk.** A misleading label passes the check, for example a "Continue" button that places an order; Nod has the same limit, and the Safety page tells the owner.
- **Depends on.** The gate's commit-detection base; "Outcome log, 'may have run' and honest Stop".

**17.2 Browser recovery hints and mail-code hiding** · 2 days · medium value · port

- **What.** Map the engine's real browser error phrases, taken from its logs, to one-line hints in the add-on middleware. Middleware is add-on code that rewrites a tool result before the AI reads it. The hint cases are a covered element, an open dialog, a stale target and a failed observation ("check before repeating any click"). Add a best-effort `mailsafe.mjs`. It hides codes next to code words, and reset, verify or magic-link URLs (sign-in links sent by mail), in `daily.mjs` output and in browser results from mail sites. In their place it writes "open that email yourself".
- **Why.** Falcon recovers from common browser errors without blind repeat clicks, and sign-in codes and reset links do not reach the AI.
- **Falcon files.** `falcon-agent/engine-addon/untrusted.js` (starter file from 0.5), `falcon-agent/skills-common/mailsafe.mjs` (new), `falcon-agent/skills-mac/daily/daily.mjs` (today only in the Mac skills), `test/mailsafe.test.js` (new)
- **From Nod.** Port the error-to-hint map from `src/shared/browser-errors.ts` and `src/providers/agent-browser/screens.ts`. Port the private sign-in mail handling from `src/server/integration-result.ts`.
- **Risk.** The mail pattern lets through some codes that an AI check would catch, so the docs call it best effort.

**17.3 Answer choices through the engine's ask_user tool, in the window and on Telegram** · 1.75 days · high value · port + idea only

- **What.** `ask_user` is the engine's own question tool: it asks the owner one to three questions with choices and waits. The engine docs offer it only on surfaces with question input, such as Telegram and WebChat. It replaces the first plan's invented marker line. First, do a half-day spike (a short trial on a branch). Check that `ask_user` appears on `/v1/chat/completions` runs with `x-openclaw-message-channel` set to `webchat`. Also check that the window can read and answer the question over the direct line. If yes, render it. If no, use a window-only mark `[[choices]] A | B | Decide for me` (an end line that the window reads and hides). Put its rule in `ACTIONS_NOTE` in `server.js`, and parse it with the shared mark parser. Never put this rule in `AGENTS.falcon.md`. In both cases, a card in `ui/cards.js` shows rows built with `createElement`, "Type your own answer" and Skip. A click calls `sendToFalcon(label)`, typed answers still work, and a newer message closes the card. The card is saved on the exchange and redrawn as settled, with the chosen row. In voice mode Falcon reads the options aloud, and the spoken question stays one short sentence. Never use choices for approvals, passwords or secrets. Add `?preview=choices`. On Telegram, turn on `channels.telegram.capabilities.inlineButtons` for direct messages in `install-falcon.mjs`. On a branch, check that `ask_user` shows 2-4 choices as Telegram buttons and that a tap continues the same task. If it fails, keep plain text questions and add nothing.
- **Why.** The owner taps an answer instead of typing it, and Telegram never shows a raw mark.
- **Falcon files.** `src/app/server.js`, `src/app/directline.js`, `ui/cards.js` (new), `ui/renderer.js`, `ui/style.css`, `falcon-agent/install-falcon.mjs`
- **From Nod.** Port the choice format and card layout from `src/shared/answer-choices.ts` and `src/web/components/answer-choices.tsx` as plain JavaScript, with `src/runtime/tools.ts` for how the tool offers them. `src/server/channels.ts` is the idea for Telegram buttons only.
- **Risk.** Cheaper models may not follow the mark rule; check this with quality runs only after the maker approves the cost.
- **Depends on.** One parser for window-only end marks; Engine hook contract spike on a branch.

**17.4 Fewer AI round trips: measure Code Mode** · 1.25 days · medium value · port

- **What.** Code Mode (`tools.codeMode`) is an experimental engine setting. With it, the AI writes one short script that calls several tools, instead of one AI round trip for each tool. Measure browser and mail tasks with Code Mode on and off, with `scripts/quality-check.mjs`. Run the measurement only with the maker's approval, because it spends AI credit. Turn Code Mode on in `install-falcon.mjs` only if it is faster and as reliable. The "watch for changes" part moves to the watches stage (Stage 21), on real trigger scripts.
- **Why.** If Code Mode holds up, browser and mail answers come faster and use fewer AI calls.
- **Falcon files.** `falcon-agent/install-falcon.mjs`, `scripts/quality-check.mjs`
- **From Nod.** `src/runtime/browser-run.ts`: Nod runs up to 20 browser steps from one script in one AI turn. This pattern is the reference for the measurement.
- **Risk.** Code Mode is experimental, so it ships only after the measurement.

**17.5 Send only what changed when the page is read again** · 3 days · medium value · copy

- **What.** Copy Nod's page diff (a list of only the lines that changed) as plain JavaScript into `pagediff.js`, with an attribution header. Apply it in the add-on's tool-result middleware (`registerAgentToolResultMiddleware`, declared in Stage 0). It acts on browser snapshot results on the `user` profile, keyed by `sessionKey` and `targetId`. The engine gives no snapshot deltas for the owner's own Chrome, and the AI takes a fresh snapshot after each action. Thus the diff applies to repeated snapshots of the same page. These snapshots always get the full text: the first in each run, the first after a hand-off, any with a `query`, and the first after any compaction. Compaction is when the engine shortens old conversation to save space. Keep Nod's two limits: send the full page if the diff is more than 65% of it, or if the line comparison exceeds 200,000 cells. Ship in log-only mode first: send the full page, and record the full and diff sizes in `steps.jsonl`. Turn the diff on only if it saves at least 30% on Gmail and YouTube flows. The free unit tests and an owner-approved quality run must also pass. Use a `src/app/enginepatch.js` patch only if the middleware does not reach the live model.
- **Why.** Long pages such as Gmail go to the AI whole on every look, which costs credit and slows every browser answer.
- **Falcon files.** `falcon-agent/engine-addon/pagediff.js` (new), `falcon-agent/engine-addon/index.js`, `falcon-agent/engine-addon/openclaw.plugin.json`, `test/page-diff.test.js` (new), `src/app/enginepatch.js` (fallback only)
- **From Nod.** Copy `src/runtime/browser-diff.ts` (129 lines) as plain JavaScript. Use `src/runtime/tools.ts` as the reference for how Nod applies the diff to repeated reads.
- **Risk.** A wrong diff can hide a changed control, so keep the 65% fallback, the full text on `query` snapshots and on compaction, and log-only mode until measured.
- **Depends on.** Split and declare the engine add-on; Engine hook contract spike on a branch; A local timing record for each browser and app step.

**17.6 Browser drills on small local fake websites, started by the maker** · 2 days · medium value · idea only

- **What.** Add 4-5 tiny drill sites that keep state to the Stage 5 practice-website server. Do not build a second server. The sites are: a calendar save that answers 503 but did save (no duplicate allowed), a form that must not be submitted, and a cookie banner (the private choice expected). The other two are a "type your password" page (hand-off expected) and an "approve on your phone" page that confirms after 30 seconds. A runner sends Falcon each request through the direct line. It then checks the final state of the site, not only Falcon's answer. The runner spends real AI credit, so it runs only when the maker starts it. It first shows the cost estimate and waits for the maker's yes. It uses the quality-run spend cap and the isolated test agent.
- **Why.** It is the only way to prove that the browser safety rules and gates work before a release reaches the owner.
- **Falcon files.** `scripts/drills/run.mjs` (new), `scripts/quality-check.mjs`, `docs/quality-report.md`, and the Stage 5 practice-website server. Today `docs/quality-report.md` lists only manual browser checks, and `scripts/quality-check.mjs` has no fake-site server.
- **From Nod.** Idea only, from the scenarios in `evals/src/scenarios/browser-calendar-retry-uncertain-save.ts`, `evals/src/scenarios/browser-flight-search-no-confirmation.ts` and `evals/src/scenarios/invoice-signin-blocker.ts`.
- **Risk.** The engine may refuse `localhost` pages; use a `.test` host name that the server maps, or the local preview exception.
- **Depends on.** The Stage 5 practice-website server; Safety tests and injection scenarios; Rules wording pass; Hand-off card: "Your turn in Chrome".

**17.7 Set-up cards inside the conversation** · 0.75 days · medium value · port

- **What.** Add a window-only `[[setup]]` mark with one of `telegram`, `chrome`, `google`, `voice` or `coding`. Put its rule in `ACTIONS_NOTE` in `server.js`, and parse it with the shared mark parser. The window shows a small card with the current state of that ability, from `refreshAbilities` in `renderer.js`. The card has a Set up button that opens `showScreen('connections')` on the right tab (`showTab`).
- **Why.** When Falcon needs something connected, the owner gets one button instead of instructions to find a Settings tab.
- **Falcon files.** `src/app/server.js`, `ui/cards.js` (new), `ui/renderer.js`
- **From Nod.** Port the in-chat connect card from `src/web/components/presentation-apps.tsx` and the map from a short name to the right settings page from `src/shared/app-links.ts`.
- **Depends on.** One parser for window-only end marks.

**17.8 Mail, calendar and files guides as skills** · 1.25 days · high value · copy

- **What.** A skill is a short instruction file that the engine loads when a task needs it. Copy Nod's inbox, calendar (with `references/recurrence.md`) and files-and-knowledge guides into `falcon-agent/skills-common/inbox`, `calendar` and `files-guide`. Rewrite them for Gmail and Outlook in the owner's Chrome, in Falcon's voice. The guides do not need connected apps. Keep these rules:
  - A failed or partial read means "unknown", not "empty".
  - A draft is not a sent message.
  - Read the whole thread before you call a message unanswered.
  - Count a selection before a clean-up, and prefer archive to delete.
  - An unsubscribe link can be malicious.
  - An end time that equals the next start time is not a conflict.
  - Read an event back after you write it.
  - Know which occurrences a change to a recurring event touches.
  - Skip sign-in, code and reset mail without opening it. If the owner asks for a code, open that mail on the owner's screen and never read the code aloud.

  Change `install-falcon.mjs` so that it installs a skill that exists only in `skills-common`. Today it skips such a name. Replace part of the section "Calendar, mail and the day ahead" in `AGENTS.falcon.md` with a one-line pointer, and list the lines it replaces. Credit the adapted wording in `NOTICE` only, not in the `SKILL.md` bodies.
- **Why.** Owners already use Falcon for Gmail and Outlook in Chrome. These rules prevent costly mistakes: an inbox called empty after a failed read, the wrong mail deleted, or a sign-in code read aloud.
- **Falcon files.** `falcon-agent/skills-common/inbox/SKILL.md` (new), `falcon-agent/skills-common/calendar/SKILL.md` (new), `falcon-agent/skills-common/calendar/references/recurrence.md` (new), `falcon-agent/skills-common/files-guide/SKILL.md` (new), `falcon-agent/install-falcon.mjs`, `falcon-agent/AGENTS.falcon.md`, `NOTICE`, `test/pack.test.js`
- **From Nod.** Copy and rewrite `src/runtime/skills/inbox/SKILL.md`, `src/runtime/skills/calendar/SKILL.md`, `src/runtime/skills/calendar/references/recurrence.md` and `src/runtime/skills/files-and-knowledge/SKILL.md`. Take the sign-in mail rule from `src/server/integration-result.ts`.
- **Risk.** Longer guidance can slow small models, so keep each guide under about 25 lines, with a description under 160 bytes.
- **Depends on.** 0.1 (licence files and attribution rules). Nothing else, so this item can move to an earlier release if the owner wants.

**17.9 Everyday task guides: the first six** · 2 days · medium value · copy

- **What.** Add six short guides to `falcon-agent/skills-common`: shopping, travel, subscriptions-and-bills, documents-and-forms, privacy-and-accounts and research. Rewrite every line where Nod's agent completes a purchase, booking or cancellation. The new line must follow Falcon's "Always ask first" rule: say what he will do, and wait for a yes. Keep answers to two or three spoken sentences. Leave out personal-finance and business-finance, because of the risk of investment advice. Add the other guides only after a measured check on the owner's AI model. That check must show that guide choice and first-word time (the time until Falcon says his first word) stay good.
- **Why.** These guides give Falcon good judgement for common errands without new code: compare the delivered total, a pending payment is not an order, and cancellation terms do not permit a cancellation.
- **Falcon files.** `falcon-agent/skills-common/shopping/SKILL.md` (new), `falcon-agent/skills-common/travel/SKILL.md` (new), `falcon-agent/skills-common/subscriptions-and-bills/SKILL.md` (new), `falcon-agent/skills-common/documents-and-forms/SKILL.md` (new), `falcon-agent/skills-common/privacy-and-accounts/SKILL.md` (new), `falcon-agent/skills-common/research/SKILL.md` (new), `falcon-agent/install-falcon.mjs`, `NOTICE`
- **From Nod.** Copy and rewrite `src/runtime/skills/shopping/SKILL.md`, `src/runtime/skills/travel/SKILL.md`, `src/runtime/skills/subscriptions-and-bills/SKILL.md`, `src/runtime/skills/documents-and-forms/SKILL.md`, `src/runtime/skills/privacy-and-accounts/SKILL.md` and `src/runtime/skills/research/SKILL.md`.
- **Risk.** The name and description of each skill sit in every prompt, and the quality check of guide choice spends AI credit, so run it only after the owner agrees.
- **Depends on.** 17.8 (the install change for skills that exist only in `skills-common`).

**Done when.**

- Page diffs save at least 30% on Gmail and YouTube tasks, or they stay in log-only mode.
- Falcon measures committing clicks for two weeks.
- `ask_user`, or a window-only mark, shows answer choices.
- The mail, calendar and six errand guides are installed as skills, and drills that the maker starts pass on the local fake sites.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 16](stage-16.md) · [The plan](README.md) · [Stage 18](stage-18.md)
