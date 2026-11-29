[Stage 13](stage-13.md) · [The plan](README.md) · [Stage 15](stage-15.md)

# 7.14 Stage 14: Window comforts

**Goal.** Add everyday comforts that make the window clearer and kinder. These are readable long answers, Copy and safe links, searchable past chats with Undo, Settings that open instantly, attachments, plain dialogs, keyboard support and calmer motion.

**Why now.** These changes are cheap and very visible. They need the module split (Stage 2). Attachments also need the labelling of outside data (Stage 6).

**Release.** Falcon 0.8.3. **Effort.** 11.75 days.

**14.1 Written interface rules for Falcon's window** · 0.5 days · medium value · idea only

- **What.** Write `docs/interface-rules.md` in plain words. Link it from `docs/self-repair-plan.md`, so that the Workshop's AI obeys it. The rules set colour tokens (named colour values in one place), a type scale, spacing in 8 px steps, radii of 8, 12 and 16 px (controls, content, dialogs) and 32 px action targets. Contrast (the brightness difference between text and its background) is at least 4.5:1 for small text, with 7:1 as the aim for answers. A state always shows an icon or a word plus a colour, and every animation has a reduced-motion form. Wording uses the butler voice in English and Russian, with no technical names. Every new card gets a `?preview=` switch (a window address option that shows the card without a real task).
- **Why.** New cards from several stages and from self-repair then look like one product.
- **Falcon files.** `docs/interface-rules.md` (new), `docs/self-repair-plan.md`.
- **From Nod.** Idea only. The structure follows `docs/src/content/docs/contribute/interface-design.md`. Do not copy the n8n brand tables.

**14.2 Readable conversation and passing contrast** · 1.5 days · high value · idea only

- **What.** Short answers stay centred under the orb. When an answer grows longer than about 2 lines, the reveal code (the code that shows the answer as it arrives) sets a class. This class makes the answer left-aligned, 16-17 px, line-height 1.6 and at most 38em wide. Past owner lines become right-aligned light bubbles. Remove `opacity: 0.55` from `.history` and use muted tokens that pass 4.5:1; this also removes a large translucent layer that the window repaints on scroll. Move the hard-coded colours into `:root` tokens; dark stays the only theme. Below 460 px, the status dots keep a short word. Also add `tabular-nums` (digits of equal width) to step times, the media clock and the setup timer, `scrollbar-gutter: stable` to `.talk`, `text-wrap: pretty` to `.reply`, `balance` to headings, and a 2-column grid for several pictures in one answer. The maker approves a before-and-after view in `?preview=talk`.
- **Why.** Long answers and history become readable, numbers do not wobble while they tick, and colour alone never shows a state.
- **Falcon files.** `ui/style.css`, `ui/renderer.js`.
- **From Nod.** Idea only. The reading-width and token method comes from `docs/src/content/docs/contribute/interface-design.md` and `src/web/theme.css`. Falcon uses none of Nod's colours.
- **Risk.** The change alters Falcon's look, so the owner must approve the before-and-after view first.
- **Depends on.** 14.1.

**14.3 Copy, clickable links and Sources under answers** · 1 day · medium value · port

- **What.** A small action row shows under a finished answer, and on hover or focus in the history. It holds Copy (`navigator.clipboard.writeText`, then "Copied" for 2 s) and the time. Turn http(s) addresses and `[text](url)` into `<a>` elements made with `createElement` and checked with `new URL()`: only http and https, no `user:password`, no control characters. A click calls `POST /api/link/open` from item 8.4, which opens the link in the default browser and never in the app window. The link's `title` shows the full address. A "Sources" disclosure (a list that folds out) under the answer gives the host names of its links. `plainSpeech` stays the source of the spoken text only. Past questions (`.said`) become selectable too.
- **Why.** Non-technical owners find it hard to select text, and they can open links in news and research answers safely.
- **Falcon files.** `ui/renderer.js`, `ui/style.css`, `src/app/server.js`.
- **From Nod.** Port the link parsing and checks from `src/web/lib/message-links.ts`, the copy helper from `src/web/lib/clipboard.ts` and the action row from `src/web/components/message.tsx` to plain JavaScript.
- **Risk.** Links from web content can deceive, so show the host and allow only http and https.
- **Depends on.** 8.4 (it adds `POST /api/link/open`).

**14.4 Past chats: a panel that folds away, search, rename and Undo on delete** · 2 days · medium value · copy

- **What.** A toggle folds the chat panel away. `localStorage` (a small store in the window that stays after a restart) remembers the choice, and the panel is folded by default below 640 px. With more than 8 chats, a search box shows above the list and matches titles and first questions. It uses a copy of Nod's `normalize`, `oneEditAway` and `isAbbreviation` in `ui/lib/search.js`, which accept typos and Cyrillic; later, a server route can search the chat files. A pencil icon starts a new `chats.rename(id, title)`; Escape cancels and focus comes back. Delete removes the chat at once and shows "Chat deleted · Undo" for 8 s. The engine's `forgetChat` runs only after that time, or on `pagehide`. Focus moves to the next chat after a delete. Extend `test/chats.test.js`.
- **Why.** The conversation gets back about 200 px of the default 520 px window, long lists become searchable, and the owner can undo a mistaken delete.
- **Falcon files.** `ui/renderer.js`, `ui/chats.js`, `ui/style.css`, `ui/lib/search.js` (new), `test/chats.test.js`.
- **From Nod.** Copy `normalize`, `oneEditAway` and `isAbbreviation` from `src/web/lib/app-search.ts`, with attribution. The fold and rename behaviour follows `src/web/components/sidebar.tsx` and `src/web/components/inline-name.tsx`.
- **Risk.** A pending delete can be lost when the window closes during the 8 s, so the `pagehide` step must always run it.
- **Depends on.** Frontend groundwork: native module split and speed marks.

**14.5 Settings open instantly from last known values** · 1 day · medium value · copy

- **What.** Add `ui/lib/cache.js`, a plain-JavaScript copy of Nod's page data cache, with attribution. Each path has a generation counter that drops late answers, an `AbortController` that stops old requests, one shared request in flight and a 2 s minimum gap. Data stays on screen, marked "Checking…", while it refreshes. Small non-secret snapshots go to `localStorage`, and never keys. `refreshConnections`, `refreshAiJobs`, `refreshLearned` and `refreshAbilities` use the cache. Only file-based reads (about, ai-jobs, model) load early, on pointer-enter or focus of the Settings button. Engine-backed reads use the server cache and never load early when the window is idle. Target: every Settings panel shows a value within 100 ms.
- **Why.** Settings stops filling in slowly field by field, and no new background engine work slows the next request.
- **Falcon files.** `ui/lib/cache.js` (new), `ui/renderer.js`.
- **From Nod.** Copy the cache logic of `src/web/lib/page-data-cache.ts` and `src/web/hooks/use-page-data.ts` into plain JavaScript.
- **Risk.** A value can look out of date for a moment, so label it as last known.
- **Depends on.** "Stop the main screen from starting slow engine checks, and cache them briefly"; Frontend groundwork: native module split and speed marks.

**14.6 A result that finished elsewhere is not missed** · 0.75 days · medium value · idea only

- **What.** When `showMedia` saves a picture or video for a chat that is not open, put a dot on that chat in the list. Also show a short notice line, "Your picture is ready in “…”", that opens the chat. When an answer, media or a notice arrives while `document.hasFocus()` is false, set `document.title` to "• Falcon: ready". The Windows taskbar shows this title, and Falcon restores the normal title on focus.
- **Why.** Long video jobs today finish without the owner seeing them, and this is the cheap first step before desktop notifications.
- **Falcon files.** `ui/renderer.js`, `ui/style.css`.
- **From Nod.** Idea only. The ideas come from `src/web/components/sidebar-unread.css` and `src/web/lib/browser-notifications.ts`.

**14.7 Plain in-page confirmations instead of '127.0.0.1 says'** · 0.5 days · medium value · port

- **What.** Today the paid "Adapt it" step in the Workshop uses `window.confirm`, which Edge titles "127.0.0.1 says…". Make a small `<dialog>` helper that `ui/workshop.js` and `ui/renderer.js` share; `showModal` keeps focus inside the dialog and closes it on Escape. The dialog has a question as its title, the consequence in plain words, a quiet "Keep it" button, a verb button, busy text and an inline error. Use it for the "Adapt it" cost confirmation and for uninstall.
- **Why.** A cost confirmation must not look like a technical browser warning to a non-technical owner.
- **Falcon files.** `ui/workshop.js`, `ui/renderer.js`, `ui/style.css`, `ui/lib/` (new folder, for the helper).
- **From Nod.** Port the dialog structure and layout from `src/web/components/reset-chat.tsx` and `src/web/components/dialog.css` to a plain `<dialog>`, without Nod's colours or wording.

**14.8 Attach a picture or file: paste, drop or paperclip** · 2 days · high value · port

- **What.** The box accepts paste, drag and drop, and a paperclip button, with a thumbnail and a remove button for each item. Pictures (at most 4, scaled down to 1600 px in a canvas) go to `/api/chat` as data URLs (pictures written as text). Only this route raises the 200 KB `readJson` limit. The server builds an OpenAI content array (the list of text and picture parts in one request); the engine accepts up to 8 picture parts in 20 MB. Other files (PDF, docx, xlsx) go to `~/.falcon/inbox`, and the request names the path, because the agent reads local files. The chat stores the thumbnails, and Try again is never offered for a message with attachments. Falcon tells the owner that pictures cost more credit. Attached documents are labelled as outside content.
- **Why.** "What is this error?" with a screenshot is one of the most natural requests from a non-technical owner, and today it is impossible.
- **Falcon files.** `ui/renderer.js`, `ui/index.html`, `ui/style.css`, `ui/bridge.js`, `src/app/server.js`.
- **From Nod.** Port the paste, drop and thumbnail handling from `src/web/components/composer.tsx` and `src/web/lib/composer-editor.ts` to plain JavaScript.
- **Risk.** The window's content security policy (CSP, the list of sources the page may load) in `ui/index.html` allows images only from Falcon itself today, so it must allow the `blob:` or `data:` thumbnails.
- **Depends on.** "Outside text is labelled as data, at the source and in the middleware" (Stage 6).

**14.9 Keyboard and focus: focus comes back, tabs work with arrows, real tooltips** · 1.5 days · low value · port

- **What.** Remember the control that opened the dossier view, the approval prompt or Settings, and return focus to it on close. If that control is gone, focus the box. Settings tabs use a roving tabindex (only the selected tab takes Tab focus, and arrow keys move between tabs) with Home, End and `aria-controls`. `ui/lib/tooltip.js` is one fixed element for every `[data-tip]`. It shows after 100 ms of hover and at once on keyboard focus, flips to stay inside the window, and closes on Escape, scroll or blur; `aria-label` stays. Safe shortcuts work only when focus is not in a text field: Ctrl+, for Settings, Ctrl+K to search chats, and Ctrl+Shift+O for a new chat (not Ctrl+N, which Edge keeps). Add `@media (forced-colors: active)` support for the Windows high-contrast mode.
- **Why.** Keyboard and screen-reader users do not lose their place when a panel closes, and icon buttons explain themselves.
- **Falcon files.** `ui/renderer.js`, `ui/style.css`, `ui/lib/tooltip.js` (new), `ui/lib/focus.js` (new).
- **From Nod.** Port the focus, shortcut, tooltip and tab logic from `src/web/lib/focus.ts`, `src/web/lib/navigation.ts`, `src/web/components/tooltip.tsx` and `src/web/components/tabs.tsx` to plain JavaScript.
- **Risk.** Edge keeps some shortcuts for itself, so test each shortcut in the Edge app window.
- **Depends on.** Frontend groundwork: native module split and speed marks.

**14.10 Calmer loading and motion** · 1 day · low value · port

- **What.** Working texts and button spinners fade in only after 400 ms, so fast replies do not flash. "Thinking" stays for at least 600 ms, so fast-lane answers (quick replies to common simple requests) do not flicker. `#learned-list` and `#chat-list` show placeholder rows while they load, with the movement-only shimmer. Orb speed changes use `getAnimations().forEach(a => a.updatePlaybackRate(r))` instead of a new `animation-duration`, so the rings no longer jump. After 25 s with no setup progress, setup shows "Waiting for the internet…", with a hidden `<progress>` that has `aria-valuetext`. Pause the idle orb while the window has no focus only if the owner agrees.
- **Why.** The window feels calmer and more finished, and the orb still looks alive.
- **Falcon files.** `ui/style.css`, `ui/renderer.js`.
- **From Nod.** Port the delayed fade-in, the placeholder rows and the setup progress from `src/web/components/motion.tsx`, `src/web/components/ui.tsx` and `src/web/components/setup-progress.tsx`.
- **Risk.** The new timings can delay the live-voice level, so check that it still reacts at once.
- **Depends on.** "Frontend speed quick wins".

**Done when.**

- `docs/interface-rules.md` exists, and long answers are left-aligned and readable.
- Past chats fold away, and the owner can search, rename and restore them with Undo.
- Every Settings panel shows a value within 100 ms.
- The owner can paste or drop pictures and files.
- Small text has a contrast of at least 4.5:1.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 13](stage-13.md) · [The plan](README.md) · [Stage 15](stage-15.md)
