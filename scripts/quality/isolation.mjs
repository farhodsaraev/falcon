// A separate, throwaway engine for the quality check (Nod plan 5.1), so paid runs never touch the owner's memory,
// Telegram, scheduled jobs or approvals. Idea only from Nod evals/src/environment.ts and evals/src/stack.ts.
//
// How (checked against the engine's own docs, 2026.11.5):
// - The engine has no global --state-dir flag (only `agent exec --state-dir`, for one-off runs). Its documented way
//   to run a second gateway on one computer is a named profile on every command, `--profile <name>`, with its own
//   port (docs/gateway/multiple-gateways.md, docs/cli/index.md). A profile keeps its state in ~/.openclaw-<name>.
// - So every quality command gets `--profile falcon-quality-<label>`, and ~/.openclaw-falcon-quality-<label> is a
//   link (a junction on Windows) to Falcon's folder ~/.falcon/quality/<label>: the engine finds its standard path,
//   the files are in Falcon's folder, as with the main engine (src/app/enginehome.js). OPENCLAW_STATE_DIR is never
//   set; the engine sets it inside its own process from the profile.
// - The gateway runs in the foreground (`gateway run --port <port> --bind loopback`), as a child of the check, so
//   no start-up item is ever installed; service commands (gateway install/start/stop/restart/uninstall) are refused
//   for the quality engine, and the start-up name setting is removed from its surroundings.
// - Ports: at least 120 apart from the main engine's (the browser and its debugging ports use base+2..base+110).
// - Its settings are written fresh: local gateway, its own token, the owner's AI model and keys copied (read only)
//   from the main engine, the engine's own browser (never the owner's Chrome), loopback allowed for the browser and
//   the page reader only here (for the practice sites), no channels, no Telegram, no jobs.
// - The Falcon pack is installed into its own workspace with install-falcon.mjs pointed at these files.
// - cleanup() stops the gateway, removes the link and deletes the whole folder.
//
// The sample files cannot live in this folder: Falcon's keep-out rule (keepout.mjs) refuses every file under
// ~/.falcon. They stay in the throwaway 'Falcon Test' folder that the check removes afterwards.
//
// If the second gateway does not start, quality-check.mjs falls back to the documented interim way: it refuses
// while Falcon is busy or an approval waits, and denies only the check's own approvals.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const PROFILE_PREFIX = 'falcon-quality-';
// Settings in the surroundings that would point an engine command at another folder or start-up item.
const ENGINE_KEYS = ['OPENCLAW_STATE_DIR', 'OPENCLAW_CONFIG_PATH', 'OPENCLAW_PROFILE', 'OPENCLAW_HOME', 'OPENCLAW_WINDOWS_TASK_NAME',
  'OPENCLAW_GATEWAY_PORT', 'OPENCLAW_GATEWAY_TOKEN', 'OPENCLAW_LAUNCHD_LABEL', 'OPENCLAW_SYSTEMD_UNIT', 'OPENCLAW_ALLOW_MULTI_GATEWAY'];
// Keys copied from the main engine's .env: the AI and search services only (never Telegram or others).
const COPIED_KEYS = /^(OPENROUTER|OPENAI|ANTHROPIC|GEMINI|GOOGLE|DEEPSEEK|MISTRAL|GROQ|XAI|BRAVE|TAVILY|EXA|PERPLEXITY|FIRECRAWL)_[A-Z0-9_]*=/;
export const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost'];

export const validLabel = (label) => /^[a-z0-9][a-z0-9-]{0,40}$/.test(String(label || ''));
export const profileOf = (label) => `${PROFILE_PREFIX}${label}`;
export const qualityRoot = (home = os.homedir()) => path.join(home, '.falcon', 'quality');
export const qualityDir = (label, home = os.homedir()) => path.join(qualityRoot(home), label);
/** Where the engine looks for a profile's files (resolveProfileStateDir in the engine: ~/.openclaw-<profile>). */
export const profileDir = (label, home = os.homedir()) => path.join(home, `.openclaw-${profileOf(label)}`);

/** A fresh label for one run: 'r' and the time in base 36. */
export const newLabel = (now = Date.now()) => `r${Number(now).toString(36)}`;

/** The quality engine's arguments: its profile first, on every command. */
export function engineArgs(label, args) {
  if (!validLabel(label)) throw new Error(`Not a quality label: ${label}`);
  return ['--profile', profileOf(label), ...args];
}

/** True for engine commands that manage a start-up item, which the quality engine must never run. */
export function serviceCommand(args = []) {
  const i = args.indexOf('gateway');
  const j = args.indexOf('daemon');
  const at = i >= 0 ? i : j;
  return at >= 0 && /^(install|uninstall|start|stop|restart)$/.test(String(args[at + 1] || ''));
}

/** The surroundings for a quality engine command: the user's, without any setting that names a folder or start-up item. */
export function qualityEnv(base = process.env) {
  const env = { ...base };
  for (const key of ENGINE_KEYS) delete env[key];
  return env;
}

/** True when `target` is a folder inside ~/.falcon/quality (never the root itself). */
export function insideQualityRoot(target, home = os.homedir()) {
  const rel = path.relative(qualityRoot(home), path.resolve(target));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * A base port for the quality gateway: free (and its browser port base+2 free), at least 120 from the main
 * engine's. Tries ports 20000, 20120, ... in a shuffled order.
 */
export async function pickPort({ mainPort = 18789, isFree = portFree, random = Math.random, tries = 40 } = {}) {
  const slots = Array.from({ length: 80 }, (_, i) => 20000 + i * 120).filter((p) => Math.abs(p - mainPort) >= 240);
  for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [slots[i], slots[j]] = [slots[j], slots[i]]; }
  for (const port of slots.slice(0, tries)) {
    if (await isFree(port) && await isFree(port + 2)) return port;
  }
  throw new Error('No free port was found for the quality engine.');
}

/** True when nothing listens on a port of 127.0.0.1. */
export function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/**
 * The quality engine's settings, written fresh. From the main engine's settings (`main`, read only) it takes the
 * AI model choice, the model providers and the sign-in profiles; nothing else (no channels, jobs or plugins).
 */
/** The main engine's switches for built-in parts: every plugin entry except ones loaded from Falcon's own folders. */
export function builtInPlugins(main = {}) {
  const entries = main?.plugins?.entries;
  if (!entries || typeof entries !== 'object') return null;
  const own = new Set(['falcon-words']);
  for (const dir of main?.plugins?.load?.paths || []) {
    try { own.add(String(JSON.parse(fs.readFileSync(path.join(String(dir), 'openclaw.plugin.json'), 'utf8')).id || '')); } catch { /* not readable */ }
  }
  const kept = Object.fromEntries(Object.entries(entries).filter(([id, v]) => !own.has(id) && v && typeof v === 'object'));
  return Object.keys(kept).length ? kept : null;
}

export function qualityConfig({ main = {}, port, token, workspace }) {
  const defaults = main?.agents?.defaults || {};
  const agentsList = Array.isArray(main?.agents?.list)
    ? main.agents.list.filter((a) => a && typeof a.id === 'string').map(({ agentDir, workspace: _w, ...rest }) => ({ ...rest, workspace }))
    : undefined;
  return {
    gateway: { mode: 'local', port, bind: 'loopback', auth: { mode: 'token', token }, http: { endpoints: { chatCompletions: { enabled: true } } } },
    agents: {
      defaults: {
        workspace,
        ...(defaults.model !== undefined ? { model: defaults.model } : {}),
        ...(defaults.models !== undefined ? { models: defaults.models } : {}),
        timeoutSeconds: 600,
      },
      ...(agentsList?.length ? { list: agentsList } : {}),
    },
    ...(main?.models ? { models: main.models } : {}),
    ...(main?.auth ? { auth: main.auth } : {}),
    // The engine's own switches for its built-in parts (the OpenAI connector, which knows the model list,
    // desktop control and the rest), copied; Falcon's own add-ons are left out, as the Falcon pack's install
    // here loads them from its own copies.
    ...(builtInPlugins(main) ? { plugins: { entries: builtInPlugins(main) } } : {}),
    // The engine's own empty browser, never the owner's signed-in Chrome; loopback allowed here only.
    browser: { defaultProfile: 'openclaw', ssrfPolicy: { allowedHostnames: LOOPBACK_HOSTS } },
    tools: { web: { fetch: { ssrfPolicy: { allowedHostnames: LOOPBACK_HOSTS } } } },
  };
}

/** Settings put back after the Falcon pack's install (which points the browser at the owner's Chrome). */
export const AFTER_INSTALL = [
  { path: 'browser.defaultProfile', value: 'openclaw' },
  { path: 'browser.ssrfPolicy.allowedHostnames', value: LOOPBACK_HOSTS },
  { path: 'tools.web.fetch.ssrfPolicy.allowedHostnames', value: LOOPBACK_HOSTS },
];

function defaultSpawn(args, { env }) {
  // Imported here so that loading this module starts nothing and reads nothing.
  return import('../../src/app/engine.js').then(({ findEngine }) => {
    const engine = findEngine();
    if (!engine) throw new Error('The engine is not installed.');
    if (engine.viaShell) throw new Error('The engine can only be started through a shell here, which the quality engine does not do.');
    return spawn(engine.command, [...engine.prefix, ...args], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  });
}
function defaultKill(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  if (process.platform === 'win32' && child.pid) {
    return new Promise((resolve) => execFile('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve()));
  }
  try { child.kill('SIGTERM'); } catch { /* gone */ }
  return Promise.resolve();
}
async function defaultProbe(port) {
  try { await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }); return true; } catch { return false; }
}
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The throwaway engine of one run. Nothing happens until start().
 * @param {object} o
 * @param {string} o.label              a fresh label (newLabel())
 * @param {string} [o.home]             the user's home folder
 * @param {string} [o.mainHome]         the main engine's folder, read for the model, providers and keys
 * @param {Function} [o.baseRunEngine]  engine.js runEngine (args, opts) => Promise<{ code, out }>
 * @param {Function} [o.spawnEngine]    (args, { env }) => child process (the foreground gateway)
 * @param {Function} [o.killEngine]     (child) => Promise
 * @param {Function} [o.probe]          (port) => Promise<boolean>  the gateway answers
 * @param {Function} [o.install]        (options) => Promise<{ ok }>  install-falcon.mjs installFalcon
 * @param {Function} [o.isFree]         (port) => Promise<boolean>
 */
export function createQualityEngine({
  label, home = os.homedir(), mainHome, baseRunEngine, spawnEngine = defaultSpawn, killEngine = defaultKill,
  probe = defaultProbe, install, isFree = portFree, log = () => {}, sleep = defaultSleep, readyTimeoutMs = 180000,
  random = Math.random, callMe = 'sir', apiKeys = {},
} = {}) {
  if (!validLabel(label)) throw new Error(`Not a quality label: ${label}`);
  const dir = qualityDir(label, home);
  const link = profileDir(label, home);
  const workspace = path.join(dir, 'workspace');
  const env = qualityEnv();
  let child = null;
  let gateway = null;
  let exited = null;

  /** Runs one command on the quality engine (never a service command). */
  async function runEngine(args, opts = {}) {
    if (serviceCommand(args)) return { code: -1, out: 'Refused: the quality engine never manages a start-up item.' };
    if (!baseRunEngine) return { code: -1, out: 'The engine is not available.' };
    return baseRunEngine(engineArgs(label, args), { ...opts, env: qualityEnv(opts.env || env) });
  }

  async function start() {
    if (fs.existsSync(dir)) throw new Error(`The quality folder ${dir} is already there (a run that did not clean up). Run the check with --cleanup first.`);
    let linkThere = false;
    try { fs.lstatSync(link); linkThere = true; } catch { /* free */ }
    if (linkThere) throw new Error(`${link} is already there. Run the check with --cleanup first.`);
    if (!insideQualityRoot(dir, home)) throw new Error('The quality folder is not inside ~/.falcon/quality.');

    fs.mkdirSync(workspace, { recursive: true });
    fs.symlinkSync(dir, link, process.platform === 'win32' ? 'junction' : 'dir');

    const main = mainHome ? readJson(path.join(mainHome, 'openclaw.json')) || {} : {};
    const mainPort = Number(main?.gateway?.port) || 18789;
    const port = await pickPort({ mainPort, isFree, random });
    const token = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(path.join(dir, 'openclaw.json'), JSON.stringify(qualityConfig({ main, port, token, workspace }), null, 2));
    // The owner's AI and search keys (read from the main engine, never written there), and his form of address.
    if (mainHome) {
      try {
        const lines = fs.readFileSync(path.join(mainHome, '.env'), 'utf8').split(/\r?\n/).filter((l) => COPIED_KEYS.test(l));
        if (lines.length) fs.writeFileSync(path.join(dir, '.env'), `${lines.join('\n')}\n`);
      } catch { /* no keys file */ }
      // Sign-in profiles the engine keeps per agent (agents/<id>/agent/auth-profiles.json).
      try {
        for (const agent of fs.readdirSync(path.join(mainHome, 'agents'))) {
          const from = path.join(mainHome, 'agents', agent, 'agent', 'auth-profiles.json');
          if (!fs.existsSync(from)) continue;
          fs.mkdirSync(path.join(dir, 'agents', agent, 'agent'), { recursive: true });
          fs.copyFileSync(from, path.join(dir, 'agents', agent, 'agent', 'auth-profiles.json'));
        }
      } catch { /* none */ }
    }
    fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ callMe }));
    // Keys the main engine keeps in its own database (not in .env) are handed over here: on standard
    // input, into this engine's own store only, before its gateway starts. Never on a command line or in a log.
    for (const [provider, key] of Object.entries(apiKeys || {})) {
      if (!/^(openai|openrouter|anthropic)$/.test(provider) || typeof key !== 'string' || key.length < 20) continue;
      const saved = await runEngine(['models', 'auth', 'paste-api-key', '--provider', provider], { input: `${key}
`, timeoutMs: 120000 });
      if (saved.code !== 0) throw new Error(`the ${provider} key could not be given to the quality engine`);
    }

    // The gateway, in the foreground, as this run's child.
    const args = engineArgs(label, ['gateway', 'run', '--port', String(port), '--bind', 'loopback']);
    child = await spawnEngine(args, { env });
    exited = null;
    const logFile = path.join(dir, 'gateway.log');
    const keep = (chunk) => { try { fs.appendFileSync(logFile, chunk); } catch { /* folder gone */ } };
    child.stdout?.on?.('data', keep);
    child.stderr?.on?.('data', keep);
    child.on?.('exit', (code) => { exited = code ?? -1; });
    child.on?.('error', () => { exited = -1; });
    const waited = { ms: 0 };
    while (!(await probe(port))) {
      if (exited === null && child.exitCode !== null && child.exitCode !== undefined) exited = child.exitCode;
      if (exited !== null) throw new Error(`The quality engine stopped while starting (code ${exited}); see ${logFile}.`);
      if (waited.ms >= readyTimeoutMs) throw new Error(`The quality engine did not answer within ${Math.round(readyTimeoutMs / 1000)} s.`);
      await sleep(1000);
      waited.ms += 1000;
    }
    gateway = { port, token };
    log(`The quality engine answers on port ${port} (${dir}).`);

    // The Falcon pack, into this engine's workspace and settings only.
    if (install) {
      const done = await install({
        workspace, profileFile: path.join(dir, 'profile.json'), envFile: path.join(dir, '.env'), configFile: path.join(dir, 'openclaw.json'),
        runEngine, log: (line) => log(`  [pack] ${line}`),
      });
      if (done && done.ok === false) log('  Some Falcon settings did not apply on the quality engine; the run goes on.');
    }
    const batch = path.join(dir, 'after-install.json');
    fs.writeFileSync(batch, JSON.stringify(AFTER_INSTALL));
    const set = await runEngine(['config', 'set', '--batch-file', batch], { timeoutMs: 120000 });
    if (set.code !== 0) {
      // The owner's Chrome must never be the quality engine's browser: without this setting the run does not go on.
      throw new Error(`The quality engine's browser could not be set to its own: ${String(set.out || '').trim().split('\n')[0]}`);
    }
    return gateway;
  }

  async function stop() {
    const c = child;
    child = null;
    if (c) await killEngine(c);
  }

  /** Stops the gateway, removes the link and deletes the whole quality folder. Never throws. */
  async function cleanup() {
    try { await stop(); } catch { /* already gone */ }
    removeLink(link);
    if (insideQualityRoot(dir, home)) {
      for (let i = 0; i < 5; i++) {
        try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await sleep(500); }   // files may stay locked a moment
      }
    }
    return !fs.existsSync(dir);
  }

  return {
    label, dir, workspace, link, profile: profileOf(label),
    gateway: () => gateway,
    readGateway: () => gateway,
    runEngine, start, stop, cleanup,
  };
}

/** Removes a link without following it into its target. */
function removeLink(link) {
  let stat;
  try { stat = fs.lstatSync(link); } catch { return; }
  if (!stat.isSymbolicLink()) return;   // a real folder of that name is never the check's: left alone
  try { fs.unlinkSync(link); } catch { try { fs.rmdirSync(link); } catch { /* left */ } }
}

/**
 * Removes what earlier runs left: every ~/.falcon/quality/<label> folder and every ~/.openclaw-falcon-quality-*
 * link. Returns how many folders went. Gateways still running from a crashed run are not stopped here.
 */
export function cleanupLeftovers({ home = os.homedir() } = {}) {
  let removed = 0;
  try {
    for (const name of fs.readdirSync(home)) {
      if (name.startsWith(`.openclaw-${PROFILE_PREFIX}`)) removeLink(path.join(home, name));
    }
  } catch { /* unreadable home */ }
  try {
    for (const name of fs.readdirSync(qualityRoot(home))) {
      if (!validLabel(name)) continue;
      const dir = qualityDir(name, home);
      if (!insideQualityRoot(dir, home)) continue;
      try { fs.rmSync(dir, { recursive: true, force: true }); removed += 1; } catch { /* locked */ }
    }
  } catch { /* no quality folder */ }
  return removed;
}
