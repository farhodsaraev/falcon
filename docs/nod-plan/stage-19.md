[Stage 18](stage-18.md) · [The plan](README.md) · [Stage 20](stage-20.md)

# 7.19 Stage 19: Safe automatic updates

**Goal.** Make sure that customers actually get fixes. This stage adds background update checks, a test channel for the owner and signed manifests (files that describe a release). It also adds idle installs with rollback (a return to the last version that worked), a clear update bar and a checked engine install.

**Why now.** Automatic updates are safe only after three earlier parts exist. These parts are the rollback (Stage 4), the update lock and keeper (Stage 12), and the release gate (Stage 18).

**Release.** Falcon 0.10.0. **Effort.** 11.5 days.

**19.1 Check for updates in the background** · 0.75 days · high value · copy

- **What.** Copy Nod's `startDesktopUpdateChecks()` into `src/app/updater.js`, with an attribution header. Replace Electron's `powerMonitor` with a 60-second tick. A jump of the wall clock of more than 2 minutes counts as a wake. The check runs at start, every 6 hours and after each wake. It retries a failure silently: first after 60 seconds, then twice as long each time, up to 15 minutes. The keeper (Falcon's background process from Stage 12) runs the check, and `server.js` also runs it while the window is open. The check writes `~/.falcon/updates/available.json` for the tray and the window. It only downloads, checks the sha256 checksum (a fingerprint of a file) and unpacks into a staging folder, as `src/app/git.js` does now. It removes staged versions at or below the running version.
- **Why.** Today Falcon looks for updates only when the main screen first shows, so most PCs stay on old versions.
- **Falcon files.** `src/app/updater.js` (new, Stage 0), `src/app/keeper.mjs` (new, Stage 12), `src/app/server.js`, `NOTICE`.
- **From Nod.** Copy `startDesktopUpdateChecks()` and its retry timing from `desktop/main/updates.mjs`. Use `stageWindowsUpdate()` in `desktop/runtime/windows.mjs` and `clearInstalledWindowsUpdates()` in `desktop/main/windows-update.mjs` as models for staging and cleanup.
- **Depends on.** 0.2, 12.1.

**19.2 A test channel for the owner** · 0.5 days · medium value · idea only

- **What.** The maker publishes test builds as GitHub prereleases (releases marked as not final). The GitHub 'latest' redirect never returns a prerelease, so customers stay on the latest release. A hidden Settings option sets `channel` to `test` in `~/.falcon/settings.json` (from Stage 12). On that channel, `src/app/updater.js` lists `/releases` through the GitHub API without sign-in. The limit of 60 calls an hour is enough for one check every 6 hours. The updater tries the newest three prereleases that pass the checks, and otherwise falls back to the latest release.
- **Why.** The owner's test PC gets a new version before customers do, as the rule "test on a branch first" requires.
- **Falcon files.** `src/app/updater.js` (new, Stage 0), `ui/renderer.js`.
- **From Nod.** Idea only. The `newest()` loop in `desktop/main/updates.mjs` shows how to try several candidate releases in sequence.
- **Depends on.** 0.2.

**19.3 Signed release manifest as a free stand-in for code signing** · 1.5 days · medium value · idea only

- **What.** The maker keeps an Ed25519 key (a key for digital signatures) offline, with a backup key. `scripts/release.mjs` signs `release-win32.json` with `crypto.sign` and uploads `release-win32.json.sig`. The public keys are embedded in `src/app/updater.js` and `installer/install.ps1`. The updater checks the signature with `verify` from `node:crypto` before it trusts the manifest. `install.ps1` checks it with a small inline `node` call after Node is present. After the first signed release, Falcon refuses unsigned manifests.
- **Why.** Installed copies accept only releases that the maker signed, even if someone tampers with the GitHub account or a download.
- **Falcon files.** `scripts/release.mjs` (new, Stage 0), `src/app/updater.js` (new, Stage 0), `installer/install.ps1`.
- **From Nod.** Idea only. `deployment/n8n/install.ps1` checks the sha256 of each file and the Windows code signature of the installer. `desktop/runtime/windows.mjs` looks for unsigned files. Falcon uses a free Ed25519 signature in place of paid code signing.
- **Risk.** A lost key blocks all updates, so keep a backup key and permit key rotation; the signature does not protect a new install from a tampered raw `install.ps1`.
- **Depends on.** 0.2.

**19.4 Install a ready update by itself when Falcon is idle** · 2.75 days · high value · port

- **What.** Move the engine update steps out of `POST /api/update` in `server.js` into `src/app/update-run.mjs`. This runner needs no window, and it also does the staged folder swap with rollback. The Update button and the keeper both call it. The keeper starts it every 5 minutes when an update is staged, the window is closed and no run is active. The other conditions are: no scheduled job is due within 15 minutes, the update lock is free, and the PC is plugged in or above 30% battery. The keeper also starts it after "Turn Falcon off". The runner waits for the old server's PID (process number) to exit and does not kill it. It gets paths through environment variables. It opens the window again after a clicked update and stays hidden after an idle update, so `installer/install.ps1` must not open the window then. Engine updates run only when Falcon is idle and the PC is plugged in. Add the setting "Install updates by myself when Falcon is idle" (`autoUpdate`), on by default. The owner can turn it off, for example on a test PC. After the swap, `adoptRelease()` in `src/app/personal.js` must still put the owner's own changes back.
- **Why.** Customers then get fixes without help; today they get fixes only if somebody presses Update.
- **Falcon files.** `src/app/update-run.mjs` (new), `src/app/server.js`, `src/app/keeper.mjs` (new, Stage 12), `installer/install.ps1`, `src/app/personal.js`.
- **From Nod.** Port the idle and power conditions from `desktop/main/main.mjs`, and the install hand-off from `windowsInstallCommand()` and `startWindowsInstall()` in `desktop/main/windows-update.mjs`. `docs/src/content/docs/deploy/desktop-app.mdx` describes the behaviour.
- **Risk.** A broken release would reach every PC automatically, so this item ships only after the rollback and the test channel. Engine updates also take minutes and need the `--no-restart` workaround on Windows.
- **Depends on.** 4.1, 12.3, 18.3, 19.1, 19.2, 19.7.

**19.5 Ask before an update or restart cuts off work** · 0.75 days · medium value · port

- **What.** Before an engine update, a restart after settings changes, or "Turn off", read the run counter in `~/.falcon/engine-state.json` (from Stage 12). If a Telegram run or a scheduled run is active, ask the owner in plain words. For example: "I am still replying on Telegram. Update now, or wait until I finish?" Show the question in the window, and in the tray for "Turn off". An idle automatic update waits and does not ask.
- **Why.** Today an engine update can stop the gateway (the engine's background server) in the middle of a Telegram reply or the morning briefing.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `installer/tray.ps1`.
- **From Nod.** Port `confirmRestart()` from `desktop/main/main.mjs`, which asks the user for permission before a restart stops running work.
- **Risk.** A stale state file could block updates, so ignore entries older than 30 minutes.
- **Depends on.** 12.1.

**19.6 Update bar with what's new, a one-time 'now version X' notice, and reopening where the owner was** · 1.75 days · medium value · port

- **What.** Extend `GET /api/update` with `{phase, readyVersion, highlights, failure: {step, message}}` from `src/app/updater.js`. The highlights are a short list of what is new, from the release notes. The main screen shows a slim bar: "Falcon 0.5.0 is ready. New: <highlights>. [Update now] [Later]". "Later" applies to one version only. A failure names the step, says "You can keep using Falcon.", and offers Try again, Reinstall Falcon and Not now. Failures of automatic updates stay silent. Before each restart, write `~/.falcon/resume.json` with `{screen, hidden, expectedVersion}`. At the next start, `leaveNotice()` in `src/app/personal.js` leaves "I am now version 0.5.0. New: ..." or "The update did not finish. I still work on 0.4.0 and will try again later." Falcon stays hidden if the window was closed before the restart. The saved ask-box draft is not part of this item, because it shipped in Stage 2.
- **Why.** The owner trusts an update more when Falcon says what changed, and learns plainly when an update failed.
- **Falcon files.** `src/app/server.js`, `src/app/updater.js` (new, Stage 0), `src/app/launch.js`, `src/app/personal.js`, `ui/renderer.js`, `ui/style.css`.
- **From Nod.** Port the resume file and the hidden restart from `desktop/main/main.mjs` (`update-resume.json`, `resumeState()`). Port the `highlights` field of `desktop/release.json`. Use `docs/src/content/docs/get-started/install-desktop.mdx` as a reference for the user's view.
- **Depends on.** 0.2.

**19.7 CI: install as a standard user, upgrade from the last release, install while running, roll back** · 2.5 days · medium value · idea only

- **What.** Add four Windows jobs to `.github/workflows/install-test.yml`, the CI (the automatic tests that GitHub runs for each change). Job 1: create a local standard user and run `installer/install.ps1` as that user, or without administrator rights through `runas /trustlevel:0x20000`. Pass `-AllowAdmin` (from Stage 4) only to the existing elevated job. Job 2: install the latest published release, add `profile.json` and `chats.json`, and run the pull request's `install.ps1` over it. Then check that the data stays, the version changes, the Startup link points to a real `node.exe`, and only one server runs. Job 3: start Falcon with `FALCON_NO_WINDOW=1`, run `install.ps1`, and check in the log that Falcon quit gently. Job 4: stage a package that is broken on purpose, and check that the old copy comes back.
- **Why.** Nothing tests the no-admin promise and the update path today, and these are the places where customers get hurt.
- **Falcon files.** `.github/workflows/install-test.yml`, `scripts/ci-check.mjs`.
- **From Nod.** Idea only, from `desktop/scripts/check-windows-startup.mjs`, `desktop/scripts/check-windows-updates.mjs` and `desktop/scripts/test-install.mjs`.
- **Risk.** The Windows runners make CI slower, but the jobs are free and use no AI credit.
- **Depends on.** 4.1, 4.2.

**19.8 Verify the engine install too** · 1 day · medium value · idea only

- **What.** Today Falcon runs the engine's remote install script on customers' PCs without a check. Route A: run `npm install -g openclaw@<falconEngine>` with Falcon's own Node. The exact version comes from the signed manifest, and npm (Node's package installer) checks the package integrity. Route B: keep the script, ship its expected sha256 in Falcon's release manifest, and refuse a script that differs. Try both routes on a branch first. Keep the route that installs reliably on Windows. Apply the same change to the engine install step in `install-test.yml`.
- **Why.** An unpinned remote script is the one part of the install that Falcon does not check at all.
- **Falcon files.** `src/app/engine.js`, `.github/workflows/install-test.yml`.
- **From Nod.** Idea only. `desktop/runtime/downloads.json` pins each download with a sha256, and `desktop/runtime/assets.mjs` checks it.
- **Risk.** The engine's script can change without a new version and break a pinned hash; the npm route avoids this but can miss Windows set-up steps that the script does.
- **Depends on.** 0.2, 19.3.

**Done when.**

- Falcon checks for updates every 6 hours and after the PC wakes.
- The owner's test PC takes test builds first.
- Falcon accepts only signed manifests.
- A downloaded update installs itself when Falcon is idle and the PC is plugged in.
- CI covers a standard-user install, an upgrade, an install while Falcon runs, and a rollback.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 18](stage-18.md) · [The plan](README.md) · [Stage 20](stage-20.md)
