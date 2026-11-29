[Stage 21](stage-21.md) · [The plan](README.md) · [Stage 23](stage-23.md)

# 7.22 Stage 22: Polish, part A (spending detail, support and install extras)

**Goal.** Add optional extras that the owner may like. These are a spending forecast and history, exports, a "Tell the maker" note, small window touches, self-healing shortcuts, a way to start over, and small support tools.

**Why now.** None of these items is urgent. Each item depends on earlier stages.

**Release.** Falcon 0.12.1. **Effort.** 13.85 days.

**22.1 Forecast and "you will reach your limit around" with a small chart** · 1 day · medium value · port

- **What.** In the Spending tab, show a sentence such as "On track for about $9, reaching your limit around 24 November". The forecast is the spend so far, divided by the days elapsed, times the days in the month. Below it, draw an inline SVG chart (a picture that the page code draws) of the month's total spend, with a dashed forecast line and a limit line. Write it in about 80 lines of vanilla JavaScript with the colours of `ui/style.css`. The chart works from the keyboard, and an `aria-live` summary (text that a screen reader reads aloud) gives each day's total. Show the forecast only when the spend is more than zero. Send one notice the first time that the forecast goes over the limit.
- **Why.** The owner learns early in the month that spending goes toward the limit, not on the day that work stops.
- **Falcon files.** `ui/spending.js` (new), `ui/style.css`, `src/app/usage.js` (new)
- **From Nod.** Port the forecast sentence logic and the SVG chart (spent line, dashed forecast line, limit line) from `src/web/pages/usage.tsx`, and the month forecast idea from `src/server/ledger.ts`. Falcon reads the daily totals from the ledger files that `src/app/usage.js` reads.
- **Risk.** Forecasts early in the month are not steady, so the sentence always says "about".
- **Depends on.** 10.4 (Spending tab).

**22.2 Falcon answers spending questions from his records** · 1 day · medium value · port

- **What.** The engine add-on registers a read-only `falcon_spending` tool that reads the ledger files. The tool returns the month totals, today's total, and each request with its source and cost. Its description tells the AI to answer only from this list and to say when the list was cut. Put the tool in the shipped engine add-on, because `falcon-agent/addons/` does not exist. Add the tool to the Stage 6 allowlist (6.7), and add one line in `AGENTS.falcon.md` that points to it. A limit change never goes through this tool: it goes only through the window, the no-AI `/limit` command, or a `requireApproval` card (an approval card from an engine hook).
- **Why.** Falcon answers "How much did you spend this week?" from his records, not from a guess.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `falcon-agent/engine-addon/ledger.js` (new), `falcon-agent/AGENTS.falcon.md`
- **From Nod.** Port the read-only usage tool and its "answer only from this list" rule from `src/runtime/tools.ts` (`usage_get`), and the spending guide from `src/runtime/prompt.ts`. Do not port Nod's `limits_update` tool, because a limit change needs the owner.
- **Risk.** Prompt injection (hidden orders in outside text) can ask Falcon to raise the limit, so the tool stays read-only and each change needs the owner.
- **Depends on.** 10.1 (usage ledger), 6.7 (tool allowlist).

**22.3 Usage history by day, with each request's steps** · 4 days · medium value · port

- **What.** In the Spending tab, list the requests under day headings ("Today", "Yesterday", "18 Nov"). Each row reads like "Find the invoice... · 14:02 · Telegram · 1 cent". When the owner opens a row, it shows the steps in plain words: model calls, tools and approvals. The steps come from the ledger, the step names in the problem journal and the engine's `sessions.usage.logs`, and window requests get "Open in chat". Start with window requests only. Build a small vanilla virtual list (a list that draws only the rows on the screen) in `ui/virtual-list.js`. It uses fixed rows, page fetches with `(at, id)` cursors (the time and id of the last row), an `IntersectionObserver` sentinel (an empty row that asks for the next page when it comes into view), and it stops fetches when the tab changes.
- **Why.** The owner sees what each charge was for, and the maker can follow one request step by step when the owner asks for help.
- **Falcon files.** `ui/spending.js` (new), `ui/virtual-list.js` (new), `src/app/usage.js` (new), `src/app/server.js`, `src/app/journal.js` (new)
- **From Nod.** Port the paged history with `(at, id)` cursors from `src/server/ledger.ts`, the day labels and history view from `src/web/pages/usage.tsx`, and the step record shape (`TrustStep`) from `src/shared/trust.ts`. Today `ui/renderer.js` keeps at most 12 live steps and keeps nothing after the answer, and `ui/chats.js` keeps only questions and answers.
- **Risk.** It is difficult to join engine sessions to Falcon's chats, so window requests come first.
- **Depends on.** 10.1 (usage ledger), 4.5 (problem journal and failure log), 10.4 (Spending tab).

**22.4 Download spending as a spreadsheet or a PDF statement** · 1 day · low value · copy

- **What.** Copy Nod's CSV helpers (CSV is a plain text spreadsheet file) into `src/app/usage.js`. Keep their rules: a UTF-8 BOM (a start mark, so that Excel shows Cyrillic), Windows line ends (CRLF) and local time. Put a quote mark before any value that starts, after spaces, with `=`, `+`, `-`, `@`, tab, CR or LF, so that Excel does not run it as a formula. Serve the file as a stream from `GET /api/usage/export`, with the name `falcon-usage-<date>.csv`. For the monthly statement, build an HTML page with the summary sentences. Print it with Edge headless (Edge with no window) and `--print-to-pdf` to "Falcon usage <month>.pdf" on the Desktop; `src/app/launch.js` already finds `msedge.exe`.
- **Why.** The owner can keep or share a record of spending in Excel or as a PDF.
- **Falcon files.** `src/app/usage.js` (new), `src/app/usage-report.js` (new), `src/app/server.js`, `src/app/launch.js`, `ui/spending.js` (new)
- **From Nod.** Copy the `cell` and `line` CSV helpers from `src/server/activity-log.ts`. Take only the statement content from `src/server/usage-report.ts`. Do not copy its hand-written PDF writer, because it cannot show Cyrillic or Uzbek letters.
- **Risk.** The first Edge headless print can be slow, but the owner does not wait on it during normal work.
- **Depends on.** 10.1 (usage ledger).

**22.5 Tell the maker: a short note inside the problem report** · 1 day · low value · port

- **What.** In Settings, About, add "Tell the maker" with a text box and two chips: "Something went wrong" and "An idea". The box asks "What were you trying to do? What happened instead?" and keeps the draft in `localStorage` (storage inside the window). "Add a picture of the screen" takes a screenshot with a PowerShell script, with no AI. Falcon saves the note and the picture into the same problem report file.
- **Why.** The owner can add their own words and a screen picture without learning anything new.
- **Falcon files.** `ui/renderer.js`, `ui/index.html`, `src/app/report.js` (new)
- **From Nod.** Port the note form from `src/web/components/feedback.tsx`, the saved draft from `src/web/lib/feedback-draft.ts`, and the note shape from `src/shared/feedback.ts`.
- **Risk.** Do not use the engine's desktop control for the screenshot, because it spends AI credit.
- **Depends on.** 4.6 ("Save a problem report").

**22.6 Maker-only link to the engine's control page** · 0.25 days · low value · idea only

- **What.** When `FALCON_DEV=1` is set, the About tab shows a link to the engine's Control UI (the engine's own web page at the gateway port, 18789 by default). That page already shows sessions and usage. A normal install never shows the link.
- **Why.** The maker sees what the AI model received while the maker tunes rules and skills, for almost no work.
- **Falcon files.** `ui/renderer.js`, `src/app/server.js`
- **From Nod.** Idea only, from Nod's turn traces (`src/server/turn-traces.ts`, `docs/src/content/docs/contribute/turn-traces.md`).
- **Risk.** The engine page shows the engine's name, so only developer mode shows the link.

**22.7 Small window touches: fits short screens, text size, title bar colour** · 0.6 days · low value · idea only

- **What.** In `src/app/launch.js`, limit `--window-size` (always 520 by 760 today) to the screen's working area (the screen less the taskbar). Read the area once through `[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea` and keep it in `window.json`. The main screen already keeps the ask box fixed and scrolls the middle, so a shorter window still works. Add "Text size" (smaller, larger, reset) in Settings, Appearance; it sets the root font size and saves it in `localStorage`. Add `<meta name="theme-color">` to `ui/index.html`, and check that Edge `--app` windows use it for the title bar colour.
- **Why.** On a 1366x768 laptop at 125%, the 760 px window goes past the bottom of the screen, and older owners do not find Ctrl with plus or minus.
- **Falcon files.** `src/app/launch.js`, `ui/index.html`, `ui/style.css`, `ui/renderer.js`
- **From Nod.** Idea only, from `desktop/main/main.mjs`.
- **Risk.** Edge can keep its own window position in its profile, so measure first.

**22.8 Self-healing Falcon shortcuts** · 0.5 days · low value · idea only

- **What.** At each start on Windows, check the `Falcon.lnk` files on the Desktop, in the Start menu and in Startup. Check only the links whose Description starts with "Falcon". If the `node.exe` path or the `launch.js` path in a link no longer exists, write the link again. `installer/install.ps1` writes these links with the `node.exe` path in the arguments, and nothing checks them later. Do not add a "start at sign-in" switch, because the engine starts from its own scheduled task and such a switch would mislead the owner.
- **Why.** Today, if Node.js moves or the owner installs it again in a different place, all three icons stop working with no message.
- **Falcon files.** `src/app/launch.js`, `installer/tray.ps1`
- **From Nod.** Idea only, from `desktop/main/login-item.mjs`.
- **Risk.** Never change a link that Falcon did not make.

**22.9 Start over without uninstalling** · 1 day · low value · idea only

- **What.** Add "Start over…" to Settings, About, with a two-step confirmation. It lists what Falcon deletes (memory, conversations, the Telegram link, the AI key and personal changes), says that this cannot be undone, and says that Falcon stays installed. Then Falcon stops the engine, runs `openclaw gateway uninstall`, and removes `~/.falcon` except the logs, portable Git and Node.js. The window clears its storage and starts again into setup. Reuse the careful link handling of `installer/uninstall.ps1`: remove the `~/.openclaw` junction (a Windows folder link) itself, not its target. Keep a log.
- **Why.** Today the only reset is an uninstall with "delete data" and then a new install, which a non-technical owner cannot do alone.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `installer/uninstall.ps1`
- **From Nod.** Idea only, from `desktop/main/main.mjs`.
- **Risk.** This action deletes data, so it needs the two-step confirmation and a log.
- **Depends on.** 12.3 (update lock).

**22.10 A separate Falcon folder for trials (FALCON_HOME)** · 0.5 days · low value · idea only

- **What.** Add `src/app/paths.js` with `falconHome()`, which returns `FALCON_HOME` or `~/.falcon`. Falcon obeys `FALCON_HOME` only in a copy that is not installed, or when `FALCON_DEV=1` is set; `api.isInstalledCopy()` in `src/app/server.js` already tells the two apart. Use `falconHome()` in `server.js`, `launch.js`, `personal.js` and `install-falcon.mjs`, which build paths from `os.homedir()` and `.falcon` today. Write clearly in the docs that the engine folder stays shared, and never set `OPENCLAW_STATE_DIR`.
- **Why.** The maker's trials on throwaway copies become safer without a second Windows user.
- **Falcon files.** `src/app/paths.js` (new), `src/app/server.js`, `src/app/launch.js`, `src/app/personal.js`, `falcon-agent/install-falcon.mjs`
- **From Nod.** Idea only, from `desktop/README.md`.
- **Risk.** Only Falcon's folder is separate, so the docs must say plainly that the engine is shared.

**22.11 Use a Node.js zip placed next to the installer** · 0.5 days · low value · idea only

- **What.** If a `node-v*-win-x64.zip` (or the arm64 zip) and its `SHASUMS256.txt` are next to `install.ps1`, check the zip against that file. If the zip matches, use it and do not download. Today `installer/install.ps1` always downloads Node.js from nodejs.org and already checks SHASUMS256, and its `Find-Package` can already use a local Falcon package. Document this as the support route for PCs that block nodejs.org.
- **Why.** An owner whose network blocks nodejs.org can still install Falcon.
- **Falcon files.** `installer/install.ps1`
- **From Nod.** Idea only, from `desktop/scripts/windows-installer.nsi`.
- **Risk.** The engine install still needs the network.

**22.12 A plain "Choosing your AI" help page with a problem-to-fix table** · 0.5 days · low value · idea only

- **What.** Add a short section to `docs/index.html`, or a help page that Falcon can open. It tells which plan or key to use: ChatGPT Plus or Pro works, but Claude Pro and Gemini app subscriptions do not. It tells what "out of credit", "key not accepted", "sign-in expired" and "busy" mean, and what to do for each. It tells how to change or remove a key, and the new failure messages link to the matching row. Write new text only.
- **Why.** The maker can send an owner one link instead of an explanation on the phone.
- **Falcon files.** `docs/index.html`, `ui/renderer.js`
- **From Nod.** Idea only, from `docs/src/content/docs/connect/models.mdx` and `docs/src/content/docs/connect/local-models.mdx`. Copy no text.
- **Depends on.** 8.3 (plain failure messages by cause).

**22.13 Manual quality run on a clean Windows machine, with a capped key** · 2 days · medium value · idea only

- **What.** Add `.github/workflows/quality.yml`, which starts only by hand (`workflow_dispatch`). Its inputs are tier, repeat, model, budget (required) and baseline label. It reuses the install steps of `.github/workflows/install-test.yml` on `windows-latest`, which today use no AI key. It sets up the engine with a separate OpenRouter key whose own spending limit is set on openrouter.ai, a hard cap that the provider enforces in addition to `--budget`. It runs the quick tier on the quality engine and uploads `report.html` and `summary.md`. When a baseline is given and nothing changed in `falcon-agent/`, `fastlane.js`, `directline.js` or `server.js`, it reports "no change" and spends nothing. There is no nightly run unless the maker asks for one.
- **Why.** The maker can do release checks on a clean machine, not on the maker's own PC, with a spending limit that the provider enforces.
- **Falcon files.** `.github/workflows/quality.yml` (new), `.github/workflows/install-test.yml`
- **From Nod.** Idea only, from `.github/workflows/evals.yml`.
- **Risk.** Workflow code on that branch can read the key, so limit the key to the maker and `main`, and pin the actions; desktop and PowerPoint cases cannot run on the runner.
- **Depends on.** 18.3 (release gate), 0.2 (stable channel), the quality engine (5.1) and its tiers (18.1).

**Done when.**

- Each extra uses plain wording.
- No extra spends AI credit by itself. The quality run (22.13) spends only on its own capped key, and only when the maker starts it.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 21](stage-21.md) · [The plan](README.md) · [Stage 23](stage-23.md)
