[The plan](README.md) · [Stage 1](stage-01.md)

# 7.0 Stage 0: Groundwork

**Goal.** Make every later change safe to ship. Stage 0 adds correct licence files, tested releases, fast checks, a split add-on and a proven hook contract (what the engine tells add-on code).

**Why now.** Without pinned releases (fixed, checked versions), every later add-on commit on main reaches new installs at once. Without the hook spike (a short trial on a branch), the gate, the spending ledger, quiet hours and the app gate rest on guesses.

**Release.** Falcon 0.4.1 (the first pinned, checksummed release). **Effort.** 9.75 days.

**0.1 Licence files and attribution rules** · 0.75 days · high value · idea only

- **What.** Add the full Apache-2.0 text as `LICENSES/Apache-2.0.txt`, with a reference to it in `NOTICE`. In `NOTICE`, add a Nod section with n8n-io/nod, commit 4178ac0, the adapted files and the adapted prompt wording. Copy only three lines from Nod's notice: the name, the n8n GmbH copyright and the "developed at n8n GmbH" line. Do not copy the GPL speech or Agent Plugins paragraphs. Put the header "Adapted from Nod <path> (Apache-2.0); changed: <what>" in code and PowerShell files only. Never credit adapted prompt wording inside `AGENTS.falcon.md` or a `SKILL.md` file. A new test, `test/licence.test.js`, fails on Nod's phonemizer (GPL-3.0 speech code), on any GPL header, on a case-sensitive `\bNod\b` match or any `n8n` in `ui/`, in `falcon-agent/*.md`, or in the `SKILL.md` guides in the `falcon-agent` subfolders. The test exempts `NOTICE` and the code headers.
- **Why.** Falcon stays legal to publish, and the owner never sees another project's name in the product.
- **Falcon files.** `NOTICE`, `LICENSES/Apache-2.0.txt` (new), `test/licence.test.js` (new).
- **From Nod.** `LICENSE` and `NOTICE`. No code is used: only the licence text and the three attribution lines.

**0.2 Pinned, verified releases built only from tested commits** · 3.25 days · high value · port

- **What.** A new script, `scripts/release.mjs`, builds each release zip on the maker's PC from a tag (a fixed name on one commit) with `git archive`. It refuses uncommitted changes and any commit that has not passed `node --test` and the Windows install test. Thus only tested commits reach owners, and this gives the stable channel. The script writes `release-win32.json` with the version, source commit, engine version, zip size, SHA-256 checksum (a fingerprint of the bytes) and plain notes. `installer/install.ps1` and a new `src/app/updater.js` find the newest release, check every field of that file, and check the zip's size and checksum. `updateInfo()` and `runInstaller()` in `src/app/server.js` use these checks, and refuse a downgrade unless `-Force` or `-Channel dev` is set. Keep `package.json` on the `main` branch (which `updateInfo()` reads from raw.githubusercontent.com/.../main) at the latest released version, so that 0.4.x installs still see updates. Retire `scripts/build-package.ps1`, which ships version 0.1.0, or make it call the same code.
- **Why.** The owner gets only versions that passed every test, and Falcon refuses a download that is incomplete or changed.
- **Falcon files.** `scripts/release.mjs` (new), `scripts/build-package.ps1`, `package.json`, `installer/install.ps1`, `src/app/updater.js` (new), `src/app/server.js`, `src/app/git.js`, `test/updater.test.js` (new), `NOTICE`.
- **From Nod.** Port the release lookup from `deployment/n8n/install.ps1`. It reads the `releases/latest/download/release-win32.json` redirect (GitHub's link to the newest release) with `-MaximumRedirection 0`, without the GitHub API. It accepts only `https://github.com` on port 443, with no query or fragment and a `falcon-vX.Y.Z` tag. Port the strict helpers `versionParts`, `compareVersions`, `https()` and `json()` from `desktop/main/updates.mjs` into `updater.js`. They allow 3 checked redirects, a 30 s timeout and a 2 MB cap. The release steps follow the idea in `desktop/release.json`, `docs/src/content/docs/contribute/desktop-releases.mdx` and `.github/scripts/desktop-release.mjs` (`verifyDownloads()`): the script downloads the draft release assets again and checks their checksums before it publishes. Combine this with the download, checksum and `tar.exe` staging code that `src/app/git.js` already has.
- **Risk.** Windows PowerShell 5.1 and PowerShell 7 give the redirect header in different shapes, so test the lookup on both.
- **Depends on.** 0.3, because the stable channel needs its checks.

**0.3 Fast checks on every push and pull request** · 0.75 days · high value · idea only

- **What.** Add `.github/workflows/checks.yml`, which runs on `windows-latest` for every push to any branch and every pull request. It runs `node --test test/*.test.js` and fails on a todo test or on a skip that is not in `test/allowed-skips.json`. That list holds exact test titles, such as the platform skips in `test/apps-mac.test.js` and `test/git.test.js`. It runs `node --check` on each `.js` and `.mjs` file in `src`, `ui`, `scripts`, `falcon-agent` and `installer`. It parses each `.ps1` file with `[System.Management.Automation.Language.Parser]::ParseFile`, which needs no extra tools. Each action is pinned to one commit SHA (one exact version), with `persist-credentials: false` and `contents: read` permission. A concurrency group cancels a run when a newer push replaces it.
- **Why.** A fault is found minutes after any push, before it can reach an owner.
- **Falcon files.** `.github/workflows/checks.yml` (new), `test/allowed-skips.json` (new).
- **From Nod.** Idea only, from `.github/workflows/ci.yml` and `scripts/test-integration.mjs`.

**0.4 Engine hook contract spike on a branch, including usage probes** · 4.25 days · high value · idea only

- **What.** On a branch, add a temporary probe add-on (an add-on that only records data). It logs `ctx.trigger`, `ctx.requester` (`senderIsOwner`, `channel`), `sessionKey`, `jobId` and `runId` in `before_tool_call`, `before_prompt_build`, `after_tool_call`, `agent_end` and `llm_output`. It does this for five run types: a window chat, the direct line, a Telegram message, the cron briefing and a memory flush. A memory flush is a silent engine turn that saves notes before a long chat is shortened. For `llm_output`, it also records whether usage and cost are present, and whether picture and video spend appears. It confirms that `requireApproval` with `allowedDecisions: ['allow-once','deny']` reaches a card in the window and Telegram `/approve`. It confirms that `registerAgentToolResultMiddleware` (code that changes a tool result) changes what the model sees in the same turn. It confirms `prependSystemContext` in `before_prompt_build`, `enqueueNextTurnInjection`, and a synthetic `before_agent_reply` for a Telegram turn and a cron run. Each check runs on the `openclaw` runtime and on the `codex` runtime (the runtime for ChatGPT sign-in). The spike also settles four questions. Does `chat.send` with `queueMode:'steer'` keep owner permissions over the direct line? Does `ask_user` hang on HTTP runs? Which fields does `message_sending` see for cron sessions, as quiet hours need them? Does `before_tool_call` see the real tool name with `toolSearch` mode `'directory'`? Freeze the findings as `test/engine-contract.test.js`, which runs against the installed engine. Memory-flush and Codex results may follow later as separate contract tests. If the `codex` runtime gives no usage, label its turns "no price", never free.
- **Why.** The gate, the spending limit and quiet hours then rest on facts, so that no limit silently does nothing.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `src/app/directline.js`, `src/app/server.js`, `test/engine-contract.test.js` (new).
- **From Nod.** Idea only. `src/providers/pi/usage.ts` shows which usage fields to look for.
- **Risk.** If window runs do not carry `senderIsOwner`, the owner check must use Falcon's own session-key prefixes (`windowSession` in `src/app/server.js`).

**0.5 Split and declare the engine add-on** · 0.75 days · high value · idea only

- **What.** Split `falcon-agent/engine-addon` into `index.js` (registration only), the existing `words.js`, and empty starter files for the modules that later stages fill. The starter files are `guard.js`, `redact.js`, `untrusted.js`, `detectors.js` (Luhn card-number checks, IBAN and token shapes) and `memory/`. In `openclaw.plugin.json`, declare `contracts.agentToolResultMiddleware: ['openclaw', 'codex']` and the tool contracts. If the `codex` runtime does not honour the middleware, tell owners plainly that ChatGPT sign-in gives less protection. `install-falcon.mjs` copies the whole add-on folder, not the fixed list of four files. The copy leaves out `pairing.js`, because the server runs it to patch the engine and it is not part of the add-on. It also sets `plugins.entries.falcon-words.hooks.allowConversationAccess` to `true` (the grant for conversation hooks such as `llm_output`). `test/pack.test.js` checks that files shared with `src/app` are byte-for-byte equal, because the add-on runs from its copy in `~/.falcon/engine`. If the grant is missing, or `llm_output` has not fired after the first engine turn, Settings shows "Spending tracking is off" and Falcon logs it. Each writer (the add-on, voice, repairs) writes its own monthly file.
- **Why.** The owner never sees a false $0 cost because a file or a grant is missing.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `falcon-agent/engine-addon/words.js`, `falcon-agent/engine-addon/openclaw.plugin.json`, `falcon-agent/engine-addon/guard.js` (new, empty), `falcon-agent/engine-addon/redact.js` (new, empty), `falcon-agent/engine-addon/untrusted.js` (new, empty), `falcon-agent/engine-addon/detectors.js` (new, empty), `falcon-agent/install-falcon.mjs`, `src/app/server.js`, `test/pack.test.js`.
- **From Nod.** Idea only.
- **Risk.** An add-on that fails to load also loses the rewrite that hides the engine's name, so `index.js` wraps each module in its own try/catch.
- **Depends on.** 0.4, which shows whether the `codex` runtime honours the middleware.

**Done when.**

- `LICENSES/Apache-2.0.txt` exists, and `NOTICE` carries the Nod lines.
- The installer and the Update button take a pinned, checksummed release, and fast checks run on every push.
- `test/engine-contract.test.js` records the real hook fields for window, direct line, Telegram, cron and memory-flush runs on both the `openclaw` and `codex` runtimes. The memory-flush and Codex results may follow as separate tests.
- The add-on loads on a branch, with its contracts declared and conversation access granted.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[The plan](README.md) · [Stage 1](stage-01.md)
