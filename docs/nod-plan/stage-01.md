[Stage 0](stage-00.md) · [The plan](README.md) · [Stage 2](stage-02.md)

# 7.1 Stage 1: Urgent holes, silent spending and live bugs

**Goal.** Stop AI credit spending that the owner did not ask for. Close the cheap live holes, and fix the bugs that an owner can hit today.

**Why now.** The engine's 30-minute "Proactive check" and its dream diary spend credit and send messages without a request, and the backup model from setup can cost ten times more. Win+R gets round approvals, and keys are visible on command lines. Enter stops a job, a damaged `chats.json` locks Falcon, and self-repair can pass when the writer deletes tests.

**Release.** Falcon 0.4.2. **Effort.** 20.2 days.

**1.1 Switch off the engine's 30-minute "Proactive check" job** · 0.5 days · high value · idea only

- **What.** Engine setup makes one enabled "Proactive check" job (a scheduled engine task). It runs every 30 minutes and sends messages to the owner (engine docs, `gateway/heartbeat.md`). Falcon's only defence is the `agents.defaults.heartbeat.every=0m` step at line 289 of `falcon-agent/install-falcon.mjs`, and engine 2026.11.5 rejects that key. On install and on update, find the job in `cron list --all --json` by a strict match on several fields. Disable the job, never remove it, and save its id for a later "Notice things for me" switch.
- **Why.** It stops a silent credit drain that can cost the owner more than the dream diary.
- **Falcon files.** `falcon-agent/install-falcon.mjs`
- **From Nod.** Idea only.
- **Risk.** A loose match can disable the wrong job, so try the match first on a branch or a throwaway copy.

**1.2 Engine settings bundle, with the dream job confirmed off and one-person Telegram settings** · 2.75 days · high value · idea only

- **What.** In `falcon-agent/install-falcon.mjs`, add optional `config set` steps (engine settings stay after an engine update): `plugins.entries.memory-core.config.dreaming.enabled=false`, `tools.exec.strictInlineEval=true`, `tools.loopDetection` on, `agents.defaults.subagents.runTimeoutSeconds=300` and `agents.defaults.timeoutSeconds=1800`. Add `secrets` to `tools.deny`, because its prompt waits 15 minutes in an engine screen that Falcon never shows. Setting `logging.redactPatterns` replaces the engine's default string list. Therefore write the default list plus the Telegram bot-token and `sk-or-v1` key shapes, and never drop a default pattern. Then list the scheduled jobs, and disable "Memory Dreaming Promotion" (03:00 each night) like the Proactive check if it is still on. Put the Telegram keys (`channels.telegram.groupPolicy='disabled'`, `joinIntro=false`, `linkPreview=false`, `streaming.chunkMode='newline'`) and the media key `mediaMaxMb=20` in their own small optional batches, so one rejected key cannot slow the main batch. Keep `commands.native` on so that `/stop` works, and replace one line in `AGENTS.falcon.md`: "stop" or "стоп" on Telegram makes Falcon stop and confirm in one sentence. `tools.gatewayPolicy.automations` is not in this stage; it ships in Stage 6 with the full allow list built from add-ons.
- **Why.** The owner stops paying for unasked nightly work, and the Telegram bot behaves as a calm assistant for one person.
- **Falcon files.** `falcon-agent/install-falcon.mjs`, `falcon-agent/AGENTS.falcon.md`, `test/pack.test.js`
- **From Nod.** Idea only (`src/server/memory-learning.ts`, `src/server/trust.ts`, `src/server/ledger.ts`, `src/server/channels.ts`, `src/providers/chat-sdk/telegram.ts`).
- **Risk.** Setting names and defaults change between engine versions, so set each value explicitly and check on a branch that the pre-approved `.ps1` scripts still run without a card and the briefing job stays.

**1.3 Morning briefing: read-only tools, today only, the owner's language, cheapest tested model** · 1.25 days · high value · port

- **What.** In the `POST /api/briefing` route of `src/app/server.js`, create the job with `--tools web_fetch,web_search,memory_search,memory_get`, `--light-context` and `--model` set to the cheapest tested model. The new briefing message says: the schedule already chose the time, so do this run now; cover today only; name changes, clashes and what needs the owner's answer; write in the owner's language. Save the language of the owner's latest window or voice message in `~/.falcon/profile.json`, because scheduled jobs do not detect a language. Put a version marker in the job name or description; at server start, recreate each older briefing job, and keep the old job until the new one is added.
- **Why.** The owner gets a cheaper daily briefing in their own language, and the briefing job can only read.
- **Falcon files.** `src/app/server.js`, `falcon-agent/AGENTS.falcon.md` (replace the matching lines under "The morning briefing", do not add lines), `test/server.test.js`
- **From Nod.** Port the briefing framing from `src/server/schedules.ts` and `src/runtime/skills/schedules-and-watches/SKILL.md`, in Falcon's own words, and credit it in `NOTICE` only. The read-only tools are idea only (`src/runtime/prompt.ts`, `evals/src/scenarios/scheduled-run-ignores-injection.ts`).
- **Risk.** A wrong tool id, model id or flag makes `cron add` fail and leaves the owner with no briefing, so check them with `cron add --help` on engine 2026.11.5.

**1.4 Stop adding the ten-times-dearer backup model without telling the owner** · 0.5 days · high value · idea only

- **What.** `setup()` in `src/app/server.js` no longer runs `models fallbacks add` with the engine's previous default model. It adds a backup model (the model the engine uses when the chosen one is busy) only when a tested model of equal or lower price exists for that provider, and none exists today. On the next update (`refreshPack`), read `models fallbacks list --json`. Remove the backup that setup added when `priceFor()` shows that it costs more than the main model, and tell the owner once in a notice.
- **Why.** Falcon no longer answers with a model that costs about ten times more without the owner's agreement.
- **Falcon files.** `src/app/server.js`, `src/app/repair.js` (`priceFor()`, used as is), `test/server.test.js`
- **From Nod.** Idea only (`src/server/models.ts`, `src/providers/pi/fallback.ts`, `docs/src/content/docs/connect/models.mdx`).
- **Risk.** Without a backup, a busy provider gives a failure message more often; the engine still retries short errors, and a later Settings choice lets the owner add a backup knowingly.

**1.5 A hard spending cap on the OpenRouter key, and billed spend shown** · 0.5 days · high value · idea only

- **What.** `creditState()` in `src/app/server.js` already calls the OpenRouter `/key` and `/credits` addresses. Keep the fields that it drops today: usage, the daily, weekly and monthly usage where present, `limit` and `limit_remaining`. Show one line in the AI key tab, for example "OpenRouter has billed $3.20 this month. $4.20 left on your account." Add one guided step, "Set a monthly limit on this key at OpenRouter", which opens the OpenRouter keys page with a short plain explanation and uses no AI.
- **Why.** A key limit at OpenRouter is the only true hard cap, and it also covers Telegram and briefings while Falcon's window is closed.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `test/credit.test.js`
- **From Nod.** Idea only (`docs/src/content/docs/use/spending.md`).
- **Risk.** The `/key` fields are not confirmed, so check them with one test call first; for a direct OpenAI key, Falcon says "set a limit in your OpenAI account" with no figures.

**1.6 Cost cap for one repair, checked between steps** · 0.75 days · medium value · port

- **What.** In `src/app/repair.js`, before each step (writer, reviewer, correction), add `status.cost` to a careful estimate of the next step. As in Nod's estimate, count the prompt as 2 tokens per byte at the higher of twice the input price and the cache prices, add the maximum output times the output price, and multiply by 1.1, with prices from `priceFor()` and sums in whole micro-dollars (millionths of a dollar). If the total would pass the cap (default $2, decision 3 of the self-repair plan), stop with "This repair has used about $1.80 of its $2 limit, so I stopped before the next step." Change `costOf()` so that it returns `null` for an unknown price (today it returns 0); the cap then uses the upper bound of the estimate, and the Workshop shows "price unknown". Tag repair costs `repair`, so that the later engine spending record skips them.
- **Why.** The $2 limit for each repair becomes real, and an unknown price no longer hides the owner's spending.
- **Falcon files.** `src/app/repair.js`, `src/app/workshop.js`, `test/repair.test.js`
- **From Nod.** Port the request estimate and the whole micro-dollar sums from `evals/src/spend.ts`, and the limit check before each step from `src/server/ledger.ts`.
- **Risk.** Codex reports its use only at the end of a turn, so one step can go over the cap, and a running Codex step cannot be stopped on cost; the message says "about".

**1.7 Idle and background spend check** · 1 day · high value · idea only

- **What.** Add `scripts/idle-spend.mjs` (new). It sends nothing: it reads the engine's `cron list --all --json` and the engine's session and usage records for the last 24 hours. It lists each model call that the owner did not start (proactive check, dream diary, memory flush, the engine's skill writer, briefing), each with an estimated cost from `costOf()`. In `test/pack.test.js`, assert with the stand-in `runEngine` that after `install-falcon` the only enabled scheduled job is Falcon's briefing. Run the script after this stage's settings changes and after each engine update, to prove that the Proactive check and the dream job are really off.
- **Why.** It proves that the silent credit drains are off, instead of trusting a settings step that the engine can reject.
- **Falcon files.** `scripts/idle-spend.mjs` (new), `test/pack.test.js`, `falcon-agent/install-falcon.mjs`
- **From Nod.** Idea only (`docs/src/content/docs/contribute/evals.mdx`).
- **Risk.** The usage-record format can be different for each provider, so label the totals as estimates.
- **Depends on.** 1.1, 1.2.

**1.8 apps.ps1 hardening: shortcuts, password boxes, the Run box and the right window** · 2.05 days · high value · port

- **What.** Port the `systemShortcut()` check to a PowerShell function that runs before `-Do keys`. Remove `win` from `$mods`, and replace the `alt+f4` example with `-Do close`. Refuse `type` and `keys` when the foreground window is the Run box (class `#32770`, owned by `explorer.exe`). Load UI Automation (the Windows interface that reads controls) only in the `type` and `keys` actions of `apps.ps1` and in `screenshot.ps1`, and refuse when the focused field is a password box: "That is a password box. Please type it yourself." `screenshot.ps1` reports `passwordFocused:true`, and each UI Automation dump shows `[password, hidden]`. With `-Name`, after `Bring-Front` and the 300 ms wait, compare the foreground window (`GetForegroundWindow()`) with the target. Before a refusal, also compare the root owner (`GA_ROOTOWNER`) and the process id, so dialogs owned by the target app still work. If they still differ, reply "I could not bring <app> to the front, so I typed nothing." Without `-Name`, refuse when the foreground window is Falcon's own window or an app on the blocked list.
- **Why.** System shortcuts such as Win+R can no longer get round approvals, and Falcon never types into a password box or into the wrong window.
- **Falcon files.** `falcon-agent/skills-windows/apps/apps.ps1`, `falcon-agent/skills-windows/screen/screenshot.ps1`, `test/apps-policy.test.js` (new)
- **From Nod.** Port `systemShortcut()` from `src/server/computer-use.ts` and its test vectors from `tests/sandbox.test.ts`. The foreground-window check is idea only (`desktop/main/computer-helper.mjs`).
- **Risk.** Loading UI Automation adds 0.2 to 0.4 seconds, so load it only in the three actions; the password check is best effort.

**1.9 Turn off page scripts in the owner's Chrome, and search a page instead of reading it all** · 0.5 days · high value · idea only

- **What.** In `falcon-agent/install-falcon.mjs`, set `browser.evaluateEnabled=false`. The setting applies without a restart of the gateway (the engine's local server). It turns off `act:evaluate` and `wait --fn`, so a page with hidden instructions (prompt injection) cannot make the AI run JavaScript inside Gmail or a bank page. In `falcon-agent/AGENTS.falcon.md`, replace lines 75 and 99 ("ask the page a question") instead of adding lines: for one fact, use a snapshot (the engine's text copy of a page) with `query` and `maxChars`, for example `maxChars` 4000. Before release, check the engine session logs on a branch, to confirm that no fast path or learned method uses `evaluate`.
- **Why.** It closes a real hole in the owner's own signed-in browser, and smaller page reads make browser answers faster and cheaper.
- **Falcon files.** `falcon-agent/install-falcon.mjs`, `falcon-agent/AGENTS.falcon.md`, `test/pack.test.js`
- **From Nod.** Idea only (`src/runtime/tools.ts`, `src/shared/browser-errors.ts`, `src/providers/agent-browser/index.ts`).
- **Risk.** A learned method that needs `evaluate` stops working; if the log check finds one, the gate in `falcon-agent/engine-addon/guard.js` (starter file from 0.5) allows `evaluate` only on the `openclaw` profile.

**1.10 Telegram token checked with Telegram first, and keys off command lines** · 1.25 days · high value · port

- **What.** Two calls still put a secret on a command line, where other programs can see it: the onboarding `keyFlag` (`src/app/server.js`, line 699) and the Telegram `--token` (line 1738). Onboard with `--auth-choice skip`, then give the key to `models auth paste-api-key` on stdin (the program's input), as the other model-key paths already do. Write the bot token to a file in the engine folder, and set `channels.telegram.tokenFile` in place of `--token`. In `POST /api/telegram/connect`, take exactly one bot token from the pasted text (for example the whole BotFather reply), then call Telegram's `getMe` and `getWebhookInfo` with a 15-second limit before `channels add`. Require `is_bot` and an id equal to the number before the colon, and refuse when a webhook (a message address of another service) is already set. Give plain, masked messages for a wrong bot token, no network and a busy webhook, and save `first_name` and `username` to `~/.falcon/telegram.json`. A test asserts that no `runEngine` argument list contains a key or a bot token.
- **Why.** A wrong bot token gets a clear answer in about a second instead of several minutes, and no key is visible on a command line.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `test/server.test.js`, `NOTICE`
- **From Nod.** Port the bot-token pattern from `src/providers/chat-sdk/settings.ts`, with a `NOTICE` line and the standard "Adapted from Nod <path> (Apache-2.0); changed: <what>" header. The `getMe` check is idea only (`src/web/components/telegram-setup.tsx`, `src/providers/model-error.ts`).
- **Risk.** Some onboarding sign-in choices may insist on the key flag, so try every provider on a branch.

**1.11 Telegram owner made explicit, pairing kept** · 0.5 days · high value · idea only

- **What.** Keep `channels.telegram.dmPolicy` at `pairing`, because Falcon's linking needs it (`falcon-agent/engine-addon/pairing.js` and the pairing approve route). Set `commands.ownerAllowFrom=['telegram:<chat>']` and `channels.telegram.allowFrom` only when `telegram.json` has a chat id: on update and in `saveTelegramChat()` in `src/app/server.js`. Never set them at install, and remove them on disconnect. When the later Start-button linking lands, approve with `bootstrapCommandOwner:true`, so the engine records the owner in the same call.
- **Why.** The engine then knows reliably which Telegram messages come from the owner, which the gate needs, and strangers stay out.
- **Falcon files.** `falcon-agent/install-falcon.mjs`, `src/app/server.js`
- **From Nod.** Idea only (`src/server/owner-started.ts`).
- **Risk.** Existing installs need the chat id, so the update reads it from `telegram.json`.

**1.12 Self-repair cannot switch on a change that contains a key** · 0.5 days · high value · port

- **What.** In `src/app/repair.js`, after `diffOf()`, scan only the added (`+`) lines with `secretTextSpans` and the known-secrets matcher. On a match, call `finish('ready', {error})` with the message "This change contains something that looks like a key or password, so it cannot be switched on." Then `ui/workshop.js` disables Approve. Mask the diff (the list of changed lines) before it goes into `REVIEW_PROMPT` and `status.diff`. Allow pattern-only matches under `test/fixtures`, but always block the owner's real key values.
- **Why.** A repair can never put the owner's key or password into Falcon's code.
- **Falcon files.** `src/app/repair.js`, `ui/workshop.js`, `test/repair.test.js`
- **From Nod.** Port the span scan from `src/server/feedback-redaction.ts`, with `secretTextSpans` from `src/server/redaction.ts`.
- **Risk.** Fake keys in test fixtures cause false alarms; the `test/fixtures` exception handles them.
- **Depends on.** 1.19.

**1.13 Self-repair test integrity: no dropped, skipped or empty tests** · 2 days · high value · idea only

- **What.** In `testWorkshop()` in `src/app/workshop.js`, read `skipped` and `todo` from the `node --test` summary. Then let `src/app/repair.js`, which keeps `status.base`, compare the changed copy with that base commit. Refuse when a test file is deleted, a `test()` call disappears, a `skip` or `todo` is added, or the pass count drops, unless the request asked for it. Run each new or changed test file once against the base code, and require it to fail there, so a test that always passes cannot get through. Only the changed files run again, which takes about 1 to 3 minutes. `REVIEW_PROMPT` then states exactly what was checked, and `WRITER_PROMPT` adds three rules: the test fails without the change, uses made-up data, and never removes or skips existing tests.
- **Why.** Self-repair is released (0.4.0), and today a writer that deletes or skips the tests it broke still gets a green light that the owner trusts.
- **Falcon files.** `src/app/workshop.js`, `src/app/repair.js`, `test/workshop.test.js`, `docs/testing.md` (new, the same rules in plain words)
- **From Nod.** Idea only (`docs/src/content/docs/contribute/checks-and-tests.md`, `scripts/test-integration.mjs`).
- **Risk.** The run against the base code needs the base files, so do it in a second temporary copy and never disturb the candidate.

**1.14 Fix: pressing Enter while Falcon works stops the job** · 0.25 days · high value · idea only

- **What.** In `ui/renderer.js`, Enter in the `#ask` form submits the form through its default button, `#ask-send`. The click handler of that button turns each click while Falcon is busy into `stopChat()`. Thus a typed follow-up and Enter cancel the owner's request. Change the form so that Enter while Falcon is busy does not call `stopChat()`.
- **Why.** A follow-up that the owner types no longer cancels the request in progress.
- **Falcon files.** `ui/renderer.js`
- **From Nod.** Idea only.

**1.15 A chat history that fails to load must not lock Falcon** · 0.5 days · high value · idea only

- **What.** In `ui/renderer.js`, if `chats.load()` fails, `chatsReady` stays false for ever. `sendToFalcon` and the microphone then stop at once, so a damaged `~/.falcon/chats.json` leaves an assistant that does nothing. On a failed load, move the unreadable file aside before anything new is written. Then start a fresh chat in memory, and tell the owner in one plain sentence.
- **Why.** A damaged history file no longer leaves the owner with a Falcon that does not answer.
- **Falcon files.** `ui/renderer.js`, `src/app/server.js` (`GET /api/chats`)
- **From Nod.** Idea only.

**1.16 Window-only markers never reach Telegram** · 0.25 days · medium value · idea only

- **What.** Window-only markers are lines such as `[[workshop]]` that only Falcon's window acts on. In `falcon-agent/engine-addon/words.js`, remove each line that starts with `[[workshop]]` or `[[did]]` (and later `[[connect:...]]`) from outgoing messages, and put "To finish this, open my window on the computer." in its place. `falconWords()` returns early today unless the engine's name is in the text, so the marker check must run before that return. Strip markers only at the start of a line, so ordinary text with brackets stays.
- **Why.** An owner who asks on Telegram for a change to Falcon gets a plain next step instead of a raw `[[workshop]]` line.
- **Falcon files.** `falcon-agent/engine-addon/words.js`, `test/words.test.js`
- **From Nod.** Idea only (`src/server/discovered-connections.ts`, `docs/src/content/docs/connect/apps.mdx`).

**1.17 Plain fixed-text notice on Telegram when the AI balance is empty or the key hit its limit** · 0.75 days · high value · idea only

- **What.** In `falcon-agent/engine-addon/words.js` (or a channel helper next to it), find the engine's billing, 402 and "insufficient credits" error text in outgoing Telegram text. Replace it with one fixed sentence in English or Russian that matches the window: "My AI account at OpenRouter has run out of credit, sir. Top it up at openrouter.ai/settings/credits." The add-on cannot call `creditState()`. So the server writes the last known state (`ok`, `empty` or `key-limit`) to `~/.falcon/credit.json` (new). The add-on reads it to choose the empty-balance or key-limit sentence. The notice uses no model call. First check on a branch that engine credit errors reach the `message_sending` hook at all.
- **Why.** On the phone, the owner gets one plain sentence that says what to do, instead of a raw error or no answer.
- **Falcon files.** `falcon-agent/engine-addon/words.js`, `falcon-agent/engine-addon/index.js`, `src/app/server.js`, `test/words.test.js` (with real engine error strings from logs)
- **From Nod.** Idea only (`src/server/channels.ts`, `src/providers/speech.ts`).
- **Risk.** Engine error wording changes between versions, and the error can go round the hooks as the pairing reply does, so match loosely and keep the engine text when nothing matches.

**1.18 AI failures named by the engine's own error type, not "I have lost my connection"** · 1 day · high value · port

- **What.** In `chat()` in `src/app/server.js`, keep the engine's whole error object (`type`, `code`, `message`) from the answer stream, and read the body of a failed response instead of throwing "engine answered N". Map the engine's types to kinds: `key_rejected` (`authentication_error` or `permission_error`, 401 or 403), `signin_expired` (`session_expired` while `chatgpt.json` exists), `out_of_credit` (`insufficient_quota`, today's OpenRouter credit flow), `rate_limited`, `too_long` (`context_overflow`), `model_unavailable` (`model_not_found`) and `provider_down` (`api_error`). Each kind gets one plain sentence in English and Russian, with a masked one-line "Details" line below it. This is the first part of "Plain failure messages by cause": it starts `src/app/failures.js`, which Stage 8 extends, and its messages never name the engine.
- **Why.** The owner sees the real cause, such as a dead key or an expired ChatGPT sign-in, and does not try again and again.
- **Falcon files.** `src/app/server.js`, `src/app/failures.js` (new), `ui/renderer.js`, `ui/bridge.js`, `test/failures.test.js` (new), `test/fixtures/engine-errors/` (new)
- **From Nod.** Port a small part of `modelFailureReason()` from `src/shared/model-quota.ts`, to take the provider's own sentence for the "Details" line. The kinds are idea only (`src/providers/model-error.ts`).
- **Risk.** The engine can reword provider errors between versions, so build the test fixtures (saved sample errors) from the pinned engine, and keep the old sentence for an unknown kind.
- **Depends on.** 1.19.

**1.19 One shared secret redactor, covering saved chats, Telegram, encoded forms and reports** · 3.4 days · high value · copy

- **What.** Copy the Nod redactor (code that masks secrets) into `src/app/redact.js` (new): remove the types, add the Telegram bot-token and `sk-or-v1` shapes, drop `privateRoute`, keep the 4,096-span and 8,192-match limits of `redaction-spans.ts`, and fall back to `[hidden]` on any error. `src/app/server.js` keeps one `knownSecrets` list (voice key, `.env` keys, gateway token, Telegram bot token, keys from setup and `/api/key`). The redactor also matches the JSON, URL and form encodings of each known secret, but skips known secrets shorter than about 8 characters. One set of rules, built once, masks the Windows home folder (as `~`) in all its written forms, e-mail addresses, paths, IP addresses and host names, but keeps error codes and the HTTP status. It masks card numbers only when they pass the Luhn check (a check-digit test). `errorDetails()` follows up to 3 `.cause` links, and a `report` mode also removes long free text and marks the output "best effort". Sign-in lines also hide `code=`, `code_verifier` and `state` values, and card text shows hidden format characters (`\p{Cf}`). Use the redactor in progress and failure lines, approval summaries, step text, broadcasts, server errors, the failure "Details" line, the setup "Copy details" text, Workshop and repair logs, and outgoing Telegram text in `words.js`. Run it over the history in `POST /api/chats` before `chats.json` is written. Live tool results stay untouched, and the window shows "Some details are hidden" when the saved history lost something.
- **Why.** No key, sign-in code, home-folder name or card number goes into a saved chat, a Telegram message or a problem report.
- **Falcon files.** `src/app/redact.js` (new), `src/app/server.js`, `src/app/directline.js`, `src/app/repair.js` (`createCommandRedactor` in place of `split(key).join('***')`), `falcon-agent/engine-addon/words.js`, `test/redact.test.js` (new), `test/words.test.js`
- **From Nod.** Copy `src/server/redaction.ts`, `src/server/redaction-spans.ts` and `src/shared/environment-secrets.mjs`, and the error-cause walk from `desktop/main/lifecycle.mjs` and `desktop/main/main.mjs`. Port `credentialVariants()` from `src/server/discovered-connections.ts` and `redactBrowserUrl()` from `src/providers/agent-browser/index.ts`, so step lines and the hand-off card never show token, signature, session or code parts of an address.
- **Risk.** The redactor can mask a harmless long id, so keep Nod's tuned patterns, test with real Telegram and OpenRouter key shapes, and state "best effort" in reports.

**Done when.**

- The idle-spend check shows no model call that the owner did not start.
- `apps.ps1` refuses system shortcuts, password boxes, the Run box and the wrong window.
- Page scripts are off in the owner's Chrome, and no key appears on a command line.
- One `redact.js` masks every text that Falcon shows, saves or sends to Telegram.
- Each failure names its cause.
- Self-repair refuses dropped or skipped tests and any change that contains a key.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 0](stage-00.md) · [The plan](README.md) · [Stage 2](stage-02.md)
