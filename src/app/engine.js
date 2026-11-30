// Talks to the engine Falcon runs on: finds it, runs its commands, reads its local address.
// Works on Windows and macOS.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { engineEnv, engineHome } from './enginehome.js';

const WINDOWS = process.platform === 'win32';
// Where some installs put the engine's program (not its settings, which engineHome() finds).
const ENGINE_HOME = path.join(os.homedir(), '.openclaw');
const SAFE_ARG = /^[\w@:\\/.=,~+\- ]*$/;

/** Port and access token of the local engine, or null when it has never been set up. */
export function readGateway() {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(engineHome(), 'openclaw.json'), 'utf8'));
    return { port: config.gateway?.port || 18789, token: config.gateway?.auth?.token || '' };
  } catch {
    return null;
  }
}

// The window may have started before the engine was installed, so its PATH can be stale:
// besides PATH, look in the places a per-user install normally lands.
function candidateDirs() {
  const dirs = [];
  const home = os.homedir();
  if (WINDOWS) {
    try {
      const found = execFileSync('where.exe', ['openclaw.cmd'], { encoding: 'utf8', windowsHide: true });
      for (const line of found.split(/\r?\n/)) if (line.trim()) dirs.push(path.dirname(line.trim()));
    } catch { /* not on PATH */ }
    dirs.push(
      path.dirname(process.execPath),
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs'),
      path.join(home, '.local', 'bin'),
      path.join(process.env.APPDATA || '', 'npm'),
      path.join(ENGINE_HOME, 'bin'),
    );
  } else {
    dirs.push(
      ...(process.env.PATH || '').split(':').filter(Boolean),
      path.dirname(process.execPath),
      path.join(ENGINE_HOME, 'bin'),
      path.join(home, '.local', 'bin'),
      path.join(home, '.npm-global', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    );
  }
  return [...new Set(dirs)];
}

/** How to start the engine's command line, without a shell wherever possible. */
export function findEngine() {
  if (!WINDOWS) {
    for (const dir of candidateDirs()) {
      const file = path.join(dir, 'openclaw');
      if (fs.existsSync(file)) return { command: file, prefix: [], pathDirs: candidateDirs() };
    }
    return null;
  }
  for (const dir of candidateDirs()) {
    const entry = path.join(dir, 'node_modules', 'openclaw', 'dist', 'index.js');
    if (fs.existsSync(entry)) return { command: process.execPath, prefix: [entry] };
  }
  for (const dir of candidateDirs()) {
    if (fs.existsSync(path.join(dir, 'openclaw.cmd'))) {
      return { command: 'cmd.exe', prefix: ['/d', '/s', '/c', path.join(dir, 'openclaw.cmd')], viaShell: true };
    }
  }
  return null;
}

/** The engine's own folder (where its package.json is), or null. */
export function engineDir(engine = findEngine()) {
  if (!engine) return null;
  let start;
  if (engine.prefix?.length && /index\.js$/.test(engine.prefix[0])) start = engine.prefix[0];
  else if (engine.viaShell) start = path.join(path.dirname(engine.prefix.at(-1)), 'node_modules', 'openclaw', 'package.json');
  else { try { start = fs.realpathSync(engine.command); } catch { return null; } }
  for (let dir = path.dirname(start), i = 0; i < 6; i++, dir = path.dirname(dir)) {
    try { if (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'openclaw') return dir; } catch { /* keep looking */ }
  }
  // A launcher script in <prefix>/bin, with the engine in <prefix>/lib/node_modules (the Mac install).
  const beside = path.join(path.dirname(path.dirname(start)), 'lib', 'node_modules', 'openclaw');
  return fs.existsSync(path.join(beside, 'package.json')) ? beside : null;
}

// Every engine command runs with Falcon's folder and Falcon's names (see enginehome.js).
function childEnv(extraDirs = [], base = engineEnv()) {
  // NODE_USE_SYSTEM_CA: the engine trusts the certificates Windows trusts (antivirus HTTPS scanning, company
  // proxies). "gateway install --force" records this surrounding in the engine's start file (gateway.cmd).
  const env = { ...base, NODE_NO_WARNINGS: '1', NODE_USE_SYSTEM_CA: '1' };
  if (!WINDOWS) env.PATH = [...new Set([path.dirname(process.execPath), ...extraDirs, ...(env.PATH || '').split(':')])].join(':');
  return env;
}

function collect(child, timeoutMs, input, onLine) {
  return new Promise((resolve) => {
    let out = '';
    let tail = '';
    // Hands each finished line to onLine as it arrives, so the window can show what is happening.
    const take = (chunk) => {
      out += chunk;
      if (!onLine) return;
      const lines = (tail + chunk).split(/\r\n|\r|\n/);
      tail = lines.pop();
      for (const line of lines) { try { onLine(line); } catch { /* a display problem must not stop the work */ } }
    };
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, out: err.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out }); });
    child.stdin.end(input ?? '');
  });
}

/** Runs one engine command and resolves with its exit code and output. Never rejects. */
export function runEngine(args, { input, timeoutMs = 180000, onLine, env } = {}) {
  const engine = findEngine();
  if (!engine) return Promise.resolve({ code: -1, out: 'The engine is not installed.' });
  if (engine.viaShell && !args.every((a) => SAFE_ARG.test(a))) {
    return Promise.resolve({ code: -1, out: 'Refused to run a command with unusual characters.' });
  }
  const child = spawn(engine.command, [...engine.prefix, ...args], { windowsHide: true, env: childEnv(engine.pathDirs, env) });
  return collect(child, timeoutMs, input, onLine);
}

/**
 * Runs an engine command in a console window of its own, for the few that need a person at a keyboard (the
 * engine refuses "models auth login" without one), and waits until that window closes. Windows only.
 * `signal` (an AbortSignal) ends the whole tree: the console is a grandchild of cmd's "start /wait", so
 * only a tree kill (taskkill /T /F) closes it and what it started.
 * @returns {Promise<{ code: number, cancelled?: boolean }>}
 */
export function runEngineInWindow(args, { title = 'Falcon', timeoutMs = 15 * 60000, signal } = {}) {
  const engine = findEngine();
  if (!engine || !WINDOWS) return Promise.resolve({ code: -1 });
  if (!args.every((a) => SAFE_ARG.test(a) && !/\s/.test(a)) || !/^[\w .,:()-]{1,60}$/.test(title)) return Promise.resolve({ code: -1 });
  if (signal?.aborted) return Promise.resolve({ code: -1, cancelled: true });
  const quote = (a) => `"${a}"`;
  // "start /wait" opens a new console and returns when it closes; the title comes first, in quotes.
  const line = ['/d', '/c', 'start', quote(title), '/wait', quote(engine.command), ...engine.prefix.map(quote), ...args].join(' ');
  const child = spawn('cmd.exe', [line], { env: childEnv(engine.pathDirs), windowsVerbatimArguments: true, windowsHide: true });
  return new Promise((resolve) => {
    let ended = false;
    const end = (result) => { if (ended) return; ended = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel); resolve(result); };
    const cancel = () => { killTree(child); end({ code: -1, cancelled: true }); };
    const timer = setTimeout(() => { killTree(child); end({ code: -1 }); }, timeoutMs);
    signal?.addEventListener('abort', cancel, { once: true });
    child.on('error', () => end({ code: -1 }));
    child.on('close', (code) => end({ code: code ?? -1 }));
  });
}

/** Ends a process and every program it started (Windows: taskkill /T /F). Never throws. */
export function killTree(child) {
  if (!child?.pid) return;
  try {
    if (WINDOWS) spawn('taskkill.exe', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    else child.kill();
  } catch { /* already gone */ }
}

/** The engine version to install, as written in Falcon's package.json: only a plain version number. */
export const ENGINE_VERSION = /^\d{4}\.\d{1,2}\.\d{1,3}(?:-[\w.]{1,20})?$/;

/**
 * Downloads and runs the engine's official installer for this kind of computer. With `version`, it installs
 * that version, the one Falcon was tested with, not simply the newest: on 2026-11-20 a new engine version
 * broke first-time setup on every new PC within a day of its release.
 */
export function installEngine({ timeoutMs = 1200000, onLine, version = '' } = {}) {
  const pinned = ENGINE_VERSION.test(String(version)) ? String(version) : '';
  const child = WINDOWS
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `& ([scriptblock]::Create((Invoke-RestMethod https://openclaw.ai/install.ps1))) -NoOnboard${pinned ? ` -Tag ${pinned}` : ''}`], { windowsHide: true, env: childEnv() })
    : spawn('/bin/bash', ['-c', `curl -fsSL https://openclaw.ai/install.sh | bash -s -- --no-onboard${pinned ? ` --version ${pinned}` : ''}`], { env: childEnv() });
  return collect(child, timeoutMs, undefined, onLine);
}

/** True when the engine answers on its local chat address. */
export async function engineReady() {
  const gateway = readGateway();
  if (!gateway) return false;
  try {
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/models`, {
      headers: { Authorization: `Bearer ${gateway.token}` },
      signal: AbortSignal.timeout(4000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
