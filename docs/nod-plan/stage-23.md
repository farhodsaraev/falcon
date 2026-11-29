[Stage 22](stage-22.md) · [The plan](README.md) · [Stage 24](stage-24.md)

# 7.23 Stage 23: Polish, part B (answers, voice and opt-in features)

**Goal.** Add answer cards for lists and facts, voice comforts, a background jobs tray and the rest of the comfort features. Add a content security policy, a privacy page and an opt-in writing-style helper.

**Why now.** This stage is optional. It depends on the run registry (item 8.1), the engine add-on (item 0.5) and the memory stage (Stage 15).

**Release.** Falcon 0.12.2. **Effort.** 19 days.

**23.1 Answer cards for lists and facts, beside the spoken answer** · 4 days · high value · port

- **What.** Add an engine add-on tool `show_card` with two types only, `items` and `facts`, each with a title, rows and sources. The direct-line watcher (the server's live reader of engine steps) passes the tool arguments to a hand-written checker in `server.js`. The checker allows at most 8 rows, short text, public `https` links only and no HTML, and drops an invalid card silently. The server sends a `card` event over SSE (a one-way event stream to the window), and `ui/cards.js` draws the card with `createElement`. The saved chat keeps the card data, and the server checks it again when the chat loads. On Telegram the tool does nothing. Phase 2 adds compare and draft cards, and `?preview=cards` (a test flag in the window address) shows the design.
- **Why.** Prices, options and schedules become readable on screen, and the spoken answer stays short and plain, as rule 1 of `falcon-agent/AGENTS.falcon.md` asks.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `src/app/directline.js`, `src/app/server.js`, `ui/cards.js` (new), `ui/style.css`
- **From Nod.** `src/shared/presentation.ts`, `src/web/components/message-presentation.tsx`, `src/web/components/presentation-cards.tsx`. Port the `items` and `facts` limits from the schema in `presentation.ts` into the hand-written checker. Port the card layout from the two `.tsx` files to plain `createElement` code with Falcon's own look.
- **Risk.** The model may not obey the card rules, and the card data costs extra tokens, so measure these tokens and check the cost with the owner.
- **Depends on.** 0.4 Engine hook contract spike on a branch. 0.5 Split and declare the engine add-on.

**23.2 Voice comforts: choose the microphone and Falcon's voice, Uzbek voice by alphabet, playback speed** · 2 days · medium value · port

- **What.** Add a microphone list to Voice settings, with "System default" first. The window keeps the choice in `localStorage` (browser storage) and asks for that exact device. If the device is gone, Falcon uses the default and follows device changes. Add a free voice list from the browser's built-in voices, with a "Hear it" button; `profile.json` keeps the choice as `voiceName` for `pickVoice`. Extend `isRussian()` in `ui/voice.js` into `langOf()`: Cyrillic gives `ru-RU`, and Uzbek Latin letters (oʻ, gʻ) give `uz-UZ` when Edge has that voice. All other text gives `en-GB`. Use `langOf()` for the spoken voice and for speech recognition, and add a 1x, 1.5x and 2x speed button to the audio player. Paid realtime voice samples come later, behind a confirm, and only for voices that text-to-speech supports.
- **Why.** Laptops with a webcam microphone often pick the wrong one, and the owner can choose a voice they like and hear Uzbek replies in an Uzbek voice, all for free.
- **Falcon files.** `ui/voice.js`, `ui/renderer.js`, `ui/index.html`, `src/app/server.js`, `NOTICE`
- **From Nod.** `src/web/hooks/use-voice-recorder.ts`, `src/web/components/voice-settings.tsx`, `src/web/components/voice-picker.tsx`, `src/shared/speech.ts`, `src/web/components/audio-player.tsx`. Port the device choice with its fallback and device-change listener, the voice picker and the speed button.
- **Risk.** Browser speech recognition cannot choose a device, so the microphone choice applies only to the live voice and to recorded voice.

**23.3 Background jobs tray, starting with one line for background work** · 5.5 days · medium value · idea only + port

- **What.** First, add one line above the input box, built from state that the window already has. It counts waiting chats and media, `repair` events and `learned` events, for example "1 video being made · 1 repair waiting for you". A click opens that chat's exchange, the Workshop, or Settings > Learned. After the run registry, a long request can become a background job in its own engine session while the owner keeps chatting. The full tray reuses the line ("2 jobs running · 1 needs you") and adds a list with the current step, Reply and Stop. Only screen-control jobs run one at a time ("Waiting for the screen"); browser jobs use their own tabs.
- **Why.** Long video jobs and repairs that wait for the owner become visible, and the owner can keep chatting during long work.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `ui/style.css`
- **From Nod.** `src/web/components/task-stack.tsx`, `src/server/tasks.ts`, `docs/src/content/docs/how-it-works/task-sessions.md`. Port the one-line view from `task-stack.tsx`. Take only the idea of job sessions from `tasks.ts` and `task-sessions.md`.
- **Risk.** More controls can confuse a non-technical owner, so keep the tray to one line.
- **Depends on.** 8.1 (the run registry) for the full tray. The first line needs no run registry.

**23.4 Comfort features (the remaining part)** · 2.5 days · medium value · port

- **What.** An add-on `before_prompt_build` hook (it runs before the engine builds the prompt) adds up to 6 related earlier owner lines. It scores them by word overlap, with no model call. The built-in voice speaks whole sentences of 20 or more characters one at a time, and Stop clears the queue. Saved chats keep the steps with past answers (at most 12). New rule lines in `AGENTS.falcon.md` tell Falcon how to search history with the engine's `sessions_search` tool. When the context is full, Falcon offers "Start fresh", which opens a new chat with the last 2 exchanges. The text flush removes leaked tool markup, and the server logs `finish_reason` (the model's reason to stop) before it builds a "Continue" chip. Quiet hours are in Stage 13, and keep-awake is in Stages 4 and 13.
- **Why.** Falcon recalls related things the owner said, starts to speak sooner, and handles a full context or a cut-off answer cleanly.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `src/app/server.js`, `ui/voice.js`, `ui/renderer.js`, `falcon-agent/AGENTS.falcon.md`
- **From Nod.** `src/server/personal.ts`, `src/runtime/index.ts`, `src/server/activity.ts`, `src/server/history.ts`. Port the small functions for related lines, sentence flush, saved steps and history search.
- **Depends on.** 0.5 Split and declare the engine add-on (for the `before_prompt_build` hook).

**23.5 CSP, privacy page, minimal child environment, Telegram secret guard** · 3 days · low value · port

- **What.** Add a CSP header (content security policy: a browser rule list for what a page may load) to the window files that the server sends. It allows connections to the server itself and to `api.openai.com`, media from `blob:`, and no objects. Replace the inline `onerror` in the dossier page (the scout report), so its policy can drop `script-src`. Add `docs/privacy.md` and a "Your privacy" link that makes only true claims. In `repair.js`, `childEnv()` removes the `environmentSecrets()` variables before Codex and `engineTurn` start. An add-on `before_agent_run` guard blocks card numbers and token shapes in Telegram turns, after a test proves that the hook fires.
- **Why.** The window is harder to attack, helper programs see fewer secrets, and the owner can read a true privacy page.
- **Falcon files.** `src/app/server.js`, `falcon-agent/skills-common/scout/scout-report.mjs`, `docs/privacy.md` (new), `src/app/repair.js`, `falcon-agent/engine-addon/index.js`
- **From Nod.** `src/shared/environment-secrets.mjs`, `docs/src/content/docs/trust/security-model.md`, `docs/src/content/docs/trust/privacy.md`. Port `environmentSecrets()`, which finds variables whose names look like keys, secrets, passwords or tokens. Use the two trust pages only as a guide; Falcon's privacy page uses its own words.
- **Risk.** A strict CSP can break the WebRTC voice link (the live voice connection), so test voice, media and the dossier.
- **Depends on.** 0.4 Engine hook contract spike on a branch (to prove that `before_agent_run` fires).

**23.6 Writing style from pasted emails** · 1.5 days · medium value · port

- **What.** Add "Learn how I write" to the Memory tab, where the owner pastes 3 to 5 of their own e-mails. Port `ownText`, which cuts quoted replies, and `automatedAddress`, which skips no-reply senders, and add Russian and Uzbek reply headers. Falcon makes one cheap AI call only after the owner agrees, and refuses any output that contains `@` or a web address. Falcon saves the result as `preferences/writing-style`.
- **Why.** Drafts that Falcon writes for the owner sound like the owner.
- **Falcon files.** `src/app/memory/style.js` (new), `ui/memory.js` (new), `src/app/server.js`
- **From Nod.** `src/server/writing-style.ts`, `evals/src/scenarios/drafts-in-learned-style.ts`. Port `ownText`, `automatedAddress` and the output check from `writing-style.ts`. Use the eval scenario as the model for Falcon's test.
- **Risk.** The feature costs one AI call, so Falcon asks first and shows the cost.
- **Depends on.** 15.2 Memory tab over the engine's own memory files.

**23.7 Merge live step updates on the server** · 0.5 days · low value · port

- **What.** Pass each `send('step')` in `server.js` through a merger that waits 150 to 250 ms and drops repeats of the same text. Broadcast Today and Spending updates only when their JSON changed. The window already drops repeats in `stepAdd`, but the server still forwards every step from `directLine.watch`. This item stays small here because its first target, the frontend structure pass, is now split across stages.
- **Why.** The window gets fewer events and repaints while Falcon works.
- **Falcon files.** `src/app/server.js`
- **From Nod.** `src/server/activity.ts`. Port the timed merge of activity updates.

**Done when.** Each feature ships with a `?preview` switch and plain wording. Each feature that costs credit has an opt-in switch with a cost line.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 22](stage-22.md) · [The plan](README.md) · [Stage 24](stage-24.md)
