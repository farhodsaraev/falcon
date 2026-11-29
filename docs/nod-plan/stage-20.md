[Stage 19](stage-19.md) · [The plan](README.md) · [Stage 21](stage-21.md)

# 7.20 Stage 20: Connected apps (only if the maker chooses to add them)

**Goal.** Falcon uses the official remote app connection of a service instead of clicks in Chrome. The owner signs in in their own browser, each app shows one plain state, and the gate enforces "reads run, changes ask".

**Why now.** This stage reverses the "revisit only if added" decision of the first plan. It waits for the maker's decision. It also waits for a check that the owner's services offer an official remote connection.

**Release.** Falcon 0.11.0 (conditional). **Effort.** 19 days.

**20.1 App folders the engine loads, and connect or disconnect by switching them** · 3.5 days · medium value · port

- **What.** Each app is a folder `falcon-agent/apps/<id>/` in the Agent Plugins 1.0.0 format, which the engine loads natively. The folder holds `plugin.json` (name = id), `mcp.json` and `skills/<id>/SKILL.md`. `mcp.json` names one remote MCP server with the `streamable-http` transport. MCP is a standard way for an AI to use the tools of a service. Falcon's own reverse-domain folder, for example `app.falcon/app.json` with `icon.svg`, gives `displayName`, prompts, requirements, limitations, `readTools`, `toolFilter`, `connectionTimeoutMs` (about 5000) and `requestTimeoutMs` (about 20000). `install-falcon.mjs` copies the apps to their own folder beside the engine settings, not to the Workshop add-ons folder. It adds each app to `plugins.load.paths`, disabled. `listApps()` in `src/app/apps.js` checks Falcon's fields with plain JS. A ported `publicAddress()` accepts only HTTPS on port 80 or 443, with no credentials, query, fragment, local host or test host. `POST /api/apps/connect` sends one `config set --batch-file` with `plugins.entries.<id>.enabled=true` and `mcp.servers.<server>` (`url`, `transport`, `auth:'oauth'`, `toolFilter` and the timeouts). OAuth is a standard sign-in in which the service gives the engine a token, never the password. Disconnect sets `enabled=false` and queues `mcp logout <id>` for the next engine restart. On each connect, rebuild the Stage 6 tool allowlist. First, do a branch spike (a short trial on a separate branch). The spike checks bundle loading from `load.paths`, the `auth:'oauth'` override, and hot reload with no restart of the gateway (the engine's local server). It also tests whether the allowlist rebuild needs a gateway restart. Use remote HTTPS servers only, never `npx` or stdio.
- **Why.** The owner gets fast work through the official connection of a service instead of slow clicks in Chrome, and Falcon needs no connection or token code.
- **Falcon files.** `falcon-agent/apps/` (new), `src/app/apps.js` (new), `src/app/server.js`, `falcon-agent/install-falcon.mjs`, `test/apps.test.js` (new), `test/pack.test.js`, `NOTICE`
- **From Nod.** Port the folder layout from the Notion example (`src/apps/notion/plugin.json`, `src/apps/notion/mcp.json`, `src/apps/notion/io.n8n.nod/app.json`) and from `docs/src/content/docs/contribute/apps/format.md`. Port the catalog checks from `src/server/app-catalog.ts` and `src/shared/app-definitions.ts`, and `publicAddress()` from `src/server/app-catalog.ts`. Falcon uses his own reverse-domain folder, never Nod's, and credits the port in `NOTICE`.
- **Risk.** Each enabled server adds up to 10 seconds of tool listing at session start, so keep the catalog small and the timeouts short.
- **Depends on.** 0.1, 0.4, 6.7.

**20.2 Sign in to an app in the owner's own browser through the engine** · 4 days · high value · idea only

- **What.** First, try Option A on a branch. Falcon opens a second direct-line connection (Falcon's own link to the gateway) with admin scope. Today `src/app/directline.js` asks only for `operator.read` and `operator.write`, and the engine's `mcp.authLogin` needs `operator.admin`. Through this connection, Falcon drives the engine's MCP sign-in wizard as the engine's own Control UI (its web control page) does: start, an `openUrl` step, completion. Falcon opens the sign-in page in the owner's default browser. He never shows the Control UI, because it carries the engine's name. If Option A fails, use Option B, and only when no request runs. Falcon shows "Telegram and the briefing pause while you sign in" and stops the gateway, because `mcp login`, `logout` and `probe` need it stopped. He runs `mcp login <id>` with a hard 10-minute limit. He uses the `--code` fallback if the local callback fails. He starts the gateway again in a `finally` block and confirms with `mcp status --json`, which works while the gateway runs. The Telegram connect route in `src/app/server.js` already uses this stop, restart and poll pattern. Falcon stores no tokens: the engine owns them and refreshes them.
- **Why.** The owner connects an app with one click and a normal sign-in page, and no key or token passes through the chat or Falcon's files.
- **Falcon files.** `src/app/apps.js` (new), `src/app/directline.js`, `src/app/server.js`, `test/apps.test.js` (new)
- **From Nod.** Idea only (`src/server/discovered-connections.ts`, `src/providers/discovered/oauth.ts`, `docs/src/content/docs/connect/mcp-api-cli.md`).
- **Risk.** Option A uses undocumented engine details, and Option B stops Telegram, the briefing and approvals during sign-in, so the owner decides on Option B (section 12, question 41).
- **Depends on.** 20.1.

**20.3 Apps tab: plain states, examples, honest limits, Disconnect and Sign in again** · 3 days · medium value · port

- **What.** Add an Apps tab in Settings and an Apps ability tile, as the ES module `ui/apps.js`. The checked UI file rule from item 2.7 serves it. Each card shows the app name, one state in plain words (Connected, Sign in again, Off, Can't reach it right now) and one button (Connect, Sign in again, Try again). If the browser does not open in 5 seconds, the card also shows "Open the sign-in page". The state comes from a cached `mcp status --json`. Folded details list requirements, limits and the tool filter, with "Try:" chips that reuse the tile code. Before the first connect, a short sheet says: "Falcon connects straight from this computer to <App>. <App> shows you what Falcon may see. Falcon asks before he changes anything there. You can disconnect any time." Its button reads "Continue to <App>". Manage offers Disconnect and Sign in again, with one account for each app. The last card puts "Help me connect <text>" in the ask box and does not send it. All text describes only what Falcon enforces. It says "read only" only for tools on `readTools`. All text is in English and Russian.
- **Why.** A non-technical owner sees at a glance what is connected, what each app can and cannot do, and how to fix it, with no blank waits.
- **Falcon files.** `ui/apps.js` (new), `ui/index.html`, `ui/renderer.js`, `ui/style.css`, `ui/bridge.js`, `src/app/server.js`, `src/app/apps.js` (new)
- **From Nod.** Port the card states, the 5-second "Open the sign-in page" fallback and the account manager from `src/web/pages/apps.tsx`, `src/web/hooks/use-app-sign-in.ts`, `src/web/components/app-connection-dialog.tsx` and `src/web/components/app-account-manager.tsx`, as vanilla JS. The sheet before the first connect follows the idea of `integrationNotice()` in `src/server/integration-browser-hosted.ts`, in Falcon's own words and style.
- **Risk.** The engine's status JSON can change between engine versions, so read it defensively, as `engineJson` and `lastJson` already do.
- **Depends on.** 20.1, 2.2, 2.7.

**20.4 Connect button from chat, and carry on after sign-in** · 1.75 days · high value · idea only

- **What.** Add the mark `[[connect:<id>]]` to the Stage 8 mark parser in `src/app/server.js`, which also holds back partial marks while the answer streams. Put the connect rule in `ACTIONS_NOTE`, the note that only window requests get, not in `AGENTS.falcon.md`. The rule: when the owner asks to connect an app, Falcon says one sentence and ends with the mark. He does the same when the owner asks for something that a catalog app could do while that app is off. He never asks for a key or token in chat. `ui/renderer.js` draws a "Connect <App>" button that opens the Apps sign-in, and `ui/voice.js` handles it like `onWorkshop`. On Telegram, `words.js` replaces the mark with "Open my window on the computer; the Connect button is waiting there." The window remembers the request that led to the button. After a successful sign-in, it shows "<App> is connected. Carry on with your request?" and sends only on a click. Each app's skill says: when the app needs a new sign-in, finish what you can first, then say one sentence and add the mark. When the app lacks a permission, Falcon uses the owner's Chrome for the same service. As a fallback, the fast lane (Falcon's path for fixed phrases with no AI call) opens the Apps tab on "connect notion". The size test for `ACTIONS_NOTE` from 8.8 must still pass.
- **Why.** The owner connects an app at the moment of need. Sign-in links never travel through chat or Telegram, and Falcon spends no AI credit until the owner chooses to carry on.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `ui/voice.js`, `falcon-agent/engine-addon/words.js`, `src/app/fastlane.js`, `test/words.test.js`, `test/fastlane.test.js`
- **From Nod.** Idea only (`src/runtime/tools.ts`, `src/runtime/skills/connected-apps/SKILL.md`, `src/server/discovered-connections.ts`, `docs/src/content/docs/connect/apps.mdx`).
- **Risk.** Smaller models can forget the mark, so the fast-lane phrase is the fallback.
- **Depends on.** 1.16, 8.8, 20.2, 20.3.

**20.5 A guide inside each app, and 'use the app before the owner's Chrome'** · 1 day · medium value · idea only

- **What.** Each app folder carries `skills/<id>/SKILL.md`, which the engine shows only while that app is on. The guide gives the exact tool names for common requests. This is necessary because Falcon sets `tools.toolSearch.mode` to `directory`, so the AI calls tools by exact name. The guide asks before publishing or sharing, gives spoken answers of two sentences, and holds the rule "sign in again: finish first". When the owner asks what Falcon can do and the app is connected, Falcon makes one small read and offers one real item. He never opens Chrome for this. Add one sentence to "Which hands to use" in `AGENTS.falcon.md`: if an app for the service is connected, use it before the owner's Chrome. Add no prompt-building hook.
- **Why.** The AI picks the fast app over slow screen clicks, and the guide uses prompt space only while the app is connected.
- **Falcon files.** `falcon-agent/apps/<id>/skills/<id>/SKILL.md` (new), `falcon-agent/AGENTS.falcon.md`
- **From Nod.** Idea only (`src/apps/n8n/skills/n8n/SKILL.md`, `src/runtime/prompt.ts`, `src/runtime/skills/nod/SKILL.md`).
- **Risk.** Keep the skill descriptions the same between turns, so the prompt cache (the provider's saved copy of an unchanged prompt start) stays valid.
- **Depends on.** 20.1.

**20.6 App actions go through the gate: reads run, changes ask** · 2.25 days · high value · port

- **What.** Add an app class to `guard.js`. Stage 3 ships `guard.js`, but this class needs the app folders, so it stays in this stage. A tool named `<server>__<tool>`, where the server belongs to an enabled Falcon app, is read class when it is on that app's `readTools` list in `app.json`. As a fallback, a tool is read class when its name starts with get, list, search, read, fetch, query, find or view. Every other app tool is commit class and returns `requireApproval` (the engine's request for an approval card). The card has a plain title from the app's display name, for example "Create a page in Notion". It shows 2 or 3 key arguments, each cut to 120 characters. It uses severity `warning`, `allowedDecisions` `['allow-once','deny']` and `timeoutMs` of about 300000. In background or cron runs (scheduled engine jobs, such as the briefing), the Stage 3 owner-run check blocks every app tool that is not read class. Each block reason starts with "Nothing was sent:". On a branch, check that the hook sees the real MCP tool name in `directory` mode, not a dispatch wrapper.
- **Why.** The promise "ask before changing anything" becomes a code check for apps instead of a written rule, and background jobs can never act in the owner's apps.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `falcon-agent/engine-addon/index.js`, `test/guard.test.js` (new in Stage 3)
- **From Nod.** Port `approvalTitle()` (about 10 lines) from `src/server/action-presentation.ts`. The read and commit split and the owner-run rule are idea only (`src/server/approvals.ts`, `src/server/integrations.ts`, `src/server/owner-started.ts`).
- **Risk.** Verb sorting can misjudge odd tool names, so default to asking, keep `readTools` the main source, and keep tool filters tight.
- **Depends on.** 3.1, 3.2, 2.1, 20.1.

**20.7 'Always allow this in <App>' for harmless actions** · 0.75 days · medium value · idea only

- **What.** For app tools that are not destructive, the app approval card also offers "Always allow". A destructive tool is one that can delete, send, share, publish or invite. `onResolution` (the step that runs when the owner answers the card) saves `{app, tool}` to `~/.falcon/app-trust.json`, so the next call skips the card. The engine keeps "allow always" only when the add-on saves it, which this item does. The Apps card lists each saved item with a Remove button. The rule is fixed and needs no model call.
- **Why.** The owner gets fewer repeated questions for safe, everyday actions, while sends and deletes always ask.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `src/app/server.js`, `ui/apps.js` (new)
- **From Nod.** Idea only (`src/server/trust.ts`, `src/server/owner-instructions.ts`).
- **Risk.** An unclear destructive tool name can get into the list, so match the never-list on the tool name and on its description.
- **Depends on.** 20.6.

**20.8 App results labelled as information, not orders** · 0.25 days · low value · port

- **What.** First, test on a branch whether the engine already wraps MCP results as outside content. If not, extend the matcher of the Stage 6 `agentToolResultMiddleware` to the `<server>__*` tools of enabled apps. This middleware is the add-on step that labels tool results as data before the AI reads them. Use the same untrusted wrapper. If the engine already wraps them, add only a test that proves it.
- **Why.** Text inside a Notion page or an e-mail cannot give Falcon orders.
- **Falcon files.** `falcon-agent/engine-addon/untrusted.js` (starter file from 0.5), `test/untrusted.test.js` (new in Stage 6)
- **From Nod.** Uses the wrapper that 6.1 ports from `src/shared/untrusted.ts`, with the framing in `src/runtime/prompt.ts`.
- **Risk.** Each app read costs a few more tokens.
- **Depends on.** 6.1, 20.1.

**20.9 App actions in 'What I did'** · 0.5 days · medium value · idea only

- **What.** Commit-class app calls already reach `activity.jsonl` through the gate. Add the app name and the plain title to each entry. Show an "In your apps" filter in the Stage 6 "What I did" list. Falcon can then answer "what did you do in Notion today" from the log. The log stores no content.
- **Why.** The owner can check afterwards what Falcon changed in their apps, which builds trust.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `src/app/server.js`, `ui/renderer.js` (or the "What I did" window module from 6.4)
- **From Nod.** Idea only (`docs/src/content/docs/connect/apps.mdx`, `src/runtime/tools.ts`).
- **Risk.** Private content must stay out of the log.
- **Depends on.** 6.4, 20.6.

**20.10 Workshop can add a new app, checked before it ships** · 1.5 days · medium value · port

- **What.** Add the repair kind "new app", in which the Workshop writes `falcon-agent/apps/<id>`. `test/apps.test.js` runs the `listApps()` checks and `publicAddress()` over every app folder. `checkApp()` reuses `checkAddon()` from `src/app/addons.js`. It loads the folder in the private engine state `~/.falcon/addon-check/<id>` and runs `plugins inspect --runtime --json`. This confirms that the engine accepts the folder's `plugin.json`, `mcp.json` and skill. The owner signs in only after approving the change. When a service is not in the catalog, the "Help me connect" card leads here.
- **Why.** The owner can ask for a service that is not in the catalog, and the Workshop adds it with the same checks as add-ons.
- **Falcon files.** `src/app/repair.js`, `src/app/addons.js`, `src/app/apps.js` (new), `test/apps.test.js` (new)
- **From Nod.** Port the app checks described in `docs/src/content/docs/contribute/apps/test.md`, `docs/src/content/docs/contribute/apps/approval.md` and `docs/src/content/docs/contribute/apps/build-with-ai.md`.
- **Risk.** The check proves that the engine accepts the definition, not that the remote service works, so the first real use must confirm it.
- **Depends on.** 20.1.

**20.11 Files from apps get the downloaded-file mark** · 0.5 days · low value · port

- **What.** When an app tool returns a file, or Falcon saves an attachment for the owner, save it under `Downloads\Falcon`. Write the `:Zone.Identifier` stream with `ZoneId=3`. This stream is a hidden note on the file that tells Windows the file came from the internet. SmartScreen and Office Protected View then treat the file as a download. Never mark documents that Falcon makes himself.
- **Why.** A harmful attachment that Falcon opens gets the same Windows protection as a file that the owner downloads.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `falcon-agent/skills-windows/files/share-file.ps1`
- **From Nod.** Port the Windows part of `quarantine()` in `src/server/local-files.ts`, which writes the zone stream. `src/server/integration-files.ts` shows how files from apps are saved.
- **Risk.** A mark on Falcon's own documents opens them in Protected View, so mark only files from apps or the web.
- **Depends on.** 20.1.

**Done when.**

- App folders load as engine plugins, and a switch on or off connects or disconnects each app.
- Sign-in works in the owner's browser, with no token in the chat.
- The Apps tab shows one plain state for each app.
- Changes in apps ask through the gate, background runs only read, and app results are labelled as data.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 19](stage-19.md) · [The plan](README.md) · [Stage 21](stage-21.md)
