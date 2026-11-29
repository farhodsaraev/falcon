[Stage 3](stage-03.md) · [The plan](README.md) · [Stage 5](stage-05.md)

# 7.4 Stage 4: Safer installs and a support log

**Goal.** Installs and updates can no longer leave the owner without Falcon, only one Falcon runs at a time, and setup survives a closed window. The maker gets a redacted log (with keys and private details removed) and a problem report from the owner's PC.

**Why now.** The owner is not technical and uses a different PC from the maker. Today a failed download can delete the working copy, and nothing is recorded. Quality checks must also stop writing into Falcon's real memory before the next paid run.

**Release.** Falcon 0.5.1. **Effort.** 17.85 days.

**4.1 Safe replace: stage, swap, check, roll back, and ask Falcon to quit gently first** · 2.25 days · high value · idea only

- **What.** `install.ps1` first unpacks the download into `app.new`, a staging folder, and does not touch the working copy. Then it asks the running Falcon to quit through `POST /api/quit`, with the token from `~/.falcon/window.json`. This route now waits up to 15 s while `busy()` is true, and the installer uses force only after 20 s. The installer also stops the tray, and `tray.ps1` loads `falcon.png` through a `MemoryStream`, so the file stays unlocked. The installer renames `app` to `app.previous` (up to 10 tries, 1 s apart), moves `app.new` into place and starts Falcon. If a check like `answers()` in `watchdog.mjs` (an internal, unexported function, so `install.ps1` needs its own PowerShell copy) gets no 'F A L C O N' reply, the installer rolls back (puts `app.previous` back) and says so plainly. `uninstall.ps1` uses the same gentle quit. Both scripts remove an `app` folder only if it is empty or holds the new marker file `app/.falcon-installation`. Old installs with `src/app/launch.js` and `falcon-agent/install-falcon.mjs` count as Falcon and get the marker.
- **Why.** A failed download, one locked file or a mistyped `-InstallDir` can no longer leave the owner without Falcon or delete another program's `app` folder.
- **Falcon files.** `installer/install.ps1`, `installer/uninstall.ps1`, `installer/tray.ps1`, `src/app/server.js`, `src/app/watchdog.mjs`.
- **From Nod.** Idea only, from `desktop/scripts/windows-installer.nsi`, `deployment/n8n/install.ps1` and `deployment/n8n/install.sh`.
- **Risk.** Antivirus or an open Explorer window can hold the folder, and then the installer must stop plainly and keep the old copy working.

**4.2 Installer preflight, an install log, and a clean PowerShell scope** · 1 day · high value · port

- **What.** Put the body of `install.ps1` inside `& { }`, and keep `param()` at the top level for the `-File` case. Then `irm | iex` no longer leaves `$ErrorActionPreference='Stop'` in the owner's PowerShell window. Record a transcript (a full copy of the output) in `%TEMP%\falcon-install.log`. Put the steps in `try`/`catch`/`finally`, with the temp-file cleanup in `finally`. Preflight checks (checks before any change) refuse an elevated (administrator) window unless the `-AllowAdmin` switch is given. They also require Windows build 17763 or later and 1.5 GB of free disk space. They warn when Edge is missing and test that `github.com` and `nodejs.org` answer. On a failure, the installer shows one plain sentence, the log path, and a request to send the log to the person who set Falcon up. The CI install test (the automatic test on GitHub) runs on elevated runners, so `install-test.yml` passes `-AllowAdmin`. A CI job as a standard user comes in Stage 19.
- **Why.** An administrator window breaks the no-admin promise, raw errors mean nothing to the owner, and the log tells the maker why an install failed.
- **Falcon files.** `installer/install.ps1`, `.github/workflows/install-test.yml`.
- **From Nod.** Port the `& { }` scope and the administrator and Windows build checks from `deployment/n8n/install.ps1`, and the free-space check from `desktop/runtime/assets.mjs`. `desktop/scripts/windows-installer.nsi` is a second example. Do not copy Nod's x64-only and Windows 11 limits, because Falcon also installs on ARM64.
- **Risk.** If a CI change drops `-AllowAdmin`, the existing install test fails on the elevated GitHub runners.

**4.3 One Falcon at a time, and setup that survives closing the window** · 1.6 days · high value · idea only

- **What.** At start, `launch.js` sends `GET /` to the port in `~/.falcon/window.json`. If the 'F A L C O N' answer comes within 1.5 s, it focuses that Edge window with the same calls as `tray.ps1`, or opens one to that address, and exits. A `wx` lock file (made only when absent) with a PID check covers the first seconds of a start. When port 47615 is taken, Falcon chooses a free port once and keeps it as `preferredPort` in `window.json`. This keeps the window's stored choices and microphone permission. Without Edge, or with no window on `/api/events` after 30 s, `explorer.exe` opens the address in the default browser, with the token after `#`. If that also fails, a message box shows the log path. When the window closes during setup, the server keeps running until `watchForGoodbye` finds it idle. `GET /api/state` returns the last setup progress, and `renderer.js` reopens the setup screen at that point. The Introduction draft stays in `localStorage`, inside `try`/`catch`.
- **Why.** A double-click on the icon no longer starts a second server, and closing the window no longer stops a 6-to-10-minute setup half-way.
- **Falcon files.** `src/app/launch.js`, `src/app/server.js`, `installer/tray.ps1`, `ui/renderer.js`, `test/launch.test.js` (new), `test/server.test.js`.
- **From Nod.** Idea only, from `desktop/main/main.mjs` (single instance) and from `src/web/pages/onboarding/storage.ts`, `src/web/pages/onboarding/index.tsx` and `desktop/ui/setup.tsx` (setup that resumes).
- **Risk.** A stale `window.json` can point at the port of another program, so Falcon acts only on the 'F A L C O N' answer.

**4.4 Trust the Windows certificate store, for the server and the engine** · 0.5 days · medium value · copy

- **What.** Copy Nod's `trustSystemCertificates()` (about 15 lines) into `src/app/systemca.js`. It reads the certificates that Windows trusts with `tls.getCACertificates('system')` and drops expired ones. It adds the rest to the default list with `tls.setDefaultCACertificates`. Import `node:tls` as a whole module, not with Nod's named imports, and guard `tls.setDefaultCACertificates` with `typeof`. Falcon accepts Node 24.0 (install.ps1 accepts major version 24 or later), and that call arrived in Node 24.5. Import the module first in `launch.js`, `preview.mjs` and `watchdog.mjs`. Add `NODE_USE_SYSTEM_CA=1` to `childEnv()` in `engine.js`. Then `gateway install --force` in `enginehome.js` writes it into the engine's `gateway.cmd`, the start file of its background server. On update, run the gateway install once more for existing installs. Certificate checks stay on.
- **Why.** Antivirus HTTPS scanning and company proxies no longer make OpenRouter, update and voice calls fail with 'self-signed certificate in chain'.
- **Falcon files.** `src/app/systemca.js` (new), `src/app/launch.js`, `src/app/preview.mjs`, `src/app/watchdog.mjs`, `src/app/engine.js`, `src/app/enginehome.js`, `NOTICE`.
- **From Nod.** Copy the function in `desktop/main/system-certificates.mjs`, with an attribution header and a `NOTICE` entry. `desktop/main/engine.mjs` shows the same call at the start of Nod's engine.
- **Risk.** If the gateway install does not write the variable, the engine still fails, so test `gateway.cmd` on a branch after a reinstall.

**4.5 Problem journal, failure log and start-up log on the owner's PC** · 3.25 days · high value · port

- **What.** Port Nod's `feedback-log.ts` to `src/app/journal.js`, with `node:fs` and `node:crypto` only. It writes one journal (a file of event lines) to `~/.falcon/logs/journal-0..2.jsonl`, rotated at 1 MB and kept 7 days. At most 100 entries wait, big entries become `{omitted}`, and a rename is retried when antivirus holds the file. Entries hold facts, never chat text: ids, timings, step names, failure kinds, setup and update phases, approvals and settings changes. A key change shows only as 'set' or 'cleared'. `launch.js` and `watchdog.mjs` add start-up facts to the same journal: versions, port, engine readiness time, window fallback, and rollbacks with reasons. Add the helpers of `failure-log.ts` to `src/app/failures.js`, which item 1.18 made, and send their output to the journal. `logFailure` goes into the important silent `catch` blocks, and `logRepeatedFailure` writes once per 10 minutes with a count. `renderer.js` keeps the last 10 window errors and posts them, rate-limited, to a new `/api/journal` route. Every entry passes through the shared redactor (code that removes keys and private details). Settings > About gets 'Show the log', which selects the journal in Explorer. The install transcript comes from item 4.2, so this item adds no second install log.
- **Why.** Today nothing is recorded on the owner's PC, so when Falcon fails there, the maker can only guess.
- **Falcon files.** `src/app/journal.js` (new), `src/app/failures.js` (from item 1.18), `src/app/server.js`, `src/app/launch.js`, `src/app/watchdog.mjs`, `ui/renderer.js`, `test/journal.test.js` (new), `test/failures.test.js` (new), `NOTICE`.
- **From Nod.** Port the rotating writer in `src/server/feedback-log.ts`, the failure helpers in `src/ports/failure-log.ts` and `src/server/failure-log.ts`, and the window error capture in `src/web/lib/feedback-errors.ts`. The start-up facts follow `writeDiagnostic` and `recordStart` in `desktop/main/main.mjs` and `src/shared/startup-feedback-facts.mjs`, without Electron. Each ported file keeps an Apache-2.0 header.
- **Risk.** Redaction can miss something and `chmod` does nothing on NTFS, so log facts only and rely on user-profile permissions.
- **Depends on.** 'One shared secret redactor'; 4.2 (install transcript).

**4.6 'Save a problem report': one file the owner sends to the maker** · 3.5 days · high value · port

- **What.** Add `src/app/report.js` and a `POST /api/report` route. The report holds the Falcon and engine versions (`version` and `falconEngine` in `package.json`), the Windows version, memory, uptime and the model in use. It also holds settings as yes/no flags, the last 24 hours of the journal (deduplicated, with counts), the install transcript tail and window errors. It adds a usage summary, the engine status, and the personal-change and repair states. The engine's own cleaned `gateway diagnostics export` goes inside as `engine-diagnostics.zip`, packed with the zip writer in `make-document.mjs`. Nod's privacy rules apply: fixed-list values, session keys as `s1` and `s2`, ages instead of times, head and tail clipping, and a 512 KB budget. Falcon redacts everything, saves `Falcon problem report <date>.zip` on the Desktop and shows it through `/api/file/open`. A button in Settings > About and on error notices lists the sections before saving. Then Falcon tells the owner to send the file to the person who set Falcon up. No chat text goes in by default. The tray menu entry comes with the keeper in Stage 12.
- **Why.** One file the owner can send replaces screenshots and guesswork, and the maker gets the facts without remote access.
- **Falcon files.** `src/app/report.js` (new), `src/app/server.js`, `ui/renderer.js`, `ui/index.html`, `falcon-agent/skills-common/documents/make-document.mjs` (zip writer, reused), `test/report.test.js` (new).
- **From Nod.** Port `buildFeedbackReport` and its privacy helpers from `src/server/bug-report.ts`, with `src/server/feedback.ts`, `src/shared/feedback.ts` and `src/web/components/feedback-diagnostics.tsx` for the section list. Give the report format a Falcon name. `desktop/ui/setup.tsx` and `docs/src/content/docs/deploy/troubleshooting.md` give ideas only.
- **Risk.** Redaction can miss something, so the window lists the sections before saving and keeps chat text out.
- **Depends on.** 4.5, 4.2, 1.19 'One shared secret redactor' (its report mode masks the Windows home folder, e-mail addresses and card numbers; the install transcript has the Windows user name in paths), 'One shared secret redactor'.

**4.7 Keep the computer awake for running work, Telegram and the briefing** · 1.5 days · high value · copy

- **What.** `installer/tray.ps1` hosts this function, because it already runs from sign-in, keeps a Forms message loop and compiles Windows calls with `Add-Type`. Add power request calls (a request that tells Windows not to sleep) next to its existing `DllImport` lines. A Forms timer checks once a minute and holds the request only on mains power (`PowerLineStatus` is `Online`). It holds the request when the switch in `~/.falcon/awake.json` is on and Telegram or a briefing is set up. Otherwise it releases the request. The window also holds it during long runs. A Connections switch, 'Keep this PC awake while plugged in', says that a closed lid still puts the PC to sleep. If the call fails, Falcon says 'Falcon cannot keep this PC awake'. Holding during add-on work and the wake timer follow in Stages 12-13. Check the result on the owner's PC with `powercfg /requests`.
- **Why.** A sleeping laptop no longer stops Telegram replies and the morning briefing without a word.
- **Falcon files.** `installer/tray.ps1`, `src/app/server.js`, `ui/index.html`, `ui/renderer.js`, `NOTICE`.
- **From Nod.** Copy the `PowerCreateRequest`, `PowerSetRequest` and `PowerClearRequest` declarations from `desktop/main/system-awake.mjs` into the `Add-Type` block of `tray.ps1`, with Falcon names and an attribution header. Do not copy its separate hidden PowerShell process. The hold policy is an idea from `desktop/main/main.mjs`.
- **Risk.** It works only while the tray icon runs, and Smart App Control can block new `Add-Type` code, so test under Smart App Control.

**4.8 Key paste fixes: forgiving paste, wrong-box hints, management and restricted keys** · 1 day · medium value · port

- **What.** Add `normaliseKey()` to `server.js` to remove spaces, line breaks, wrapping quotes and a leading `Bearer `. Add `keyProblem()`, built on a key prefix table, to name a cut-off key or a key for another service. An `AIza` key gets 'this is a Google key, paste it under Search', and a Telegram token gets its own hint. `gsk_`, `hf_` and `xai-` keys get a short 'not supported' message. Use both in `POST /api/key/inspect`, `setup()`, `POST /api/key` and live in `keyHelper`. `/api/key/inspect` and `creditState()` read the OpenRouter `/api/v1/key` reply and refuse management or provisioning keys (key administration keys that fail on every chat). They show a plain way to make an ordinary key. On an OpenAI 403 where only the `api.model.read` scope is missing, Falcon sets `accepted=null` and offers all models. Tests use a faked `fetch`.
- **Why.** A stray line break, a Google key or an OpenRouter management key now gets a clear hint, not a dead end or failed chats.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `test/server.test.js`.
- **From Nod.** Port the provider key prefix table and checks from `src/shared/model-keys.ts`, and the missing-scope check for `api.model.read` from `src/providers/pi/models.ts`.
- **Risk.** Strip only whitespace and wrappers, never characters that are valid inside keys, and check in a trial that the engine accepts a restricted project key.
- **Depends on.** 0.1 (licence files and attribution rules).

**4.9 Quality check: safe for the real engine, estimated, capped and canary first** · 2.25 days · high value · port

- **What.** Before a run, `scripts/quality-check.mjs` reads `GET /api/state` and the pending approvals. It refuses to start while Falcon is busy or an approval waits, and it denies only approvals that appear during a watched case. `memory-save` and `memory-recall` run only when named with `--only`, with a warning that they write into the real memory. A `finally` block always removes the 'Falcon Test' folder, and `--cleanup` also removes the `quality-*` engine sessions. The cases and the approval filter move into `scripts/quality/cases.mjs`, a module with no side effects. Port Nod's spend tracker to `scripts/quality/spend.mjs`, with prices from `priceFor()` and `costOf()` in `repair.js`. Every run needs `--budget`, prints 'about N requests, at most $X' and waits for a yes or `--yes`. It stops before any attempt whose worst case passes the money left, and canary, judge and simulated-user calls share that budget. Usage comes from the chat-completions reply, or else from the engine's session record, marked 'estimated'. A one-step canary (a short first test that finds a sandbox file) runs first. A service fault gets two retries, and then the run stops with a plain message before more money goes. The separate quality engine follows in Stage 5.
- **Why.** Quality checks stop touching real approvals, memory and the Desktop, and never spend more than the maker allowed in advance.
- **Falcon files.** `scripts/quality-check.mjs`, `scripts/quality/cases.mjs` (new), `scripts/quality/spend.mjs` (new), `src/app/repair.js`, `test/quality.test.js` (new).
- **From Nod.** Port `evals/src/spend.ts`: whole micro-dollar units and a stop on usage without a price. The canary and the separate environment are ideas from `evals/src/run.ts`, `evals/src/scenarios/harness-canary.ts`, `evals/src/environment.ts` and `docs/src/content/docs/contribute/checks-and-tests.md`.
- **Risk.** One attempt in flight can pass the cap a little, and nobody has yet checked that `/v1/chat/completions` returns token usage.

**4.10 Install test: nightly drift run, logs on failure, plain summary** · 0.75 days · high value · idea only

- **What.** Add a daily `schedule` trigger to `install-test.yml`, with its own concurrency group (only one run at a time). Cancel push runs that a newer push replaces. Ignore only `docs/**` and `README.md`, never all `*.md`, because the `falcon-agent/*.md` files are rules. Add an `if: failure()` step that uploads `%TEMP%\falcon-install.log`, the `~/.falcon` logs and the engine logs with the run. Write one short plain line for each stage to the step summary. Pin each action by its commit SHA (a fixed code version).
- **Why.** Node, Git for Windows, the engine's installer script and the runner image change without a Falcon commit, so a nightly run catches drift (outside changes that break installs).
- **Falcon files.** `.github/workflows/install-test.yml`.
- **From Nod.** Idea only, from `.github/workflows/ci.yml`.
- **Depends on.** 4.2 (the install transcript).

**4.11 Secret scanning and code scanning switched on for the public repository** · 0.25 days · medium value · idea only

- **What.** The maker turns on GitHub secret scanning with push protection (a block on any push that contains a key) in the repository settings. The maker also turns on the CodeQL (GitHub code scanner) default setup there. This needs no workflow file. The maker adds exact-value exceptions only for the synthetic test keys, such as the stand-in keys in `test/server.test.js`. A pinned, checksummed Gitleaks history scan stays optional.
- **Why.** The repository is public and Falcon handles OpenAI, OpenRouter, Google and Telegram keys, so one key in a commit would be public at once.
- **Falcon files.** None; this is a repository settings change. Optional: `.github/workflows/checks.yml` (from item 0.3) for the Gitleaks scan.
- **From Nod.** Idea only, from `.github/workflows/ci.yml` and `.github/workflows/security.yml`.

**Done when.**

- The installer stages the new copy, swaps it in, checks it and rolls back on a failure. It refuses an elevated window.
- A second launch brings the existing window forward, and setup continues after the owner reopens the window.
- `~/.falcon/logs` holds a capped, redacted journal, and 'Save a problem report' writes one file to the Desktop.
- Quality checks refuse to run while Falcon is busy, and stop at a hard spending cap.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 3](stage-03.md) · [The plan](README.md) · [Stage 5](stage-05.md)
