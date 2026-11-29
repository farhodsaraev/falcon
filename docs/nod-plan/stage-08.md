[Stage 7](stage-07.md) · [The plan](README.md) · [Stage 9](stage-09.md)

# 7.8 Stage 8: Work that survives and honest failures

**Goal.** A window reload or close no longer stops a request, and each answer goes into the correct chat. Long chats open fast, the window opens while the engine starts, and each failure names its cause with one next step.

**Why now.** This stage builds on push approvals, the outcome log and the engine time limits. It is the reliability base for Stop, steering, notifications and the keeper.

**Release.** Falcon 0.7.0. **Effort.** 20.5 days.

**8.1 Work survives a window reload or close, with per-chat history files** · 6 days · high value · port + idea only

- **What.** A run registry in `server.js` owns each engine fetch and its AbortController. The run registry is a server list of the requests in progress. The AbortController is the Node object that stops a fetch. A closed or reloaded window no longer stops the run. `POST /api/chat/stop` stops a run on purpose, `GET /api/chat/current` connects the window to the run again, and `run` frames go on `/api/events`. This item takes over the append-and-patch endpoint and the async writes from Stage 2 (items 2.5 and 2.7), so no separate pending-answers file is necessary. Chats move from `chats.json` to `~/.falcon/chats/index.json` plus one `<id>.json` file for each chat. Each file is written atomically with `fs.promises`, which means it goes to a temporary file first and then gets renamed. Only one save runs at a time. A one-time move from `chats.json` keeps `chats.json.bak`. The routes are `GET /api/chats` (index only), `GET /api/chats/<id>?before&limit` and `POST /api/chats/<id>/exchange`. The exchange route adds or replaces one exchange and keeps the `offeredFiles`/`shownMedia` checks for it. Forget also deletes the chat file. The window keeps the API of `chats.js` but sends only the changed exchange. The window still writes voice exchanges (`heard`/`said`). The server writes the final answer of typed requests itself. `chat()` broadcasts `answer` {chat, index}. When the window connects again, it reloads the open chat. Each exchange gets an `at` time, and it gets `done: true` when it ends. `busy()` keeps the server running, and `leaveNotice` is saved before exit. A one-time plain note says: "I keep working if you close my window; Quit stops me." Remove the "user pressed Stop" fast note when the window only reloaded.
- **Why.** A finished answer reaches the chat even after a reload or close, and saving stays fast however long the history gets.
- **Falcon files.** `src/app/server.js`, `src/app/launch.js`, `ui/bridge.js`, `ui/renderer.js`, `ui/chats.js`, `test/server.test.js`, `test/chats.test.js`.
- **From Nod.** `src/server/thread.ts`, `src/server/turn-cancellation.ts` and `src/server/activity.ts` give the idea only: runs live on the server, apart from the window. Port the page-by-page message reads (`before`) from `src/server/app.ts` and the one-message merge from `src/web/lib/chat-messages.ts`.
- **Risk.** This item moves the owner's data, so keep the backup, test on a copy of a real history, and keep the Workshop preview working (`PREVIEW_ALLOWED` lists `/api/chats`). The main window and the preview window must not both send Stop for the same run.

**8.2 Long chats open fast and stay light** · 1.5 days · high value · port

- **What.** `showChat` draws only the last 20 exchanges, and each one gets a `data-index`. When the reader scrolls to 160 px from the top, the window loads the previous page from `GET /api/chats/<id>?before`. A cursor guard makes sure that no page is requested twice. A plain-DOM port of Nod's `scrollPosition` and `restoreScrollPosition` keeps the reader's place. Pictures from the history get `loading=lazy`, `decoding=async`, and an aspect ratio from the width and height recorded on first load. Videos and audio get `preload=none` until they come near. One shared IntersectionObserver (a browser function that tells when an element is on screen), plus `visibilitychange`, pauses video and audio that are out of view. History blocks and chat entries get `content-visibility:auto` with `contain-intrinsic-size`, so the browser does not draw the parts that are off screen. The past-chats list shows 50 rows plus "Show older". A small time divider ("Yesterday, 14:05") appears where exchanges are more than one hour apart. It uses `chatWhen()`. `.history .shot { animation:none }` stops a reopened chat from fading in as one block. The targets are three. A 500-exchange chat opens in under 150 ms. `#history` holds no more than about 250 nodes. The Edge window stays under 150 MB after 10 long chats are opened.
- **Why.** The owner's chats grow every day, and today opening one draws everything at once and the view jumps while the media loads.
- **Falcon files.** `ui/renderer.js`, `ui/style.css`, `ui/lib/` (new).
- **From Nod.** Port the scroll keeping from `src/web/pages/chat.tsx` and the paged reads from `src/server/app.ts`. Port the lazy media handling from `src/web/components/attachment-card.tsx` and `src/web/components/attachment-video.tsx`. The time divider follows `src/web/lib/date-format.ts`.
- **Risk.** Media that arrives high up in the history must still be brought into view on purpose.
- **Depends on.** 8.1.

**8.3 Plain failure messages by cause, sorted by HTTP status, speech refusals included** · 2.25 days · high value · port

- **What.** This item extends the `src/app/failures.js` that Stage 1 starts. First, collect real engine and Node error strings from the problem journal. Then write the matchers against those strings. The matchers use Nod's order. The HTTP status (the number code that a web service sends back) comes first: 401 means the key was refused, 402 billing, 429 rate limit, 503 busy. The quota check comes second: credits gone, zero quota, or a daily quota with a retry time. Text patterns come last. The kinds are offline, engineDown, diskFull, rateLimited, quota, credit (the existing path), contextFull, cutOff and unknown (today's message). "Aborted" stays separate from failures. Falcon writes his own sentences in English and Russian, and each kind gets one action button: Try again, Add credit, Free up space or Start a fresh chat. Example sentences: "The AI key was refused. Paste it again in Settings, AI key.", "The AI company is busy right now.", "Your free daily allowance is used up. It comes back at 14:00." The voice session and transcription paths use the same messages. For speech, 402 adds "Check its credit", 403 says that the key cannot use voice, and 429 gives a short reason. Other speech errors no longer show raw service text cut to 160 characters. They go through the shared secret redactor (the code that hides keys) and show a general sentence. `server.js`, `renderer.js` and `voice.js` all use `failures.js`. Every kind goes into the journal.
- **Why.** Today every refusal that is not about credit becomes "I have lost my connection" or raw service text, and the owner cannot act on it.
- **Falcon files.** `src/app/failures.js` (new in Stage 1), `src/app/server.js`, `ui/renderer.js`, `ui/voice.js`, `test/failures.test.js` (new).
- **From Nod.** Port the `errorType` order from `src/providers/pi/traces.ts` and `modelQuotaFailure` from `src/shared/model-quota.ts`. Port the speech refusal handling from `src/providers/speech.ts` and `src/providers/model-error.ts`. The list of kinds follows `src/server/thread.ts` and `src/runtime/index.ts`. Nod's wording is not used in the product.
- **Risk.** Engine error text changes between engine versions and can differ from Nod's provider text, so "unknown" stays the default.
- **Depends on.** `failures.js` from Stage 1, the problem journal and failure log on the owner's PC, and one shared secret redactor.

**8.4 Try again, use my other AI, and a mark on interrupted answers** · 1.5 days · high value · port + idea only

- **What.** After a failed plain-text exchange, a notice row above the input box shows one button. The error event carries {kind, retry: stepsTaken===0, alternative}. Falcon never retries after a step ran. [Try again] appears only when no step ran. It resends the same text with the same client message id, a unique tag on each sent message that the steering item also uses. The server replays a finished answer for a repeated id. For a request that is still running, it says "Still working on that". Try again is never offered for messages with attachments or card answers, and it never runs automatically. For a refused key, no credit or an unavailable model, `codingKeys()` can show a key for another provider. In that case a "Use <provider> instead" button calls `POST /api/model/switch` (new route). That route runs `models set` with the provider's tested model, refreshes the AI name chip and resends. The button names the account that will pay. `showChat` marks a last exchange without `done: true` as "This answer was interrupted." with [Ask again], and this button also obeys the rule that no step ran. A new token-checked `POST /api/link/open` opens a link in the default browser. It accepts only http and https links, and it refuses a link with a user name, a password or control characters. The window's own buttons send fixed addresses, such as the openrouter.ai credits page. [Add credit] uses this route, and the copy-and-links item uses it later.
- **Why.** The owner gets one clear next step instead of a red sentence with a bare web address, and a retry never repeats an action that already happened.
- **Falcon files.** `ui/renderer.js`, `ui/bridge.js`, `src/app/server.js`, `test/server.test.js`.
- **From Nod.** Port the safe-link check (`safeMessageLink`) from `src/web/lib/message-links.ts`. Port the retry and interrupted-answer pattern from `src/web/pages/chat.tsx` and the one-button notice from `src/web/components/ui.tsx`. The provider switch is an idea only, from `src/server/composition.ts`.
- **Risk.** The switch spends money on another account, so the label must name that account.
- **Depends on.** 8.1, 8.3.

**8.5 Wake the engine, retry once, show the reason, and open straight into the main screen** · 3.5 days · high value · port + idea only

- **What.** A shared `wakeEngine()` with one guard serves both `GET /api/state` and `chat()`. `GET /api/state` starts the gateway wake in the background and keeps the `waking`/`lastWake` guards. It answers at once with {configured, ready:false, waking:true} and does not wait up to 120 s for `runEngine`. The engine can be down or restarting while the request had no steps, no text and no acting step. In that case `chat()` wakes the engine and retries once after 2 s. It never retries after a tool step. `engineReady()` in `engine.js` returns {ok, reason}. The reason is refused, unauthorized, timeout, http-<n> or no-config. A boolean wrapper keeps the existing callers working. Each change of reason goes to the diagnostic log. When the window finds `falcon-was-ready` in localStorage, it shows the main screen at once with past chats. It also shows a status line with the `showWaiting()` texts, and the mic stays off. While the engine is not ready, `chat()` runs only the fast lane (quick commands that Falcon answers without the AI). For other requests it sends `not-ready`. The window then shows the request as "I'll send this when I'm awake: …" with a remove button. It sends the request when `/api/state` turns ready. The full loading screen stays for the first run and while Falcon is updating. After 20 s the waiting text adds "This can take a few minutes on a busy computer". After 5 minutes Falcon shows a recovery panel. For "unauthorized", the panel points to a token mismatch that `installFalcon` can repair. The target is the main screen with chats in under 1 s after the window opens, also just after the PC starts.
- **Why.** After the PC starts, the owner can read past chats, use quick commands and leave a request at once, instead of waiting 8 minutes or more.
- **Falcon files.** `src/app/server.js`, `src/app/engine.js`, `ui/renderer.js`, `test/server.test.js`.
- **From Nod.** Port the engine status with a reason and the recovery panel from `desktop/main/main.mjs`. The single retry when nothing ran is an idea only, from `src/server/thread.ts`. Opening the app while the back end starts is an idea only, from `src/web/components/startup.tsx` and `src/web/hooks/use-app-state.ts`.
- **Risk.** A queued request must clearly show that it waits. If the engine never starts, the failure texts must still appear, and voice must stay off until the engine is ready. The shared guard prevents double starts.

**8.6 Tell the AI how the last request ended, on every channel** · 1.5 days · high value · port

- **What.** An `agent_end` handler in the add-on calls `api.session.workflow.enqueueNextTurnInjection({sessionKey, text, idempotencyKey: runId})`. This engine function puts one note in front of the next request in the same session. The `idempotencyKey` stops the same note from being added twice. The note says that the owner withdrew the last request or that the request failed. It is in Falcon's own words: do not continue the request unless the owner asks again, and the steps it completed still happened. The note is wrapped as data, not as an instruction. The current `fastNotes` Stop note stays as a fallback.
- **Why.** After Stop or a failure, the AI does not quietly continue the old request in the window, on Telegram or in a briefing.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `src/app/server.js`.
- **From Nod.** Port the `withdrawnRequest` and `previousFailure` notes from `src/runtime/prompt.ts` and `src/server/thread.ts`, with Falcon's own wording.
- **Risk.** Event fields change between engine versions, so the handler must read them with care.

**8.7 Morning briefing failure notice, with a pause while the key is dead** · 1.25 days · medium value · idea only

- **What.** Once for each server start, in the background, Falcon reads `cron runs --id <job> --limit 1` for the morning briefing. Cron is the engine's timer for planned jobs. If the briefing failed, was skipped or ran late, Falcon leaves one plain notice, for example "the computer was asleep" or "the AI credit ran out". He remembers the last run that he saw. When the failure kind is a refused key or no credit, Falcon runs `cron disable <id>` on the briefing job from `briefingJobs()`. He remembers that he did this and tells the owner once. When the model health check or `watchCredit()` sees recovery, Falcon runs `cron enable` and tells the owner. There is only one daily job, so no growing waits are necessary. Stage 13 extends this to every routine.
- **Why.** The owner learns why the briefing did not come, gets no failed briefing every morning while the key or credit is dead, and gets the briefing back after recovery.
- **Falcon files.** `src/app/server.js`, `test/server.test.js`.
- **From Nod.** Idea only, from `src/server/thread.ts`, `src/server/models.ts` and `src/server/model-store.ts`.
- **Risk.** Falcon must never leave the briefing off after recovery, so a test must cover the enable path.
- **Depends on.** 8.3.

**8.8 One parser for window-only end marks** · 0.5 days · medium value · idea only

- **What.** An end mark is a short tag at the end of an answer that the window turns into a card. Turn `firstMark` and the hold-back of partial marks into one list of marks with one parser and tests. The list holds `[[did]]`, `[[workshop]]`, and later `[[choices]]` and `[[setup]]`. Rules for window-only marks go in `ACTIONS_NOTE`, which Falcon adds only to window requests. They never go in `AGENTS.falcon.md`, because that file also governs Telegram and briefings. Keep `ACTIONS_NOTE` short and measure its size in a test, because it costs tokens on every request.
- **Why.** New cards can be added safely, raw marks do not leak to Telegram, and the rules file stays below its size limit.
- **Falcon files.** `src/app/server.js`, `test/server.test.js`.
- **From Nod.** Idea only, from `src/runtime/tools.ts`.
- **Risk.** Each added mark costs a few tokens on every window request.

**8.9 Burst, Stop and crash test with a stand-in engine** · 2.5 days · high value · port

- **What.** Add `test/e2e.test.js` with a stand-in gateway in `test/fixtures/fake-gateway.mjs`. The stand-in is a `node:http` server for `/v1/chat/completions` with SSE (a stream of text parts). It also has a minimal WebSocket server written with `node:crypto`. That server speaks the direct-line frames that `test/directline.test.js` already models. The test starts `src/app/server.js` as a child process that points at the stand-in. It sends five chats in a burst, presses Stop on one while it streams, then kills and restarts the server. Then it checks five things. The server is no longer busy. Each chat file holds only its own answer or a plain failure. The engine never got the same request twice. The approvals are cleared, and nothing stays "Working". The test uses no AI credit.
- **Why.** The owner's answers stay correct through many requests, Stop and a crash, because this test proves it before each release.
- **Falcon files.** `test/e2e.test.js` (new), `test/fixtures/fake-gateway.mjs` (new).
- **From Nod.** Port the harness shape from `tests/e2e-harness.ts` and `tests/e2e.test.ts`.
- **Risk.** A small WebSocket server needs care. The fallback is to inject the existing fake direct line in the same process and skip the crash part.
- **Depends on.** 8.1.

**Done when.**

- Closing the window keeps the run going, and the answer is saved.
- Falcon keeps one file for each chat and saves one exchange at a time. A 500-exchange chat opens in under 150 ms.
- The main screen shows within 1 s after the window opens, also just after the PC starts.
- Messages that name the cause replace "Lost my connection", and the burst, Stop and crash test passes.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 7](stage-07.md) · [The plan](README.md) · [Stage 9](stage-09.md)
