[Stage 24](stage-24.md) · [The plan](README.md)

# 7.25 Stage 25: Optional, decided by spikes

**Goal.** Decide with evidence whether Falcon should keep encrypted secrets, sign in for the owner, support personal app tokens, or think with Gemini. A spike is a short, throwaway trial that answers one question.

**Why now.** These items are high risk or low value for a non-technical owner. They wait until the owner trusts the safety layer.

**Release.** No release by itself; each item ships only on a go. **Effort.** 8.5 days.

**25.1 Purpose-bound encryption helper** · 1.5 days · low value · copy

- **What.** Copy Nod's encryption helper into `src/app/seal.js`. It uses AES-256-GCM (a standard cipher that detects changes) with AAD (extra data that ties each value to its purpose). DPAPI (Windows encryption for one user account) protects one 32-byte master key; a Mac uses the Keychain. Move the voice key from `~/.falcon/voice.key` into a new `secrets.json` file with a sentinel row (a known test value). If the sentinel does not open, Falcon reads no secret. Tell the owner plainly that this protects against other accounts and copied files, not against the AI.
- **Why.** The owner's keys stay unreadable to other Windows accounts and in copied files.
- **Falcon files.** `src/app/seal.js` (new), `src/app/voicekey.js`.
- **From Nod.** `src/server/vault-crypto.ts` (copied: the seal and open functions with the purpose binding). Ideas only from `src/server/vault.ts` and `src/providers/keychain/key-store.ts` (how the master key is kept).
- **Risk.** A DPAPI-protected value is lost after a Windows profile move, so Falcon needs a "paste the key again" path.

**25.2 Sign-in spike: saved logins without the AI seeing the password** · 1 day · low value · idea only

- **What.** Spend one day on a throwaway copy of Falcon. Find out if an add-on tool can reach the engine's managed browser over CDP (the browser's remote-control channel) with Node's built-in WebSocket. Find out if the tool can find a frame by its origin (the site address) and fill a password field with `insertText`. If yes, the full build costs about 9 more days, not counted in this stage: a `vault.js` module (new), origin matching with a small suffix list, a claims ledger (a record of each password use: first "running", then "uncertain" if no result comes back), opt-in authenticator codes, and a "Saved passwords" tab.
- **Why.** The engine could sign in to the owner's sites, and the AI would never see the password.
- **Falcon files.** `falcon-agent/engine-addon/index.js`.
- **From Nod.** Idea only, from `src/server/vault.ts`, `src/server/vault-use.ts`, `src/server/authenticator.ts` and `src/shared/authenticator-key.ts`.
- **Risk.** High: it could break the sign-in path that works today, so keep it behind a setting.

**25.3 Engine keys encrypted at rest through a SecretRef exec resolver** · 3 days · low value · idea only

- **What.** Write `falcon-agent/secret-resolver.mjs`, a small program that the engine runs to get each key. Add a `secrets.providers` exec block to the engine settings through `falcon-agent/install-falcon.mjs`. The settings then hold a SecretRef (a pointer to a key, not the key itself). Run `openclaw secrets audit --check` to confirm that no plain keys remain. Keep the `.env` fallback, and work only on a branch and a throwaway copy.
- **Why.** A simple text search of the engine's files no longer finds the owner's keys.
- **Falcon files.** `falcon-agent/secret-resolver.mjs` (new), `falcon-agent/install-falcon.mjs`.
- **From Nod.** Idea only, from `src/server/vault-app-grants.ts` and `src/server/model-store.ts`.
- **Risk.** The engine refuses to start when a SecretRef cannot resolve, and the gain is "not found by a text search", not "unreadable".

**25.4 Apps that need a personal token (later, optional)** · 1.5 days · low value · idea only

- **What.** Build this only if Stage 20 is built and a chosen catalog app has no browser sign-in. A private field in the Apps card saves the token to the engine's `.env` file as `FALCON_APP_<ID>_TOKEN`. The engine setting `mcp.servers.<id>.headers` sends `Bearer ${FALCON_APP_<ID>_TOKEN}` to the app's MCP server (MCP is a standard way to connect an app's tools to the AI). The app's `app.json` gives a one-line hint that tells where to find the token. `mcp probe` needs the gateway (the engine's running service) stopped, so the first real use confirms the token, and errors pass through the redactor.
- **Why.** It covers the few useful services with no browser sign-in, and the token never enters the chat or the settings files.
- **Falcon files.** `src/app/apps.js` (new), `src/app/server.js` (it already reads keys from the engine `.env` through `api.envFile()`), `ui/apps.js` (new).
- **From Nod.** Idea only, from `src/server/discovered-connections.ts`, `src/server/vault-app-grants.ts` and `src/shared/app-definitions.ts`.
- **Risk.** Few non-technical owners have API tokens, so build this only when a chosen app needs it.
- **Depends on.** Stage 20; "App folders the engine loads, and connect or disconnect by switching them"; "One shared secret redactor".

**25.5 Offer Google Gemini for thinking, after a safety test** · 1.5 days · low value · idea only

- **What.** Run `scripts/quality-check.mjs` with its `--model` option on Gemini models through the engine's `google` provider. The test spends credit, so get the owner's yes first. Only if a model passes, add a `google` entry to `PROVIDERS` in `src/app/server.js`. Today `PROVIDERS` holds only OpenAI, Anthropic and OpenRouter, and `GOOGLE_KEY_SHAPE` serves only web search. When the owner pastes a key that starts with "AIza", ask "Use it for search only, or for thinking too?", and explain the free tier's different data-use terms and limits in plain words.
- **Why.** Many people already have a free Google AI Studio key, so Falcon could think with it, but only if the model obeys Falcon's safety rules.
- **Falcon files.** `src/app/server.js`, `ui/renderer.js`, `scripts/quality-check.mjs`.
- **From Nod.** Idea only, from `src/shared/models.ts`, `src/web/components/models.tsx` and `docs/src/content/docs/connect/models.mdx`.
- **Risk.** The safety quality of Gemini is not tested, and free-tier quotas and data-use terms could cut long tasks short.
- **Depends on.** "Key paste fixes: forgiving paste, wrong-box hints, management and restricted keys".

**Done when.** The results of each spike are written up. The owner decides go or no-go for each item.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 24](stage-24.md) · [The plan](README.md)
