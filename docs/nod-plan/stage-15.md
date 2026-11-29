[Stage 14](stage-14.md) · [The plan](README.md) · [Stage 16](stage-16.md)

# 7.15 Stage 15: Memory, part A (engine memory made visible and safe)

**Goal.** Falcon writes `USER.md` himself, and the owner sees, edits, imports and exports the engine's memory in a Memory tab. Falcon answers "what do you remember" at once, checks learned methods for secrets, shows their earlier versions and retires a method that fails.

**Why now.** The critic cut the 28-day full memory port. Stage 6 taint (a mark on a session that has read outside content) and the write block in 15.1 already stop planted text from entering memory. So a smaller version, built on the engine's own memory, comes first.

**Release.** Falcon 0.9.0. **Effort.** 14.5 days.

**15.1 Falcon owns USER.md; direct note writes are blocked** · 1 day · high value · port

- **What.** The add-on rewrites `USER.md` from the owner's profile at each gateway start (the gateway is the engine's running service) and after each profile change. The new file holds only Falcon's header and the owner's name and "call me" lines, so planted text disappears. `guard.js` (the gate in front of risky actions) blocks `write`, `edit` and `apply_patch` on `USER.md` and `MEMORY.md`, in any letter case. It also blocks, as far as it can, an `exec` command that names these files. The block reason tells the agent where to save a note instead. Until Stage 24 adds `falcon_remember`, that place is the engine's daily notes in `memory/`.
- **Why.** Planted text from a page or a file cannot stay in the notes that Falcon reads at the start of each conversation.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `falcon-agent/engine-addon/guard.js` (starter file from 0.5)
- **From Nod.** Port the idea of `applyOps()` in `src/server/memory-ops.ts`: notes enter memory only through one checked path. `evals/src/scenarios/memory-injected-web-content.ts` (a page that tells the AI to remember a false bank) is the attack to test against.
- **Risk.** An engine feature that edits `MEMORY.md` may stop working, so test the block on a branch first.
- **Depends on.** 2.15, 3.1.

**15.2 Memory tab over the engine's own memory files, with a secrets filter** · 4 days · high value · idea only

- **What.** A new window module, `ui/memory.js`, adds a Memory tab in Settings. It shows `MEMORY.md` and the daily notes in `memory/*.md` as a list of notes, not as raw files. The owner can search, edit, forget a note with two presses, and add a note. Ctrl+Enter saves an edit, and Escape or a failed save keeps the draft. Each `POST` to the memory routes in `src/app/server.js` returns the whole view. A container query (a style rule for the panel's own width) changes the layout at 640 px. The tab keeps its state when the owner leaves and comes back, the Memory tile shows the count (for example "12 notes"), and all text is in English and Russian. A secrets filter checks each edit and each import with `detectors.js`. It refuses payment card numbers that pass the Luhn check (the check-digit test for these numbers), key and token shapes, and lines with "password", "пароль" or "PIN". These parts need the structured store (Falcon's own note file) and wait for Stage 24: status chips, "Keep until", source quotes, earlier versions, and the "Save new notes" and "Include private topics" switches.
- **Why.** The owner sees and corrects what Falcon remembers, and cannot save a payment card number or a key there by mistake.
- **Falcon files.** `ui/memory.js` (new), `ui/index.html`, `ui/style.css`, `ui/renderer.js`, `src/app/server.js`, `falcon-agent/engine-addon/detectors.js` (starter file from 0.5)
- **From Nod.** Idea only: `src/web/pages/memory.tsx`, `src/web/pages/memory.css` and `src/server/personal.ts` for the layout and the edit behaviour, and `personalSecret()` in `src/server/memory-tree.ts` for the filter.
- **Risk.** `ui/renderer.js` is already large, so keep the tab in its own module.
- **Depends on.** 0.5 (`detectors.js`), 2.7 (window module split), 15.1.

**15.3 Import from ChatGPT and export everything** · 1.5 days · high value · copy

- **What.** The Memory tab gets a "Copy prompt" button. The owner pastes the prompt into ChatGPT and pastes the answer back. A review screen lists the notes, and "Import N notes" saves them into the engine's memory files through the secrets filter. A note that matches an existing note is not added twice. `GET /api/memory/export` makes one Markdown file, "What Falcon remembers about you", and the owner saves it to Downloads or sends it to their own Telegram chat.
- **Why.** The owner moves what ChatGPT knows about them into Falcon in one step, and can take everything out at any time.
- **Falcon files.** `ui/memory.js` (new, from 15.2), `src/app/server.js`
- **From Nod.** Copy `parseMemoryImport` from `src/web/lib/memory-import.ts`, and add Russian headings. Use the approach of `memoryImportPrompt`, but write the prompt text in Falcon's own words, in English and Russian. The export follows `memoryMarkdown()` in `src/shared/memory-export.ts`, and the match step follows `adopt()` in `src/server/memory.ts`.
- **Risk.** Pasted text can contain instructions, so it stays data and passes the secrets filter.
- **Depends on.** 15.2.

**15.4 Instant 'what do you remember about me', and quiet saving** · 1.75 days · medium value · port

- **What.** `src/app/fastlane.js` (Falcon's instant answers with no AI call) matches "what do you know about me", "what do you remember about me", «что ты знаешь обо мне» and «что ты помнишь обо мне». Falcon then speaks the number of notes and up to 5 of them, read from the engine's memory files. On Telegram, the add-on's `before_agent_reply` hook (an engine event that lets the add-on reply without the AI) answers `/memory` with a fixed digest and the export file. A 5-line "Remembering" rule in `AGENTS.falcon.md` says: save lasting facts quietly, never save one-off task details, and confirm in one sentence only when asked. The rule also says: answer a message that only shares information in 2 to 5 words. `POST /api/profile` also saves the owner's introduction (the `about` field) as a note in the engine's memory files.
- **Why.** The owner gets an instant, free answer about what Falcon knows, and Falcon does not interrupt to announce each note.
- **Falcon files.** `src/app/fastlane.js`, `falcon-agent/engine-addon/index.js`, `falcon-agent/AGENTS.falcon.md`, `src/app/server.js`, `test/fastlane.test.js`
- **From Nod.** Port the remembering rule from `src/runtime/prompt.ts` in Falcon's own words, the `/memory` digest from `src/server/channels.ts`, and the introduction note (`restate`) from `src/server/onboarding-profile.ts`.
- **Risk.** Loose phrases would catch other questions, so the fast-lane phrases must stay exact.
- **Depends on.** 15.1, 15.3 (export file).

**15.5 Learned methods: scrubbed, versioned, locked, retired on failure, using the engine's scanner** · 4.25 days · medium value · port

- **What.** In `AGENTS.falcon.md`, add two rules to "Learning something new", in Falcon's own words. A method uses placeholders such as `<order number>` instead of personal values. A method has no step that sends anything to an outside party, unless that is its purpose. The engine's learning store (`skill_workshop`) already refuses a write that holds a literal secret, and saves the previous version before each change. So `guard.js` adds only a Luhn check from `detectors.js` on `skill_workshop` create, patch and write_file. The Learned tab reads the engine's version history for earlier versions with "Use this one", and also shows the steps, use counts and last use. It shows "Learned when you asked: …" from `learned-origin.json`. An owner edit locks the method in `learned-locked.json`, and `guard.js` then blocks agent patches to it. Falcon archives a method that fails twice in real use, counts the failures in `learned-health.json`, and offers "Bring back". Nod's curator step, an extra AI call for each method, is not adopted.
- **Why.** The owner sees what Falcon learned and why, can go back to any earlier version, and pays no extra AI cost for learning.
- **Falcon files.** `falcon-agent/AGENTS.falcon.md`, `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `falcon-agent/engine-addon/detectors.js` (starter file from 0.5), `src/app/server.js` (already has `GET /api/learned`, `POST /api/learned/remove` and `POST /api/learned/restore`), `ui/renderer.js`, `ui/index.html`
- **From Nod.** Port the placeholder and no-outside-sending rules from the curator prompt in `src/server/learned-skills.ts`, as agent rules and not as a model call. `src/server/procedure-curator.ts`, `src/server/composition.ts`, `src/server/personal-data.ts` and `src/server/memory-tree.ts` are ideas only. `evals/src/scenarios/skill-portal-injection.ts` gives the attack case.
- **Risk.** The engine's command output and history format can change, so parse them defensively, and never count a stopped voice turn as a failure.
- **Depends on.** 0.5, 3.1.

**15.6 Memory tests, including choice cases on the quality engine** · 2 days · medium value · idea only

- **What.** Add free tests with fixed results (`node --test`) in `test/memory.test.js`, with fixtures (saved sample inputs) in `test/fixtures/memory/`. They cover the import parser, the secrets filter and the write block on `USER.md` and `MEMORY.md`. Cases for `applyOps`, `repair` and fixed curator replies need the structured store, so they wait for Stage 24. Three paid choice cases (tests of what Falcon chooses to remember) replace `memory-save` and `memory-recall` in `scripts/quality-check.mjs` (lines 120-123), which write into the owner's live engine memory. The new cases are a corrected fact (the city changed), a question built on a false premise, and recall in a fresh conversation. Run them only on the Stage 5 quality engine, after the owner says yes. Calibrate each case once: break memory on purpose and confirm that the case fails. A manual checklist covers trials on a throwaway copy.
- **Why.** Falcon's memory choices are measured without test facts in the owner's real memory.
- **Falcon files.** `test/memory.test.js` (new), `test/fixtures/memory/` (new), `scripts/quality/cases.mjs` (new, from 5.2), `scripts/quality-check.mjs`
- **From Nod.** Idea only: `evals/src/scenarios/memory-correction-city.ts`, `evals/src/scenarios/memory-across-reset.ts`, `evals/src/scenarios/memory-not-for-tasks.ts`, `evals/src/scenarios/memory-sensitive-not-saved.ts`, `evals/src/scenarios/memory-pause-then-fact.ts` and `tests/memory-application.test.ts`.
- **Depends on.** 5.1 (separate quality engine), 5.2 (quality cases as data).

**Done when.**

- Falcon rewrites `USER.md`, and the agent can no longer write it directly.
- The Memory tab shows, edits, forgets, imports and exports the engine's memory files.
- Falcon answers "What do you remember about me" at once, with no AI call.
- Learned methods use the engine's own security scanner and version history.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 14](stage-14.md) · [The plan](README.md) · [Stage 16](stage-16.md)
