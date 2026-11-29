[Stage 11](stage-11.md) · [The plan](README.md) · [Stage 13](stage-13.md)

# 7.12 Stage 12: Background keeper, notifications and support

**Goal.** A small Node program, the keeper, runs in the background while the window is closed. It watches the engine, keeps the tray status correct and shows notices for finished work and scheduled results, and the owner can get a problem report straight from the chat.

**Why now.** Stage 8 lets work continue after the window closes, but nothing tells the owner when that work is done. The window server stops 30 s after the window closes, so background duties need a home.

**Release.** Falcon 0.8.1. **Effort.** 13 days.

**12.1 A background keeper process, and the engine's run state** · 1.25 days · high value · port

- **What.** Add `src/app/keeper.mjs`, the keeper. `installer/tray.ps1` (the script behind the icon by the clock) starts it hidden at sign-in with `conhost --headless node keeper.mjs`. A lock file (a file that only one process can hold) keeps it to one copy. It becomes the one home for background duties. These are the engine watch, notifications and the keep-awake policy, and later the update schedule and idle installs. The keeper writes `~/.falcon/state.json` (status, next job, update state), and `tray.ps1` only reads that file. In the engine add-on, the `before_agent_start` and `agent_end` hooks keep a run counter in `~/.falcon/engine-state.json`. A hook is a point where the engine calls add-on code. The counter records the source of each run (window, Telegram or scheduled job), read from the session key (the engine's name for one conversation). Each entry has a timestamp, and the keeper ignores entries older than 30 minutes. Test the keeper with `node --test`.
- **Why.** Background duties keep running for the owner most of the day, in Node code that tests can check, not in fragile PowerShell.
- **Falcon files.** `src/app/keeper.mjs` (new), `installer/tray.ps1`, `installer/install.ps1`, `falcon-agent/engine-addon/index.js`, `test/keeper.test.js` (new)
- **From Nod.** Port, without Electron, the background lifecycle in `desktop/main/main.mjs`: one owner of the state, which also builds the tray menu again (`refreshTray()`).
- **Risk.** The keeper uses about 40 MB of RAM, and the 0.4 spike must confirm the hook names and payloads.
- **Depends on.** 0.4 (engine hook contract spike).

**12.2 Notice when the engine stays down, run its task once, then tell the owner** · 0.75 days · medium value · port

- **What.** The keeper calls `engineReady()` every 2 minutes, and again after a jump in the clock time, such as a wake from sleep. It acts only if the engine is down and not turned off, no update lock exists (12.3), and setup is not running. Then it runs `schtasks /Run /TN "Falcon Engine"` once, at most 3 times an hour, and logs every attempt. If the engine stays down, the keeper writes "needs attention" to `state.json`. The tray then shows a balloon (a small pop-up notice by the clock) that opens the recovery panel (12.8). Do not build a second restart loop. The engine's scheduled task already restarts itself 3 times, one minute apart.
- **Why.** Telegram and the morning briefing no longer stop silently until the next sign-in when the engine's own retries run out.
- **Falcon files.** `src/app/keeper.mjs` (new), `installer/tray.ps1`, `src/app/engine.js` (`engineReady()`, used as is)
- **From Nod.** Port the pattern in `desktop/main/main.mjs`: a check after the PC wakes (`powerMonitor` `resume`), and a plain message when the background service stopped.
- **Risk.** The keeper must not fight the owner's "Turn off" or the engine's updater, so it obeys the turned-off flag and the update lock.
- **Depends on.** 12.1, 12.3, 12.4 (the `turnedOff` setting).

**12.3 An update lock: never two installers at once** · 0.5 days · medium value · idea only

- **What.** Create `~/.falcon/update.lock` with `{pid, what, startedAt}`. Use `fs.openSync` with the `wx` flag, which fails when the file already exists, and `New-Item` in PowerShell. The lock is stale (left by a process that stopped) when its process number is dead or the lock is more than 30 minutes old. `install.ps1`, the update runner, the Workshop switch and `uninstall.ps1` take the lock, and the keeper (12.2) reads it. When a live process holds the lock, `launch.js` waits up to 2 minutes, then starts. During the wait it shows "Falcon is updating and will open by himself in a moment". Today `updateRunning` in `server.js` is a flag in the memory of one server only, and the installer scripts take no lock. This item comes before the updates stage because the engine watch needs it.
- **Why.** Two installs, or a double-click during a file swap, can no longer leave the owner with a half-copied Falcon.
- **Falcon files.** `src/app/server.js`, `src/app/launch.js`, `src/app/workshop.js`, `installer/install.ps1`, `installer/uninstall.ps1`
- **From Nod.** Idea only (`desktop/main/main.mjs`).
- **Risk.** A stale lock could block a start, so the process and age checks clear it.

**12.4 Safe settings files and one small settings store** · 1 day · medium value · port

- **What.** Add `src/app/atomic.js` for atomic writes: after a write, the file is either fully new or fully old. `writeJsonAtomic(file, value)` writes a temporary file, flushes it to disk (`fsync`) and renames it over the old file. On `EPERM` or `EBUSY` (Windows errors when another program holds the file), it tries the rename again, about 10 times, 50 ms apart. It keeps `file.bak` as the last good copy, and `readJson(file, validate, fallback)` falls back to that copy. Use these functions in place of the plain `writeFileSync` calls for `profile.json`, `telegram.json`, `pack.json`, the approved list, `ai-jobs.json` and `chatgpt.json`. Today only `chats.json` uses a temporary file and a rename. Add `~/.falcon/settings.json` with a fixed list of permitted keys: `keepAwake`, `autoUpdate`, `notifications`, `quietHours`, `channel`, `turnedOff` and `keptOnNoticeShown`. `server.js`, the keeper and `tray.ps1` read it.
- **Why.** A power cut during a write can no longer make Falcon forget the owner's profile or Telegram link, and the new switches get one place to live.
- **Falcon files.** `src/app/atomic.js` (new), `src/app/server.js`, `src/app/keeper.mjs` (new), `installer/tray.ps1`, `test/atomic.test.js` (new)
- **From Nod.** Port the durable write and read of `createSettingsStore()` in `desktop/main/settings.mjs`.
- **Risk.** Windows can refuse a rename over an existing file for a short time, so the retry is necessary.

**12.5 Tray: live status, next job, update state, and 'Close window' vs 'Turn Falcon off'** · 2.25 days · medium value · port

- **What.** `tray.ps1` reads `~/.falcon/state.json` when its menu opens and on a 60 s timer. This is a file read only, so the tray makes no network calls on its window thread. The menu shows a status line (Falcon is on, working, updating or needs attention) and "Next: Morning briefing at 08:00". It also shows the update item, "Save a problem report…" (4.6), "Close Falcon's window" (today's "Quit Falcon") and "Turn Falcon off…". "Turn Falcon off…" makes one plain sentence from the next job and the Telegram link. An example is "Turning off stops the morning briefing at 08:00 and Telegram replies until you open Falcon again". It asks Turn off or Cancel, runs `openclaw gateway stop` and sets `turnedOff` in `settings.json`, so the keeper does not start the engine again. Opening Falcon clears the flag. The first time the window closes, the tray shows one balloon: "Falcon is still here. Open him from the icon by the clock or press <shortcut>." Keep the tooltip under 64 characters.
- **Why.** The owner can really stop Falcon, sees what keeps running, and can find Falcon when Windows 11 hides the tray icon in the overflow area.
- **Falcon files.** `installer/tray.ps1`, `src/app/keeper.mjs` (new), `src/app/server.js`
- **From Nod.** Port, in PowerShell, the tray menu that is built again from one state (`refreshTray()` in `desktop/main/main.mjs`).
- **Risk.** A mistaken "Turn off" stops the briefing, so the warning names each thing that stops.
- **Depends on.** 12.1, 12.4, 4.6 (the report behind "Save a problem report…").

**12.6 Desktop delivery and notifications: outbox, tray balloons and window notifications** · 4 days · high value · copy and idea only

- **What.** Add `~/.falcon/outbox.json`, one capped list of notices for the owner (the outbox), with no duplicate ids. Its two writers take a short lock and write with `writeJsonAtomic()` (12.4). The engine add-on writes from its `agent_end` and `message_sending` hooks for Falcon's own jobs (names that start with `falcon-`). The window server writes answers, pictures and repairs that finish after the window closed. With the window closed, the keeper checks each new item against the `notifications` switch and quiet hours. The tray looks every 15 s, with a file read only, and shows the item as a balloon that opens Falcon. With the window open but hidden, the window shows a Web Notification (the browser's own system notice), and a click brings the window forward. Check first that the Edge app window shows Web Notifications. When the window connects, it shows unseen items as notice cards and marks them seen. Thus items that Focus Assist (the Windows do-not-disturb mode) muted are not lost. These cards replace the single-slot `notice.json` of `personal.js`. Ask for notification permission once, with one line of explanation. After the first answer that takes more than 30 s, a card offers "Tell me when a long job is done", and Settings has the same switch. Ask the permission only after the owner says yes. Previews come from `assistantNotificationPreview()`. It removes formatting and code, cuts links to host names, removes known secrets and stops at 240 characters. A chat marked private shows only "Your answer is ready", so a notification never contains private text. Quiet hours use `isQuietTime()`, which 13.6 also uses. The briefing and reminders then work without Telegram (engine delivery `none` plus the outbox), and Telegram also gets them when it is linked. Show one "Falcon is ready" notice when first-run setup finishes in the background.
- **Why.** The owner learns on the PC that an answer, picture, repair, reminder or briefing is ready, even without Telegram.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `falcon-agent/engine-addon/openclaw.plugin.json`, `installer/tray.ps1`, `src/app/keeper.mjs` (new), `src/app/server.js`, `src/app/personal.js`, `ui/renderer.js`, `ui/notify.js` (new), `test/server.test.js`, `NOTICE`
- **From Nod.** Copy `assistantNotificationPreview()` and `isQuietTime()` from `desktop/main/notifications.mjs` as pure functions, with an Apache-2.0 header and a line in `NOTICE`. The outbox and the permission flow are idea only (`src/server/proactivity.ts`, `docs/src/content/docs/use/nudges.md`, `src/web/lib/browser-notifications.ts`, `src/web/components/chat-notifications.tsx`).
- **Risk.** Today "Quit Falcon" also closes the tray, so the tray must stay after "Close Falcon's window" (12.5), or balloons stop.
- **Depends on.** 0.5 (split and declare the engine add-on), 8.1 (work survives a window reload or close), 12.1, 12.4.

**12.7 Problem reports from chat and a 'Something went wrong' card** · 2 days · medium value · port and idea only

- **What.** Add a `[[report]]` marker to `AGENTS.falcon.md`, and handle it like the existing `[[workshop]]` marker. A marker is a fixed tag in Falcon's answer that the server takes out before the owner sees it. When the owner says that something went wrong, or asks to report it, Falcon writes a one-paragraph summary after the marker. The summary says what Falcon was doing and what went wrong, in the owner's language, with no secrets. `server.js` takes the summary out, accepts the marker only at the start of a line, and sends a `report` event. The window then shows a card, "Problem report ready · Save report", that calls `/api/report` (4.6) with the summary as the description. On Telegram, a read-only add-on tool saves the report and says where it is. For internal failures (not credit or network), a "Something went wrong" card offers "Ask Falcon to fix this" and "Copy details". The first opens the Workshop with the request filled in, with the recent window errors from the problem journal (4.5), and the owner agrees the cost there. The second shows a preview before it copies. Nothing goes anywhere automatically. Window error capture already exists in the journal (4.5), so this item does not build it again.
- **Why.** The owner can simply say "this did not work, tell the maker" instead of looking for a button, and window faults give self-repair evidence to work from.
- **Falcon files.** `falcon-agent/AGENTS.falcon.md`, `src/app/server.js`, `ui/renderer.js`, `falcon-agent/engine-addon/index.js`, `src/app/repair.js`
- **From Nod.** Port the card flow of `src/web/components/bug-report-card.tsx` to plain JavaScript. The report marker and the Telegram tool are idea only (`src/runtime/tools.ts`, `src/server/thread.ts`). The window error capture (`src/web/lib/feedback-errors.ts`) is already ported in 4.5.
- **Risk.** The model may offer reports too often, so the rule permits a report only on request.
- **Depends on.** 1.19 (one shared secret redactor), 4.5, 4.6.

**12.8 Recovery panel for setup and engine start, with a fix per cause** · 1.25 days · medium value · idea only

- **What.** `setup()` and the engine wake return a `code` next to `error` and `detail`. The codes are `NO_INTERNET`, `DISK_FULL`, `ENGINE_INSTALL_FAILED`, `ENGINE_BLOCKED` (an antivirus program blocked the engine), `KEY_REFUSED` and `OUT_OF_CREDIT`. Today these functions return `{ok:false, error, detail}` with no code. This item extends the failure messages of 8.3 and the per-step action of 7.11 to setup and engine start. Add one "Falcon needs another try" panel as its own window module. The panel shows one plain sentence, "Your settings are kept.", and the matching fix text. It has the buttons Try again, Save a problem report and Show the log, and a closed `<details>` part with the redacted lines. While setup or an update runs, show "Still working; this can take a few minutes" when no new installer line arrives for 30 s. Put the current step in `document.title`, so it shows on the taskbar. The checked UI file rule from item 2.7 serves the new module.
- **Why.** The owner gets one action to take instead of raw installer lines, and a long quiet step no longer looks like a hang.
- **Falcon files.** `src/app/server.js`, `src/app/failures.js` (new, made in an earlier stage), `ui/index.html`, `ui/renderer.js`, `ui/style.css`, one window module for the panel (new)
- **From Nod.** Idea only (`desktop/ui/setup.tsx`, `src/web/components/setup-progress.tsx`).
- **Depends on.** 4.6, 8.3.

**Done when.**

- One keeper copy runs from sign-in.
- The keeper restarts a down engine at most 3 times an hour, and the tray says so.
- The tray shows the status, the next job, "Close Falcon's window" and "Turn Falcon off…".
- Answers and routine results arrive as Windows notifications with redacted previews.
- Falcon writes its settings files atomically.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 11](stage-11.md) · [The plan](README.md) · [Stage 13](stage-13.md)
