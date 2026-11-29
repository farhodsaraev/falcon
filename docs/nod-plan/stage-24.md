[Stage 23](stage-23.md) · [The plan](README.md) · [Stage 25](stage-25.md)

# 7.24 Stage 24: Memory, part B (conditional structured store)

**Goal.** If memory part A is not sufficient, Falcon gets a structured memory store that only the owner's own words can fill. Notes go to the AI model as data, `falcon_remember` checks a quote, and background learning is opt-in.

**Why now.** The critic made the full port of Nod's memory conditional. Decide after Stage 15 has been in use for some time.

**Release.** Falcon 0.13.0 (only if built). **Effort.** 16 days.

**24.1 Structured memory store** · 5 days · medium value · port

- **What.** Build this item only after a go decision. Port Nod's memory model to `src/app/memory/` as plain JavaScript. One file, `~/.falcon/memory/memory.json`, holds all notes. A lock file (only one writer can hold it; stale after 10 s) guards writes from the server and the add-on. Each write goes to a temp file and then a rename, with 3 retries on `EPERM` (a Windows "file busy" error). A daily lint repair (a cleanup) removes expired, stale and duplicate notes. A secrets filter checks each parse, add, change and import for bank card numbers, token shapes, and the words password, пароль or PIN.
- **Why.** The owner's facts stay in one safe, structured file that Falcon can check, clean and keep free of secrets.
- **Falcon files.** `src/app/memory/tree.js` (new), `src/app/memory/store.js` (new), `src/app/memory/lint.js` (new), `src/app/memory/secrets.js` (new), `falcon-agent/install-falcon.mjs`, `installer/uninstall.ps1`, `test/memory.test.js` (new), `test/pack.test.js`.
- **From Nod.** `src/server/memory-tree.ts`, `src/server/memory.ts`, `src/server/memory-lint.ts`, `src/server/personal-data.ts`, `src/shared/memory.ts`. Port the tree: areas (topic groups), slugs (short note names) with `\p{L}` (any letter, so Russian notes work), origin, sources, quote, expiry and typed fact. Also port the archive with its `by` chain, the 256 KiB trimming, and `statusOf` (stated, observed or tentative). Port the store's `wx` lock, temp file, retries, skip-identical writes and generation counter. Port `repair()` and the bank card check `holdsCard` with local card prefixes.
- **Risk.** The server and the add-on share one file; the lock and the retries handle that, and the pack test checks that the add-on copy matches.

**24.2 Log of the owner's own words, with voice transcripts** · 1.5 days · medium value · port

- **What.** Before `server.js` builds the engine message, it appends `{id, at, channel, session, text}` to `said-window.jsonl`, with `at` in local time. The add-on appends Telegram lines to `said-telegram.jsonl` from the `before_prompt_build` hook (an engine call before each prompt). The window sends each voice `heard` transcript (the text of what the owner said) to the server. The server logs it with channel `voice`. Never log the `ask_falcon` paraphrase of the realtime model (the voice AI that talks with the owner). Skip text over 4,000 characters, with attachments, or unsafe, and mark stopped turns as withdrawn. Files rotate at 90 days or 5 MB, and forgetting a chat removes its lines.
- **Why.** Falcon can prove that a saved fact came from the owner's own words, also when the owner speaks.
- **Falcon files.** `src/app/server.js`, `falcon-agent/engine-addon/index.js`, `src/app/memory/store.js` (new), `ui/renderer.js`.
- **From Nod.** `src/server/memory-learning.ts`. Port the rules for which messages count: owner text only, no attachments, not withdrawn.
- **Risk.** This is one more local file of the owner's words, so uninstall must delete it with the other data.
- **Depends on.** 24.1.

**24.3 Notes shown as data, plus free find and read tools** · 2 days · medium value · port

- **What.** The `before_prompt_build` hook returns `prependSystemContext` with the memory index inside `untrustedBlock('saved memory', ...)`. An untrusted block marks text as data, so the AI model does not obey orders inside it. The add-on caches the block by the file's change time (mtime) and caps it at about 6,000 characters. Confirmed notes come first, then the line "(and N more: use falcon_memory_find)". The block says "saving paused" when saving is paused. `falcon_memory_find` and `falcon_memory_read` are free: they use no AI model and no embeddings (number codes for search by meaning). Update line 16 of `AGENTS.falcon.md`, which today points Falcon to `USER.md` and `MEMORY.md`.
- **Why.** Falcon sees what he knows about the owner in each turn, and a note cannot give him orders.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `falcon-agent/engine-addon/memory/` (new), `falcon-agent/AGENTS.falcon.md`.
- **From Nod.** `src/server/memory.ts`, `src/server/memory-tree.ts`, `src/runtime/prompt.ts`, `src/shared/untrusted.ts`. Port `find()`, `open()` and `untrustedBlock`, and the way `prompt.ts` adds the index to the prompt.
- **Risk.** The block uses part of the engine's start-of-prompt budget (bootstrap budget), so check its size with `/context detail`.
- **Depends on.** 24.1.

**24.4 falcon_remember, falcon_forget and falcon_memory_control** · 4 days · medium value · port

- **What.** Phase 1 uses no AI model. `falcon_remember({area, text, quote, expires})` saves only in an owner turn: no `jobId`, and no internal or inter-session provenance (record of message origin). The folded quote (case, accents, spacing and quote marks made the same) must appear in the owner's last 10 logged messages. Every number and name in the text must appear there too, and the text must be safe. For voice, the check uses the logged `heard` transcripts, never the `ask_falcon` paraphrase. The tool returns `{saved}`, so Falcon confirms in one sentence. `falcon_forget({path, note})` refuses a changed note, and asks first unless the owner's words named the note. `falcon_memory_control` pauses, resumes or clears memory only on the owner's own words. Phase 2 is opt-in: a cheap curator call (an AI model that picks what to save), listed in `ai-jobs.json`.
- **Why.** Falcon saves, forgets or pauses memory only when the owner really said so.
- **Falcon files.** `falcon-agent/engine-addon/memory/tools.js` (new), `falcon-agent/engine-addon/openclaw.plugin.json`, `src/app/directline.js`, `falcon-agent/AGENTS.falcon.md`, `test/memory.test.js` (new).
- **From Nod.** `src/server/memory-learning.ts`, `src/server/memory-ops.ts`, `src/server/personal.ts`, `src/runtime/tools.ts`. Port the save, forget and control rules and the tool definitions. For phase 2, reword `rememberInstructions` for Falcon.
- **Risk.** The engine offers the tools only if the add-on manifest declares them and `gatewayPolicy` allows them.
- **Depends on.** 24.1, 24.2.

**24.5 Opt-in background learning and method suggestions** · 3.5 days · medium value · port

- **What.** A Memory switch runs a port of Nod's `batch()` every hour over the logs from 24.2, on the cheap memory model. Its notes get origin `inferred` and need a quote, and they never change confirmed notes. A watermark (the last log line already read) starts at "now", and a failed run gets 3 retries. A Learned switch sets the engine setting `skills.workshop.autonomous.mode` to `propose`; today `install-falcon.mjs` sets it to `off`. The window lists the draft methods with Keep and Discard. Both switches are off by default and show a cost line.
- **Why.** Falcon can learn from what the owner says and suggest methods, but only when the owner turns this on.
- **Falcon files.** `falcon-agent/engine-addon/memory/learn.js` (new), `falcon-agent/install-falcon.mjs`, `ui/memory.js` (new), `ui/renderer.js`, `src/app/server.js`.
- **From Nod.** `src/server/memory-learning.ts`, `src/server/memory-ops.ts`, `src/server/procedure-curator.ts`. Port `batch()` with its quote, watermark and retry rules. `procedure-curator.ts` shows how Nod suggests methods.
- **Risk.** Background runs spend money on AI calls, so both switches stay opt-in.
- **Depends on.** 24.2 (this item moved here from the first plan's Stage 6 because it needs the log of the owner's words), 24.1.

**Done when.**

- Decide go or no-go from the results of part A.
- If go, `memory.json` is the single source of saved notes.
- If go, the quote check uses the owner's real words, including voice transcripts.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 23](stage-23.md) · [The plan](README.md) · [Stage 25](stage-25.md)
