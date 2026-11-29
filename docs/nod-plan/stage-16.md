[Stage 15](stage-15.md) · [The plan](README.md) · [Stage 17](stage-17.md)

# 7.16 Stage 16: Desktop control

**Goal.** For speed, Falcon reads the accessibility tree (the window's list of buttons and boxes) first, and takes pictures of the app window only. He re-checks before Enter, waits for the owner to pause, protects the owner's draft and clipboard, and moves or renames files only through guarded scripts.

**Why now.** The critic found that a tree-first reading is worth more to the customer than the full memory port. So this stage comes before Memory part B. It needs the gate, the keep-out table and Global Stop.

**Release.** Falcon 0.9.1. **Effort.** 13.75 days.

**16.1 Accessibility-tree desktop control through the engine's CUA tools, with window pictures** · 1.75 days · high value · port

- **What.** On a branch, measure the speed of the engine's computer-use (CUA) tools on a PC like the customer's: `get_window_state`, `get_accessibility_tree`, `set_value` and clicks on element references. If they pass, change rule 4 of "Which hands to use" in `AGENTS.falcon.md` and `fastpaths.windows.md`: read the tree first. For a picture, use `get_window_state` with `includeScreenshot:true`: that window only, with its own coordinates, fresh before each click. `apps.ps1` stays for open, focus and type, and the full-screen `screenshot.ps1` stays only for "what is on my screen". If CUA is weak, the fallback is `apps.ps1` tree, find and press (about 4 days) plus `-Window` pictures (about 1 day), not counted here.
- **Why.** The tree and small window pictures are faster to read, less of the owner's screen goes to the AI provider, and clicks land more precisely.
- **Falcon files.** `falcon-agent/AGENTS.falcon.md`, `falcon-agent/fastpaths.windows.md`. For the fallback only: `falcon-agent/skills-windows/apps/apps.ps1`, `falcon-agent/skills-windows/screen/screenshot.ps1`, `tree.mjs` (new).
- **From Nod.** `src/server/computer-use.ts`, `desktop/main/computer-helper.mjs`, `docs/src/content/docs/connect/computer-use.md`. Port the tree-first, picture-second order into the rules. If CUA is weak, port `renderComputerTree` from `src/server/computer-use.ts` into the new `tree.mjs`.
- **Risk.** Electron apps (web pages in a desktop frame) show an uneven tree, so pixel mode stays as the fallback.

**16.2 Window re-check, duplicate windows, admin apps, and never typing over the owner's text** · 3 days · medium value · port + idea only

- **What.** `apps.ps1 -Do check -Expect <hash>` makes a hash (a short fingerprint) of the title, the focused element and its value only. `keys enter` and `press` accept `-Expect` and refuse when the hash differs. `Find-Window` lists all visible top-level windows with `EnumWindows`, prefers an exact process, then an exact title, and offers choices when two match. A `TokenElevation` check refuses input into apps that run as administrator: "That app runs with administrator rights, so Windows does not let me type into it." Before `type`, `apps.ps1` reads the focused box through UI Automation (UIA, the Windows interface behind the tree). If the box holds text that Falcon did not type in this run, it returns `ok:false` with the text length, and Falcon asks before he adds to it or replaces it.
- **Why.** Enter never goes to a window that changed, and the owner's half-written message never mixes with Falcon's text.
- **Falcon files.** `falcon-agent/skills-windows/apps/apps.ps1`, `falcon-agent/AGENTS.falcon.md` (one new rule line replaces part of line 64), `test/apps-policy.test.js` (new).
- **From Nod.** `src/server/computer-use.ts`, `desktop/main/computer-helper.mjs`, `docs/src/content/docs/connect/computer-use.md`. Port the expected-state check before a key press. The check of an existing value before typing is idea only.
- **Risk.** Clocks and placeholder text can cause false refusals; hash only the narrow fields, and ignore values equal to the element's `Name` or `HelpText`.
- **Depends on.** apps.ps1 hardening: system shortcuts, password boxes, the Run box (it loads UI Automation in `type`, `keys` and `screenshot`).

**16.3 Wait for the owner to pause, and give focus back** · 2.5 days · high value · idea only

- **What.** `apps.ps1` records the time of its own last input in `hands-last.json`, so Falcon's input does not count as the owner's. Before `Bring-Front`, `type` or `click`, it waits for 1 second of owner idle time, up to 15 seconds, and then refuses in plain words. At the end of the run, `server.js` brings back the owner's earlier window, but only if Falcon's app is still in front. The gate in `guard.js` keeps an app grant for each run. Input into an app that the owner did not name, and that Falcon did not open in this run, gets "Tell me which app to use."
- **Why.** Falcon never takes the keyboard or mouse while the owner works, and the owner gets their own window back after the run.
- **Falcon files.** `falcon-agent/skills-windows/apps/apps.ps1`, `src/app/server.js`, `falcon-agent/engine-addon/guard.js` (starter file from 0.5).
- **From Nod.** Idea only, from the owner-idle wait in `desktop/main/computer-helper.mjs` and from `docs/src/content/docs/trust/security-model.md`.
- **Risk.** Each step runs in a separate PowerShell process, so the timing is approximate.
- **Depends on.** The gate (`guard.js`).

**16.4 Wake desktop control early, and show whether it is ready** · 0.75 days · medium value · idea only

- **What.** When a run's first apps or screen step appears on the direct line (Falcon's standing link to the engine), `server.js` sends `computer.status` with `probe:true`. The desktop helper then wakes in the background while `apps.ps1` opens the app, so the first screenshot does not wait up to a minute. The probe costs CPU on slow PCs, so it never starts at window open. A small title-bar dot shows ready, waking up or unavailable, with Try again; it uses the passive `probe:false`, which never keeps the helper awake longer. After measuring, shorten the one-minute rule on line 59 of `AGENTS.falcon.md`.
- **Why.** The first look at the screen after a pause can take up to a minute today, and the owner said speed matters a lot.
- **Falcon files.** `src/app/server.js`, `src/app/directline.js`, `ui/renderer.js`, `ui/index.html`, `falcon-agent/AGENTS.falcon.md`.
- **From Nod.** Idea only, from the readiness state in `src/server/computer-readiness.ts`.
- **Risk.** `computer.status` may need a wider permission scope than `operator.read` and `operator.write`, so check it on a branch.

**16.5 Faster `apps.ps1` steps, and a Stop that reaches a step in progress** · 1 day · medium value · idea only

- **What.** First, measure each part of an `apps.ps1` action on a PC like the customer's: the `Add-Type` compile of its helper code, `Get-StartApps` and `Get-Process`. Keep the `Get-StartApps` list in `~/.falcon/cache/startapps.json` for 10 minutes, keyed by the modified time of the Start menu folder. Each input action, and the 15-second wait loop in `open`, checks `~/.falcon/stop.json`, which `/api/stop` writes, so a stopped run sends no more input. Try a precompiled DLL (a ready-made code library) only behind a load test that falls back to in-memory `Add-Type`. Drop the DLL if Smart App Control (the Windows block on unsigned programs) stops it.
- **Why.** Desktop steps start faster on a slow PC with antivirus, and Stop also stops a step that already waits.
- **Falcon files.** `falcon-agent/skills-windows/apps/apps.ps1`, `src/app/server.js`, `test/apps-policy.test.js` (new).
- **From Nod.** Idea only, from `desktop/main/computer-helper.mjs` and `src/server/computer-use.ts`.
- **Risk.** A stale cache misses a newly installed app, so refresh the cache once before Falcon says that the app is not installed.
- **Depends on.** Global Stop: tray pill, hotkey and a desktop-control switch (its `/api/stop` route writes `stop.json`).

**16.6 Keep the owner's whole clipboard when Falcon types** · 0.5 days · low value · idea only

- **What.** In the `type` action of `apps.ps1`, copy each clipboard format (text, picture, formatted text) from `GetDataObject()` into a new `DataObject` before the paste. Skip formats that fail or are larger than about 20 MB. Put the saved clipboard back after the paste, and keep the existing 400 ms wait. If the save fails, keep today's text-only behaviour; `powershell.exe` already runs in STA (single-thread) mode, which the clipboard needs.
- **Why.** A picture or formatted text that the owner copied is no longer lost when Falcon types for them.
- **Falcon files.** `falcon-agent/skills-windows/apps/apps.ps1`, `test/apps-policy.test.js` (new).
- **From Nod.** Idea only, from the clipboard save and restore in `desktop/main/computer-helper.mjs`, and from `desktop/main/computer-overlay.mjs`.
- **Risk.** Large images slow each paste (skip them above the limit), and clipboard-history apps still record the pasted text (say so on the Safety page).

**16.7 Move, rename and new-folder scripts with hard guards** · 2 days · high value · port

- **What.** Add the pre-approved scripts `move.ps1` (move or rename) and `mkdir.ps1` (new folder) to `falcon-agent/skills-windows/files/`. `move.ps1` never overwrites, takes at most 200 items per call, and refuses drive roots, hidden and system files, and keep-out folders. It also refuses 8.3 short names (old-style names such as `DOCUME~1`) and a folder that contains a keep-out folder. Both scripts refuse to make or rename into program or shortcut types: `.exe .dll .bat .cmd .ps1 .vbs .js .msi .lnk .url .reg .hta .scr`. The gate in `guard.js` applies the same refusal to `write`, `edit` and `apply_patch` through `derivedPaths`, except `skill_workshop` writes to the owner's learned-skills folder. `files/SKILL.md` says: move, rename and delete only through `move.ps1` and `trash.ps1`, never `Remove-Item` or `Move-Item`.
- **Why.** Moves and renames become safe and fast, with no "Run a command" card that the owner cannot judge.
- **Falcon files.** `falcon-agent/skills-windows/files/move.ps1` (new), `falcon-agent/skills-windows/files/mkdir.ps1` (new), `falcon-agent/skills-windows/files/SKILL.md`, `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `test/files.test.js` (new).
- **From Nod.** `src/server/local-files.ts`. Port its move rules into PowerShell: no overwrite of an existing target, and refusal of hidden and private names.
- **Risk.** The program-type refusal can block a learned method or a Workshop repair, so test that the documents and presentations skills still save files.
- **Depends on.** Delete to the Recycle Bin only (`trash.ps1`), Keep-out folders and secret files, and `guard.js`: the deterministic action gate. All three ship in earlier stages. This item moved out of the gate stages to keep them near 20 days.

**16.8 Small hardening bundle, with PowerShell helpers by full path** · 2.25 days · medium value · port + copy

- **What.** Seven small fixes. They moved here from Stage 1 to keep the early stages near 20 days.
  - (a) Copy `validateRequestText` into `readJson()` in `server.js`, so a null character gets a plain 400 error.
  - (b) `safeUrl` in `scout-report.mjs` refuses URLs that hold a user name and password.
  - (c) `ui/voice.js` sends `{answer, about: "Falcon's answer… not a request from the user"}`. `VOICE_INSTRUCTIONS` gets one sentence, so an answer never comes back as a new request.
  - (d) `server.js` obeys `[[workshop]]` only at the start of a line. It makes `[[did]]`, `[[workshop]]` and `[Note from your own window` harmless inside file names and titles in `fastNotes`.
  - (e) `renderer.js` calls `clearSecrets()` after every key submit, success or failure, and after the window is hidden for 60 seconds. `send()` in `server.js` adds `Referrer-Policy: no-referrer`.
  - (f) `voicekey.get()` returns missing, unreadable or ok. Settings then says: "Falcon cannot open your saved voice key on this Windows account. Paste it again."
  - (g) Add `src/app/winshell.js` with `powershellPath()` (the full `System32\WindowsPowerShell\v1.0\powershell.exe` path) and `runPowerShell(script, {env, input, timeoutMs})`. It passes the script through `-EncodedCommand` (the script as encoded text) and user values through environment variables. Use it in `engine.js` and `voicekey.js`, which still start a bare `powershell.exe`. Only Falcon's own small helpers get a minimal environment.
- **Why.** Each fix closes a small gap, and helpers start even when PATH (the Windows list of program folders) is damaged or leads to a planted copy.
- **Falcon files.** `src/app/server.js`, `falcon-agent/skills-common/scout/scout-report.mjs`, `ui/voice.js`, `ui/renderer.js`, `src/app/voicekey.js`, `src/app/engine.js`, `src/app/winshell.js` (new), `test/server.test.js`, `test/voice.test.js`.
- **From Nod.** Copy `validateRequestText` from `src/server/request-text.ts`. Copy the full-path, encoded-script PowerShell start from `desktop/main/windows-update.mjs` and `desktop/runtime/windows.mjs`. Port the ideas for (c), (e) and (f) from `src/runtime/communication.ts`, `src/web/components/vault-item-form.tsx` and `src/server/vault.ts`.
- **Risk.** Low; keep the full environment for the engine installer, which needs it for proxies.

**Done when.**

- Common tasks in Telegram Desktop, WhatsApp, Notepad and Word read the window tree first and run faster.
- Desktop control wakes up with the first app step.
- A stopped run sends no more input, even in the middle of a step.
- Move, rename and new folder never run as raw PowerShell commands.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 15](stage-15.md) · [The plan](README.md) · [Stage 17](stage-17.md)
