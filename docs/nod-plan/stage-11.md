[Stage 10](stage-10.md) · [The plan](README.md) · [Stage 12](stage-12.md)

# 7.11 Stage 11: Telegram and voice

**Goal.** Telegram links when the owner presses Start, shows its real state, answers voice with voice, and keeps local links on the computer. The window also shows the Telegram chat, and owners without an OpenAI key get accurate voice input and a better voice.

**Why now.** These channel findings have a high rating, but the first plan had no place for them. The critic asked for a channels stage after Stage 3.

**Release.** Falcon 0.8.0. **Effort.** 16.75 days.

**11.1 A direct-line `request()` and fast Telegram status** · 1.25 days · high value · idea only

- **What.** Export `request(method, params, timeoutMs)` from the direct line. The direct line is Falcon's one standing local connection to the engine. If the Stage 2 push approvals already added this export, reuse it. `GET /api/connections` then reads Telegram's `running`, `lastError`, `lastInboundAt` and `lastProbeAt` from the read-only engine method `channels.status`. When the line is down, it uses today's `channels list --json`. The window asks only while it is visible and the Telegram panel or tile is on screen. It asks every 5 s, or every 2 s while it waits for a Start press.
- **Why.** The owner sees the Telegram state in milliseconds, not after a 6-9 s command-line program on a slow PC.
- **Falcon files.** `src/app/directline.js`, `src/app/server.js`, `ui/renderer.js`, `test/directline.test.js`
- **From Nod.** Idea only, from `src/server/channels.ts` and `src/web/hooks/use-channel-settings.ts`.
- **Risk.** The answer format of `channels.status` can change, so a contract test (a test that fixes the expected answer format) must pin the mapping, and the command-line fallback stays.

**11.2 Link Telegram by pressing Start: three short steps, a QR code, and "Yes, that's me" in the window** · 3 days · high value · idea only

- **What.** Rebuild the Telegram panel as three steps, and show only the current step. The steps are Create a bot (a link and QR code to BotFather, Telegram's bot for making bots), Add token, and Link your account. The token field accepts the token or the whole reply from BotFather. Step 3 shows a QR code, an "Open your bot" button for `https://t.me/<username>`, and "Waiting for you to press Start…". A short-lived second direct-line connection gets the pairing scope (the right to list and approve link requests). It polls `channels.pairing.list` every 2 s and shows each new request by name and @username. One click on "Yes, that's me" calls `channels.pairing.approve` with `bootstrapCommandOwner: true` and saves the chat. Falcon then sends one fixed welcome in English or Russian with `message send`, with no model call and no `--notify`, so the owner gets one message only. Change `pairing.js` so that the bot tells an unknown sender: "Now confirm on your computer, in Falcon's window". This text has no code. `pairing.js` must still skip itself safely when the engine's text changes. The code box stays as a fallback, and the command-line route returns if the engine refuses the pairing scope.
- **Why.** The owner presses Start and clicks one button, as non-technical people expect, and does not type an 8-character code through slow 20-30 s steps.
- **Falcon files.** `ui/index.html`, `ui/renderer.js`, `ui/style.css`, `ui/qr.js` (new), `src/app/directline.js`, `src/app/server.js`, `falcon-agent/engine-addon/pairing.js`, `test/directline.test.js`, `NOTICE`
- **From Nod.** Idea only, from `src/server/channel-settings.ts`, `src/providers/chat-sdk/telegram.ts`, `src/web/components/telegram-setup.tsx` and `src/web/hooks/use-channel-settings.ts`. The QR code uses a small MIT-licensed encoder, ported into `ui/qr.js` with its licence header and a `NOTICE` line.
- **Risk.** Another person can press Start in the same minutes, so the window shows the name and @username and waits for the owner's click.
- **Depends on.** 11.1, and the Stage 1 item that checks the bot token with Telegram and accepts the whole BotFather reply.

**11.3 A real "connected" Telegram panel, with Open my chat** · 2.75 days · high value · idea only

- **What.** After linking, the panel shrinks to "Linked to <name> (@username)" and the time of the owner's last message, or "No message from you yet". It also shows a status chip (Working, Connecting, Not working) and the buttons Open my chat, Reconnect and Disconnect. Map `lastError` loosely to fixed sentences, and show the same sentence in the dot tooltip. A 401 error means the token was revoked in BotFather, and a 409 error means another program uses this bot. A network error means no internet, and other errors get a general sentence. Open my chat, also in Settings, opens `tg://resolve?domain=<bot>` through `explorer.exe` and falls back to `https://t.me/<bot>`. The bot's username comes from the Stage 1 `getMe` check. Reconnect runs the command-line `gateway restart` with progress text, because `channels.stop` and `channels.start` need the engine's admin scope. Disconnect asks first and then runs `channels remove --channel telegram`. It also deletes `telegram.json`, unsets `channels.telegram.defaultTo` and `ownerAllowFrom`, and removes the briefing job. It then runs `installFalcon` again, so `{{TELEGRAM_RULE}}` no longer names the chat. A test covers this clean-up. "Link another account" starts step 3 again, and the old account works until the owner approves the new one.
- **Why.** The owner sees at a glance whether the phone link works and how to repair it, and can unlink it without the uninstaller.
- **Falcon files.** `ui/index.html`, `ui/renderer.js`, `ui/style.css`, `src/app/server.js`, `falcon-agent/install-falcon.mjs`, `test/server.test.js`
- **From Nod.** Idea only, from `src/web/pages/channels.tsx`, `src/web/components/telegram-chat-link.tsx`, `src/server/channels.ts`, and the `t.me` to `tg://resolve` change in `desktop/main/main.mjs`.
- **Risk.** If Disconnect misses one place that keeps the chat, Falcon continues to send to a chat that is gone.
- **Depends on.** 11.1, 11.2, and the Stage 1 `getMe` check.

**11.4 Spoken replies: a voice note back on Telegram with a free British voice, and the same choice in the window** · 1.75 days · high value · idea only

- **What.** Add one setting, "Spoken replies: Off / After a voice message / Always", and save it in `profile.json`. For Telegram, `install-falcon.mjs` writes the engine's text-to-speech (`tts`) settings. These are `tts.auto` (`off`, `inbound` or `always`), `tts.provider` = `microsoft` (free, no key) and `tts.providers.microsoft.speakerVoice` = `en-GB-RyanNeural`. They also include `lang` and an Ogg Opus format (`outputFormat` or `voiceNoteOutputFormat`), so Telegram shows a real voice note. The default is "After a voice message" (`inbound`). In the window, "Always" speaks typed answers through the existing browser `speechSynthesis` path when a reply finishes. On a branch, check whether the engine changes to a Russian voice by itself. Add a voice for each language only if it does not.
- **Why.** An owner who sends a voice note from the phone hears the answer, at no cost with the free Microsoft voice.
- **Falcon files.** `falcon-agent/install-falcon.mjs`, `src/app/server.js`, `ui/index.html`, `ui/renderer.js`, `ui/voice.js`
- **From Nod.** Idea only, from `src/server/preferences.ts`, `src/web/components/voice-settings.tsx` and `src/server/thread.ts`.
- **Risk.** The Microsoft voice is a free public service with no guarantee, so the text answer must still arrive when the voice fails.

**11.5 Keep private steps on the computer: strip local links from Telegram replies** · 0.5 days · medium value · port

- **What.** Add `channelLinks()` to `falcon-agent/engine-addon/words.js`, which already rewrites every outgoing message. On outgoing Telegram text, it removes Markdown and bare links to `127.0.0.1`, `localhost` and `::1`. It also removes `file:///` links and local paths to Falcon's media or Preview. When it removes a link, it adds one fixed sentence: "Open Falcon's window on your computer to see this." (or the Russian sentence). Ordinary public links stay. Test it in `test/words.test.js` with real replies that contain links.
- **Why.** Local links are dead on a phone, and passwords, sign-ins and approvals must always point back to the computer.
- **Falcon files.** `falcon-agent/engine-addon/words.js`, `falcon-agent/engine-addon/index.js`, `test/words.test.js`, `NOTICE`
- **From Nod.** Port of the local-link removal in `src/server/channel-text.ts` and the local-address check in `src/shared/loopback.ts`, with a `NOTICE` line and a source comment.
- **Risk.** The message hook may not know the target channel, so confirm on a branch that `ctx.sessionKey` tells a Telegram session from a window session.
- **Depends on.** The earlier item "Split and declare the engine add-on".

**11.6 The owner's Telegram conversation visible in Falcon's window** · 2 days · medium value · idea only

- **What.** Add a read-only "Telegram" entry at the top of the past-chats list in `ui/chats.js`. It loads the engine's Telegram session with `chat.history` through the direct-line `request()`. It finds the session key with `sessions.list` or the saved chat id, and uses the command-line `sessions --json` as a fallback. It loads only when the owner opens it, and shows the last 50 messages with "Show earlier". It shows only the owner's and Falcon's text through the existing text and media display, never as HTML.
- **Why.** What the owner tells Falcon on the phone also shows on the computer, so Falcon feels like one assistant, not two.
- **Falcon files.** `ui/chats.js`, `ui/renderer.js`, `src/app/server.js`, `src/app/directline.js`
- **From Nod.** Idea only, from `src/server/channels.ts` and `docs/src/content/docs/use/channels.mdx`.
- **Risk.** Engine transcripts can contain tool output, so the history mapping must keep only the owner's and Falcon's text.
- **Depends on.** 11.1.

**11.7 Record and send a voice message with cloud transcription, for OpenRouter-only owners and Uzbek speech** · 3.5 days · high value · port

- **What.** Add a third voice mode to `ui/voice.js`. The browser's `MediaRecorder` records Opus WebM with a 5-minute limit, a 20 MB limit and a "no audio was recorded" check. It uses the existing `meter()` to find the end of speech. First, do a spike (a short trial build) that sends the recording to the engine as an audio attachment. Then the same `tools.media` voice-notes setting and provider apply. If the spike fails, add `POST /api/voice/transcribe` with a new binary body reader that has a size limit. This route calls OpenRouter's transcription once. Confirm the request shape with one test call. A fingerprint (a hash of the upload) protects retries, so Falcon never sends an upload twice. Falcon never sends it again to another service. The mode uses the same `profile.json` `voiceNotes` yes-to-cost as Telegram. Empty text gives "No speech was heard. Check your microphone and try again."
- **Why.** Owners with only an OpenRouter key get accurate voice input in any language, Uzbek and mixed speech included, for a fraction of a cent.
- **Falcon files.** `ui/voice.js`, `ui/renderer.js`, `src/app/server.js`, `test/voice.test.js`, `NOTICE`
- **From Nod.** Port of the recorder from `src/web/hooks/use-voice-recorder.ts` and `src/web/components/voice-recorder.tsx`. Also a port of the transcription call from `src/server/audio-messages.ts`, `src/server/speech.ts` and `src/providers/openrouter/speech.ts`, with a `NOTICE` line.
- **Risk.** Nod sends a multipart form, but the engine docs show JSON `input_audio`, so confirm OpenRouter's request shape before the build.
- **Depends on.** 2.10 (Telegram voice notes understood for owners with an OpenRouter key).

**11.8 A spoken-reply voice for OpenRouter and ChatGPT-plan owners, through OpenRouter** · 2 days · medium value · idea only

- **What.** Add an "OpenRouter voice" option to `ui/voice.js`. It sends Falcon's reply text through a small server route to OpenRouter's `/api/v1/audio/speech` and plays the audio. The route needs the window's access token and uses the stored OpenRouter key, so the key never reaches the window. The option is opt-in, because each spoken reply costs money. The window shows the price per minute before the owner switches it on. The free built-in voice stays the default.
- **Why.** Owners without an OpenAI key hear a better voice than the window's robotic built-in voice, which matters for a voice-first assistant.
- **Falcon files.** `ui/voice.js`, `src/app/server.js`, `ui/renderer.js`, `ui/index.html`
- **From Nod.** Idea only. `src/providers/openrouter/speech.ts` shows the cloud call. Nothing comes from Nod's GPL local-speech parts.
- **Risk.** A real trial costs a few cents, so ask the owner first, and check the endpoint and voice names on OpenRouter.

**Done when.**

- Linking takes three short steps, with a QR code and one "Yes, that's me" click.
- The panel shows the owner's last message and plain reasons, with Reconnect and Disconnect.
- Telegram status comes from the direct line in milliseconds.
- Spoken replies and record-and-send voice work, after the maker approves the test spend.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 10](stage-10.md) · [The plan](README.md) · [Stage 12](stage-12.md)
