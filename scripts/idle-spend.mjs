// Which AI work runs on this PC without the owner asking? Run after a settings change or an engine update:
//
//   node scripts/idle-spend.mjs
//
// It sends nothing and changes nothing. It reads the engine's job list and each job's runs in the last 24
// hours, and lists every enabled job that is not Falcon's own morning briefing (the engine's "Proactive
// check", its dream diary, anything else that wakes the AI by itself). The exit code is 1 when such a job
// is enabled, so it can guard a test run. Costs are not known from the job list; the runs are counted.
import { findEngine, runEngine } from '../src/app/engine.js';
import { unaskedJob } from '../falcon-agent/install-falcon.mjs';

const BRIEFING_NAME = 'falcon-morning-briefing';
const DAY = 24 * 60 * 60 * 1000;

export async function idleSpend({ run = runEngine, now = Date.now() } = {}) {
  const listed = await run(['cron', 'list', '--all', '--json'], { timeoutMs: 120000 });
  if (listed.code !== 0) return { ok: false, error: 'The engine did not answer. Start Falcon and try again.' };
  let jobs = [];
  try { jobs = JSON.parse(listed.out.slice(listed.out.indexOf('{'))).jobs || []; } catch { return { ok: false, error: 'The job list could not be read.' }; }
  const unasked = [];
  for (const job of jobs) {
    if (job.name === BRIEFING_NAME || job.enabled === false) continue;
    let runs = 0;
    const history = await run(['cron', 'runs', '--id', job.id, '--json', '--limit', '100'], { timeoutMs: 60000 });
    try {
      for (const entry of JSON.parse(history.out.slice(history.out.indexOf('{'))).entries || []) {
        const at = Number(entry.runAtMs ?? entry.startedAtMs ?? entry.ts ?? Date.parse(entry.at || ''));
        if (Number.isFinite(at) && now - at <= DAY) runs++;
      }
    } catch { /* no history */ }
    unasked.push({ id: job.id, name: job.name, kind: unaskedJob(job) || 'other', schedule: job.schedule, runs24h: runs });
  }
  return { ok: true, total: jobs.length, unasked };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  if (!findEngine()) { console.log('No engine is installed on this PC.'); process.exit(2); }
  const result = await idleSpend();
  if (!result.ok) { console.log(result.error); process.exit(2); }
  if (!result.unasked.length) { console.log(`No AI work runs without being asked (${result.total} jobs checked).`); process.exit(0); }
  console.log('These jobs wake the AI without being asked (each run spends AI credit):');
  for (const job of result.unasked) console.log(`- ${job.name} (${job.kind}): ${JSON.stringify(job.schedule || {})}, ${job.runs24h} runs in the last 24 hours`);
  process.exit(1);
}
