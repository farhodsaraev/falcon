// Falcon's local history and his workshop (self-repair plan, stage 2).
//
// The local history is a private Git record of Falcon's own files on this PC, kept in ~/.falcon/history.
// It has no connection to GitHub. Its branches:
//   release   the version as installed
//   personal  release plus this PC's own changes; Falcon runs from it
//   workshop/<id>  one per change in progress
// A workshop is a separate full copy of Falcon in ~/.falcon/workshops/<id>, where a change is made and
// tested while the Falcon in use stays untouched. Only a tested change is switched in, and a watchdog
// that does not depend on the new code puts the last working version back if the new one does not start.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findGit, gitEnv } from './git.js';
import { removeEngineCopy } from './enginepatch.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Falcon's own files, as his installers copy them. Anything else in his folder is not part of him.
export const TRACKED = ['src', 'ui', 'falcon-agent', 'installer', 'test', 'scripts', 'package.json', 'NOTICE', 'falcon.ico', 'falcon.png'];
const IDENTITY = ['-c', 'user.name=Falcon', '-c', 'user.email=falcon@localhost.invalid', '-c', 'commit.gpgsign=false'];
const SETTINGS = { 'core.autocrlf': 'false', 'core.longpaths': 'true', 'core.fsmonitor': 'false', 'gc.auto': '0' };
export const WORKSHOP_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

export const historyDir = (home = os.homedir()) => path.join(home, '.falcon', 'history');
export const workshopsDir = (home = os.homedir()) => path.join(home, '.falcon', 'workshops');

/** Runs Git and resolves with { code, out }. Never rejects. */
export function runGit(git, args, { cwd, timeoutMs = 120000, input } = {}) {
  return new Promise((resolve) => {
    const child = execFile(git, args, { cwd, env: gitEnv(), windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: `${stdout || ''}${stderr || ''}` }));
    if (input !== undefined) child.stdin.end(input);
  });
}

function tracked(appRoot) {
  return TRACKED.filter((name) => fs.existsSync(path.join(appRoot, name)));
}

/** The local history of the Falcon in use: Git pointed at Falcon's folder, kept outside it. */
export function openHistory({ git, appRoot, home = os.homedir() }) {
  const dir = historyDir(home);
  const h = (args, options) => runGit(git, ['--git-dir', dir, '--work-tree', appRoot, ...args], { cwd: appRoot, ...options });
  const must = async (args, what, options) => {
    const r = await h(args, options);
    if (r.code !== 0) throw new Error(`${what}: ${r.out.trim().split('\n').slice(-3).join(' ')}`);
    return r.out;
  };
  const head = async (ref = 'personal') => (await must(['rev-parse', '--verify', `${ref}^{commit}`], `reading ${ref}`)).trim();

  /** Makes the history on first use: the files as installed become "release" and "personal". */
  async function init(version = '') {
    if (fs.existsSync(path.join(dir, 'HEAD'))) return false;
    fs.mkdirSync(dir, { recursive: true });
    await must(['init', '--quiet', '--initial-branch=personal'], 'starting the local history');
    for (const [key, value] of Object.entries(SETTINGS)) await must(['config', key, value], 'setting up the local history');
    // A history that names no other place can never be sent anywhere.
    await must(['add', '--all', '--', ...tracked(appRoot)], 'recording Falcon\'s files');
    await must([...IDENTITY, 'commit', '--quiet', '--allow-empty', '-m', `Falcon ${version || ''} as installed`.replace(/\s+/g, ' ').trim()], 'recording Falcon\'s files');
    await must(['branch', 'release'], 'marking the release');
    return true;
  }

  /** Files changed outside the workshop (an update, or by hand) are recorded first, so nothing is lost. */
  async function sync(why = 'Falcon\'s files changed outside the workshop') {
    const status = await must(['status', '--porcelain', '--', ...tracked(appRoot)], 'reading Falcon\'s files');
    if (!status.trim()) return null;
    await must(['add', '--all', '--', ...tracked(appRoot)], 'recording Falcon\'s files');
    await must([...IDENTITY, 'commit', '--quiet', '-m', why], 'recording Falcon\'s files');
    return head();
  }

  return { dir, appRoot, git, run: h, head, init, sync };
}

/** A separate full copy of Falcon on its own branch, made from what is in use now. */
export async function createWorkshop({ history, id, home = os.homedir(), from = 'personal', sync = true }) {
  if (!WORKSHOP_ID.test(id)) throw new Error('A workshop name is lowercase letters, digits and hyphens.');
  if (!['personal', 'release'].includes(from)) throw new Error('A workshop starts from personal or release.');
  if (sync) await history.sync();
  const dir = path.join(workshopsDir(home), id);
  if (fs.existsSync(dir)) throw new Error(`A workshop named ${id} already exists.`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const clone = await runGit(history.git, ['clone', '--quiet', '--no-hardlinks', '--branch', from, history.dir, dir], { cwd: path.dirname(dir), timeoutMs: 300000 });
  if (clone.code !== 0) throw new Error(`The workshop copy could not be made: ${clone.out.trim()}`);
  const w = (args, options) => runGit(history.git, args, { cwd: dir, ...options });
  for (const [key, value] of Object.entries(SETTINGS)) await w(['config', key, value]);
  await w(['remote', 'remove', 'origin']);       // the workshop names no other place either
  const branch = await w(['checkout', '--quiet', '-b', `workshop/${id}`]);
  if (branch.code !== 0) throw new Error(`The workshop branch could not be made: ${branch.out.trim()}`);
  return { id, dir, base: await history.head(from) };
}

/** Records everything changed in the workshop as one step, with a plain description. */
export async function saveWorkshop({ git, dir, message }) {
  const w = (args) => runGit(git, args, { cwd: dir });
  // Only Falcon's own folders: a coding tool's commands can leave other files behind (seen: a PowerShell
  // cache under Microsoft/Windows), and those are not part of the change.
  await w(['add', '--all', '--', ...TRACKED.filter((name) => fs.existsSync(path.join(dir, name)))]);
  const status = await w(['status', '--porcelain']);
  if (!status.out.trim()) return null;
  const done = await w([...IDENTITY, 'commit', '--quiet', '-m', String(message || 'A change made in the workshop').slice(0, 300)]);
  if (done.code !== 0) throw new Error(`The change could not be recorded: ${done.out.trim()}`);
  return (await w(['rev-parse', 'HEAD'])).out.trim();
}

// The copy of the code before a change (createBaseCopy) is made in a temporary folder with this name.
const BASE_COPY_PREFIX = 'falcon-base-';
// A small test reporter, given to `node --test` as a data: URL: one line per finished test, read below.
const MARK = '@@falcon-test@@';
const REPORTER = `data:text/javascript,${encodeURIComponent(`export default async function* (source) {
  for await (const e of source) {
    if (e.type !== 'test:pass' && e.type !== 'test:fail') continue;
    const d = e.data || {};
    yield ${JSON.stringify(MARK)} + JSON.stringify({ failed: e.type === 'test:fail', name: d.name, nesting: d.nesting, file: d.file,
      suite: d.details?.type === 'suite', skip: d.skip !== undefined && d.skip !== false, todo: d.todo !== undefined && d.todo !== false,
      ms: d.details?.duration_ms }) + String.fromCharCode(10);
  }
}`)}`;

/** Where the test times of the workshops are kept: beside the workshops, never in Falcon's own folder. */
function defaultTimesFile(dir) {
  const parent = path.dirname(path.resolve(dir));
  return path.basename(parent) === 'workshops' ? path.join(parent, 'test-times.json') : null;
}
function readTimes(file) {
  if (!file) return {};
  try { const t = JSON.parse(fs.readFileSync(file, 'utf8')); return t && typeof t === 'object' ? t : {}; } catch { return {}; }
}

/** The test files a workshop's change touches: changed test files, and those that name a changed file. */
async function touchedTests({ dir, git, files }) {
  try {
    if (!git || !fs.existsSync(path.join(dir, '.git'))) return [];
    const run = (args) => runGit(git, args, { cwd: dir, timeoutMs: 15000 });
    let base = null;
    for (const ref of ['personal', 'release']) {
      const r = await run(['merge-base', 'HEAD', ref]);
      if (r.code === 0 && r.out.trim()) { base = r.out.trim(); break; }
    }
    const changed = new Set();
    if (base) for (const f of (await run(['diff', '--name-only', base])).out.split('\n')) if (f.trim()) changed.add(f.trim().replace(/\\/g, '/'));
    for (const line of (await run(['status', '--porcelain', '--untracked-files=all'])).out.split('\n')) {
      const f = line.slice(3).trim().replace(/^"|"$/g, '').split(' -> ').pop();
      if (f) changed.add(f.replace(/\\/g, '/'));
    }
    if (!changed.size) return [];
    const names = [...changed].map((f) => path.posix.basename(f)).filter(Boolean);
    return files.filter((file) => {
      const rel = path.relative(dir, file).replace(/\\/g, '/');
      if (changed.has(rel)) return true;
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
      return names.some((name) => name !== path.basename(file) && text.includes(name));
    });
  } catch { return []; }
}

function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } } }
}

/**
 * Runs Falcon's automatic tests in the workshop: all of them, or only `files` (paths inside `dir`).
 * The test files the change touches run first, then the rest, slowest first by the times recorded in
 * earlier runs (kept beside the workshops, not in Falcon's folder). The run stops at the first failure,
 * except on the copy of the code before a change, whose full counts the test check compares against.
 * test/no-network.mjs, when the copy has it, keeps every test away from the internet.
 * Resolves with { ok, tests, pass, fail, skipped, todo, failing }. A count that could not be read is -1.
 */
export async function testWorkshop({ dir, node = process.execPath, timeoutMs = 15 * 60000, files: only, git, timesFile = defaultTimesFile(dir), bail = !path.basename(path.resolve(dir)).startsWith(BASE_COPY_PREFIX) }) {
  let files = [];
  if (only) files = only.map((f) => path.resolve(dir, f)).filter((f) => fs.existsSync(f));
  else { try { files = fs.readdirSync(path.join(dir, 'test')).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join(dir, 'test', f)); } catch { /* no tests */ } }
  if (!files.length) return { ok: false, tests: 0, pass: 0, fail: 0, skipped: 0, todo: 0, failing: [], error: only ? 'None of these test files is there.' : 'This copy of Falcon has no tests.' };

  // The order: touched first, then slowest first (a file without a recorded time counts as slow: it is new).
  const rel = (file) => path.relative(dir, file).replace(/\\/g, '/');
  const times = readTimes(timesFile);
  const timeOf = (file) => (typeof times[rel(file)] === 'number' ? times[rel(file)] : Infinity);
  if (files.length > 1) {
    let gitPath = git;
    if (gitPath === undefined && fs.existsSync(path.join(dir, '.git'))) { try { gitPath = findGit(); } catch { gitPath = null; } }
    const first = new Set(await touchedTests({ dir, git: gitPath, files }));
    files = [...files].sort((a, b) => (first.has(b) - first.has(a)) || (timeOf(b) - timeOf(a)) || a.localeCompare(b));
  }

  // A test run started from inside another one would report to it instead of printing its results.
  const env = { ...process.env, NODE_NO_WARNINGS: '1' };
  delete env.NODE_TEST_CONTEXT;
  const guard = path.join(dir, 'test', 'no-network.mjs');
  const args = ['--test', ...(fs.existsSync(guard) ? ['--import', pathToFileURL(guard).href] : []), `--test-reporter=${REPORTER}`, ...files];
  const counts = { tests: 0, pass: 0, fail: 0, skipped: 0, todo: 0 };
  const failing = [];
  const spent = {};
  let stopped = false;
  let heard = false;
  const exited = await new Promise((resolve) => {
    const child = spawn(node, args, { cwd: dir, windowsHide: true, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    let errors = '';
    const timer = setTimeout(() => { stopped = true; killTree(child); }, timeoutMs);
    const take = (line) => {
      const at = line.indexOf(MARK);
      if (at < 0) return;
      let e;
      try { e = JSON.parse(line.slice(at + MARK.length)); } catch { return; }
      heard = true;
      if (e.nesting === 0 && e.file && typeof e.ms === 'number') spent[rel(e.file)] = (spent[rel(e.file)] || 0) + e.ms;
      if (e.suite) { if (e.failed && !e.todo && !failing.includes(e.name)) failing.push(e.name); return; }
      counts.tests++;
      if (e.skip) counts.skipped++;
      else if (e.todo) counts.todo++;
      else if (!e.failed) counts.pass++;
      else {
        counts.fail++;
        if (!failing.includes(e.name)) failing.push(e.name);
        if (bail && !stopped) { stopped = true; killTree(child); }
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { const lines = (tail + chunk).split('\n'); tail = lines.pop(); lines.forEach(take); });
    child.stderr.on('data', (chunk) => { if (errors.length < 20000) errors += chunk; });
    child.on('error', () => { clearTimeout(timer); resolve('with an error'); });
    child.on('close', (code) => { clearTimeout(timer); if (tail) take(tail); resolve(code === 0 && !stopped ? 'cleanly' : 'with an error'); });
  });

  // The times of a complete run are kept for the next one.
  if (timesFile && !stopped && Object.keys(spent).length) {
    try {
      const now = readTimes(timesFile);
      for (const [file, ms] of Object.entries(spent)) now[file] = Math.round(ms);
      fs.mkdirSync(path.dirname(timesFile), { recursive: true });
      fs.writeFileSync(timesFile, JSON.stringify(now, null, 1));
    } catch { /* the order is only a speed-up */ }
  }
  const result = heard ? { ...counts, failing } : { tests: -1, pass: -1, fail: -1, skipped: -1, todo: -1, failing };
  return { ...result, ok: exited === 'cleanly' && result.fail === 0 && result.pass > 0 };
}

/** The counts and the failing tests from the summary that `node --test` prints at its end. */
export function readTestSummary(out) {
  const text = String(out || '');
  const n = (key) => Number((text.match(new RegExp(`^ℹ ${key} (\\d+)`, 'm')) || [])[1] ?? -1);
  const failing = [...new Set([...text.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]))];
  return { tests: n('tests'), pass: n('pass'), fail: n('fail'), skipped: n('skipped'), todo: n('todo'), failing };
}

/**
 * A second, separate copy of the workshop's starting point (`base`), in a temporary folder, for checks that
 * need the code as it was before the change. The workshop copy itself is never disturbed.
 */
export async function createBaseCopy({ git, dir, base }) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), BASE_COPY_PREFIX));
  fs.rmSync(copy, { recursive: true, force: true });
  const r = await runGit(git, ['worktree', 'add', '--quiet', '--detach', copy, base], { cwd: dir, timeoutMs: 300000 });
  if (r.code !== 0) { fs.rmSync(copy, { recursive: true, force: true }); throw new Error(`The copy of the code before the change could not be made: ${r.out.trim()}`); }
  return copy;
}

/** Removes the copy made by createBaseCopy. */
export async function removeBaseCopy({ git, dir, copy }) {
  if (!copy) return;
  if (dir && fs.existsSync(dir)) await runGit(git, ['worktree', 'remove', '--force', copy], { cwd: dir });
  fs.rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  if (dir && fs.existsSync(dir)) await runGit(git, ['worktree', 'prune'], { cwd: dir });
}

/** Starts the workshop copy's window server on its own, checks that it answers, and stops it. */
export function checkWorkshopStarts({ dir, node = process.execPath, timeoutMs = 60000 }) {
  const server = path.join(dir, 'src', 'app', 'server.js');
  const probe = `
    const { pathToFileURL } = await import('node:url');
    const { startServer } = await import(pathToFileURL(process.argv[1]).href);
    const s = await startServer({ port: 0, engine: { startCheck: true } });
    const page = await (await fetch('http://127.0.0.1:' + s.port + '/')).text();
    const about = await (await fetch('http://127.0.0.1:' + s.port + '/api/about', { headers: { 'X-Falcon-Token': s.token } })).json();
    console.log(JSON.stringify({ page: page.includes('F A L C O N'), version: about.version }));
    await s.close();
    process.exit(0);`;
  return new Promise((resolve) => {
    execFile(node, ['--input-type=module', '-e', probe, server], { cwd: dir, windowsHide: true, timeout: timeoutMs, env: { ...process.env, NODE_NO_WARNINGS: '1' } }, (err, stdout, stderr) => {
      let seen = null;
      try { seen = JSON.parse(String(stdout).trim().split('\n').pop()); } catch { /* did not answer */ }
      resolve(seen?.page ? { ok: true, version: seen.version } : { ok: false, error: `${stderr || err?.message || 'it did not answer'}`.trim().split('\n').slice(0, 4).join(' ') });
    });
  });
}

/**
 * Switches the Falcon in use to a tested workshop change, and starts a watchdog that does not depend
 * on the new code. The watchdog starts the new Falcon and waits for him to answer; if he does not within
 * `waitMs`, it puts the last working version back and starts that. The caller then closes itself.
 *
 * @returns {Promise<{ok: boolean, job?: string, lastGood?: string, commit?: string, error?: string}>}
 */
export async function switchToWorkshop({ history, id, home = os.homedir(), node = process.execPath, start, windowFile = path.join(home, '.falcon', 'window.json'), waitMs = 60000, oldPid = 0, startEnv = {}, force = false }) {
  if (!WORKSHOP_ID.test(id)) return { ok: false, error: 'Unknown workshop.' };
  const dir = path.join(workshopsDir(home), id);
  const branch = `workshop/${id}`;
  // Bring the workshop's recorded change into the local history.
  const fetched = await history.run(['fetch', '--quiet', dir, `+${branch}:refs/heads/${branch}`]);
  if (fetched.code !== 0) return { ok: false, error: `The workshop change could not be brought over: ${fetched.out.trim()}` };
  await history.sync();
  const lastGood = await history.head('personal');
  const commit = await history.head(branch);
  if (commit === lastGood) return { ok: false, error: 'The workshop has no change to switch to.' };
  // Only a change made on top of the Falcon in use is switched in, never one that would undo other changes.
  // (orce: the owner's changes rebuilt on a new version, which is on top of the release instead; see personal.js.)
  const onTop = force ? { code: 0 } : await history.run(['merge-base', '--is-ancestor', lastGood, commit]);
  if (onTop.code !== 0) return { ok: false, error: 'The workshop was made from an older Falcon. Make the change again in a new workshop.' };

  // The watchdog runs from its own copy, made before any file changes.
  const falconHome = path.join(home, '.falcon');
  fs.mkdirSync(falconHome, { recursive: true });
  const watchdog = path.join(falconHome, 'watchdog.mjs');
  fs.copyFileSync(path.join(here, 'watchdog.mjs'), watchdog);
  const job = path.join(falconHome, 'switch.json');
  const resultFile = path.join(falconHome, 'switch-result.json');
  fs.rmSync(resultFile, { force: true });
  fs.writeFileSync(job, JSON.stringify({
    git: history.git, gitDir: history.dir, appRoot: history.appRoot, lastGood, commit, node,
    start: start || [path.join(history.appRoot, 'src', 'app', 'launch.js')], startEnv, windowFile, waitMs, oldPid, resultFile, since: Date.now(),
  }, null, 2));

  await history.run(['update-ref', 'refs/falcon/last-good', lastGood]);
  await history.run(['update-ref', 'refs/heads/personal', commit, lastGood]);
  const put = await history.run(['reset', '--quiet', '--hard', 'personal']);
  if (put.code !== 0) {
    await history.run(['update-ref', 'refs/heads/personal', lastGood]);
    await history.run(['reset', '--quiet', '--hard', 'personal']);
    return { ok: false, error: `The new files could not be put in place, so nothing was changed: ${put.out.trim()}` };
  }
  const child = spawn(node, [watchdog, job], { detached: true, stdio: 'ignore', windowsHide: true, cwd: falconHome });
  child.unref();
  return { ok: true, job, resultFile, lastGood, commit };
}

/** Removes a workshop copy. Its recorded change stays in the local history if it was brought over. */
export function removeWorkshop({ id, home = os.homedir() }) {
  if (!WORKSHOP_ID.test(id)) return false;
  // An engine copy links to the real engine's libraries: take the link away on its own first.
  if (!removeEngineCopy(path.join(workshopsDir(home), id))) return false;
  fs.rmSync(path.join(workshopsDir(home), id), { recursive: true, force: true, maxRetries: 5 });
  return true;
}
