// Adapted from Nod desktop/main/system-certificates.mjs (Apache-2.0); changed: inlined, because this file runs from a copy alone in ~/.falcon and cannot import systemca.js; guarded for Node older than 24.5.
// Falcon's watchdog for switching to a new version of himself (self-repair plan, stage 2).
// It is copied out of Falcon's folder before the switch and depends on nothing in it, so a broken new
// version cannot break it. It waits for the old Falcon to close, starts the new one, and waits for him
// to answer. If he does not answer in time, it puts the last working version back with Git, starts that,
// and writes what happened, so Falcon can tell the user.
//   node watchdog.mjs <job.json>
import { execFile, spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import tls from 'node:tls';

// Trusts the certificates Windows trusts too (antivirus and company proxies), with checks still on.
try {
  if (typeof tls.getCACertificates === 'function' && typeof tls.setDefaultCACertificates === 'function') {
    const system = tls.getCACertificates('system').filter((c) => { try { return new X509Certificate(c).validToDate.getTime() > Date.now(); } catch { return true; } });
    if (system.length) tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...system])]);
  }
} catch { /* Node's own list still works */ }

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const WINDOWS = process.platform === 'win32';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const write = (result) => { try { fs.writeFileSync(job.resultFile, JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2)); } catch { /* nothing more to do */ } };
// One start-up fact for Falcon's problem journal (Nod plan 4.5), in the logs folder beside the result file.
// Facts only (yes/no, short commit ids, timings), so nothing here needs the redactor this copy cannot import.
const fact = (event, data) => {
  try {
    const dir = `${job.resultFile.replace(/[\\/][^\\/]*$/, '')}/logs`;
    fs.mkdirSync(dir, { recursive: true });
    const file = `${dir}/journal-0.jsonl`;
    try { if (fs.statSync(file).size > 1_000_000) return; } catch { /* a new file */ }
    fs.appendFileSync(file, `${JSON.stringify({ at: Date.now(), event, data })}\n`);
  } catch { /* the switch matters more than its note */ }
};
const short = (commit) => String(commit || '').slice(0, 12);

function git(args) {
  return new Promise((resolve) => execFile(job.git, ['--git-dir', job.gitDir, '--work-tree', job.appRoot, ...args],
    { cwd: job.appRoot, windowsHide: true, timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } },
    (err, stdout, stderr) => resolve({ code: err ? 1 : 0, out: `${stdout}${stderr}` })));
}

function start() {
  const since = Date.now();
  const child = spawn(job.node, job.start, { cwd: job.appRoot, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ...job.startEnv } });
  child.on('error', () => {});
  child.unref();
  return { child, since };
}

// He answers when he has written his address (after the given moment) and his page loads from it.
async function answers(since, waitMs) {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    try {
      if (fs.statSync(job.windowFile).mtimeMs >= since - 1000) {
        const { port } = JSON.parse(fs.readFileSync(job.windowFile, 'utf8'));
        const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) });
        if (response.ok && (await response.text()).includes('F A L C O N')) return true;
      }
    } catch { /* not yet */ }
    await sleep(1000);
  }
  return false;
}

function stop(child) {
  if (!child?.pid) return Promise.resolve();
  return new Promise((resolve) => {
    if (WINDOWS) execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } resolve(); }
  });
}

// 1. Let the old Falcon close.
for (let i = 0; i < 60 && job.oldPid && alive(job.oldPid); i++) await sleep(500);

// 2. Start the new one and wait for him.
const fresh = start();
if (await answers(fresh.since, job.waitMs)) {
  write({ ok: true, commit: job.commit, pid: fresh.child.pid });
  fact('switch', { ok: true, commit: short(job.commit), ms: Date.now() - fresh.since });
  process.exit(0);
}

// 3. He did not answer: put the last working version back and start that.
await stop(fresh.child);
await git(['update-ref', 'refs/heads/personal', job.lastGood]);
const back = await git(['reset', '--quiet', '--hard', 'personal']);
const again = start();
const backUp = back.code === 0 && await answers(again.since, job.waitMs);
write({ ok: false, rolledBack: back.code === 0, backUp, pid: again.child.pid, commit: job.commit, lastGood: job.lastGood, detail: back.code === 0 ? '' : back.out.trim().slice(0, 500) });
fact('rollback', { reason: 'new_version_did_not_answer', waitMs: job.waitMs, rolledBack: back.code === 0, backUp, commit: short(job.commit), lastGood: short(job.lastGood) });
process.exit(0);
