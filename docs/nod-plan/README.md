# Plan: Falcon takes the best of Nod

This plan obeys the ASD-STE100 rules: short sentences, active voice, one meaning for each word, and one instruction for each sentence.

Status: plan only. No stage is started.

## 1. Purpose

This plan tells how Falcon takes the best ideas and code from Nod. Nod is the open-source personal agent from n8n (Apache-2.0 licence, commit `4178ac0`). The plan comes from a first plan, a critic's review, and nine new studies of the areas that the first plan missed. Nod's main lesson is that safety must live in code, not only in the AI's instructions. The plan puts the work into 26 small stages and gives each stage a goal, a release and an effort. Falcon keeps his own shape: the engine runs the AI, the code stays plain JavaScript, and Falcon installs on Windows without admin rights.

## 2. Summary for the owner

- **Nod.** Nod is an open-source personal AI agent from n8n. Its licence lets Falcon reuse its ideas and code with credit.
- **Safety.** A gate in code asks the owner before Falcon sends, deletes or installs anything. The AI cannot talk its way past this question.
- **Speed.** Approvals arrive in under a second. The main screen no longer starts slow engine checks.
- **Reliability.** A closed or reloaded window no longer stops a request. An install or update can no longer leave the owner without Falcon.
- **Spending control.** Falcon records every AI call and keeps to a monthly limit. Each paid feature shows an estimate and waits for a yes.
- **Telegram and voice.** Telegram links when the owner presses Start, shows its real state and answers voice with voice. Owners without an OpenAI key get accurate voice input.
- **Setup.** A new owner finishes setup alone and about 6 minutes faster. OpenRouter sign-in needs no key copying.
- **Updates.** Falcon checks for updates in the background. He installs them while he is idle, and he can go back to the last version.
- **The window.** Pressing Enter no longer stops a job, and long chats open fast. Each failure names its cause and gives one next step.
- **Live problems first.** The first stages stop hidden engine jobs that spend AI credit without asking. They also stop a backup model that can cost about 10 times more. They close the Win+R hole, through which Falcon could type a command into the Windows Run box without approval. They take secret keys off command lines and fix window bugs.
- **Effort.** The whole plan is about 417 developer-days (days of work for one developer) in 26 stages. Most stages ship as their own release. The others join the next release or ship only after a go decision.
- **Timing.** The live fixes ship after about 30 days. The first safety gate ships after about 70 days.
- **Later work.** Connected apps, watches (alerts when something changes) and the larger memory rebuild come later. Each of them is optional or depends on a later decision.
- **No Nod branding.** Nothing in the product carries Nod's name, logo or n8n branding. Falcon copies none of Nod's speech parts that use the GPL licence (a licence that would force Falcon to change its own licence).

## 3. Limits

- **The engine owns the agent loop.** The agent loop is the cycle in which the AI thinks, uses a tool and reads the result. Falcon changes it only through engine settings, add-on hooks, the rules file, skills and small engine patches.
- **No Docker.** Falcon installs and runs without Docker (a tool that runs programs in separate containers).
- **No admin rights.** Install, update and every function work without administrator rights.
- **No npm dependencies and no build step.** Falcon's code is plain JavaScript ES modules and PowerShell. It uses no packages from npm, and it needs no step that converts the code before it runs.
- **Windows first.** Each function must work on Windows for an ordinary owner without technical knowledge.
- **Ask before spending AI credit.** Each paid feature or test run shows an estimate and waits for the owner's yes. Hidden engine jobs stay off.
- **Public repository.** The Falcon repository on GitHub is public. Do not put a customer's name, an e-mail address, a key or a password in it.
- **Plain wording.** Each text that the owner sees uses plain words, in English and Russian, in Falcon's calm voice.
- **Engine changes go through a branch and a release.** Try each engine change on a branch (a separate line of changes) first. The change reaches owners only when the maker raises the version number.

## 4. Words used in this plan

| Word | Meaning |
|---|---|
| Owner | The person who uses Falcon on their own PC. |
| Customer | An owner who got Falcon from the maker. The plan uses "owner" for both. |
| Maker | Whoever publishes Falcon and makes each release. |
| Engine | OpenClaw (installed version 2026.11.5). It runs the AI, its tools and the chat channels for Falcon. `falcon-agent/install-falcon.mjs` sets it up. |
| Add-on | An engine plugin that Falcon ships, in `falcon-agent/engine-addon`, or, for an add-on that the Workshop makes, in `falcon-agent/addons` (`ADDONS_DIR` in `src/app/addons.js`; the folder does not exist until the first such add-on). The engine loads it at its start, and it stays after an engine update. |
| Hook | A point where the engine calls add-on code. For example, `before_tool_call` runs before each tool and can block the tool or ask for approval. |
| Skill | A small set of instructions and scripts for one task. |
| Rules file | `falcon-agent/AGENTS.falcon.md`. The install adds it as the Falcon section at the end of the engine's `AGENTS.md`. The AI reads it as part of its instructions. |
| Gate | The code check in front of risky actions. It is mainly `falcon-agent/engine-addon/guard.js`, with more checks in `apps.ps1`, the file scripts and the server. |
| Card | An approval or notice that shows inline in the chat. An approval card shows what will occur, and it ends with a clear outcome. |
| Commit step | A step that has an effect outside Falcon, for example to send a message, to press Enter in a chat app, or to delete. The gate shows a card before a commit step. |
| Prepare step | A step that only gets work ready, for example to open an app, to focus a window or to type text. It does not ask. In a tainted or background run, the gate treats typed input as a commit step. |
| Outside content | Text that does not come from the owner's own words. Examples are pages, e-mails, files, the screen, app results, forwarded messages, saved notes and learned methods. Falcon labels it as data, never as orders. |
| Taint | A mark on a chat after Falcon reads outside content, for example a web page or an e-mail. While the mark stays, changes to memory, the rules file and skills need a card. The mark ends when a new chat starts or after 30 quiet minutes. |
| Keep-out list | Apps and folders that the gate keeps Falcon away from. Examples are Falcon's own `~/.falcon` folder, Chrome's `User Data` folder and files that hold keys. The owner can add folders. |
| Redactor | One shared piece of code that hides keys, tokens and passwords in text before Falcon shows, logs or saves the text. |
| Direct line | The engine's WebSocket connection (a connection that stays open in both directions) that Falcon keeps open, in `src/app/directline.js`. |
| Fast lane | Falcon's path for a few very common, harmless requests, such as "open Excel". Falcon does them at once, without the AI (`src/app/fastlane.js`). |
| Keeper | A small Node program that runs hidden while the window is closed. It watches the engine, keeps the tray icon correct and shows notifications. Stage 12 adds it. |
| Workshop | A full, separate copy of Falcon on the same PC, on its own branch. Self-repair makes and tests each change there. |
| Release | A new Falcon version that the maker publishes. From Stage 0, each release is pinned to one tested commit and has a checksum (a value that proves the files did not change). |

## 5. Principles

1. **Code enforces, and the instructions explain.** Each important "never" gets a code check in `guard.js`, `apps.ps1`, the file scripts or the server. Examples are sending to strangers, typing secrets, terminals, password managers, writing memory from pages, and spending without asking. The rule sentence stays in the rules file as the explanation.
2. **The engine owns the loop.** Falcon changes the engine's behaviour only through engine settings, add-on hooks, the rules file, skills and small engine patches. Try each engine change on a branch first. An engine change reaches owners only through a published, tested release.
3. **Only tested commits ship.** New installs and updates come only from pinned releases with a checksum. Build each release from a commit that passed every check. Nothing goes to an owner directly from the newest commit on `main`.
4. **Fail closed, and say so plainly.** When a check has an error or meets something unknown, it blocks the step. Then it shows a sentence that the owner understands. If the gate cannot decide on a step in a background run, the step does not run, and Falcon does not ask.
5. **One question for each risky step.** After a card asks, the AI does not ask again in words. Prepare steps (open, type) do not ask. Commit steps (send, press Enter in a chat app, delete) ask. The gate covers more steps only when the activity log shows a need.
6. **Honest outcomes.** Each card and each request ends as "Done", "Not run", "Expired" or "May have run". Falcon does not automatically try an unclear step again. Stop and failure messages tell whether Falcon started anything outside.
7. **Only the owner's words give orders.** Falcon labels outside content as data. This includes pages, e-mails, files, the screen, app results, forwarded messages, saved notes and learned methods.
8. **No AI spending without asking.** Fixed code checks come before any AI call. Hidden engine jobs stay off. Each paid feature or test run shows an estimate and waits for a yes. Code and a limit on the OpenRouter key put a cap on spending.
9. **Speed is a feature, and tests measure it.** Push events to the window, and do not use polling (repeated questions). Keep a copy of slow engine reads. Never add an AI model call to the hot path (the code that runs for each request). Keep speed tests that cost no AI credit, and keep time marks in the code. Then a later change cannot make Falcon slower without notice.
10. **Plain JavaScript, no dependencies, no build.** Port Nod's TypeScript (JavaScript with type notes) by removing the types. Rewrite code that uses the zod or Fastify libraries by hand. A test fails if a package dependency appears.
11. **The rules file stays small.** The engine reads `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `USER.md` and `MEMORY.md` before each answer, and it cuts them off above 60,000 characters in total. Today they total about 47,700. All of them together must stay under about 52,000 characters, and a test enforces this limit. Each change to the rules file lists the lines that it replaces. Longer guidance goes into skills.
12. **Correct licence records.** Put the Apache-2.0 text in `LICENSES/`. Add the pertinent Nod lines and a list of adapted files to `NOTICE`. Put "Adapted from Nod" headers only in code and PowerShell files. Never copy Nod's GPL speech parts. Never show Nod or n8n branding in the product.
13. **Plain wording in two languages.** Each new text exists in English and Russian. It uses the language that the owner used last, and it keeps Falcon's calm butler voice.

## 6. Stages at a glance

The table lists each stage in order. "After" is the running total of developer-days, if one developer does the stages one after the other. Stages 20, 21, 24 and 25 are optional or depend on a decision, so the real total can be lower.

| Stage | Name | Main result | Days | After | Release |
|---|---|---|---|---|---|
| 0 | [Groundwork](stage-00.md) | Make every later change safe to ship. | 9.75 | 10 | Falcon 0.4.1 (the first pinned, checksummed release) |
| 1 | [Urgent holes, silent spending and live bugs](stage-01.md) | Stop AI credit spending that the owner did not ask for. | 20.2 | 30 | Falcon 0.4.2 |
| 2 | [Speed and a steadier window](stage-02.md) | Make Falcon feel fast: approvals in under a second, no slow engine checks from the main screen, and smooth streamed text. | 19.2 | 49 | Falcon 0.4.3 |
| 3 | [Safety gate, part 1 (minimal gate)](stage-03.md) | Put a gate with fixed rules in front of every committing step, which is a step that sends, deletes, schedules or changes something. | 21.25 | 70 | Falcon 0.5.0 (the first code-level safety gate, shipped after a week on a branch) |
| 4 | [Safer installs and a support log](stage-04.md) | Installs and updates can no longer leave the owner without Falcon, only one Falcon runs at a time, and setup survives a closed window. | 17.85 | 88 | Falcon 0.5.1 |
| 5 | [Quality measurement core and free test gates](stage-05.md) | Measure quality honestly and never touch the owner's real Falcon. | 19.25 | 108 | With the next stage (mostly developer tooling; the free test gates protect Workshop repairs at once) |
| 6 | [Safety gate, part 2](stage-06.md) | Finish the safety layer. | 19.75 | 127 | Falcon 0.6.0 |
| 7 | [First run and AI connection](stage-07.md) | A new owner finishes setup alone and about 6 minutes faster. | 16 | 143 | Falcon 0.6.1 |
| 8 | [Work that survives and honest failures](stage-08.md) | A window reload or close no longer stops a request, and each answer goes into the correct chat. | 20.5 | 164 | Falcon 0.7.0 |
| 9 | [Control while Falcon works](stage-09.md) | The owner sees exactly what Falcon does, stops the work from anywhere, and can type the next request or answer cards by voice. | 19.75 | 184 | Falcon 0.7.1 |
| 10 | [Spending you can see and cap](stage-10.md) | The add-on records every AI call, and the engine enforces a monthly limit for every channel. | 15.5 | 199 | Falcon 0.7.2 |
| 11 | [Telegram and voice](stage-11.md) | Telegram links when the owner presses Start, shows its real state, answers voice with voice, and keeps local links on the computer. | 16.75 | 216 | Falcon 0.8.0 |
| 12 | [Background keeper, notifications and support](stage-12.md) | A small Node program, the keeper, runs in the background while the window is closed. | 13 | 229 | Falcon 0.8.1 |
| 13 | [Routines and reminders](stage-13.md) | Reminders work on Windows. | 16 | 245 | Falcon 0.8.2 |
| 14 | [Window comforts](stage-14.md) | Add everyday comforts that make the window clearer and kinder. | 11.75 | 257 | Falcon 0.8.3 |
| 15 | [Memory, part A (engine memory made visible and safe)](stage-15.md) | Falcon writes `USER.md` himself, and the owner sees, edits, imports and exports the engine's memory in a Memory tab. | 14.5 | 271 | Falcon 0.9.0 |
| 16 | [Desktop control](stage-16.md) | For speed, Falcon reads the accessibility tree (the window's list of buttons and boxes) first, and takes pictures of the app window only. | 13.75 | 285 | Falcon 0.9.1 |
| 17 | [Browser, answers and everyday guides](stage-17.md) | Browser work becomes cheaper and safer: Falcon sends only page changes, checks committing clicks and gives recovery hints. | 16.5 | 301 | Falcon 0.9.2 |
| 18 | [Release gate and wider quality suites](stage-18.md) | Every release gets a measured GO or NO-GO verdict against the previous release. | 15 | 316 | With the next stage (developer tooling) |
| 19 | [Safe automatic updates](stage-19.md) | Make sure that customers actually get fixes. | 11.5 | 328 | Falcon 0.10.0 |
| 20 | [Connected apps (only if the maker chooses to add them)](stage-20.md) | Falcon uses the official remote app connection of a service instead of clicks in Chrome. | 19 | 347 | Falcon 0.11.0 (conditional) |
| 21 | [Watches and nudges (opt-in)](stage-21.md) | Requests such as "tell me when the dollar passes 13,000" work, and Falcon raises each matter only once. | 13 | 360 | Falcon 0.12.0 |
| 22 | [Polish, part A (spending detail, support and install extras)](stage-22.md) | Add optional extras that the owner may like. | 13.85 | 374 | Falcon 0.12.1 |
| 23 | [Polish, part B (answers, voice and opt-in features)](stage-23.md) | Add answer cards for lists and facts, voice comforts, a background jobs tray and the rest of the comfort features. | 19 | 393 | Falcon 0.12.2 |
| 24 | [Memory, part B (conditional structured store)](stage-24.md) | If memory part A is not sufficient, Falcon gets a structured memory store that only the owner's own words can fill. | 16 | 409 | Falcon 0.13.0 (only if built) |
| 25 | [Optional, decided by spikes](stage-25.md) | Decide with evidence whether Falcon should keep encrypted secrets, sign in for the owner, support personal app tokens, or think with Gemini. | 8.5 | 417 | No release by itself; each item ships only on a go |

The version numbers are examples. If the maker first releases the fixes that are on `main` today as 0.4.1, each number in the table moves up by one step.

The first stages give the most value for the least work. After Stage 2 (about 49 days), the live problems, the silent spending and the slow approvals are gone. After Stage 3 (about 70 days), the first safety gate in code is in place.

## 7. Stages

Each stage has its own file in this folder, because the full text is long. Section 6 links to each stage. Each item has an id: the stage number, a dot, and the item number. For example, item 3.7 is the seventh item of Stage 3.

- [Stage 0: Groundwork](stage-00.md)
- [Stage 1: Urgent holes, silent spending and live bugs](stage-01.md)
- [Stage 2: Speed and a steadier window](stage-02.md)
- [Stage 3: Safety gate, part 1 (minimal gate)](stage-03.md)
- [Stage 4: Safer installs and a support log](stage-04.md)
- [Stage 5: Quality measurement core and free test gates](stage-05.md)
- [Stage 6: Safety gate, part 2](stage-06.md)
- [Stage 7: First run and AI connection](stage-07.md)
- [Stage 8: Work that survives and honest failures](stage-08.md)
- [Stage 9: Control while Falcon works](stage-09.md)
- [Stage 10: Spending you can see and cap](stage-10.md)
- [Stage 11: Telegram and voice](stage-11.md)
- [Stage 12: Background keeper, notifications and support](stage-12.md)
- [Stage 13: Routines and reminders](stage-13.md)
- [Stage 14: Window comforts](stage-14.md)
- [Stage 15: Memory, part A (engine memory made visible and safe)](stage-15.md)
- [Stage 16: Desktop control](stage-16.md)
- [Stage 17: Browser, answers and everyday guides](stage-17.md)
- [Stage 18: Release gate and wider quality suites](stage-18.md)
- [Stage 19: Safe automatic updates](stage-19.md)
- [Stage 20: Connected apps (only if the maker chooses to add them)](stage-20.md)
- [Stage 21: Watches and nudges (opt-in)](stage-21.md)
- [Stage 22: Polish, part A (spending detail, support and install extras)](stage-22.md)
- [Stage 23: Polish, part B (answers, voice and opt-in features)](stage-23.md)
- [Stage 24: Memory, part B (conditional structured store)](stage-24.md)
- [Stage 25: Optional, decided by spikes](stage-25.md)

## 8. Frontend: speed and design

Falcon's window is a plain web page in an Edge app window, with four classic scripts. `ui/renderer.js` alone has 1,628 lines. Its costs grow with use: each chat save sends the whole history, and each main-screen visit starts 3 to 4 slow engine checks. Some parts are fragile: Enter stops a running job, a failed history load locks the chat, and a reload loses an open approval. Falcon stays vanilla, with no React and no build step: a framework brings npm packages and a build step, which the plan rules out, and slows the first paint. In this section, every window file is new, except the files that exist today: `ui/index.html`, `ui/style.css`, `ui/renderer.js`, `ui/bridge.js`, `ui/chats.js`, `ui/voice.js`, `ui/workshop.html` and `ui/workshop.js`.

### 8.1 Speed targets

The window checks each target with its own performance marks (time stamps that the window records). Edge's Performance panel on a low-end laptop is the second check. The "Today" values come from the code at commit `7fc4f36`.

| Measure | Today (where known) | Target | How it is measured |
|---|---|---|---|
| Send to first visible feedback (the owner's line plus "Thinking") | Not measured | Under 50 ms | Marks at send and at first paint |
| Fast-lane send (a simple request done without the AI) to first word | Not measured | Under 300 ms | Marks |
| Time the window adds after the server's first answer piece | Not measured. The reveal runs on a 24 ms timer. | Under 30 ms | Marks at arrival and at first word shown |
| Approval card after the engine asks | Up to about 17 s: one check every 8 s, and each check takes 6 to 9 s. A reload loses the card. | Under 1 s, and shown again after any reload (Stage 2) | Marks, and a test that reloads the window during an approval |
| Heavy engine checks when the main screen opens | 3 to 4 per visit, 6 to 9 s each. Two of them are the same `channels list` call. | At most 1 per minute (Stage 2) | Count of engine command runs on the server |
| Script work while text appears | A forced layout (the browser must measure the page again at once) on each 24 ms tick | No forced layout, and under 2 ms of script per frame (Stage 2) | Edge Performance panel |
| Orb repaint in live voice | The glow `box-shadow` changes with `--level` every 50 to 70 ms | No orb repaint while Falcon speaks (Stage 2) | Paint flashing in Edge DevTools (it marks each repaint) |
| Idle window | Not measured. The media clock fires every second for the whole session. | Under 1% of one core over 60 s. No timer fires more often than once a second (Stage 2). | Edge's task manager over 60 s |
| Chat saves | The whole history every 2 s while an answer streams, written with a blocking `fs.writeFileSync`. The server accepts bodies up to 100 MB. | At most one save in flight (sent and not yet finished), and no blocking write (Stage 2). At most one exchange per save (Stage 8). | Free server test |
| Open a chat with 500 exchanges (questions and answers) | Every exchange and every picture is drawn at once | Under 150 ms, with about 250 DOM nodes (page elements) at most in `#history`. Under 150 MB after 10 long chats (Stage 8). | Marks, node count and Edge's memory view |
| Main screen with past chats after the window opens | Shown only when the engine is ready. After a PC start, the code expects up to about 8.5 minutes. | Within 1 s, also while the engine wakes (Stage 8) | "Main screen ready" mark |
| A Settings panel shows a value | The Learned tab runs an engine command at each opening | Within 100 ms, from the last known data (Stage 14) | Marks |
| First run | The engine installs before the Introduction | About 6 minutes shorter, because the engine installs during the Introduction (Stage 7) | Clean-Windows install test |
| UI size (`ui/*.js`, `ui/*.css`, `ui/*.html`) | 191,282 bytes | Within 10% of a recorded budget (Stage 2) | Free test |
| Small text contrast | `--muted` on the background: about 5.4:1 to 5.9:1. Past questions in the history: about 2.5:1, because of `opacity: 0.55`. | At least 4.5:1, and close to 7:1 for answers (Stage 14) | Free test on the colour tokens |
| First frame | No `color-scheme` meta in `ui/index.html` | No white first frame (Stage 2) | Look at a cold start |

### 8.2 Speed work

Each entry names the file, the change and the stage that carries it. Where Nod shows the pattern, the entry names the Nod file.

1. **Measure first.** Add `performance.mark` calls at send, first step, first word, reveal done and main screen ready. Add a `PerformanceObserver` for long tasks (script runs that block the window for more than 50 ms). Keep the last 50 results on the PC. Show them as one line in Settings > About. Stage 2 (Speed and a steadier window).
2. **Push approvals instead of polling.** In `src/app/server.js`, `pollApprovals()` runs `openclaw approvals pending --json` every 8 s (`APPROVAL_POLL_MS`) while a request runs. Replace the poll with the engine's `exec.approval.requested` and `plugin.approval.requested` events. Receive them over the direct line (`src/app/directline.js`, Falcon's standing local connection to the engine). Send each approval to the window on the existing `/api/events` stream. This stream is one open connection on which the server sends events to the window. Replay every open approval on each stream connect. The engine docs name `exec.approval.list` for pending exec approvals and `plugin.approval.list` for pending plugin approvals. Call both. Today `shownApprovals` sends each approval only once, so a reloaded window never shows the card. Stage 2 (Speed and a steadier window).
3. **Share and cache slow engine reads.** In `src/app/server.js`, four routes each start an engine command: `GET /api/connections` (`channels list`), `GET /api/addons` (`plugins list`), `GET /api/briefing` (`cron list`) and `GET /api/learned` (`skills workshop list`). Share a request that is already in flight. Keep each result for 60 s. In `ui/renderer.js`, `showScreen('main')` (line 12) calls `refreshDots()` and `refreshAbilities()`, and both call `connections()` (lines 30 and 850). Ask for connections once per visit. Move checks that are not urgent into idle time with `requestIdleCallback` (it runs code when the browser has nothing else to do). Skip these checks while Falcon is busy or voice is on. Nod pattern: `src/web/lib/page-data-cache.ts` and `src/web/app.tsx`. Known limit: a change made outside the window, such as a Telegram link from the command line, can show up to a minute late. Stage 2 (Speed and a steadier window).
4. **Reveal on screen frames.** `createReveal()` in `ui/renderer.js` (lines 1113-1131) runs a 24 ms timer. Each tick writes the whole text again and calls `scrollTalk()`, which reads `scrollHeight` and forces a layout. Run the reveal with `requestAnimationFrame` (the browser runs the code once before it draws each frame). Add only the new letters to one text node with `appendData`. Today `onDelta` (line 1192) runs `plainSpeech()` on the whole answer for each piece. Run it at most once per frame. Stage 2 (Speed and a steadier window).
5. **One follow controller.** Add `ui/lib/follow.js`. Replace the 13 `scrollTalk()` calls with it. Put one `ResizeObserver` (it tells the code when an element changes size) on the conversation. Scroll only when the owner is at the bottom. Do not move the view when the owner has scrolled up or selected text. Always follow during voice. In all other cases, show a "Back to latest" button. Nod pattern: `stickToBottom` in `src/web/pages/chat.tsx`. Stage 2 (Speed and a steadier window).
6. **Fix the real repaint costs.** In a repaint, the browser draws the pixels of an area again. In `ui/style.css` (lines 348-353), the live-voice orb computes its `box-shadow` glow from `--level`. `ui/voice.js` sends a new level every 50 ms (live voice) or 70 ms (built-in voice), and `ui/renderer.js` writes it to `--level` (line 1286). Replace the glow with a pre-blurred layer that changes only `opacity` and `transform: scale()`. `mic-pulse` (lines 132-134) animates `box-shadow`. `shimmer` (lines 495-501) and `bar-shine` (lines 427-428) animate `background-position`. Change these three to `transform` and `opacity`. The idle rings already use `transform` only, so keep them. Fix these costs instead of pausing animations when the window is hidden. The orb is part of the product, so the maker checks that it looks the same when listening, thinking and speaking. Stage 2 (Speed and a steadier window).
7. **Quiet timers.** The media clock in `ui/renderer.js` (line 658) runs every second for the whole session. Start it only while a waiting picture frame exists. Stop it when the last frame fills. The patience timer (line 1172) writes into `#reply` every second during a request. Remove that per-second write. The owner still decides whether the wait shows seconds or quiet minutes (section 12, question 21). Stage 2 (Speed and a steadier window).
8. **Steadier chat saving.** Today `ui/chats.js` queues one more full snapshot for each question, answer and picture. `ui/renderer.js` (line 1194) saves the answer every 2 s while it streams. `POST /api/chats` in `src/app/server.js` (lines 1188-1201) writes with the blocking `fs.writeFileSync`. Keep at most one save in flight. Replace a waiting snapshot with the newest one. Change the server write to an async write plus rename. These first changes are Stage 2 (Speed and a steadier window). In Stage 8 (Work that survives and honest failures), store one file per chat. Send only one exchange per save, with `POST /api/chats/<id>/exchange` (item 8.1). Keep `chats.json.bak`. Test the move on a copy of a real history. Keep the Workshop preview working (`PREVIEW_ALLOWED`, line 247).
9. **Long chats.** `showChat()` in `ui/renderer.js` (lines 1049-1066) draws every exchange and picture of a past chat at once. Show the last 20 exchanges first. Load older pages on scroll. Keep the owner's place when older pages load. Load images lazily, with stored aspect ratios. Pause videos out of view with an `IntersectionObserver` (it tells the code when an element comes into view or leaves it). Add `content-visibility: auto` and `contain-intrinsic-size` to history items, so the browser skips drawing items off screen. Show 50 rows in the chat list. Nod pattern: `src/web/components/attachment-video.tsx`. Stage 8 (Work that survives and honest failures).
10. **Open before the engine is ready.** The start code in `ui/renderer.js` (lines 1513-1541) asks `/api/state` every 3 s. It shows the main screen only when the engine is ready. Show the main screen with past chats at once. Let past chats and fast-lane commands work at once. Show a typed request as waiting until the engine is ready. Add a "not ready" path to `chat()` in `src/app/server.js`, so that such a request never reaches a gateway that is down. Stage 8 (Work that survives and honest failures).
11. **Settings from last known data.** The Learned tab asks the engine each time it opens (`refreshLearned()`, line 155). Remove asks the engine again after the change (line 122). Show the last known values at once with `ui/lib/cache.js`. Refresh them quietly. Prefetch only file-based reads, never engine-backed ones. Let each action route return the whole updated view, as `src/server/personal.ts` does in Nod. Pass every snapshot kept on disk through the secret filter and the shared redactor. Stage 14 (Window comforts).
12. **Keep static files simple.** `src/app/server.js` (lines 1826-1829) reads each UI file again for each request and sends `Cache-Control: no-store`. Keep this. Do not add an ETag cache (a version tag that lets the browser keep a copy of a file). Self-repair and Preview swap files in place, and the gain on the local PC is small. Load the window as native ES modules, with no build. Stage 2 (Speed and a steadier window).
13. **No white first frame.** Add `<meta name="color-scheme" content="dark">` to `ui/index.html` and `ui/workshop.html`. Stage 2 (Speed and a steadier window).
14. **Shorter first run.** Today `runSetup()` in `ui/renderer.js` waits for `POST /api/setup`, which installs the engine before the Introduction. Start the engine install while the owner reads the Introduction and signs in. This removes about 6 minutes of waiting. Stage 7 (First run and AI connection).
15. **Guard the gains.** Add free speed-budget tests. One test keeps the UI byte total within 10% of a recorded budget. Unit tests cover the `ui/lib` helpers. Add a headless Edge smoke check: Edge with no visible window opens the page and finds no script error. Run both in CI (the automatic checks on every push) and in Workshop repairs. Stage 2 (Speed and a steadier window) adds the speed-budget tests and the `ui/lib` unit tests (items 2.7 and 2.8). Stage 5 (Quality measurement core and free test gates) adds the headless Edge smoke check (item 5.9), and the Workshop runs them.

### 8.3 Design work

1. **Fix the live window bugs.** In `ui/index.html` (lines 150-156), Send is the form's submit button. Enter submits the form, and `ui/renderer.js` (line 1240) turns that click into Stop while Falcon works. Make Send never stop anything. Show a separate Stop button only while Falcon is busy. A failed history load (line 977) leaves `chatsReady` false, so the message box and the microphone stay locked for good. Keep the window usable after a failed load. Escape anywhere in the window denies the open approval (line 1445). A failed approval answer is dropped silently (line 1439). Let Escape act only inside the prompt. Show a lost answer. Return focus after each answer. Stage 1 (items 1.14 and 1.15) fixes Enter and the failed history load. Stage 2 (item 2.1) fixes Escape, the lost answer and the focus.
2. **Interface rules.** Write `docs/interface-rules.md`. It covers tokens on `:root`, contrast of at least 4.5:1 for small text and close to 7:1 for answers, a type scale, 8 px spacing and radii of 8, 12 and 16 px. Every state shows an icon or a word as well as a colour. Every animation obeys reduced motion. Every new card gets a `?preview=` switch, like the switches at the end of `ui/renderer.js` today. Today `ui/style.css` has 10 tokens (lines 1-12), and many colours are raw `rgba()` values. Add semantic tokens such as `--card-bg`, `--danger-action`, `--state-done`, `--state-uncertain` and `--state-expired`. Use container queries (styles that follow the width of a box, not of the screen), with a break at 640 px. Stage 14 (Window comforts), item 14.1. Until then, new cards use the existing tokens in `ui/style.css`.
3. **Inline approval card.** Today the approval is a modal overlay with "Allow once" (`#approval` with `role="alertdialog"`, `ui/index.html` lines 351-364). Move it into the chat as a card, in a new `ui/cards.js` (item 3.7). Label the main button with the action's verb. Focus "Don't allow". Add a state chip: Working, Done, Not run, Expired or May have run. Show "You asked: ..." and which conversation asked. Show the card once per message sent. Stage 3 (Safety gate, part 1).
4. **Settings tabs as modules.** Today Settings has 5 tabs: AI key, Connections, Briefing, Learned and About (`ui/index.html` lines 187-193). Build each new tab as its own module. Safety (with My rules) and What I did come in Stage 6 (Safety gate, part 2). Spending comes in Stage 10 (Spending you can see and cap). In Stage 11 (Telegram and voice), Telegram becomes three short steps that fold into a connected panel. Today it has 10 numbered steps. Routines replaces Briefing in Stage 13 (Routines and reminders). Memory comes in Stage 15 (Memory, part A). Apps appears only if connected apps are built, in Stage 20 (Connected apps).
5. **Setup screen and AI chip.** Today the setup screen leads with a key field (`ui/index.html` lines 37-43), and ChatGPT sign-in comes second. Offer three large, equal choices, led by sign-in. Show a slim "Still getting ready" strip while the engine installs. Let the title-bar chip (`#mind`) show the AI's state in colour and words. Stage 7 (First run and AI connection).
6. **Honest failure rows.** Today the window says "I have lost my connection" for many failures (`ui/bridge.js` line 95, `ui/renderer.js` line 1218). Show one failure row with exactly one action button: Try again, Add credit, Use OpenAI instead or Settings. Add a folded "Details" line with secrets masked. In past chats, mark an interrupted answer "This answer was interrupted", with Ask again. Stage 8 (Work that survives and honest failures).
7. **Live line.** Show one present-tense line that names the action and the app, for example "Typing in Telegram" or "Reading the page". Switch finished steps to past tense. Give failed steps an icon and "Could not ...". Keep only the answer in `#reply`. Today the patience timer also writes steps and holding phrases there (line 1177). Do this work in `ui/steps.js`. Stage 9 (Control while Falcon works).
8. **Hand-off and Chrome cards.** Add a hand-off card ("Your turn in Chrome · bank.com"). Add a "Chrome is asking for permission" card. Each card has one main button and is never a modal. Stage 9 (Control while Falcon works).
9. **Stop from anywhere, and a queue line.** Add a top-centre Stop pill in Falcon's cyan. It never takes focus, and it hides when the screen locks. Show a "Next: ..." line for a request that the owner types while Falcon works. Stage 9 (Control while Falcon works).
10. **Tray and notices.** In `installer/tray.ps1`, show a status line and the next job. Add "Close Falcon's window" and "Turn Falcon off", with a plain warning. Keep private text out of every notification and notice. Mark a chat that received a result with a dot. Show "• Falcon: ready" in the taskbar title. Stage 12 (Background keeper, notifications and support).
11. **Readable conversation.** Today `.history` has `opacity: 0.55` (`ui/style.css` line 247). Remove opacity dimming from the history. Use muted tokens that pass contrast. Keep short answers centred under the orb. Show long answers left-aligned at 16-17 px, with line height 1.6 and a width of at most 38em. Today the values are 1.5 and 34em (lines 244 and 296). Show the owner's past messages as light, right-aligned bubbles. Stage 14 (Window comforts).
12. **Message box comforts.** Today the message box is a one-line `<input>` (`ui/index.html` line 154). Let Shift+Enter add a line. Save the unsent draft with `ui/lib/draft.js`. Never save text that looks like a key. Put the text back after a failure. Nod pattern: `src/web/lib/chat-draft.ts`. Stage 2 (Speed and a steadier window), item 2.6.
13. **Under answers, past chats and dialogs.** Add Copy, the time, links that open in the default browser with the host shown, and a folded Sources list. Let the past-chats panel fold away. Fold it by default below 640 px. Add search that forgives typos in Russian and Uzbek (`ui/lib/search.js`). Add rename in place and time dividers in long chats. Show "Chat deleted · Undo" for 8 s. Today a delete needs a second press within 4 s (line 1036). The paid Workshop step uses the browser's `window.confirm` (`ui/workshop.js` line 212). Replace it with a plain in-page dialog. The uninstall box in Settings > About already confirms inside the page. Stage 14 (Window comforts).
14. **Accessibility.** Today `#talk` has `aria-live="polite"` on the whole conversation (`ui/index.html` line 120), so screen readers announce every change. Stage 2 (item 2.3) removes it and adds a visually hidden status for steps and the final answer. Add `role="alert"` for failures. Return focus after every overlay. Use a roving tabindex in the Settings tabs (one tab is in the Tab order, and arrow keys move between tabs). Add real tooltips and tabular numbers for timers. Add forced-colors support (for Windows contrast themes). Today `ui/style.css` has no forced-colors rule. Stage 14 (Window comforts). Stage 14 also brings each card from an earlier stage in line with `docs/interface-rules.md`.
15. **Answer choices and set-up cards.** Add tap-to-answer chips under Falcon's questions. Add set-up cards with one Set up button. Each card adds to a short spoken answer and never replaces it. Stage 17 (Browser, answers and everyday guides).
16. **Falcon's own look and voice.** Keep the orb, cyan on dark, and the butler wording in English and Russian in every stage. Never show Nod's name, glyph, pink palette or idle words.

### 8.4 Structure

Today `ui/index.html` loads four classic scripts in a fixed order: `bridge.js` (125 lines), `voice.js` (323), `chats.js` (30) and `renderer.js` (1,628). The Workshop page loads `bridge.js` and `workshop.js` (238). The scripts share state through globals on `window`: `falcon`, `falconChatId`, `falconAddress`, `falconPlain`, `falconOpenWorkshop`, `falconLastRussian`, `falconAsk`, `falconSpeech` and `falconVoice`.

**The split.** In Stage 2 (Speed and a steadier window), split `renderer.js` into native ES modules. An ES module is a script file that imports and exports names. Load one entry module with `<script type="module" src="app.js">` in place of the four tags. Keep each module under about 400 lines. The page's content security policy (`script-src 'self'`) already allows module files from Falcon's own server. Edge supports modules, container queries, `content-visibility`, `IntersectionObserver` and `<dialog>` natively, so no build is needed. The proposed modules are:

| Module | What it holds | From `renderer.js` today (lines) |
|---|---|---|
| `ui/app.js` | Entry: screens, start and wake, event stream, summon, shortcut, quit | 1-15, 1447-1565 |
| `ui/setup.js` | Key helper (Settings imports it), setup progress, first launch, ChatGPT sign-in, Introduction | 233-281, 392-516, 1338-1392 |
| `ui/settings.js` | Today's Settings tabs, update, uninstall, voice choice | 17-231, 283-390, 1318-1336 |
| `ui/talk.js` | Send, reveal, `plainSpeech()`, archive, voice glue | 518-521, 1070-1316 |
| `ui/steps.js` | Live steps, receipt line, skill tiles, today counts, wide view | 726-971 |
| `ui/media.js` | The small "what Falcon did" labels, Scout, dossier, file buttons, pictures and videos | 523-724 |
| `ui/chatlist.js` | Past-chats panel, and opening a past chat | 973-1068 |
| `ui/cards.js` | Approval prompt, which becomes the inline card in Stage 3 (item 3.7) | 1394-1445 |
| `ui/preview.js` | The `?screen=`, `?waited=`, `?preview=`, `?orb=` and `?tab=` design switches | 1503-1511, 1566-1628 |

Add small tested helpers in `ui/lib`: `follow.js`, `prefs.js` and `draft.js`. Stage 14 adds `cache.js` and `search.js`. `prefs.js` wraps the five `localStorage` keys that the code reads and writes with try/catch today (`falcon-chrome`, `falcon-mind`, `falcon-live-voice`, `falcon-wide` and `falcon-today`). Change `bridge.js`, `voice.js`, `chats.js` and `workshop.js` to modules that export names instead of setting globals. `bridge.js` must keep working for both pages. `test/chats.test.js` loads `ui/chats.js` with `vm.runInNewContext` today, so change that test to an `import`. Each module keeps its own small state object in place of React-style hooks. The few shared values (`busy`, `callMe` and the current chat) move to one small shared module. Split one module at a time. Check every `?preview=` switch after each step. Several sessions edit the Falcon folder at once, so land the split quickly.

**The `h()` helper.** `renderer.js` has 64 `createElement` calls today. Most of them are followed by lines that set a class, a text and children. Add a short `h(tag, props, ...children)` helper in `ui/lib/h.js`:

```js
// ui/lib/h.js: make an element. Strings become text nodes, never HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (/^(innerHTML|outerHTML|srcdoc)$/.test(key)) throw new Error(`h(): ${key} is not allowed`);
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}
```

For example, `h('button', { type: 'button', className: 'ghost small-btn', onclick: undo }, 'Undo')` makes the Undo button in one line.

**Text only, never HTML.** Today no file in `ui/` uses `innerHTML`, `outerHTML` or `insertAdjacentHTML`. Model text, page text and file names reach the screen through `textContent` or text nodes. Keep this rule in every new module. `h()` turns each string child into a text node. Add a free test that fails if any of those three names appears in `ui/`. Dossier pages stay in their sandboxed frame, with their own content security policy (`/api/dossier/view` in `src/app/server.js`).

**Which files the server sends.** Today `UI_FILES` in `src/app/server.js` (lines 27-37) is a fixed map of 9 paths. Each new module needs a new entry. A missing entry gives a 404, and the window breaks. Replace the map with a checked rule, in the same change as the first module:

- `/` serves `index.html`, and `/workshop` serves `workshop.html`, as today.
- The server sends any other GET path only if it resolves inside `ui/`, has no part that starts with a dot, and ends in `.js`, `.css`, `.html` or `.png`.
- `.js` files go out as `text/javascript`, because Edge refuses a module with another type.
- Every answer keeps `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- A free test checks that the server sends every file the page imports. The same test checks that `..` paths, dot files and other file types get a 404.

**Why the split comes before any new panel.** Stage 2 lands the split before any new panel is built, for these reasons:

- The new panels would all grow a file that already has 1,628 lines. They are the approval card (Stage 3), Safety (Stage 6), Spending (Stage 10), Routines (Stage 13) and Memory (Stage 15).
- The Workshop writer and reviewer change and test small files more safely than one large file.
- Several sessions edit the Falcon folder at once. Small files give fewer edit conflicts.
- Modules can be tested in Node without a window, as `test/chats.test.js` does today.

The split is for maintenance and for self-repair, not for load speed. On the local PC, the load gain is small.

### 8.5 What we do not take from Nod's window

Nod's window is a React app (`src/web`, 269 files). Falcon takes its behaviour and patterns, not its parts. Section 8.2 names each pattern that Falcon takes, with its Nod file.

- **React and react-dom.** They need npm packages and a build step, and they slow the first paint in the Edge app window. Falcon keeps a small state object per module in place of hooks.
- **Radix UI dialogs and popovers.** They are npm packages, and they lead to modals. Falcon puts cards inline in the chat. It uses the native `<dialog>` for the few plain dialogs.
- **Vite and Tailwind CSS.** Both need a build step. Falcon keeps one plain style sheet with tokens on `:root`.
- **The Tiptap rich-text editor.** It is a large set of packages for rich text. Falcon's message box stays plain text, with Shift+Enter for a new line.
- **react-markdown.** Falcon speaks in plain sentences. `plainSpeech()` removes formatting marks, and text goes on screen through `textContent` only.
- **lucide-react icons.** Falcon keeps his own short SVG paths (`ICONS` in `ui/renderer.js`).
- **Nod's analytics client** (`src/web/lib/analytics-client.ts` and related files). Falcon's speed marks stay on the PC.
- **Nod's look and words.** Falcon never uses Nod's name, its glyph (`src/web/components/brand.tsx`), its pink brand colour (`--brand-pink`) or its playful idle phrases (`src/web/components/live-line.tsx`). Falcon keeps the orb, cyan on dark and his calm butler wording in English and Russian.

## 9. Licence and attribution

Nod uses the Apache License, version 2.0 ("Apache-2.0"). This is a permissive open-source licence: it lets Falcon copy, change and ship Nod's code. In this plan, "port" means to rewrite Nod's TypeScript as plain JavaScript or PowerShell. A ported file is a changed copy, so the licence applies to it. Falcon has no licence file today. Its `NOTICE` file (a text file that lists credits and licences) holds only the MIT licence text of the engine.

### 9.1 What Apache-2.0 asks

Section 4 of the licence sets four conditions. They apply to each copy of Falcon that contains copied or ported Nod code.

- **(a) A copy of the licence.** Each person who gets Falcon must also get the licence text.
- **(b) A notice in each changed file.** Each file that contains changed Nod code must say clearly that it was changed.
- **(c) The original notices.** Copied code keeps its copyright, patent, trademark and attribution notices. A notice that applies to no part of Falcon can go.
- **(d) The NOTICE text.** Nod ships a `NOTICE` file. Falcon must include a readable copy of the notices in it that apply to Falcon. The usual place is Falcon's own `NOTICE` file. Falcon may add its own notes next to them.

Section 4 also lets Falcon add its own copyright to its changes. Section 6 gives no right to Nod's names or marks. The only exceptions are a description of where the code comes from and the copy of the `NOTICE` text. Thus "Nod" and "n8n GmbH" appear only in `NOTICE` and in code headers. This use is required and acceptable, because it names the source only to give credit.

Ported prompt wording is also covered by the licence. Examples are `withdrawnRequest` and `previousFailure` in `src/runtime/prompt.ts`, and `confirmedOutcome` in `src/server/approvals.ts`. A rewrite in Falcon's voice is good practice, not a legal need. The credit in `NOTICE` is enough.

### 9.2 Rules

1. Add `LICENSES/Apache-2.0.txt` with the full licence text, copied unchanged from Nod's `LICENSE`. This satisfies 4(a).
2. Refer to `LICENSES/Apache-2.0.txt` from `NOTICE`.
3. Add to `NOTICE` only the pertinent Nod lines: "Nod", "Copyright 2026 n8n GmbH" and "This product includes software developed at n8n GmbH (https://n8n.io/)". This satisfies 4(d).
4. Do not copy the Nod `NOTICE` paragraphs about the GPL speech parts or the Agent Plugins schemas. Falcon contains neither part, and a copy would wrongly suggest that it does.
5. List in `NOTICE` each Falcon file that contains adapted code or adapted prompt wording. Add the file to the list in the same commit that adds the adapted part.
6. Put a header line at the top of each code file and PowerShell file that contains copied or ported code. Use this form: `Adapted from Nod <path> (Apache-2.0); changed: <what>`. This satisfies 4(b).
7. Never put the header, or the name Nod, in `AGENTS.falcon.md`, `SOUL.md`, `SKILL.md` bodies or any other file that the model reads. Such text costs tokens on each request, and the model can repeat the name. The `NOTICE` list gives the credit for these files.
8. Never copy `src/providers/local-speech/phonemizer-worker.ts` or the bundled speech components (listed in Nod's `desktop/licenses/speech.md`). They are GPL-3.0-or-later. This licence requires that a program that includes the code uses the same licence. Falcon's voice items use only cloud services and the browser's own voice.
9. Keep each notice that is in copied code (4(c)). Nod's `NOTICE` names no GPL parts other than the speech parts. The critic's search of the Nod files that the plan ports found no other third-party licence headers. The two files with such headers, `src/shared/password-import.ts` and `src/web/components/presentation-cards.tsx`, are not ported.
10. Do not use Nod's or n8n's name, logo, pink palette, idle words, `io.n8n.nod` namespace or "Vault" wording in the product. This applies to the window, the prompts, file names, app folders and the website. Falcon uses its own names, such as "My rules", "What I did", "Memory" and "Routines".
11. Keep the licence header of each third-party piece that Falcon brings in next to Nod code, such as the small MIT QR encoder in `ui/qr.js`. Add one `NOTICE` line for each such piece.
12. Do not copy pieces that need npm packages (`libphonenumber-js`, `tldts`, `parse5`, `zod`, `pg`, React), even where the licence allows it. Rewrite the small parts by hand.
13. Docs pages may follow the structure of Nod's docs. Write all their text new.
14. Keep the credit for the engine in `NOTICE` as it is today.

Examples of header lines:

```js
// Adapted from Nod src/server/feedback-log.ts (Apache-2.0); changed: types removed, node:fs and node:crypto only, Falcon paths and limits.
```

```powershell
# Adapted from Nod src/server/computer-use.ts (Apache-2.0); changed: systemShortcut() rewritten in PowerShell for apps.ps1.
```

Each file in the first list of the `NOTICE` block below gets this header. The PowerShell twin of `keepout.mjs` gets it too.

### 9.3 The NOTICE block

Add this block at the end of `NOTICE`, after the licence text of the engine. Put the same dashed separator line before it that `NOTICE` uses today. Item 0.1 adds the block with the files that exist at that time. Each later stage adds its own files in the same commit. The block below shows the lists with the files that the stages name today. The lists are not final: the licence test (9.4) compares them with the header lines, so a stage cannot forget a file.

```text
Nod
https://github.com/n8n-io/nod (commit 4178ac0)

Falcon contains code and prompt wording adapted from Nod. Falcon changed
these parts. Nod is licensed under the Apache License, Version 2.0. The full
licence text is in LICENSES/Apache-2.0.txt.

These attribution notices from the NOTICE file of Nod pertain to Falcon:

    Nod
    Copyright 2026 n8n GmbH

    This product includes software developed at n8n GmbH (https://n8n.io/).

Falcon files with adapted code. Each file starts with a line in this form:
"Adapted from Nod <path> (Apache-2.0); changed: <what>".

    src/app/redact.js
    src/app/failures.js
    src/app/journal.js
    src/app/timing.js
    src/app/quiet.js
    src/app/openrouter-signin.js
    src/app/systemca.js
    src/app/updater.js
    falcon-agent/engine-addon/guard.js
    falcon-agent/engine-addon/quiet.js
    falcon-agent/engine-addon/pagediff.js
    installer/tray.ps1
    falcon-agent/skills-common/untrusted.mjs
    falcon-agent/skills-common/keepout.mjs
    falcon-agent/skills-windows/apps/apps.ps1
    falcon-agent/skills-windows/files/move.ps1
    scripts/quality/spend.mjs
    scripts/quality/aggregate.mjs
    scripts/quality/gate.mjs

Falcon files with adapted prompt wording. These files have no header line,
because the AI model reads them:

    falcon-agent/AGENTS.falcon.md
    falcon-agent/SOUL.md
    falcon-agent/skills-common/inbox/SKILL.md
    falcon-agent/skills-common/calendar/SKILL.md
    falcon-agent/skills-common/files-guide/SKILL.md
    falcon-agent/skills-common/reminders/SKILL.md
    falcon-agent/skills-common/noticing/SKILL.md
```

Add the PowerShell twin of `keepout.mjs` to the first list when its stage fixes its path.

### 9.4 The licence test

`test/licence.test.js` is a free unit test. It does these checks:

- It reads every file in `ui/` and the `.md` files in `falcon-agent/` (`falcon-agent/*.md`, and the `SKILL.md` guides in its subfolders).
- It fails on the whole word `Nod`, case-sensitive (`\bNod\b`). Thus the English word "nod" passes.
- It fails on any `n8n`.
- It does not check `NOTICE`, `LICENSES/` or the header line at the top of a code file.
- It fails if phonemizer code or a GPL licence header appears in any file of the repository.
- It fails if a file has the "Adapted from Nod" header line but is not in the first `NOTICE` list, or if a listed file has no header line.

Plans in `docs/`, such as this one, may name Nod. The name check does not read them.

## 10. What we do not take from Nod

| Part of Nod | Why not |
|---|---|
| The AI trust checker, the decision models, and a model call for each turn, action or learned method (recall planner, curator, status line writer) | Each call adds delay and AI credit to every turn, which breaks the speed and ask-before-spending rules. The fixed-rule gate gives most of the value for free. So do taint (a mark on a conversation after Falcon reads outside content), `readTools` lists, free word scoring and cards with the owner's words. |
| The AI privacy check for each email (the sign-in mail check), the `parse5` mail reader, and a regex scrubber for sign-in codes in page snapshots | Each email costs an AI call, and `parse5` is an npm dependency. A regex (a text pattern) is fragile over page snapshots. The inbox guide's rules and a best-effort mask do the job. |
| The phrase-list classifier for prompt injection (outside text that tries to give orders to the AI), and the engine's "auto" exec reviewer as a defence | Phrase lists miss new wording. The reviewer reads the same page text, so the same text can fool it. |
| A second relevance-check model call before watch runs | The trigger-script check is free. A second call adds cost, and no measurement shows a need. |
| Model-written channel notices, model-picked welcome suggestions, and a model call to choose the language of the reply voice | Each one costs AI credit. Fixed English and Russian text and a check of the alphabet do the same for free. |
| PostgreSQL, `pg-boss`, row locks, leases, database ledgers, Postgres message tables and the bundled PostgreSQL | A database server needs Docker or a service install. Falcon uses small JSON and JSONL files (one JSON record on each line) with lock-and-rename writes, an in-memory run registry and the engine's own state. |
| Nod's agent loop: the Pi runtime, codemode, compaction (the shortening of a long conversation to make room) and fallback | The engine owns Falcon's loop. It already has steering, retries, fallbacks and compaction. |
| React, Radix, Vite, Tailwind, TipTap, Fastify, `zod` components and routes, `libphonenumber-js`, `tldts`, and list virtualisation libraries | Falcon rules out npm dependencies and a build step. Falcon rebuilds the behaviour and wording in vanilla JavaScript and rewrites small parts by hand. Long history loads in pages, not in a virtual list. |
| The Electron shell, the packager, and the NSIS installer with paid code signing | They mean about 100 MB, extra dependencies, admin requests or yearly certificates. The PowerShell one-line install, a Node keeper and a signed manifest (a small file that describes each release) cover the same needs. |
| The Docker workspace, Docker or WSL runtimes, a separate Chromium, the network proxy and containers for each owner | Falcon rules out Docker and admin rights. Falcon drives the owner's own signed-in Chrome. |
| A precompiled `apps.ps1` DLL by default, the agent-desktop native binary and the Electron overlay | Smart App Control (a Windows 11 feature that blocks unsigned programs) blocks them on this class of PC. PowerShell UI Automation and a WinForms pill cover the needs. |
| Payments, saved cards, CVV entry, password CSV import, and 2FA codes outside a vault | The risk is too high for a non-technical owner. The owner types card details on the page. |
| An environment-variable vault key, Electron `safeStorage` and POSIX key-store checks | Non-technical owners cannot use them, and they mean nothing on Windows. If Falcon ever builds a store, it uses DPAPI (the encryption that Windows gives to each user account). |
| A key hand-over file, tier-based repricing, seven thinking levels, several accounts for each provider, a 40-provider catalogue, and local model servers as a main option | A key file can leak. The rest is needless complexity for one home user. Local models are slow and less safe on ordinary laptops. OpenRouter sign-in and tested models for each provider cover the need. |
| Falcon's own ChatGPT sign-in without the engine's console, and a change of AI by a request in chat | The risk is high for a small gain. The Cancel button, a clearer wait and the "Which AI does what" sentences cover the need. |
| A cheaper "light" briefing model on OpenAI keys only, and growing retry waits for automatic work | The cheaper Luna model failed Falcon's safety test. Falcon schedules only one daily job, so the briefing pauses while the key is dead. |
| A model picker for each routine, a global "what should Falcon tell you about" box, and an unanswered-count hook | They are too technical, or of little value without broad app sources. Falcon uses the cheapest tested model with a stated monthly cost. Each watch holds its own condition. |
| A separate "automatic preparation" allowance next to the monthly limit | Two budgets would confuse a non-technical owner. One monthly limit plus a background allowance for watches is enough. |
| Nod's hand-written WinAnsi PDF, and hidden amounts under a ChatGPT plan | The PDF cannot show Cyrillic or Uzbek letters. A hidden limit control could hide a limit that still applies. Edge prints HTML to PDF, and plan usage gets a label. |
| Telemetry, analytics, trace sharing, Customer.io, PostHog and the n8n feedback collector | The repository is public, and Falcon promises that nothing leaves the PC. Diagnostics stay in a local file, and the owner decides to send it. |
| Automatic sending of problem reports, and redacted chat text in reports by default | Falcon has no private place to receive reports. A token in a public repository is not secret. Reports leave out chat text. |
| Server-side burst coalescing, prompt-cache keep-warm and nightly paid quality runs | They slow the first message, or they spend credit in the background without asking. |
| Silent eviction of learned methods, and background learning on by default | A non-technical owner would lose methods and not notice. Learning that is on by default spends credit without asking. |
| Composio, n8n's hosted connection service, Nod's own MCP client and OAuth, sealed CLI runners and local stdio servers | Mail and app content would pass through outside companies. Setup needs accounts and keys, and npm dependencies are ruled out. The engine already has an MCP client (MCP is a standard way to connect an AI to outside apps). Falcon considers only remote HTTPS apps, and only if the owner chooses them. |
| The n8n app, background app watching, inbox polling, and automatic resume after app sign-in | These are developer tools, or they spend credit without asking. Falcon shows a "Carry on?" button and does not resume by himself. |
| WhatsApp, for now: Nod's WhatsApp Business connection, the engine's WhatsApp channel and Meta's Cloud API | The engine route uses an unofficial client that puts the owner's WhatsApp account at risk and needs `ffmpeg`. Meta's route needs a business number and a public webhook (an internet address that a service calls). Nod's WhatsApp Business connection is a business tool. Owners use Telegram today. Look again if an owner asks. |
| Telegram webhook mode | It needs a public HTTPS address. The engine's long polling (the engine asks Telegram for new messages again and again) and its delivery suit a home PC. |
| Direct ElevenLabs voices, waveform drawing, stickers, map cards and agent emoji reactions | They add another account for the owner to manage, or they add little value to a calm, voice-first assistant. At most, Falcon tries the "eyes" reaction that means "working on it". |
| The GPL-3.0 local speech components: `phonemizer-worker.ts` and the bundled speech parts | GPL-3.0-or-later code must never enter Falcon. Voice uses cloud and browser voices only. |
| A multi-step browser script in one call (`browser_run`, with its sandbox), and the engine's batch action on the owner's Chrome | The engine docs say that batch does not work on the "user" profile (the owner's Chrome). A measurement of the engine's Code Mode covers the goal of fewer round trips. |
| Efficient snapshot mode as the default, and recovery hints through `tool_result_persist` | Efficient mode needs a CDP WebSocket for each tab (CDP is Chrome's remote-control channel), and Falcon's Chrome connection does not have one. `tool_result_persist` changes only the stored transcript, not what the model sees. |
| The passkey-disabling script, AI CAPTCHA attempts, remote live view, parallel subagent tabs and locale emulation | Nod built them for a hidden browser that the owner cannot see. In the owner's own Chrome, they would break passkeys or site terms, or repeat what the owner can already do on the same screen. |
| Nod's computer-readiness waiter, and a copy of its clipboard file handling | The waiter tracks Nod's private container. Falcon calls the engine's `computer.status` probe, and keeps every clipboard format that he can copy. |
| LLM failure diagnosis, interactive human review with kappa scores, a statistical verdict on self-repair cards, sharding and Docker test runners | The cost and setup are too large for about 25 cases, one developer and owners who wait for repairs. Self-repairs get only a cheap rerun of the coded safety checks. |
| Full LongMemEval-S and WhisperBench runs | Each run costs about $55-350 and takes hours, on the maker's credit. Falcon uses small cases of its own size. |
| Vitest, Prettier, Oxlint, Bun checks, Lefthook, Dependabot and the Semgrep container job | They are npm dependencies, or tools with no benefit to the owner. `node --check`, the PowerShell parser, an architecture test and CodeQL default setup replace them. |
| The in-memory UI file cache with ETag | The gain on 127.0.0.1 is very small. Self-repair swaps files in place, so the cache could serve old code after an approved repair. |
| A pause of every animation on `visibilitychange`, event-stream backoff and keepalive | Chromium already stops drawing hidden windows, and the window token changes at each server start. Fixes to the real repaints and a plain "open Falcon again" message help more. |
| An in-window picture viewer, the mouse back button through the History API, thumbs up or down, a light theme, and Ctrl+N for a new chat | Low value, a clash with token handling or with Edge's own Ctrl+N shortcut, or not wanted yet. Ctrl+Shift+O starts a new chat. |
| A "Start at sign-in" switch, a second engine restart loop, and logic inside `tray.ps1` | The engine starts from its own scheduled task, which already restarts itself. The Node keeper does the work and can be tested. The tray only reads a state file. |
| Resumable downloads, Sigstore checks on owners' PCs, macOS, Flatpak and RPM updaters, and the remote-server mode | The package is about 1.3 MB, owners use Windows, and everything runs on their own PC. The signed manifest is the check on the owner's PC. |
| Automatic deletion of orphaned engine data, and owner-only permissions on Falcon's data folder | The engine holds the owner's memory and keys. Changed permissions could break Codex and the engine. |
| Nod's branding, logo, pink palette, idle words, competitor page, "Vault" naming and the `io.n8n.nod` namespace | The licence gives no right to Nod's names and marks (section 6), and this plan rules them out. The wording also does not fit Falcon's calm voice. |

## 11. Risks

1. **Engine hook changes.** Hooks are points where the engine calls add-on code. `before_tool_call`, `agentToolResultMiddleware`, `llm_output`, `before_agent_reply`, `message_sending` and the approval events can change between engine versions. Mitigation: `test/engine-contract.test.js` pinned to the installed engine, trials on a branch first, and releases only through the pinned channel.
2. **Missing add-on settings.** The add-on needs `plugins.entries.falcon-words.hooks.allowConversationAccess` and declared contracts. Without them, spending reads zero and the gate sees nothing. Mitigation: the "spending tracking is off" check and the contract test catch a missing setting.
3. **Owner-run detection.** Window runs may not carry `senderIsOwner`. A wrong fallback then blocks ordinary work, or it lets background runs act. Mitigation: the Stage 0 spike (a short trial on a branch) settles this before `guard.js` is switched on.
4. **ChatGPT sign-in (the Codex harness).** The Codex harness is the engine's route for ChatGPT sign-in. There, hooks may only block, the middleware may not apply, and usage may come in another form. Mitigation: a separate test path for the gate, and a plain statement to these owners if they get less protection.
5. **A gate bug blocks everything.** `guard.js` fails closed by design: when it has an error, it blocks the action. A kill switch is a switch that turns the gate off. Mitigation: a window-only kill switch, a "Safety checks paused" banner, and one week on a branch before the release.
6. **Question fatigue.** Too many cards make a non-technical owner tap Allow without reading. Mitigation: free preparing steps, one question for each message, and a wider gate only on evidence from the activity log.
7. **Rules growth.** The deployed `AGENTS.md` is about 43.6 KB. With `SOUL.md`, `IDENTITY.md` and `USER.md`, the start files total about 47,700 characters, and the engine cuts them off above 60,000 in total. Mitigation: each rules item replaces lines, guidance goes into skills, and a test fails above about 52,000 characters.
8. **Exact tool names.** The tool allowlist (the list of tools that the engine permits) and the app tools need exact names. A change needs an engine restart. Mitigation: a tested rebuild of the list when add-ons or apps change, so that a new app cannot silently break reminders or trigger scripts.
9. **Releases become mandatory.** After Stage 0, nothing reaches owners without a published release. `main/package.json` must still show the latest released version for 0.4.x clients. CI is the set of automatic checks on GitHub. Mitigation: no automatic idle installs before rollback, the update lock, the test channel, the CI upgrade tests and the release gate exist.
10. **Parallel sessions.** Several sessions edit the Falcon folder at once. Large changes to many files (`server.js`, `renderer.js`, `install.ps1`, `AGENTS.falcon.md`) will conflict. Mitigation: one branch for each stage, a quick landing of the module split, and small commits.
11. **AI credit for verification.** Quality runs, the release gate (about 160 requests), drills, voice checks, the voice-note test and the OpenRouter sign-in test spend the maker's credit. Mitigation: an estimate before each run, and no run without the maker's yes.
12. **The separate quality engine.** All paid tests depend on it. If a second engine cannot run next to the "Falcon Engine" start-up item, the fallback needs approvals that carry a session field, which is unproven. The engine's browser may also refuse the 127.0.0.1 practice sites. Mitigation: proof of the quality engine on a branch before later stages with paid tests, and no memory cases on the real engine until then.
13. **Windows specifics.** UI Automation adds 0.1-0.4 s. Smart App Control or antivirus may block `Add-Type` and power requests. Folder renames fail while antivirus holds files. Wake timers are often off on battery and on Modern Standby laptops. GitHub runners run as administrator. Mitigation: UI Automation only where needed, quiet failure with one log line, rename retries, "best effort" wording, and CI with `-AllowAdmin` plus a standard-user job.
14. **Engine output changes.** Engine error wording and JSON output change between versions: credit errors, Chrome attach timeouts, `mcp status`, `models auth list`. Mitigation: loose matching, the generic fallback, and test fixtures pinned to 2026.11.5.
15. **Two writers on one file.** The window server and the add-on inside the engine share the outbox, nudge and ledger files. Mitigation: lock-and-rename writes (a temporary file, then a rename over the old one), one writer for each file, or one JSONL line for each item.
16. **Redaction is best effort.** Redaction (the removal of secrets from text) can miss something. Mitigation: logs, problem reports and notifications record facts, not message text, and the owner can read a report before sending it.
17. **The "Proactive check" match.** The Stage 1 fix finds the engine-created job by its name and shape, and a future engine could rename it. Mitigation: a strict match that changes nothing when it is unsure, and a new confirmation by the idle-spend check after every engine update.
18. **Unproven sign-in paths.** OpenRouter sign-in, the `operator.admin` and `operator.pairing` scopes, and app sign-in inside the engine are all unproven. Mitigation: a branch spike for each, with a fallback: key paste, the CLI routes, or an engine stop with a plain warning.
19. **Effort.** The plan is about 417 developer-days, and the first code-level gate comes after about 70 days. The conditional stages are connected apps, Memory part B and the nudges in the watches stage. Mitigation: no later stage before the gate and the quality engine are proven, and the conditional stages may be skipped.
20. **Encryption limits.** The agent runs as the same Windows user as the owner, so DPAPI-encrypted files do not protect against a misled AI. Mitigation: the privacy and safety pages claim no more than that.

## 12. Decisions for the owner

Each question needs an answer before the related stage starts. Some questions are about the maker's work. The others set what Falcon does on each owner's PC. Each question has a recommended answer and its reason.

### Spending

1. Should Falcon switch off the engine's hidden 30-minute "Proactive check" and the nightly dream job on every owner's PC now?
   Recommended: Yes. Both spend AI credit without a request, and the Proactive check sends messages. Falcon disables the Proactive check, never removes it, and keeps its id for a later "Notice things for me" switch.
2. Should Falcon remove the backup model that setup adds without asking, so that the owner can add one knowingly in Settings later?
   Recommended: Yes. For an OpenAI key, the backup can cost about ten times more, and Falcon uses it without asking. The engine still retries short-lived errors by itself.
3. Which spending defaults should Falcon use? Monthly limit: $20, or none until the owner sets one. Check-in for each request: $1 (Nod uses $5). Cap for one repair: is $2, the value in the self-repair plan, still right?
   Recommended: $20 a month, $1 for each request, and $2 for each repair. The plan's rule is no AI spend without asking. The limit is soft, so the OpenRouter key limit stays the hard stop.
4. Will the maker approve a few cents to a few dollars of AI credit for the tests in this plan? These are quality runs, a voice-note test, an OpenRouter sign-in on a test account, the voice rules check and browser drills.
   Recommended: Yes, one run at a time. Each run shows an estimate and a cap first. Without these tests, voice notes and OpenRouter sign-in stay unproven.
5. Should the maker create a separate OpenRouter key with its own spending limit, only for quality runs?
   Recommended: Yes. A limit on the key is a hard cap that OpenRouter enforces. It also keeps test spend apart from daily use.
6. Which background allowance should watches get ($1 a month suggested; Nod uses $5)? Should "Notice things for me" stay off until the owner turns it on?
   Recommended: $1 a month, and the switch stays off. Watches spend credit while nobody looks, so a hard cap in code keeps the promise to ask first.

### Safety and approvals

7. Page scripts in the owner's Chrome: should Falcon turn them off completely, or ask each time he wants to run one?
   Recommended: Off completely. Otherwise a prompt-injected page could make the AI run JavaScript inside Gmail or a bank page. If a learned method needs scripts, the gate allows them only on the engine's own browser profile.
8. Sending in chat apps: may the approval card replace Falcon's spoken "Shall I send it, sir?" Each message then has one question instead of two.
   Recommended: Yes. The plan's rule is one question for each risky step. Two questions for each message cause question fatigue.
9. Clicks that commit something, such as Send or Submit, are measured for two weeks first. Should a "Press Send?" card then also appear in the owner's own runs with no outside content? Or only in background runs and runs that read outside content?
   Recommended: Only in background runs and runs that read outside content, unless the two weeks of numbers show a need. The gate widens only on evidence from the activity log.
10. Approvals on the phone: may the owner approve non-critical actions from Telegram, while deletes, installs and settings always need the computer?
    Recommended: Yes. Today a Telegram request that needs a yes waits unseen. The engine accepts only a button or `/approve`, so a voice note can never count as a yes.
11. May the owner answer approval cards by voice with a plain yes or no for everyday actions, while critical actions always need a click?
    Recommended: Yes. The match is exact, and it works only while a card shows. Falcon is voice-first, and critical cards stay click-only.
12. When the owner sends a new message while an approval card is open, should the card close as "no"?
    Recommended: Yes, but only for a message in the same conversation. The card then shows that the action did not run. A "no" from another conversation would surprise the owner.
13. The Windows Settings app: should Falcon only look at it and use quick shortcuts (volume, wallpaper, Bluetooth), or should the gate block it completely?
    Recommended: Look and quick shortcuts only. Owners ask for these everyday changes. View-only mode stops Falcon from changing other settings.
14. Typed card numbers: should Falcon offer "Send anyway" only for bank account numbers (IBAN), or for everything?
    Recommended: Only for an IBAN. Falcon never needs a card number or a key, but an IBAN can be a normal part of a message.
15. The engine saves memory automatically before compaction (when it shortens a long conversation to make room). Should Falcon switch this off, or keep it but block it after Falcon has read outside pages?
    Recommended: Keep it, and block it after outside pages. The taint rule in Stage 6 already blocks memory writes in tainted sessions, so the owner keeps the benefit without the poisoning risk.
16. Should rules trimming shorten style and wording blocks on measured evidence, but never touch safety rules?
    Recommended: Yes. The rules go into every request, so shorter rules make Falcon faster and cheaper. Small samples can mislead, so safety rules stay.

### Window and work

17. Closing the window: should work continue until it is done, so that only an explicit stop ends it? Or should a closed window stop work, as today?
    Recommended: Work continues. A finished answer then lands in the chat even after a reload or a close. A one-time note tells the owner how to stop Falcon.
18. Tray: should Falcon add "Turn Falcon off..." that really stops Telegram and the briefing, and rename today's Quit to "Close Falcon's window"?
    Recommended: Yes. Today the owner has no way to really stop Falcon and no hint about what keeps running. The warning names the jobs that will stop.
19. Reminders and routine results: should Falcon show them as a Windows notification and in the window, and also in Telegram when it is linked?
    Recommended: Yes. A reminder that goes only to an unlinked Telegram is lost. The window keeps a copy, because Focus Assist can mute notifications.
20. Desktop control warm-up: should it start at the first app step of a request, or stay ready at all times at the cost of memory?
    Recommended: At the first app step. This removes most of the wait of up to a minute. A warm-up at window open costs CPU on slow PCs.
21. Waiting display: should Falcon keep the seconds counter, or show quiet minutes plus "Waiting for <AI>" after a silent minute?
    Recommended: Quiet minutes plus "Waiting for <AI>". The plan drops the rewrite each second to keep idle CPU low. The live line already says "Waiting for the AI service" after a quiet minute.
22. The idle orb: should the rings turn at all times, or rest while the window is not in front?
    Recommended: Keep them turning. The orb's look is part of the product. The idle rings use transform-only animation, which fits the idle-CPU target.
23. Long answers: should an answer longer than two lines switch to left-aligned text with more space between lines? A before-and-after view comes first.
    Recommended: Yes, after the before-and-after check. Long centred text is hard to read. Short answers stay centred under the orb.
24. Past chats panel: should it be folded away by default in the narrow window, with a button to open it?
    Recommended: Yes. In the default 520 px window, the panel takes about 200 px of the conversation's width.
25. Attachments: should the owner be able to paste pictures and files, although pictures cost more AI credit for each request?
    Recommended: Yes, with a plain note about the cost. "What is this error?" with a screenshot is a natural request, and today it is impossible. Attached documents are marked as outside content.
26. Answer cards for lists and facts: are they worth the extra tokens for each answer that uses them, with two card types first?
    Recommended: Yes, with two types and a measurement of the extra tokens. Prices, options and schedules become readable on screen, and the spoken answer stays short.
27. The engine's question tool (`ask_user`) may not be offered to Falcon's window. In that case, may Falcon add a small hidden line to each window request, so that he can offer tap-to-answer choices?
    Recommended: Yes, but only after the spike shows that `ask_user` is not offered, and never in `AGENTS.falcon.md`. A size test keeps the line small. A tap is easier than typing for a non-technical owner.

### Telegram and voice

28. Telegram voice notes for OpenRouter owners: should Falcon understand them by default, or only after each owner agrees to the small cost for each minute?
    Recommended: Only after the owner agrees, with the price for each minute shown on the switch. The plan's rule is no AI spend without asking. The OpenRouter price must be confirmed first.
29. Should Telegram answer a voice note with a voice note by default, with the free Microsoft British voice?
    Recommended: Yes, "After a voice message". It costs nothing, and an owner who sends a voice note expects to hear the answer. The text still arrives if the free voice fails.
30. Should Falcon try an "eyes" reaction on each Telegram message while he works? The setting applies to every direct chat.
    Recommended: Yes, as a trial on a branch. Keep it only if it feels calm.
31. Should WhatsApp wait until an owner asks for it?
    Recommended: Yes. The engine route puts the owner's account at risk, and Meta's route needs a business number. Owners use Telegram today.
32. Should Falcon keep the PC awake while it is plugged in and Telegram or the briefing is set up? Should he also wake it just before routines (best effort, no admin)? Should this be on by default?
    Recommended: Yes, on by default, with switch text that says "best effort". A sleeping laptop silently stops Telegram replies and the briefing. The text also says that a closed lid still lets the PC sleep.
33. Quiet hours: should they be on by default from 22:00 to 08:00 for anything Falcon sends on his own? Reminders and the briefing still arrive on time.
    Recommended: Yes. Nothing that Falcon does on his own should wake the owner at night. Only a code rule at the send point guarantees that.

### Setup and updates

34. Engine download on first run: should it start as soon as the setup screen opens (fastest), or only after the owner ticks the consent box?
    Recommended: At once, and the welcome text says so. It removes about 6 minutes of waiting. The engine is part of the Falcon install that the owner chose, and nothing is configured before the tick.
35. Does the maker ever install Falcon on an owner's PC in person? That would make a key hand-over file worth a new look.
    Recommended: If not, keep the key hand-over file out. A key file can leak, and OpenRouter sign-in covers the need.
36. After the safety work lands, should Falcon install updates by himself when idle, on by default with a switch? Or only when the owner presses Update?
    Recommended: By himself when idle, on by default. Today owners get fixes only if someone presses Update. It must wait for the rollback, the update lock, the test channel, the CI upgrade tests and the release gate.
37. Should the maker keep a private signing key offline, with a backup, so that each owner's Falcon accepts only releases that the maker signed?
    Recommended: Yes. Installed copies then accept only signed releases, even if the GitHub account or a download is tampered with. The backup key stops a lost key from blocking updates.
38. Should the installer refuse a PowerShell window opened "as administrator", with an override only for the maker's test machines?
    Recommended: Yes. Files created from an admin window break the no-admin promise. CI passes `-AllowAdmin`.
39. Problem reports: should they always leave out chat text, or may the owner include the last request's text with one switch?
    Recommended: Always without chat text, for now. Redaction is best effort, and the report leaves the PC. The journal and the failure log already record the facts.

### Optional features

40. Should Falcon connect apps at all, which reverses the first plan? If yes, which services do owners really use? Each one then gets a check for an official remote connection first.
    Recommended: Not yet. First list the services that the owner uses. Falcon already handles Gmail and Outlook in the owner's Chrome, and Stage 20 is conditional (about 19 days).
41. If app sign-in cannot work while the engine runs, may Telegram and the briefing pause for up to 10 minutes while the owner signs in?
    Recommended: Yes, but only as the fallback, only when no request runs, and with the warning first. The first option relies on undocumented engine details, so a fallback must exist.
42. May Falcon offer "Always allow" for harmless app actions, but never for sending, deleting or sharing?
    Recommended: Yes. It removes repeated questions for safe, everyday actions. Each saved item has a Remove button, and the never-list checks the tool name and its description.
43. Should the nudge record and its cards come only after watches have run for a few weeks and repeats appear, or together with watches?
    Recommended: After a few weeks of watches. The item is conditional, and the engine's `NO_REPLY` plus `record_result` may already be enough.
44. After Memory part A, should the full structured memory store (part B, about 16 days) be built at all?
    Recommended: Decide after part A has been in use. Build part B only if part A shows a clear gap.
45. Some opt-in AI features cost a little credit: background learning, suggested methods, writing style, the OpenRouter spoken voice and "think carefully". Should Falcon offer them as switches, off by default?
    Recommended: Yes. Each one spends credit, and each switch shows a cost line. The plan's rule is no AI spend without asking.
46. Saved passwords and sign-in for the owner: should the maker run the one-day feasibility test, or drop the idea for now?
    Recommended: Drop it for now. It could break the owner's own sign-ins, and a success needs about 9 more days of work.

### Releases

47. Will the maker publish a GitHub release with a short "what's new" line for each version, with a release script on the maker's PC? Will all work go to a `dev` branch, with `main` protected so that only tested commits reach it?
    Recommended: Yes to both. Today each push to `main` reaches new installs at once, with no integrity check. Every later update item depends on this fix.
48. Will the maker turn on GitHub secret scanning with push protection (a block on commits that contain keys)? Will the maker also turn on CodeQL default setup (GitHub's free code scanning)?
    Recommended: Yes. The repository is public, and Falcon handles OpenAI, OpenRouter, Google and Telegram keys. Both are settings changes with no workflow file.
49. One release for each stage (about 26 smaller releases), or bigger combined releases, with the safety gate first shipped behind a setting?
    Recommended: One release for each stage. The gate ships after one week on a branch, with the window-only kill switch as its off switch. Small releases are easier to test and to roll back.
50. Should the new first-run stage (faster setup, OpenRouter sign-in) move earlier, right after the speed stage, instead of after the safety gate?
    Recommended: Keep the order, unless new owners will install soon. The gate protects every current owner, but a faster setup helps only new installs. OpenRouter sign-in also needs its spike first.
51. Should the GO / NO-GO release gate run about 160 paid requests for each release, or only for larger releases?
    Recommended: For each release that changes what the AI reads or does. A release with no change under `falcon-agent/`, `fastlane.js`, `directline.js` or `server.js` can skip it.
52. Until the separate quality engine exists, should memory test cases stay off on the maker's real engine?
    Recommended: Yes. Today a quality run plants a false "daughter's birthday" in real memory and leaves a folder on the Desktop.
53. Should the mail, calendar and files guides (1.25 days, no dependencies) move into an earlier release?
    Recommended: Yes. Owners already use Falcon for Gmail and Outlook in Chrome. The guides prevent costly mistakes, such as a sign-in code read aloud.
54. Should the optional manual quality workflow run on a clean Windows runner, or should quality runs stay on the dev PC only?
    Recommended: Add it, manual only, with a capped key that only the maker and `main` can use. Release checks then run on a clean machine with a limit that OpenRouter enforces. Desktop and PowerPoint cases still need the dev PC.

## 13. Facts checked by hand in Falcon's code

The study agents checked each idea against Falcon's code. The facts below were also checked by hand, because the first stages depend on them. Line numbers are correct for commit `7fc4f36`.

| Fact | Where | Stage item |
|---|---|---|
| New installs download the newest code on GitHub, not a tested release. Each push to the main branch reaches new owners at once. | `installer/install.ps1` line 19 (`archive/refs/heads/main.zip`) | 0.2 |
| The step that turns off the engine's check-ins accepts the engine's refusal of the setting, so it can do nothing. | `falcon-agent/install-falcon.mjs` line 289 | 1.1 |
| The engine keeps a "Proactive check (falcon)" job that runs every 30 minutes. On the maker's PC it is off now, after 20 runs (10 errors, 10 skipped). No Falcon code turns it off on an owner's PC. | The engine's own database (`cron_jobs` table), read only | 1.1 |
| The engine also runs a "Memory Dreaming Promotion" job each night at 03:00, without a request from the owner. It ran 9 times on the maker's PC, and it writes `DREAMS.md`. | The engine's own database (`cron_jobs`, `cron_run_receipts`) | 1.2 |
| Setup adds the engine's own default model as a backup. Falcon's own comment says that this model costs about 10 times more. Nothing tells the owner. | `src/app/server.js` lines 99-101 and 704-711 | 1.4 |
| The rules file that the engine reads before each answer is 43,683 characters. With `SOUL.md`, `IDENTITY.md` and `USER.md` the start files total about 47,700 characters. The engine cuts them off above 60,000 in total. | `~/.falcon/engine/workspace/`; `install-falcon.mjs` line 249 | 2.9, principle 11 |
| Enter in the message box stops a running job. The send button is the form's default button, the box stays open while Falcon works, and a click while Falcon works means Stop. | `ui/index.html` line 155; `ui/renderer.js` lines 1134-1146 and 1240 | 1.14 |
| If the chat history does not load, Falcon shows an error and then ignores each typed and spoken request until a restart. | `ui/renderer.js` lines 974-982 and 1135 | 1.15 |
| Falcon has no licence file. `NOTICE` holds only the engine's MIT licence. | `NOTICE` | 0.1 |

## 14. How the study was done

1. The maker downloaded Nod's source at commit `4178ac0` (27 November 2026). The study read it as data. Nothing from Nod was run or installed.
2. The study split Nod into 15 areas: trust and approvals; secrets and redaction; outside content; memory; the agent runtime; browser and computer use; apps and plugins; schedules and nudges; Telegram and voice; usage and failure logs; tests and quality checks; the desktop app; setup and models; frontend speed; and frontend design.
3. For each area, one agent read Nod and Falcon side by side and listed every idea. A second agent then checked each idea in both sets of code. It kept, changed or dropped the idea, and it added the ideas that the first agent missed.
4. A planner made a first plan, and a critic reviewed it. The first planner saw only six of the 15 areas, so a second pass planned the other nine. An integrator then merged the first plan, the critique and the nine new area plans into one outline of 26 stages and 239 items.
5. One writer wrote each stage. Other writers wrote the opening, the frontend section and the closing sections. A fact checker and a consistency checker then read the full document, and their corrections are applied.
6. The facts in section 13 were checked by hand.

The detailed findings (about 1.2 MB of notes, one record for each idea, with Nod file names and the checker's verdict) are not in the repository. Ask the maker for them if a stage needs more detail.
