[Stage 9](stage-09.md) · [The plan](README.md) · [Stage 11](stage-11.md)

# 7.10 Stage 10: Spending you can see and cap

**Goal.** The add-on records every AI call, and the engine enforces a monthly limit for every channel. Long requests check in when they reach a set cost, and a Spending tab gives the total in one sentence.

**Why now.** This stage needs the hook contract, push approvals and plugin approvals from earlier stages. Until it ships, the OpenRouter key cap from Stage 1 is the hard stop.

**Release.** Falcon 0.7.2. **Effort.** 15.5 days.

**10.1 Usage ledger written by the add-on, with a cost line under each answer** · 4.5 days · high value · port

- **What.** The add-on's `llm_output` hook (code that the engine runs after each AI call) appends one line per call to a ledger file, `~/.falcon/usage/engine-YYYY-MM.jsonl`. Each line has a stable id, the source (window, Telegram, briefing, Scout, learning), the model, the tokens, the cost and a price kind: billed, estimated, plan or none. The id comes from the session key, run id and call number, so a replay never counts twice. The add-on skips repair sessions, because `repair.js` counts them already, and it never adds an unknown price as zero. Estimated prices come from `~/.falcon/prices.json`, which `server.js` writes from `priceFor()`. `src/app/usage.js` sums the files and fills the earlier days of this month from the engine's `gateway usage-cost`, marked "may be incomplete". The server reads the ledger for each answer, tries once more after about 1.5 seconds, and puts "about 2 cents" or "within your plan, no extra cost" in the summary line.
- **Why.** Telegram and briefings are counted while the window is closed, and unknown prices never show as free.
- **Falcon files.** `falcon-agent/engine-addon/ledger.js` (new), `falcon-agent/engine-addon/index.js`, `src/app/usage.js` (new), `src/app/server.js`, `src/app/directline.js`, `ui/renderer.js`, `test/ledger.test.js` (new), `test/usage.test.js` (new).
- **From Nod.** `src/server/ledger.ts`, `src/providers/pi/usage.ts`, `src/ports/provider-usage.ts`, `evals/src/spend.ts`. Port the record of one line per AI call with a stable id, the split between billed cost and plan estimates, and the rule that an unknown price is empty, not zero.
- **Risk.** BYOK keys (the owner's own provider key used through OpenRouter) and Codex report no cost, so those figures are estimates from the price list and must say "about".
- **Depends on.** Usage probes in the engine contract spike (Stage 0); add-on copied as a whole folder, with a "spending tracking is off" check.

**10.2 Limit enforced inside the engine for Telegram and briefings, changed without AI** · 2.5 days · high value · port

- **What.** The add-on's `before_agent_reply` hook reads the cached month total and the limit in `~/.falcon/spending.json` before a reply starts, never in the middle of one. Past the limit, a scheduled run (cron or heartbeat) stays silent and sends one notice. A Telegram message gets a fixed reply in Falcon's words, and in the window the notice has a "Raise it" button. The hook lets the run pass on any error, because a hook that fails blocks the run. `server.js` also checks the limit before `/api/voice/session`. ChatGPT plan turns do not count toward the limit. The owner changes the limit with no AI call: through the fast lane (Falcon's answers that need no AI) or through Telegram commands. A fast-lane phrase, in English or Russian, must contain the word "limit" and a dollar amount. The Telegram commands `/limit 30`, `/limit off` and `/spending` use `api.registerCommand`, which skips the AI, and read the ledger files. Test Telegram and cron runs on a branch first, because hook support differs between runners.
- **Why.** Without this, Telegram and the morning briefing keep spending past the limit, and a change to the limit must never cost money.
- **Falcon files.** `falcon-agent/engine-addon/limits.js` (new), `falcon-agent/engine-addon/index.js`, `src/app/fastlane.js`, `src/app/server.js`, `test/fastlane.test.js`, `test/limits.test.js` (new).
- **From Nod.** `src/server/ledger.ts`, `src/server/thread.ts`, `src/runtime/index.ts`, `docs/src/content/docs/use/spending.md`. Port the check of the month total before each turn, and the rule that past the limit only limit changes and replies still work. Falcon writes his own notice text.
- **Risk.** It is a soft limit: runs already in progress can pass it, so figures say "about" and the OpenRouter key cap stays the hard stop.
- **Depends on.** 10.1.

**10.3 Check-in shown as a one-time plugin approval** · 0.5 days · high value · port

- **What.** The check-in for each request uses the add-on's `before_tool_call` hook with `requireApproval`. This is a plugin approval: the add-on asks, and the window shows a card. `allowedDecisions` is `['allow-once','deny']`, so one tap can never switch check-ins off for good. The card has a plain title and text, for example "This request has used about 52 cents. Keep going?". `onResolution` raises the threshold by one step after each yes. ChatGPT plan use counts toward the check-in at API prices. The owner sets the threshold in the Spending tab. `ui/renderer.js` shows the card's own title and text, not the "Shall I proceed" wording for shell commands.
- **Why.** A looping browser task stops before the 10-minute timer ends, and the owner sees the cost before more is spent.
- **Falcon files.** `falcon-agent/engine-addon/limits.js` (new), `src/app/server.js`, `ui/renderer.js`.
- **From Nod.** `src/runtime/index.ts`, `src/server/ledger.ts`. Port the count of spend since the owner's last message, compared with a check-in amount, with plan use counted at API prices.
- **Risk.** With approval polling (every 6 to 9 seconds), a few more cents go out before the card shows; push approvals remove this delay.
- **Depends on.** 10.1; accept plugin approvals in the window; push approvals over the direct line.

**10.4 Spending tab: one sentence, an editable limit, background work shown apart** · 2.25 days · high value · port

- **What.** Add a Spending tab to Settings as its own module, `ui/spending.js`. The checked UI file rule from item 2.7 serves it with no list change. The tab shows one sentence, for example "You have used about $3.20 of your $20 limit in November". It also shows the reset date, the OpenRouter balance and notes for plan-covered and unpriced use. A background line uses the ledger's source labels, for example "Of this, background work cost 40 cents: morning briefing 30 cents, learning 10 cents". A tap on the limit opens an inline form: a number in steps of 0.01, at least $1, Save and Remove. `GET` and `POST /api/spending` read and write `~/.falcon/spending.json` (`monthlyUsd`, `requestUsd`, `repairUsd`). The server writes it to a temporary file and then renames it, accepts whole cents only, and adds a journal entry for each change. Amounts are in US dollars, because providers bill in dollars, and the tab says this once. Amounts use plain words, such as "less than 1 cent", "2 cents" and "$1", also in the cost line under each answer.
- **Why.** The owner sees and sets Falcon's spending in one place, and briefings and Scout, which spend money unseen today, become visible.
- **Falcon files.** `ui/spending.js` (new), `ui/index.html`, `ui/renderer.js`, `ui/style.css`, `src/app/server.js`, `src/app/usage.js` (new).
- **From Nod.** `src/web/pages/usage.tsx`, `src/server/ledger.ts`, `src/server/usage-report.ts`, `src/web/lib/money.ts`. Port the limit validation (at least $1, whole cents) and the money format, rewritten in plain JavaScript with words for amounts below 1 cent.
- **Risk.** Spend with no source label falls into "other", so the background line can be incomplete.
- **Depends on.** 10.1.

**10.5 Voice and Telegram in the cost figures** · 2.5 days · high value · idea only

- **What.** `ui/voice.js` reads `event.response.usage` in each realtime `response.done` event: text, audio and cached input, and text and audio output. It sends `{model, tokens}` to a new route, `POST /api/usage/voice`. `server.js` prices the use from one small realtime price table, marks it "estimated" and appends it to `~/.falcon/usage/voice-YYYY-MM.jsonl`. Transcription cost comes from OpenRouter's reported usage, or else from the price per minute. Both count toward the month and the Today total. On Telegram, the owner asks for the cost with the `/spending` command from 10.2, which gives fixed text with no AI call.
- **Why.** Live voice is probably the most expensive part of Falcon per minute, and today nobody sees what it costs.
- **Falcon files.** `ui/voice.js`, `src/app/server.js`, `src/app/usage.js` (new), `falcon-agent/engine-addon/index.js`, `test/voice.test.js`.
- **From Nod.** Idea only. Reference: `src/providers/openai/speech.ts`, `src/providers/openrouter/speech.ts`, `src/server/speech.ts`, `src/server/channels.ts`, `src/server/ledger.ts`.
- **Risk.** The OpenRouter price list has no realtime audio prices, so the maker updates the one price table by hand and every figure says "about".
- **Depends on.** 10.1.

**10.6 Picture and video spend recorded** · 0.75 days · medium value · idea only

- **What.** The Stage 0 engine trial (spike) shows whether `llm_output` carries picture and video spend. If it does not, an `after_tool_call` hook in the add-on writes one "estimated" ledger line for each generated item. Prices come from a small price table for each model. If `llm_output` already carries this spend, the add-on only labels its source "media".
- **Why.** A test picture already cost 7 cents, videos cost more, and today none of it counts toward the month.
- **Falcon files.** `falcon-agent/engine-addon/ledger.js` (new), `src/app/media.js`.
- **From Nod.** Idea only. Reference: `src/server/ledger.ts`.
- **Risk.** Generation prices differ by provider and model, so every figure says "about".
- **Depends on.** Usage probes in the engine contract spike (Stage 0); 10.1.

**10.7 Today counters kept by the server, with 'Spent today'** · 0.75 days · medium value · port

- **What.** `server.js` keeps `~/.falcon/usage/today.json`. The chat handler and the fast lane update it, and the ledger adds Telegram, briefing and voice use. `GET /api/state` returns `today {asks, steps, fast, usd}`. The side panel adds "Spent today: 6 cents". The wide view adds a 7-day sentence, for example "In the last 7 days Falcon did 23 things and spent $1.20". The window keeps `localStorage` only to show the first view at once.
- **Why.** Today's counters miss all work outside the window and are lost when browser storage is cleared, so they mislead the owner.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`.
- **From Nod.** `src/server/ledger.ts`, `src/server/usage-report.ts`. Port the sums for a period from the ledger and the shape of the usage report.
- **Depends on.** 10.1.

**10.8 Price per question and 'what another model would have cost'** · 1.75 days · medium value · idea only + port

- **What.** In the model list of the AI key tab, each model shows "about N cents for a typical question here". This text replaces the hand-written price notes in `PROVIDERS` and `CODING_MODELS`. N is the owner's median tokens per answer from the ledger, priced with `priceFor()` for that model. With no history yet, N comes from averages that `scripts/quality-check.mjs` measured, and offline the old notes stay. When the owner selects a model, the list prices last month's ledger tokens (input, output and cache) at that model's OpenRouter rates. Example: "Last month cost $3.20. With this model it would have been about 90 cents." Each `PROVIDERS` entry gets a fixed `vision` field, checked once in a test against OpenRouter's `input_modalities`. `keyHelper` then says "cannot see your screen" only where it applies. None of this uses AI.
- **Why.** Prices per million tokens mean nothing to most owners, but cents per question from their own use help them choose a cheaper model.
- **Falcon files.** `src/app/server.js`, `src/app/usage.js` (new), `ui/renderer.js`, `test/server.test.js`.
- **From Nod.** `src/shared/models.ts`: port the re-pricing of recorded usage at another model's prices (`repriceUsd()`). Idea only from `src/server/models.ts`, `src/web/components/models.tsx` and `src/providers/pi/models.ts`.
- **Risk.** Real cost depends on the task, and models use different token counts for the same work, so every figure says "about".
- **Depends on.** 10.1.

**Done when.**

- Telegram, briefing, voice and media spend is counted while the window is closed.
- The limit and the check-in work from the window and from Telegram.
- The owner can change the limit with no AI call.
- The Spending tab, "Spent today" and the price comparisons show figures marked "about".

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 9](stage-09.md) · [The plan](README.md) · [Stage 11](stage-11.md)
