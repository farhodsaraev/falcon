[Stage 20](stage-20.md) · [The plan](README.md) · [Stage 22](stage-22.md)

# 7.21 Stage 21: Watches and nudges (opt-in)

**Goal.** Requests such as "tell me when the dollar passes 13,000" work, and Falcon raises each matter only once. Plain code checks for a change and wakes the AI only on a change, under a hard background spending allowance.

**Why now.** Anything that Falcon does on his own must wait until quiet hours, the Routines tab, the background allowance and the owner-run check exist. The owner-run check makes sure that background runs only read and report. Item 21.2 adds the background allowance in this stage.

**Release.** Falcon 0.12.0. **Effort.** 13 days.

**21.1 Watches that remember the last value, wake the AI only on a change, and stay silent otherwise** · 5.25 days · high value · port

- **What.** Ship small trigger scripts in `falcon-agent/skills-common/watches/`. A trigger script is code that the engine runs before a scheduled job. It decides if the AI must wake. Each script calls `web_fetch` through `tools.call`, 5 times and 30 seconds at most, and has no other network access. The script reduces the result to one number or a set of links and compares it with `trigger.state`. This state is JSON under 16 KB, and the engine saves it only after a successful run. On a failure the script throws an error, so the engine's error backoff applies. "Could not check" never counts as a change. Falcon creates each watch job with `--trigger-script`, a read-only `--tools` allowlist, `--light-context`, the cheapest tested model, active hours and `--stagger` (spread start times). The job message states the owner's condition. It ends with "If nothing needs the owner, reply exactly NO_REPLY and record_result no_change". At setup, Falcon checks the first value and says it: "The dollar is 12,850 now; I will tell you when it passes 13,000". Falcon picks a current-state rule or a change rule from the owner's words. Deadline watches use paced jobs, which set their own next check time. `next_check` stays between now plus 15 minutes and the deadline, and 30 days at most. Scout gets a news watch through an exported `news()` with a state that holds a set of links. Scout `get()` obeys `Retry-After` (a site's "wait this long" answer) and doubles its wait up to 30 minutes. This item replaces the first plan's condition script that hashed the first 64 KB of a page.
- **Why.** "Tell me when the dollar passes 13,000" or "keep an eye on news about my company" works, and the AI spends the owner's credit only when something changed.
- **Falcon files.** `falcon-agent/skills-common/watches/` (new), `falcon-agent/skills-common/scout/scout-sources.mjs`, `falcon-agent/skills-common/reminders/SKILL.md` (new), `falcon-agent/install-falcon.mjs`, `test/watches.test.js` (new), `NOTICE`.
- **From Nod.** `src/server/schedules.ts`, `src/server/proactivity.ts`, `src/runtime/skills/schedules-and-watches/SKILL.md`, `src/providers/composio/proxy.ts`. Port the watch rules: check the source at setup and report it, keep current-state and change rules apart, and treat "unavailable" never as a change. Port the skip of runs when nothing changed, and the `Retry-After` handling into scout `get()`. Write the port in plain JavaScript and record it in `NOTICE`.
- **Risk.** Trigger scripts run under the agent's exec policy and the Stage 6 `tools.gatewayPolicy`, so keep them read-only, pre-approved and allowed, with `cron.triggers.enabled` on. A forced Run now skips the trigger script and wakes the AI, and Google News RSS can limit requests.
- **Depends on.** 21.2; Quiet hours, on by default 22:00-08:00, enforced at the send point; Routines tab (see, pause, run, change and delete every reminder and repeating job); Owner-run check (background runs only read and report).

**21.2 Background AI allowance for watches and engine jobs** · 1.5 days · high value · idea only

- **What.** Extend the Stage 10 spending ledger with a separate background allowance. The suggested allowance is 1 dollar a month, and the owner can change it. It covers Falcon watch jobs, any noticing runs, and the engine's Dreaming job (a background memory job) if the owner turns it on. The add-on adds up the usage that the `llm_output` hook reports for the sessions of those jobs. A hook is a point where the engine calls add-on code. The add-on prices the usage with `costOf` from `src/app/repair.js` and keeps the total in `~/.falcon/spend-background.json`. At the allowance, the `before_agent_run` hook returns `{outcome:'block'}` for those sessions only, and a notice asks the owner whether to raise it. The owner's own chats, reminders and the briefing keep the normal limit. `install-falcon.mjs` sets `plugins.entries.falcon-words.hooks.allowConversationAccess`, which these hooks need. Settings shows "Background use this month: about 23 cents of 1 dollar".
- **Why.** Watches spend credit while the owner is not looking, so a hard cap in code keeps the promise to ask before Falcon spends the owner's money.
- **Falcon files.** `falcon-agent/engine-addon/index.js`, `falcon-agent/install-falcon.mjs`, `src/app/repair.js`, `src/app/server.js`, `ui/index.html`.
- **From Nod.** Idea only. The model is the monthly spending limit in `src/server/ledger.ts`, `src/server/composition.ts` and `docs/src/content/docs/how-it-works/proactivity.md`.
- **Risk.** `llm_output` may not carry the cost and prices change, so show the total as an estimate, and never run a model with no known price in the background.
- **Depends on.** Stage 10 spending ledger; Engine hook contract spike on a branch; Split and declare the engine add-on.

**21.3 'Notice things for me' switch, off by default** · 0.75 days · medium value · port

- **What.** Add `noticing: false` to `profile.json` and a switch in Settings. The reminders skill adds voice phrases such as "pause your watches" and "resume". When the owner turns the switch off, Falcon disables every job tagged `falcon-watch:` through `cron.update`, and the nudge tool refuses. When the owner turns it on again, Falcon skips jobs flagged `pausedByOwner`, so a job that the owner paused stays paused. The Proactive check id saved in Stage 1 follows the same switch and stays off until the owner turns noticing on. Today only the "Quiet by default" rule in `falcon-agent/AGENTS.falcon.md` covers this.
- **Why.** One plain switch stops everything that Falcon does on his own, and nothing runs in the background until the owner chooses it.
- **Falcon files.** `src/app/server.js`, `ui/index.html`, `falcon-agent/engine-addon/index.js`, `falcon-agent/skills-common/reminders/SKILL.md` (new).
- **From Nod.** `src/server/preferences.ts`, `src/server/proactivity.ts`. Port the single "proactive paused" preference, which is on by default in Nod, and its control over all work that starts without a request.
- **Risk.** The switch has nothing to control until watches ship, so release it with them, and the per-job `pausedByOwner` flag is required.
- **Depends on.** 21.1; Admin-scoped gateway calls and an instant Run now with live status.

**21.4 Nudge record with once-per-matter rules, a short nudge schema and a noticing skill** · 4 days · medium value · port

- **What.** A nudge is a message that Falcon sends, without a request, about a matter that he noticed. Build this item only after watches have run for a while and repeats actually appear. Add `falcon-agent/engine-addon/nudges/decide.js`, a pure function (code with no side effects): (previous, proposal, now, quiet) gives {row, action: notify, hold or none}. It ports Nod's rules: a nudge goes out only for an offer with strong evidence and an impact that is not low. A dismissed matter opens again only on `condition_changed` or `new_option`, and a resolved matter only on `condition_changed`. A moved deadline counts only if it is earlier, and a snooze is 15 minutes to 7 days. `store.js` keeps `~/.falcon/nudges.json` with atomic writes (write a temporary file, then rename it). It drops closed rows after 30 days but keeps their identity. The add-on declares the tools `nudge_save`, `nudge_list` and `nudge_update` in `contracts.tools` of `openclaw.plugin.json`. The add-on refuses `nudge_update` in cron sessions, and `clean()` replaces each link that the model typed with "[source link]". The short schema has `matterKey`, title, a spoken summary, an optional draft, up to 3 unknowns, 1-3 sources, impact, delivery, evidence, deadline and `materialChange`. A short `falcon-agent/skills-common/noticing/SKILL.md` gives the rules: a concrete need only, keep it private if it can wait, never invent, and silence is not feedback.
- **Why.** When Falcon notices things on his own, he must never nag: he raises a matter once, "not interested" stays, and a web page cannot plant links in a nudge.
- **Falcon files.** `falcon-agent/engine-addon/nudges/decide.js` (new), `falcon-agent/engine-addon/nudges/store.js` (new), `falcon-agent/engine-addon/openclaw.plugin.json`, `falcon-agent/skills-common/noticing/SKILL.md` (new), `test/nudges.test.js` (new), `NOTICE`.
- **From Nod.** `src/server/proactivity.ts`, `src/shared/proactivity.ts`. Port the decision rules (offer, evidence, impact, reopen, snooze and the hold in quiet hours), a trimmed proposal schema, and the noticing rules from the prompt text. Write the port in plain JavaScript and record it in `NOTICE`.
- **Risk.** The model must use the same `matterKey` again for the same matter, so give it the index of open matters (up to 30) in each run.
- **Depends on.** 21.1; 21.3; Quiet hours, on by default 22:00-08:00, enforced at the send point.

**21.5 Nudge card in the window: summary, Show more, Done / Later / Not interested** · 1.5 days · medium value · port

- **What.** Build this item together with 21.4, under the same condition. Add a `nudge` SSE event (a message that the server pushes to the window) and a card in the chat. The card shows the spoken summary, Show more, and the buttons Done, Later (1 hour, tonight, tomorrow) and Not interested. Show more opens the existing wide view with the draft, the unknowns and source buttons from the watch state. The buttons call `POST /api/nudges/:id`, which updates `nudges.json` under the same lock that the add-on uses. In Telegram, replies in words go through `nudge_update`; inline buttons and reactions come later, after a check against the engine. Today `ui/renderer.js` shows a `notice` only as one plain text line with no actions.
- **Why.** The owner can close or postpone something that Falcon noticed with one tap, and Falcon remembers the answer.
- **Falcon files.** `ui/renderer.js`, `ui/style.css`, `src/app/server.js`.
- **From Nod.** `docs/src/content/docs/use/nudges.md`, `src/server/proactivity.ts`. Port the three owner answers (close, snooze, dismiss) and their effect on the nudge record. Use Falcon's own wording on the buttons.
- **Risk.** The window server and the add-on in the gateway both write `nudges.json`, so use lock-and-rename, or let the window write through a gateway method that the add-on registers.
- **Depends on.** 21.4.

**Done when.**

- Watch jobs use trigger scripts and stay silent when nothing changed.
- Background spending stops at the allowance.
- One "Notice things for me" switch controls all watches.
- If nudges are built, Falcon raises each matter once and remembers "not interested".

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 20](stage-20.md) · [The plan](README.md) · [Stage 22](stage-22.md)
