[Stage 8](stage-08.md) · [The plan](README.md) · [Stage 10](stage-10.md)

# 7.9 Stage 9: Control while Falcon works

**Goal.** The owner sees exactly what Falcon does, stops the work from anywhere, and can type the next request or answer cards by voice. Falcon tells the owner plainly when Chrome needs their click or a task needs their own hands.

**Why now.** This stage needs the run registry from Stage 8 (item 8.1: the server's record of each running request). It also needs the gate's outcome log from Stage 3 (item 3.6).

**Release.** Falcon 0.7.1. **Effort.** 19.75 days.

**9.1 Clearer live line, with step lines that name the action and failed steps marked** · 4.25 days · medium value · port (step wording: idea only)

- **What.** The live line is the one-line status of the current work, and a step line is one entry in the list of steps. `directline.js` passes on retry, backup-model and compaction events (compaction: the engine shortens old history), such as 'The AI service is busy, trying again (1 of 3)'. `stepText()` names the action and the app from the tool arguments, such as 'Opening youtube.com', 'Reading the page' or 'Typing in Telegram'. Step lines never show typed text, hide internal lookups, strip search operators and redact queries. Tool 'end' events with `isError` and `toolCallId` (the engine's id for one tool call) become 'step-end' {ok} in `server.js`. A failed step then shows ✕ and 'Could not …' at its real end time, always an icon plus a word. Finished steps switch to past tense, at most 4 recent steps show, and the narrow window shows one step with '▾ N earlier steps'. The waiting text moves from `#reply` into the live line, and after a quiet minute it reads 'Waiting for the AI service'. A run-id fence (a check on the id of the current run) drops late events from a stopped run, except media runs. Before the first step, Falcon uses a few phrases in his own butler voice, and a hidden 'Working…' label stays stable for screen readers. The owner decides whether ' · 2 min' replaces the seconds counter. Add Russian strings and test cases.
- **Why.** The owner sees honestly what Falcon does and what failed, can stop a wrong step in time, and the answer area no longer flickers.
- **Falcon files.** `src/app/directline.js`, `src/app/server.js`, `ui/renderer.js`, `ui/style.css`, `test/directline.test.js`
- **From Nod.** Port the live-line rules (past tense, a short recent list, cleaned queries) from `src/runtime/index.ts`, `src/server/activity.ts`, `src/web/components/live-line.tsx`, `src/server/action-presentation.ts` and `src/web/components/turn-status.tsx`. The step wording is idea only, from `src/providers/agent-browser/index.ts` and `src/server/composition.ts`. Nod's idle words are never used.
- **Risk.** The shape of end events must be checked on the real engine, so start-only steps stay the fallback and unknown event shapes are ignored.

**9.2 Voice can stop work; crash recovery notice; media settle on Stop** · 1.5 days · medium value · idea only

- **What.** `ui/voice.js` passes an AbortSignal (the browser's standard stop signal for a request) to `window.falcon.chat` in `actFor` and `handle`. A whole short utterance 'stop' or 'стоп' triggers Stop. Falcon writes `~/.falcon/inflight.json` atomically (in one step, so it is never half-written) while a request runs. At the next start, Falcon says 'I was interrupted while working on “…”' with the honest outside line from the outcome log. The wording allows for the case that the engine continues the work by itself. On Stop, waiting picture and video placeholders show 'stopped', with the note that the job 'had already been sent to be made, so it may still arrive and be charged.'
- **Why.** The owner can stop Falcon by voice and learns honestly what happened after a crash or a Stop.
- **Falcon files.** `ui/voice.js`, `src/app/server.js`, `src/app/media.js`, `ui/renderer.js`
- **From Nod.** Idea only (`src/server/thread.ts`).
- **Risk.** Falcon can mishear 'stop', so only a whole short utterance counts.
- **Depends on.** 3.6 (the outcome log gives the honest outside line).

**9.3 Global Stop: tray pill, hotkey and a desktop-control switch** · 3.75 days · high value · idea only

- **What.** When an apps, screen or computer tool starts, `server.js` writes `~/.falcon/hands.json` {app, since, sessionKey} and clears it at run end. A new route `POST /api/stop` stops every running request, Telegram ones included, with `directLine.stop` for each session. `installer/tray.ps1` reads the file every 300 ms and shows a pill (a small bar): 'Falcon is using Telegram [Stop  Ctrl+Alt+Shift+Esc]'. The pill is a topmost, non-activating WinForms window: it stays on top and never takes the keyboard focus. It sits at the screen edge away from the controlled window, in Falcon's colours, not Nod's. A second `FalconHotkey` (a key combination that works in any app), with fallback combinations, also stops the work. The pill hides when the screen locks or the PC sleeps (`SessionSwitch` and `PowerModeChanged` events). After unlock, it comes back only if a control run is still active. A Settings switch 'Let Falcon use apps on this computer' writes `hands-off.json`, and `apps.ps1` and `guard.js` obey it at once.
- **Why.** The owner can stop Falcon at once from any app, even in the middle of a step, and can turn off desktop control.
- **Falcon files.** `installer/tray.ps1`, `src/app/server.js`, `falcon-agent/skills-windows/apps/apps.ps1`, `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `ui/index.html`, `ui/renderer.js`
- **From Nod.** Idea only (`desktop/main/computer-overlay.mjs`, `desktop/main/computer-helper.mjs`, `src/web/components/computer-use-settings.tsx`): an overlay that never takes focus, and a switch for computer use.
- **Risk.** A pill that takes focus, covers the target or shows over the lock screen confuses the owner, so it stays non-activating at the screen edge.
- **Depends on.** 8.1 (the run registry), 3.1 (`guard.js`).

**9.4 Hand-off card: 'Your turn in Chrome'** · 2 days · high value · idea only

- **What.** A hand-off is a step that the owner must do in Chrome with their own hands. The rules in `AGENTS.falcon.md` tell the model to end such an answer with 'HANDOFF: <what to do>', in the same style as the `MEDIA:` line. `server.js` and `renderer.js` remove that line and show a card: 'Your turn in Chrome · <host>'. The host and lock come from the last browser tool arguments, never from the model's text. The buttons are Show me (`apps.ps1 -Do focus`), I'm done and Cancel, and saying 'done' also works. I'm done sends a hidden follow-up: look again, continue, and do not repeat steps. On Telegram, `words.js` turns the line into a sentence that asks the owner to reply 'done'.
- **Why.** The owner knows clearly when a task needs their own hands, and Falcon continues after they finish.
- **Falcon files.** `falcon-agent/AGENTS.falcon.md`, `src/app/server.js`, `ui/renderer.js`, `ui/style.css`, `falcon-agent/engine-addon/words.js`
- **From Nod.** Idea only (`src/web/components/browser-handoff.tsx`, `src/runtime/tools.ts`, `docs/src/content/docs/use/browser.mdx`).
- **Risk.** Models may forget the marker, so the old prose path stays.

**9.5 Type while Falcon works: a window queue first, then steering** · 3.75 days · high value · port

- **What.** First, ship a queue in the window, which needs no engine change. While Falcon works, Enter stores the text and shows 'Next: “…” ✕' under the current answer. `sendToFalcon` sends it when the current request ends, but not after Stop or a failure. The queue is locked while voice is on, and the engine still gets one request per conversation at a time. Then add steering (the engine adds a new message to the running turn). Send the line with `chat.send` on the same `sessionKey` over the direct line, and pass `queueMode: 'steer'` explicitly. Never use `sessions.steer`, which is a deprecated alias that stops the run. The composer stays open, and a 'received' line shows under each steered message. A client message id on `/api/chat` makes the server ignore double sends.
- **Why.** The owner can say the next thing without waiting, and nothing the owner types can stop the running job.
- **Falcon files.** `ui/renderer.js`, `ui/style.css`, `ui/bridge.js`, `src/app/directline.js`, `src/app/server.js`
- **From Nod.** Port the composer behaviour while a turn runs from `src/web/pages/chat.tsx` and `src/web/components/composer.tsx`. Port the `clientMessageId` check from `src/server/thread.ts`. Use the way `steeredInstruction` in `src/runtime/prompt.ts` and `src/runtime/index.ts` frames a steered message for the model.
- **Risk.** The steered turn may lose owner permissions, so steering ships only after the spike confirms they are kept, and a queued line never goes out after Stop.
- **Depends on.** 1.14 (Fix: pressing Enter while Falcon works stops the job); 0.4 (the Stage 0 engine spike) for steering.

**9.6 Answer approval cards by voice** · 2 days · medium value · port

- **What.** A new `src/app/yesno.js` holds a strict whole-utterance yes/no matcher for English and Russian. It works only while a card is visible, on the voice transcript and on the typed box. While a card is open, Falcon suppresses a duplicate `ask_falcon` call (the voice model's tool that passes a request to Falcon) with a bare yes or no. `VOICE_INSTRUCTIONS` change to match. Any other reply gets 'Please say yes or no, or tap the button.' Critical cards are click-only.
- **Why.** The owner can answer a card without touching the screen, and an unclear answer never counts as a yes.
- **Falcon files.** `src/app/yesno.js` (new), `ui/voice.js`, `ui/renderer.js`, `src/app/server.js`, `test/yesno.test.js` (new)
- **From Nod.** Port the bare yes/no rule from `src/server/owner-instructions.ts` and the rule in `src/server/trust.ts` that only an unconditional yes counts. Port the hard cases from `evals/src/world/approval-language.ts` (a conditional yes or a reported yes is not approval) into the tests.
- **Risk.** Falcon can mishear, so only an exact match counts, and critical cards stay click-only.
- **Depends on.** 3.7 (the inline approval card).

**9.7 Card numbers and keys kept out of typed chat** · 1 day · low value · copy

- **What.** Before a typed window message goes to the engine, `detectors.js` checks it for a bank card number, an IBAN (international bank account number) or a key shape. The card number check uses the issuer prefix plus the Luhn checksum, which all real card numbers pass. On a hit, Falcon answers locally: 'I never need your card number or keys; type it yourself on the page'. For an IBAN, the answer also offers 'Send anyway'. Falcon masks such text in the saved chat history. Voice and Telegram are not covered, and the plan says so openly.
- **Why.** The owner's bank card numbers and keys do not reach the AI service or the saved chats by mistake.
- **Falcon files.** `src/app/server.js`, `falcon-agent/engine-addon/detectors.js` (starter file from 0.5), `ui/renderer.js`
- **From Nod.** Copy `cardNumber` (issuer prefix plus Luhn) and the IBAN check from `src/server/personal-data.ts`. Copy the security-code check from `src/shared/verification-code.ts` and the `personalSecret` check (cards in digit runs, keys) from `src/server/memory-tree.ts`. Remove the TypeScript types.
- **Risk.** Long order numbers can look like card numbers, but the Luhn and issuer checks keep false hits rare.
- **Depends on.** 0.5 (it creates `detectors.js`) and 3.5 (it adds the card and IBAN checks).

**9.8 A clear card when Chrome is waiting for 'Allow'** · 1 day · medium value · idea only

- **What.** `directline.js` passes on tool 'end' and error events with the `toolCallId`, the duration and a short error text (shared with 9.1). A browser call on the 'user' profile (the owner's own Chrome) can fail with the engine's attach or timeout error. Then `server.js` broadcasts 'chrome-needs-allow', and `renderer.js` shows one card: 'Chrome is asking for permission. Click Allow in Chrome's box.' The card has [Show Chrome] (`apps.ps1 -Do focus`), [Try again] and 'Not now'. [Try again] runs `POST /api/chrome/test` again and then resends the last request. 'Not now' closes the card for the current message only. The Chrome dot in the title bar follows real browser results, not only the manual test.
- **Why.** Today a Chrome that waits for Allow looks like Falcon hangs, and the way out depends on how well the AI words its advice.
- **Falcon files.** `src/app/directline.js`, `src/app/server.js`, `ui/renderer.js`, `ui/style.css`, `test/directline.test.js`
- **From Nod.** Idea only (`src/web/components/computer-notice.tsx`).
- **Risk.** Matching the engine's error text is brittle, so collect the real phrases from logs first and keep the model's spoken fallback.
- **Depends on.** 3.3 (its keep-out table must let `focus` through for view-only browsers).

**9.9 A local timing record for each browser and app step** · 0.5 days · low value · idea only

- **What.** `server.js` uses the tool end events from 9.8 and appends one JSON line per step to `~/.falcon/logs/steps.jsonl`. Each line holds the time, the tool, the action kind, the host only, the duration in ms and the outcome (done, failed, timeout, stopped). It holds no text and no full addresses. The file rotates at 1 MB (Falcon starts a new file). The Workshop and the quality checks read it to name the slowest kinds of step, and it goes into the problem report (item 4.6).
- **Why.** Browser work takes 30 to 60 seconds and nobody can see why, and this record shows where the time goes on the owner's PC at no AI cost.
- **Falcon files.** `src/app/server.js`, `src/app/directline.js`, `README.md`
- **From Nod.** Idea only (`src/providers/agent-browser/index.ts`).
- **Risk.** The record could expose private data, so it keeps hosts only and `README.md` says so.
- **Depends on.** 9.8 (the tool end events).

**Done when.**

- Step lines name the action and the app.
- A global Stop works from the tray pill and the hotkey, even in the middle of a step.
- Queued and steered messages work with `queueMode: 'steer'`.
- The hand-off card and the 'Chrome is waiting for Allow' card appear.
- A local timing record shows which steps are slow.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 8](stage-08.md) · [The plan](README.md) · [Stage 10](stage-10.md)
