[Stage 6](stage-06.md) · [The plan](README.md) · [Stage 8](stage-08.md)

# 7.7 Stage 7: First run and AI connection

**Goal.** A new owner finishes setup alone and about 6 minutes faster. The engine installs while the owner reads and signs in, OpenRouter sign-in needs no copied key, and the window shows the AI's health.

**Why now.** This is the largest speed gain that a new owner feels. It also removes the hardest step: creating and pasting a key. It comes after the safety layer because owners who use Falcon today are already set up.

**Release.** Falcon 0.6.1. **Effort.** 16 days.

**7.1 Install the engine while the owner reads, signs in and fills in the Introduction** · 2 days · high value · port

- **What.** Add a memoised `prepareEngine({retry})` to `server.js`: one shared run of `prepareEngineHome()` and `installEngine()` at the pinned version, which later callers wait for. A new `POST /api/setup/prepare` starts it when `#screen-setup` opens with no engine, and `setup()` awaits the same run. A `preparing` flag in `busy()` holds updates and repairs, but `GET /api/state` still answers and ChatGPT sign-in waits instead of refusing. The Introduction opens after the key or sign-in, with a "Still getting ready" strip, a stall hint after 45-60 s and Try again. After onboarding makes the workspace, `setup()` writes the `USER.md` profile block from `profile.json`, with no race against `installFalcon`. The welcome text says that Falcon gets ready in the background.
- **Why.** It removes about 6 minutes of dead waiting from the first run, and it costs no AI credit.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `ui/style.css`, `test/server.test.js`
- **From Nod.** Port the memoised lifecycle promise, with its cached failure and retry, from `desktop/main/lifecycle.mjs` and `desktop/main/main.mjs`. The progress strip is idea only, from `desktop/ui/setup.tsx`, `src/shared/desktop-startup.ts`, `src/web/pages/onboarding/index.tsx` and `src/web/components/setup-progress.tsx`.
- **Risk.** The download starts before the consent box is ticked, unless the owner decides that it must wait for the tick (section 12, question 34).
- **Depends on.** 4.3 (setup that survives closing the window), 2.15 (replace the engine's placeholder `USER.md`).

**7.2 Setup screen with three plain choices, a short welcome and 'which plan works' help** · 1.75 days · high value · idea only

- **What.** `#screen-setup` opens with three or four one-line points about what Falcon does, on the same screen and with reduced motion honoured. Three large buttons follow, led by sign-in. They read "Use my ChatGPT Plus or Pro plan", "Sign in with OpenRouter, pay as you go" and "I already have a key". The ChatGPT button shows on Windows only and says that the voice will be the window's own. The key choice shows today's key field and `keyHelper`, with short "Get a key" rows for OpenAI, OpenRouter and Anthropic instead of the long hint. Each row opens its link and three short steps, and the existing key detection stays. A "Which do I have?" note says that a Claude Pro or Gemini app plan cannot be used. After connecting, a ticked "Connected, using <model> (recommended)" line shows, with a "Use something else" link. One sentence under Start says what stays on this computer and what goes to the chosen AI company, web pages and Telegram.
- **Why.** Plain choices led by sign-in replace a bare "Paste your AI key" field, so the owner can finish setup alone.
- **Falcon files.** `ui/index.html`, `ui/renderer.js`, `ui/style.css`
- **From Nod.** Idea only. Reference: `src/web/pages/onboarding/steps/brain.tsx`, `src/web/pages/onboarding/steps/welcome.tsx`, `src/web/components/models.tsx`, `src/shared/models.ts`.
- **Risk.** More rows can slow a newcomer, so the words must stay plain and a non-technical person must test the screen.
- **Depends on.** 7.3.

**7.3 Sign in with OpenRouter in the browser (no key to copy)** · 2.25 days · high value · port

- **What.** Add `src/app/openrouter-signin.js`, about 120 lines that port Nod's authorize and exchange code with `node:crypto` and no npm package. It makes a `state` value and a PKCE verifier (a one-time secret that proves one program started and finished the sign-in). It opens `https://openrouter.ai/auth` with `code_challenge_method=S256`, `key_label=Falcon` and a callback to `http://localhost:<port>/api/openrouter/callback` on the current port. The callback route sits after the `Host` check and before the `x-falcon-token` check, and the one pending attempt, its `state` and PKCE protect it. The server posts `{code, code_verifier}` to `/api/v1/auth/keys` and keeps the returned key, which never goes to the window. Attempts expire after 10 minutes, a new attempt cancels the old one, and the window polls every 2 s and cancels when it closes. The key then follows the existing `setup()` or `POST /api/key` path (`writeEnvKey`, `setupSearch`, `creditState()`). A new account with no credit goes straight to the add-credit step, and `watchCredit` continues by itself. A small result page in Falcon's style removes the code from the address history and closes the tab, with a nonce CSP, no-store and no-referrer. Before the build, do one real sign-in on a test account. If OpenRouter does not echo `state`, the one pending attempt and PKCE alone protect the callback.
- **Why.** It removes the hardest step for a non-technical owner: creating, copying and pasting a key.
- **Falcon files.** `src/app/openrouter-signin.js` (new), `src/app/server.js`, `ui/renderer.js`, `NOTICE`, `test/openrouter-signin.test.js` (new)
- **From Nod.** Port the OpenRouter authorize and exchange code from `src/providers/pi/models.ts`, and `signInPage()` from `src/shared/sign-in-page.ts` without Nod's mark or name. Reference: `src/server/models.ts`, `src/web/hooks/use-models.ts`. Credit Nod in `NOTICE`.
- **Risk.** Only a real test sign-in shows whether OpenRouter echoes `state` and accepts a plain-http localhost callback on a non-standard port.
- **Depends on.** 0.1 (licence files and attribution rules), 4.8 (key paste fixes).

**7.4 The AI's health on the title-bar chip, from the engine's own checks, pushed to the window** · 2 days · high value · idea only

- **What.** Add `modelHealth()` to `server.js`. It runs `openclaw models status --check --json`, which is offline and free, after `engineReady` and after each key, model, sign-in or key removal change. Exit code 1 means missing, expired or unavailable, and exit code 2 means expiring. For OpenRouter it adds the free `/key` and `/credits` calls. A live probe (`--probe --probe-provider X`) runs only for a provider that just changed, and only after a measurement shows that it costs nothing. If it costs anything, do not use it until the maker decides. The result `{state, reason, keyHash}` stays in memory and goes to the window as `broadcast('model', {label, state, reason})` on `/api/events`. `renderer.js` colours the `#mind` chip and adds a text label and a tooltip. It shows a one-line "Fix" banner and updates the Which-AI panel and the keys list from the event. The window checks again once when it gets the focus back, and it stops polling `GET /api/model`. If the engine is set up but has no usable AI, for example after a ChatGPT sign-out, the window goes to the setup choices.
- **Why.** Problems show before the owner types, and the engine's check also covers ChatGPT sign-ins, which Falcon cannot check himself.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `ui/style.css`, `test/server.test.js`
- **From Nod.** Idea only. Reference: `src/server/models.ts`, `src/server/composition.ts`, `src/web/pages/chat.tsx`, `src/web/pages/onboarding/index.tsx`, `src/web/components/setup-link.tsx`.
- **Risk.** Each engine command takes 6-9 s on a real PC, so the check runs after the window is ready and never holds a chat.
- **Depends on.** 1.18 (AI failures named by the engine's own error type).

**7.5 Recover by itself when a chosen model is withdrawn** · 0.5 days · medium value · idea only

- **What.** When the engine reports `model_not_found` (which it maps to `invalid_request_error`), or the health check sees it, Falcon changes the model with `models set`. The new model is the next tested model of the same provider that the key's model list still offers. That list comes from the same listing that `/api/key/inspect` uses. Falcon tells the owner once, in plain words, and records the event so that the next release can refresh `PROVIDERS`.
- **Why.** Falcon's models are hard-coded, so today a retired model gives the owner failures until someone changes the code.
- **Falcon files.** `src/app/server.js`, `test/server.test.js`
- **From Nod.** Idea only. Reference: `src/server/models.ts`.
- **Risk.** Falcon must never switch by himself to an untested or dearer model, and he tells the owner when no tested model is left.
- **Depends on.** 1.18 (AI failures named by the engine's own error type), 7.4.

**7.6 ChatGPT sign-in: Cancel, a clearer wait, and 'Signed in as'** · 0.75 days · medium value · idea only

- **What.** `runEngineInWindow` accepts an `AbortSignal`, or returns its child process. A new `POST /api/chatgpt/cancel` then ends the whole process tree (the sign-in console and each program it started) with `taskkill /T /F /PID`. The tree kill is necessary because the console is a grandchild of cmd's `start /wait`. The existing `finally` block then restarts the gateway, the engine's background service. The window shows "Finish signing in in your browser, then come back here" with Cancel, instead of a silent wait of up to 15 minutes. After sign-in, Falcon reads `models auth list --json` and shows "Signed in as <email>" if the engine gives one. On failure, the window gives one plain hint about plans (Plus or Pro is necessary) and work-managed accounts. Falcon does not try to read the console's output.
- **Why.** During sign-in the engine is stopped, so Telegram is down too, and today the owner can only wait up to 15 minutes.
- **Falcon files.** `src/app/engine.js`, `src/app/server.js`, `ui/renderer.js`, `ui/index.html`
- **From Nod.** Idea only. Reference: `src/web/pages/onboarding/steps/brain.tsx`, `src/providers/pi/models.ts`, `docs/src/content/docs/connect/models.mdx`.
- **Risk.** A cancelled sign-in may leave a half-saved profile, so check this on the pinned engine.

**7.7 List the keys Falcon holds, with Remove** · 1.75 days · medium value · idea only

- **What.** A new `GET /api/keys` returns `[{provider, ending, uses, state}]`, with the last 4 characters only and uses such as thinking, voice, search or coding. It reads `models auth list --json`, `api.voiceKey.get()`, `readEnvKey()` for `OPENROUTER_API_KEY` and `GEMINI_API_KEY`, and the health state. It never sends a full key to the window. A new `POST /api/keys/remove` runs after a confirmation in the window. It stops the gateway, runs `models auth logout <id>`, removes the line from the engine's private settings file or clears `voiceKey`, and restarts the gateway. A remove variant of `writeEnvKey` does the file change. If the everyday model's provider has no key left, Falcon sets a tested model of a remaining provider and says so. The list sits at the top of the AI key panel in Settings. In the same panel, screen-reader links tie each message to its field (`aria-describedby`, `aria-invalid`). The panel warns about a typed but unsaved key, saves on Enter, and moves the focus correctly when it opens and closes.
- **Why.** The owner can see and remove the keys that Falcon keeps, which builds trust and helps when the owner changes accounts.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `test/server.test.js`
- **From Nod.** Idea only. Reference: `src/web/components/models.tsx`, `src/server/models.ts`.
- **Risk.** Each key change stops the engine for a few seconds, and the JSON shape of `models auth list` needs a check on the pinned engine.
- **Depends on.** 7.4.

**7.8 'Which AI does what' as plain sentences, with the backup and thinking choices** · 1.5 days · medium value · idea only

- **What.** Redraw the Settings panel as Falcon's own sentences, such as "When you talk to me, I use [GPT-6.1 Terra]." Other sentences name the backup ("If it is busy, I try [nothing else]."), the morning briefing, repairs through Codex and the live voice. Each bracket opens today's small model list below it, with the price note and "Applies from your next message". The backup sentence uses `models fallbacks list/add/remove` and offers no backup or a tested model, with its price shown. An optional sentence, "I think: quickly (cheaper) / carefully (slower, costs more)", sets `agents.defaults.thinkingDefault` to `low` or `medium`. This choice ships only after a quality run whose cost the maker has approved. Then `install-falcon.mjs` keeps the owner's choice and does not reset it to `low`. Extend `/api/ai-jobs` with the backup, briefing and thinking fields.
- **Why.** One plain place shows which AI does each job and what can cost more, in line with Falcon's "ask before spending" rule.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `falcon-agent/install-falcon.mjs`
- **From Nod.** Idea only. Reference: `src/web/components/model-choices.tsx`, `src/web/components/models.tsx`, `src/shared/model-defaults.ts`.
- **Risk.** "Carefully" is slower and costs more, so it must not ship before the approved quality run.
- **Depends on.** 1.4 (stop adding the ten-times-dearer backup model without telling the owner).

**7.9 Introduction asks 'What shall I take off your plate first?' with one-tap chips** · 1.25 days · medium value · port

- **What.** Add an optional multi-select chip group (`aria-pressed`, so screen readers tell which chips are on) to `#screen-intro`, with Falcon's own labels. The chips are: email; documents and presentations; finding files; research on the web; reminders and routines; errands in the browser; Telegram on my phone. A "Something else" chip takes up to 200 characters. `POST /api/profile` stores `jobs: [ids]`, and the `USER.md` block and the `userFacts` in `install-falcon.mjs` get a "wants help first with" line. The server drops free text that looks like a payment card number, a key or a token, with the shared `detectors.js` (new, item 0.5). It finds payment card numbers with the Luhn check, the standard check-digit test. The window then says "I left out something that looked like a password or card number." The chips add no typing dots, and Skip still works.
- **Why.** One tap tells Falcon what matters to the owner, and it feeds Falcon's notes and the starter suggestions without typing.
- **Falcon files.** `ui/index.html`, `ui/renderer.js`, `ui/style.css`, `src/app/server.js`, `falcon-agent/install-falcon.mjs`, `test/server.test.js`
- **From Nod.** Port only the CSS `grid-template-rows` reveal and the focus move to the next field, from `src/web/pages/onboarding/motion.tsx`. The job list and the profile are idea only, from `src/shared/onboarding.ts`, `src/web/pages/onboarding/steps/about.tsx`, `src/server/onboarding-profile.ts` and `src/server/memory-tree.ts`.
- **Depends on.** 0.5 (split and declare the engine add-on), 2.15 (replace the engine's placeholder `USER.md`).

**7.10 Personal starter suggestions and rotating 'things to try', instant and free** · 1.75 days · high value · port

- **What.** A `STARTERS` table in `renderer.js` maps each Introduction job to one "now" task and one repeating task. After the Introduction, `#examples` shows three chips from the owner's jobs plus two common ones. Repeating tasks carry a "repeats" tag, and the briefing chip opens the Briefing tab. A chip that this PC cannot do yet, for example with mail or Telegram not connected, offers the connection step instead. Other example chips come from the existing skill examples, not five fixed ones. Abilities not used yet come first, from a per-skill counter in `localStorage` that `lightSkill()` updates. At most one "(set up first)" chip shows, which opens its Settings tab, and the order changes once a day. Falcon's first words after the Introduction promise that he checks before he sends, buys or deletes anything the owner did not ask for. No AI call is made: the mapping and the wording are Falcon's own. Cards that set up routines follow in Stage 13.
- **Why.** A new owner at once gets ideas that fit them and finds what Falcon can do, with no AI credit spent.
- **Falcon files.** `ui/renderer.js`, `ui/index.html`, `ui/style.css`
- **From Nod.** Port the shuffled mix of personal and fixed ideas from `src/web/components/schedule-ideas.tsx`. The rest is idea only, from `src/server/onboarding-suggestions.ts`, `src/shared/onboarding.ts` and `docs/src/content/docs/get-started/first-conversation.mdx`. Nod makes its personal suggestions with a paid AI call, and Falcon must not.
- **Risk.** A chip that fails on a fresh PC makes a bad first impression, so test each chip on a clean PC.
- **Depends on.** 7.9.

**7.11 When setup fails: one clear next step and 'Copy details'** · 0.5 days · medium value · idea only

- **What.** `setup()` returns `{failedStep, error, detail}`, where `failedStep` is engine, key, start, manners or wake. The window shows one action for each step: Try again for engine, start and wake, and "Check the key" for key. "Check the key" puts the focus in the key field, and a ChatGPT failure shows "Sign in again". This replaces the fixed text "Check the internet connection and the key". A "Copy details" button puts the masked detail, Falcon's version and build (`GET /api/about`) and the Windows version on the clipboard. The owner sends this text to the maker. It uses the same redaction as "Save a problem report" (item 4.6).
- **Why.** The maker supports owners on other PCs, and one right button plus a report to paste saves a support call.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`
- **From Nod.** Idea only. Reference: `src/web/pages/onboarding/index.tsx`, `src/web/components/setup-progress.tsx`, `desktop/ui/setup.tsx`.
- **Risk.** The copied text must go through `src/app/redact.js` (new, item 1.19) before it reaches the clipboard.
- **Depends on.** 1.19 (one shared secret redactor).

**Done when.** The setup screen offers three plain choices led by sign-in, and the engine installs during the Introduction. OpenRouter sign-in returns a working key, and the title-bar chip shows the AI's state. The owner can list and remove keys. Starter suggestions fit the owner's answers, with no AI call.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 6](stage-06.md) · [The plan](README.md) · [Stage 8](stage-08.md)
