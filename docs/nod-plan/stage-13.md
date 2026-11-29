[Stage 12](stage-12.md) · [The plan](README.md) · [Stage 14](stage-14.md)

# 7.13 Stage 13: Routines and reminders

**Goal.** Reminders work on Windows. A Routines tab lets the owner see, pause, run and delete every routine (a reminder or other scheduled job). Missed runs get a plain reason, quiet hours hold unasked messages at night, and the PC wakes for routines.

**Why now.** The agent can create jobs that the owner cannot see, and "remind me tomorrow" works only on a Mac today. This stage needs the outbox and the keeper from Stage 12.

**Release.** Falcon 0.8.2. **Effort.** 16 days.

**13.1 Plain timing labels and next-run maths (timing.js)** · 1 day · medium value · copy

- **What.** Copy `readSchedule`, `scheduleLabel`, `scheduleExpression` and `scheduleRunAt` into `src/app/timing.js`, without types and with an Apache-2.0 "Adapted from" header. Add three things that Nod does not have: `everyLabel(ms)` ("Every 30 minutes"), `atLabel(iso, tz)` ("Once, 28 Nov at 15:00") and Russian strings. Add `nextOccurrences(cron, tz, n)`, which steps minute by minute through a cron rule (a five-field timing rule) up to about 400 days ahead. Use these functions in `GET /api/briefing` in place of the hand split of the cron string.
- **Why.** The owner sees "Every weekday at 08:00, next: tomorrow" and not a cron string.
- **Falcon files.** `src/app/timing.js` (new), `src/app/server.js`, `test/timing.test.js` (new), `NOTICE`.
- **From Nod.** `src/shared/schedule-timing.ts` and `src/web/lib/schedules.ts`. Copy the four schedule functions and remove the TypeScript types.
- **Risk.** The risk is low if the code uses only `Intl` and the tests cover the 31st of the month and clock-change days.

**13.2 Admin-scoped gateway calls and an instant Run now with live status** · 1.5 days · high value · port

- **What.** First, prove on a branch that the gateway (the engine's local service) gives Falcon's token the `operator.admin` scope (permission level). Then add an admin variant of the direct-line `request()` from item 11.1, over a second, short-lived connection with the same token. Use it only for `cron.list`, `cron.update`, `cron.remove`, `cron.run` and `cron.runs`, and keep the engine command spawns as the fallback. `POST /api/routines/:id/run` keeps one pending run for each job id, so a double click or a retry cannot send twice. It calls `cron.run` with `waitTimeoutMs: 180000`, reads `delivered` and `deliveryStatus`, and pushes Queued, Working and Sent over the existing SSE stream (the live feed from server to window). Treat `cron.inventory.changed` only as a signal to refresh the cached list, and move "Send one now" onto this route.
- **Why.** Run now becomes instant instead of 6-9 seconds for each engine command, and a briefing can no longer go out twice.
- **Falcon files.** `src/app/directline.js`, `src/app/server.js`, `test/directline.test.js`, `test/server.test.js`.
- **From Nod.** `src/web/components/schedule-run.tsx`, `src/web/lib/schedule-reconciliation.ts` and `src/server/schedules.ts`. Port the single pending request for each run, the check of uncertain results against a fresh list, and the run status steps.
- **Risk.** Normal chat traffic must never run with admin scope, and the engine docs say a forced manual run skips the job's trigger-script checks.
- **Depends on.** Push approvals over the direct line.

**13.3 Routines tab: see, pause, run, change and delete every reminder and repeating job** · 3.75 days · high value · port

- **What.** Build a Routines tab in Settings that replaces Briefing, as its own module `ui/routines.js`, which the checked UI file rule from item 2.7 serves. Each one-line row shows the plain label and next run, a pause switch, Run now, "Change by voice" and Delete. "Change by voice" fills the ask box with `About my routine "<name>" (<label>): ` and starts to listen. A selected row shows its instruction and last runs, and finished one-time reminders move under "Done". Engine jobs (Dreaming, Proactive check) and Workshop jobs get a plain label and are not hidden; engine jobs sit in a collapsed group "Made by Falcon's engine". A time change shows "Next: tomorrow 08:00" before saving and sends only the changed fields through `cron.update`. Pause and Delete show Undo for 10 seconds, which turns the job on again or adds it again from the saved definition.
- **Why.** The owner gets one place to see and stop every job that the agent made by voice or Telegram.
- **Falcon files.** `ui/routines.js` (new), `ui/index.html`, `ui/renderer.js`, `ui/style.css`, `src/app/server.js`, `test/server.test.js`.
- **From Nod.** `src/web/pages/schedule.tsx`, `src/server/schedules.ts` and `src/web/lib/schedules.ts`. Port the page structure, the row actions and the run history into plain JavaScript.
- **Risk.** Undo after Delete adds the job again with a new id, so the tab must keep the full definition.
- **Depends on.** 13.1, 13.2, 2.7 (window module split).

**13.4 Missed, late and failed routines explained, with one catch-up offer** · 1.25 days · high value · port

- **What.** This item extends the Stage 8 briefing failure notice to every routine. After a restart, the engine reschedules overdue jobs and does not replay them, so a missed briefing is otherwise lost in silence. When the window opens and when the routine list refreshes, compare each routine's last run (`cron.runs`, limit 1) with its expected last time from `timing.js`. Each row then shows "Sent today at 08:02", "Late: your computer was probably asleep at 08:00", or "Didn't go out this morning: the AI credit ran out" with Send now. If today's briefing was missed and it is before noon, Falcon offers "Send it now?" once. Engine errors get plain reasons from the `failures.js` table and the existing `OUT_OF_CREDIT` pattern in `server.js`. Falcon's jobs get a failure alert after 1 failure, not the engine default of 2.
- **Why.** The owner gets a plain reason and a one-tap fix for a lost routine, and the catch-up runs only when the owner says yes.
- **Falcon files.** `src/app/server.js`, `ui/routines.js` (new), `src/app/failures.js` (new; made in an earlier stage), `test/server.test.js`.
- **From Nod.** `src/server/schedules.ts`, `src/server/thread.ts` and `src/web/components/schedule-run.tsx`. Port the explanations for late and missed runs.
- **Risk.** Run entries may carry no scheduled time, and then `timing.js` must compute it.
- **Depends on.** 13.1, 13.3, Plain failure messages by cause.

**13.5 Reminders on Windows: a reminders skill with update-not-duplicate and follow-up rules** · 1.5 days · high value · port

- **What.** Write `falcon-agent/skills-common/reminders/SKILL.md` and add `reminders` to `FALCON_SKILLS` in `install-falcon.mjs`. The skill turns the schedule rules into calls to the engine's automations tool. One-time reminders use `--at` with an ISO time and offset (or `--tz`) and are deleted after they run. Repeating reminders use cron in the owner's time zone. Falcon lists the jobs first and updates a match instead of adding a duplicate, and "stop" means pause, not delete. If the time is missing, Falcon picks a sensible time and says it aloud. Every job carries the output language, a read-only `--tools` allowlist (the tools the job may use) and `--light-context` (a start without the full workspace files). Falcon confirms in one spoken sentence with the next time: "I will remind you tomorrow at nine." After a delegated task (a task that the owner gives to Falcon), Falcon offers one check-in. On yes, he creates one `--at` job that checks first, stays silent if the task is done, and never uses the owner's Chrome. Mark the README example as Windows and Mac.
- **Why.** "Remind me tomorrow at nine" works only on a Mac today, and Windows owners get it through the engine they already have, at almost no cost.
- **Falcon files.** `falcon-agent/skills-common/reminders/SKILL.md` (new), `falcon-agent/install-falcon.mjs`, `README.md`, `test/pack.test.js`, `NOTICE`.
- **From Nod.** `src/runtime/skills/schedules-and-watches/SKILL.md` and `src/runtime/prompt.ts`. Port the schedule rules and the follow-up rule into Falcon's own words. Credit the wording in `NOTICE` only, not in the SKILL.md that the model reads.
- **Risk.** The tool's exact parameter names on engine 2026.11.5 need a check, and the earlier tool policy and gate must let the owner's own reminders through.
- **Depends on.** Desktop delivery: outbox file, Windows notification from the tray, notice cards in the window (Stage 12).

**13.6 Quiet hours, on by default 22:00-08:00, enforced at the send point** · 1.5 days · high value · copy

- **What.** This item takes the quiet-hours part of the first plan's Comfort features and widens it. Reuse `isQuietTime` from item 12.6. Copy `deliveryTime` into `src/app/quiet.js` and into the add-on, with an Apache-2.0 header and tests. A Settings row "Quiet hours" has two time inputs, is on by default and saves to `profile.json`. In quiet hours, the add-on's existing `message_sending` hook (an engine point where the add-on sees each outgoing message) moves unasked automation sends to Telegram into the Stage 12 outbox (the file where messages wait for delivery). The outbox releases them when quiet hours end. These sends are scheduled runs, the engine's failure and auto-disable alerts, and the results of watch jobs (jobs that look for a change). The hook drops an identical text from the same job within 24 hours, because the engine removed its own duplicate check. Reminders and the briefing that the owner asked for are never held. Watch jobs that Falcon creates also get `--active-hours-start` and `--active-hours-end` with time zone `user`.
- **Why.** Only a code rule guarantees that nothing Falcon does unasked pings the owner's phone at night, whatever the model or the engine decides.
- **Falcon files.** `src/app/quiet.js` (new), `falcon-agent/engine-addon/index.js`, `falcon-agent/engine-addon/quiet.js` (new), `src/app/server.js`, `ui/index.html`, `test/quiet.test.js` (new), `NOTICE`.
- **From Nod.** `src/server/preferences.ts` and `src/server/proactivity.ts`. Copy `deliveryTime` from `preferences.ts`. `isQuietTime` comes from item 12.6.
- **Risk.** The hook must tell the owner's reminders apart from other automation sends by a job name prefix or a tag set at creation, and the profile time zone must match the engine's `user` time zone.
- **Depends on.** Desktop delivery (the Stage 12 outbox); Engine hook contract spike on a branch (it confirms which fields `message_sending` sees).

**13.7 Wake the computer for routines, keep it awake while they run, and show the next one in the tray** · 1.5 days · medium value · idea only

- **What.** Stage 4 already keeps the PC awake while it is plugged in, so this item adds only the wake timer and the tray line. `tray.ps1` registers one per-user scheduled task, `Falcon wake`, with `Register-ScheduledTask` and `-WakeToRun`, and needs no admin rights. The task runs a no-op (a command that does nothing) 2 minutes before the next Falcon routine. The tray tooltip reads "Falcon - next: Briefing 08:00", and Quit and uninstall say which routines are due within a day. Uninstall removes the wake task. A Settings switch "Wake the computer for my routines when plugged in" is on by default, and its words say that it is best effort.
- **Why.** Waking the PC just before a routine is the only way a sleeping laptop still gets the briefing on time.
- **Falcon files.** `installer/tray.ps1`, `installer/uninstall.ps1`, `src/app/server.js`, `ui/index.html`, `test/server.test.js`.
- **From Nod.** Idea only, from `docs/src/content/docs/use/schedules.md` and `src/providers/keep-awake.ts`.
- **Risk.** Wake timers are often off on battery and on Modern Standby laptops and work only while the owner is signed in, so test under Smart App Control and fail quietly.
- **Depends on.** 13.1.

**13.8 Duplicate guard when a reminder or routine is created** · 1 day · medium value · port

- **What.** In `guard.js` (the gate), a `before_tool_call` hook (an engine point that sees each tool call before it runs) checks each add or create call to the engine's automations tool. It compares the new job with Falcon's enabled jobs. A job is identical when the schedule, the time zone, and either the name (trimmed, any case) or the message text match. The gate blocks an identical job with a short message that names the existing job and its next run, so the agent updates that job instead. `server.js` runs the same check before the window creates a routine, because the engine only advises the agent to list jobs first.
- **Why.** Saying "remind me every Monday" twice must not make two reminders that each cost a little and disturb the owner twice.
- **Falcon files.** `falcon-agent/engine-addon/guard.js` (starter file from 0.5), `src/app/server.js`, `test/guard.test.js` (new).
- **From Nod.** `src/server/schedules.ts` and `src/runtime/skills/schedules-and-watches/SKILL.md`. Port the rule "update, do not duplicate" into a code check.
- **Risk.** Two different reminders at the same time must still pass, so the check compares the text too and keeps the job list cached to stay fast.
- **Depends on.** guard.js: the deterministic action gate; 13.5.

**13.9 Monthly cost estimate for each routine, and a cheaper model for background jobs** · 1.5 days · medium value · port

- **What.** For each routine, average the token use of its last runs (up to 10) from `cron.runs`. Price it with `costOf` from `repair.js` and Falcon's model price table, and multiply by the runs for each month from `nextOccurrences`. When run entries carry no usage, use the recent ledger lines tagged with the job, for example briefing or scout. The Routines row shows "about 20 cents a month" or "no estimate yet", and the reminders skill states the estimate when a repeating routine is created or retimed. Stage 1 already moved the briefing to a cheaper model. For other routines, the row can suggest a cheaper model, which the engine sets for each job with `--model`, and Falcon never switches silently.
- **Why.** The owner sees a plain monthly figure for each routine before the credit is spent, and can decide what is worth keeping.
- **Falcon files.** `src/app/server.js`, `src/app/repair.js`, `ui/routines.js` (new), `falcon-agent/skills-common/reminders/SKILL.md` (new).
- **From Nod.** `src/server/schedules.ts` (`monthlyCosts`). Port the monthly average over recent runs. The cheaper-model suggestion is idea only, from `docs/src/content/docs/use/spending.md`.
- **Risk.** Run entries may not carry usage on every engine version, so show the figure as an estimate and hide it when there is no data.
- **Depends on.** 13.1, 13.3, Spending: monthly limit, cost line and per-request check-in; Usage ledger written by the add-on as the main source of spend.

**13.10 Starter ideas: routine cards** · 0.5 days · medium value · port

- **What.** In the Routines tab, and as its empty state, show three cards from a fixed Falcon list in English and Russian. Examples are a brief every morning, a reminder on the 1st to send invoices, the dollar rate every weekday, and a Friday recap. A click fills the ask box with "Help me set this up: <title>, <when>. Ask me one question at a time." The cards use no AI call; the welcome message and the trust line already shipped with the Stage 7 starter suggestions.
- **Why.** A non-technical owner does not know what to ask for, and three concrete examples show the value at no cost.
- **Falcon files.** `ui/routines.js` (new), `ui/renderer.js`, `ui/index.html`.
- **From Nod.** `src/web/components/schedule-ideas.tsx`. Port the pick of three cards, the hint to connect a missing app, and the click that fills the ask box; the card texts are Falcon's own.
- **Risk.** A card that needs Telegram must say "Connect Telegram" when Telegram is not connected.
- **Depends on.** 13.3.

**13.11 Tests and a hand-run checklist for routines, quiet hours and nudges** · 1 day · medium value · idea only

- **What.** Add free unit tests for the pure parts: `test/timing.test.js`, `test/quiet.test.js`, the duplicate matcher, the outbox writer, and the Proactive-check matcher in `install-falcon.mjs`. Write `docs/proactivity-checks.md` with about 10 hand-run scenarios. Examples: a reminder fires once, quiet hours hold an alert, a missed briefing offers a catch-up, a watch stays silent with no change, a watched page holds hostile text, and a dismissed nudge (a short unasked suggestion) never comes back. Run the hand checks on a throwaway copy, and only after the maker approves the small spend of a few cents for each check.
- **Why.** These rules decide when Falcon interrupts the owner and spends money, so a later update must not break them quietly.
- **Falcon files.** `test/timing.test.js` (new), `test/quiet.test.js` (new), `test/pack.test.js`, `docs/proactivity-checks.md` (new).
- **From Nod.** Idea only. The scenarios adapt Nod's list in `evals/src/scenarios/proactivity-backlog-silent.ts` and `docs/src/content/docs/how-it-works/proactivity-evidence.md`.

**Done when.**

- "Remind me tomorrow at nine" creates one job and no duplicates.
- The Routines tab replaces Settings > Briefing, with plain labels, Run now and Undo.
- A missed briefing offers one catch-up.
- Nothing that Falcon sends on his own reaches the phone between 22:00 and 08:00.
- Each routine shows an approximate monthly cost.

This stage is part of [Plan: Falcon takes the best of Nod](README.md). The words in it have the meanings in [section 4](README.md#4-words-used-in-this-plan).

[Stage 12](stage-12.md) · [The plan](README.md) · [Stage 14](stage-14.md)
