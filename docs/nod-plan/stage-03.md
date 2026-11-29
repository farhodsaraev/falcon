[Stage 2](stage-02.md) · [The plan](README.md) · [Stage 4](stage-04.md)

# 7.3 Stage 3: Safety gate, part 1 (minimal gate)

**Goal.** Put a gate with fixed rules in front of every committing step, which is a step that sends, deletes, schedules or changes something. The gate comes with a card that shows the outcome. It also brings keep-out apps and folders, a block on typing secrets, an outcome log and "asked once" rules.

**Why now.** This is the first protective release that the critic asked for. It depends on push approvals (item 2.1), the hook contract (item 0.4) and the window module split (item 2.7).

**Release.** Falcon 0.5.0 (the first code-level safety gate, shipped after a week on a branch). **Effort.** 21.25 days.

**3.1 guard.js: the deterministic action gate, with prepare and commit steps** · 6.75 days · high value · port

- **What.** Add `guard.js` to the engine add-on. It registers on the engine's `before_tool_call` hook with priority 100. A hook is a point where the engine calls add-on code before or after a tool step. The gate uses fixed rules, not an AI model, so the same step always gets the same answer. It puts each step in one class: read, prepare, commit, own-settings or blocked. A prepare step gets something ready. A commit step has an effect. An unknown tool or action is commit, and an error inside the gate gives a block. The `message` tool can send only to the owner's Telegram chat. The gate blocks any other target without a card, and the reason tells Falcon to send it to the owner instead. A new or changed `cron` job needs an owner run and a `requireApproval` card. So do `skill_workshop` create, patch and `write_file`. (`requireApproval` is the engine's pause that asks for a yes or no.) That card shows the name, schedule, time zone and the literal prompt. The gate reads `exec` text for `apps.ps1` steps and for raw `Remove-Item`, which gets critical severity. For `apps.ps1`, `-Do open`, `focus` and `type` are prepare steps. The key Enter or a click in a messaging or mail app is a commit step. Any `apps.ps1` input in a tainted run is also commit. A tainted run is a run that has read outside content, such as a web page or an e-mail. An unknown app that gets Enter in a tainted run is commit too. `policy.json` holds the messaging and mail apps: Telegram, WhatsApp, Slack, Teams, Outlook and Mail. Self-protection blocks writes and `exec` that touch `openclaw.json`, the exec approvals file, the plugin and add-on folders, `~/.falcon/*.json` or `rules.json`. It also blocks the engine's `config`, `approvals`, `plugins` and `gateway` subcommands. A map for each run blocks an exact repeat of a committed step. The `onResolution` callback gets the owner's answer and records a refusal. After a refusal, the gate blocks the same question in that run with the reason "The owner declined this; do not ask again." Card titles and descriptions come from fixed plain templates for each tool, never from the model. In a chat app, Falcon types the message and takes a fresh screenshot. Then he presses Enter behind one card: "Press Enter in WhatsApp? This sends what is typed." Change line 64 of `AGENTS.falcon.md` so that this card is the only question. Today that line makes Falcon ask in the chat as well. Start with a narrow commit table. A pinned contract test catches changes in the hook contract. A kill switch, `~/.falcon/gate-off.json` on the owner's PC, turns the gate off if a bug blocks everything. Only Falcon's window can set it. Test the gate separately on the Codex harness, the engine mode that runs turns through Codex.
- **Why.** Every risky step meets a fixed code check, and one message to a person needs only one card.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `falcon-agent/engine-addon/index.js`, `falcon-agent/skills-windows/apps/policy.json` (new), `falcon-agent/AGENTS.falcon.md`, `test/guard.test.js` (new), `test/engine-contract.test.js` (new, from item 0.4).
- **From Nod.** Port the decision logic in `src/server/trust.ts` and `src/server/trust-basis.ts` to plain JavaScript. Port the approval flow from `src/server/approvals.ts` and `src/server/communication.ts`. The split of desktop keys into prepare and commit is an idea from `src/runtime/tools.ts` and `src/shared/browser-keys.ts`.
- **Risk.** Too many cards make the owner ignore them, and an app missing from the messaging list sends on Enter without a card.
- **Depends on.** 0.4 (hook contract) and 2.1 (push approvals). The tainted-run rule takes effect when item 6.2 adds the taint mark.

**3.2 Owner-run check: background runs only read and report** · 1.5 days · high value · idea only

- **What.** Add one check to `guard.js` that decides if a run belongs to the owner. A run is the owner's when `requester.senderIsOwner` is true. It is also the owner's when the `sessionKey` is one of Falcon's window or voice keys, the trigger is `user` or missing, and the run's provenance shows no inter-session delivery (`sessions_send`, `subagent_announce` or `subagent_settle`). (A `sessionKey` is the engine's name for one conversation.) The spike in item 0.4 decides this rule. A missing field means "not the owner". Cron jobs and other background runs get read tools, plus a message to the owner's chat only. The computer tool, the browser in the owner's own Chrome profile, `apps.ps1` input and file writes work only in owner runs. A memory flush (trigger `memory`) is allowed only when the requester is the owner. In runs that Telegram starts, the gate blocks critical actions with "please approve that on your computer".
- **Why.** A scheduled job or an outside message cannot act for the owner; it can only read and report.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `test/guard.test.js` (new).
- **From Nod.** Idea only, from `src/server/owner-started.ts`, `src/server/trust.ts` and `src/server/computer-use.ts`.
- **Risk.** If the check misreads window runs, it blocks normal work, so the spike must prove the check first.
- **Depends on.** 0.4 and 3.1.

**3.3 Keep-out apps: a built-in refusal table** · 2.5 days · high value · copy

- **What.** Copy Nod's Windows entries into a table of patterns in `policy.json`. `apps.ps1` and `guard.js` both read this table. Blocked apps are terminals, script hosts, `regedit`, `taskmgr`, `mmc`, `msconfig`, `services`, `consent`, `credentialuibroker`, `quickassist`, `mstsc` and `msiexec`. Password managers, wallets and Falcon's own window are also blocked. `src/app/launch.js` saves the handle of Falcon's window, and the check uses that handle, not the name `msedge`. Browsers and code editors are view-only. File Explorer is refused only for pixel input, which means clicks and typing at screen points. Falcon's `openPath` stays allowed. For `open`, the check uses the target AppID, not the launcher. (An AppID is the name the Start menu gives an app.) It also blocks the shell AppIDs in the Start menu. For an `.exe` AppID, add Nod's header check that shows if a program file is a windowed program. `guard.js` blocks the computer tool's `launch_app`, `bring_to_front` and `kill_app` by app name. Each refusal tells the owner why in plain words. The owner decides how to treat the Windows Settings app (section 12, question 13): view only with quick shortcuts for common settings, or a full block.
- **Why.** Falcon cannot use tools that can harm the PC or show passwords, such as a terminal, the registry editor or a password manager.
- **Falcon files.** `falcon-agent/skills-windows/apps/apps.ps1`, `falcon-agent/skills-windows/apps/policy.json` (new), `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `src/app/launch.js`, `test/apps-policy.test.js` (new).
- **From Nod.** Copy the Windows entries of the refusal patterns in `src/server/computer-use.ts`. Copy the program header check (the `MZ` test) from `desktop/main/computer-helper.mjs`. Take test cases from `tests/sandbox.test.ts`.
- **Risk.** A renamed terminal is not caught, as in Nod, and a wide table can block an app that the owner really wants.
- **Depends on.** 3.1.

**3.4 Keep-out folders, secret files, safe names and true file types** · 2.5 days · high value · port

- **What.** Port Nod's `privateName()` and `secretNames` into `falcon-agent/skills-common/keepout.mjs` and a PowerShell twin. The `read-file`, `find-files` and `share-file` skills use them. They first resolve a path through junctions and links, which are Windows folder entries that point to another place. They refuse `~/.falcon`, the engine home, Chrome's `User Data` folder, and hidden or system files. They also refuse `.env`, `.pem`, `.p12`, `.pfx`, `.ppk`, `.kdbx`, `.ovpn`, `.gpg`, `id_rsa`, `wallet.dat`, `credentials*.csv` and `service-account*.json`. When item 6.3 adds `~/.falcon/rules.json`, they also refuse the owner's keep-out folders in it. `find-files` leaves such files out and does not mention them. `guard.js` applies the same rule to `read`, `write`, `edit` and `apply_patch` through `params.path` and `derivedPaths`. (`derivedPaths` is the engine's best guess at the target paths.) It also checks `exec` text, as well as it can. AppData is blocked only for secrets and for Falcon or engine data, so "open my Downloads" still works. `share-file.mjs` cleans a name that has slashes or control characters before it copies the file to the outbox for Telegram. `read-file.mjs` and `share-file.mjs` also check the first bytes of a file. A `.pdf` must start with `%PDF-`, and a `.docx` must be a zip. They refuse a program that has a document name, with "This file is not what its name says, so I left it alone."
- **Why.** Falcon does not read, find or send the owner's secret files, and a file that lies about its type stays out of Telegram.
- **Falcon files.** `falcon-agent/skills-common/keepout.mjs` (new), `falcon-agent/skills-common/files/read-file.mjs`, `falcon-agent/skills-common/files/share-file.mjs`, `falcon-agent/skills-windows/files/find-files.ps1`, `falcon-agent/skills-windows/files/read-file.ps1`, `falcon-agent/skills-windows/files/share-file.ps1`, `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `test/keepout.test.js` (new), `test/documents.test.js`.
- **From Nod.** Port `privateName()` and `secretNames` from `src/server/local-files.ts`, and the keep-out list handling from `src/server/keep-out.ts`. Port `downloadName` and the `%PDF-` check from `src/providers/agent-browser/downloads.ts`. Skip the `O_NOFOLLOW` and link-count checks, because they matter less on Windows.
- **Risk.** Junction tricks need tests, and the match on `exec` text is only best effort.
- **Depends on.** 3.1.

**3.5 Never type a secret: enforced in code** · 1.5 days · high value · port

- **What.** `guard.js` blocks browser `act` steps of kind `type` or `fill`, and the computer tool's `type`, when the text is a secret. One kind of secret is a card number with a known issuer prefix that passes the Luhn check. (The Luhn check is the standard check digit for card numbers.) Add the local prefixes Uzcard 8600, Humo 9860 and Mir 2200-2204 to the ported issuer check. Nod's `cardIssuer()` does not have them, and without them it misses these cards. An IBAN (an international bank account number) that passes the mod-97 check is also a secret. So are a known secret value and a text with the shape of a token. The block reason reads: "Do not type this. Tell the owner you filled the rest, and ask them to type it themselves." The detectors live in `detectors.js`, which the add-on shares with the server as item 0.5 sets up. Add the password-box check only if the event carries the element's role.
- **Why.** Falcon never types a card number, a bank account number or a key, even when a page asks for one.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `falcon-agent/engine-addon/detectors.js` (starter file from 0.5), `test/guard.test.js` (new).
- **From Nod.** Port `cardNumber()` with its Luhn and issuer checks, and the IBAN check, from `src/server/personal-data.ts`. Port the token shapes from `src/server/redaction.ts`. `src/server/vault.ts` is a further reference.
- **Risk.** Parameter shapes differ between browser actions, so try the block on a branch first.
- **Depends on.** 3.1.

**3.6 Outcome log, 'may have run' and honest Stop** · 2.5 days · high value · port

- **What.** For each commit step, `guard.js` adds a line to `~/.falcon/activity.jsonl`, a log with one JSON record on each line. The line holds `toolCallId`, `runId`, `sessionKey`, `title`, `class` and `state: 'running'`. Secrets are removed, and the log keeps about 500 lines. The `after_tool_call` hook then writes `done`, `failed` or `unknown`. When the add-on starts, it marks each leftover `running` line as "may have run". `server.js` shows that state on the card. It also keeps an "acting" flag for each request. Tool starts on the direct line (Falcon's live link to the engine) set the flag, and so do allowed approvals. A step from an unknown `exec` also counts as acting. Stop, timeout and failure messages then read the flag. If it is clear, the message says that nothing was sent, submitted or deleted since the owner's message. If it is set, the message names the step that started and asks the owner to check it. Write these messages in Falcon's own words.
- **Why.** After a stop, a timeout or a crash, the owner knows if Falcon sent, submitted or deleted anything, and what to check.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `src/app/server.js`, `src/app/directline.js`, `ui/renderer.js`, `ui/cards.js` (new, from item 3.7), `test/guard.test.js` (new).
- **From Nod.** Port the outcome states and the rule for interrupted work from `src/server/approvals.ts`, `src/server/thread.ts`, `src/server/communication.ts` and `src/runtime/browser-run.ts`. `docs/src/content/docs/trust/outcomes.md` describes the model.
- **Risk.** `after_tool_call` results vary for `exec`, so `unknown` is the honest default.
- **Depends on.** 2.1, 3.1 and 3.7.

**3.7 Inline approval card that stays in the chat and shows the outcome** · 3.5 days · high value · port

- **What.** Replace the `#approval` overlay in `ui/index.html` with a card in the chat that is saved in `chats.json`. Build the card as its own window module, `ui/cards.js`, and add it to the UI file rule from item 2.7. (That rule replaces the `UI_FILES` list in `src/app/server.js`.) Port Nod's card states to plain DOM code: pending, working, done, declined, expired, not run and uncertain. The uncertain state says that the step may have run without a confirmation. It also says that Falcon will not try it again, and that the owner must check before a new try. The approve button shows the verb, such as "Send" or "Delete", with a warning style for a delete. The decline button reads "Don't allow" and has the focus at the start. Escape refuses. The card shows which conversation asked (the window, Telegram or a scheduled job), from its `sessionKey`. It shows the owner's own words for that request, up to 160 characters. It also shows what Falcon read before, for example "after reading bbc.com". All text goes in through `textContent`, so it is shown as plain text and never as HTML. A short spoken line and a gentle highlight help in voice use. The card text is in English and Russian, in Falcon's own words.
- **Why.** The owner sees each request, its context and its result in the chat, and the record stays after the card closes.
- **Falcon files.** `ui/cards.js` (new), `ui/renderer.js`, `ui/index.html`, `ui/style.css`, `ui/chats.js`, `src/app/server.js`.
- **From Nod.** Port the states and button rules from `src/web/components/action-card.tsx` and `src/web/components/action-card.css` to vanilla DOM and CSS. `src/server/communication.ts` and `docs/src/content/docs/trust/approvals.mdx` give the rules for the card content. Do not use Nod's wording, logo or colours.
- **Risk.** A card inside the chat is easier to miss than a modal, so the spoken line and the highlight must stay.
- **Depends on.** 2.1, 2.7 and 3.1.

**3.8 'Asked once' coverage rules** · 0.5 days · high value · port

- **What.** Rewrite the "Always ask first" section of `AGENTS.falcon.md` with Nod's coverage rules, which say what one yes covers. Falcon sends to no other recipient. He makes no purchase, subscription or account that the owner did not ask for. A changed amount or date needs a new yes. A yes covers only what Falcon just proposed. "Only summarize" removes earlier permission. Remove "even when the user asked" for the actions that the gate puts on a card. The new text replaces lines and does not add lines; list the replaced lines, as item 2.9 asks. Ship it in the same release as the gate.
- **Why.** One yes covers exactly one proposed step, and the owner does not get a chat question on top of a card.
- **Falcon files.** `falcon-agent/AGENTS.falcon.md`, `NOTICE`.
- **From Nod.** Port the coverage rules from `src/server/trust.ts` and `docs/src/content/docs/trust/principles.mdx`. Credit the ported wording in `NOTICE`.
- **Risk.** If it ships before the gate, it weakens safety.
- **Depends on.** 3.1.

**Done when.**

- `guard.js` runs on a branch for a week, then ships.
- It gates `message`, `cron`, `skill_workshop`, file writes, `exec`, the commit steps of `apps.ps1`, the computer tool and config changes.
- Open, focus and type are prepare steps. Enter or a send click in a chat app is a commit step, so one message needs one card.
- Background runs only read and report, and a kill switch exists that only the window can set.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 2](stage-02.md) · [The plan](README.md) · [Stage 4](stage-04.md)
