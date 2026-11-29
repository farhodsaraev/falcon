// Starts Falcon's window: a small local server plus a browser in "app mode"
// (no address bar, its own profile). Uses a browser the computer already trusts:
// Microsoft Edge on Windows; Chrome, Edge or Brave on a Mac, or the default browser if none is found.
import './systemca.js';   // first: trust the certificates Windows trusts (antivirus, company proxies)
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FALCON_PORT, falconAnswers, portChoices, readWindowInfo, startServer, takeStartLock } from './server.js';
import { engineReady } from './engine.js';

function findAppBrowser() {
  if (process.platform === 'win32') {
    return [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
      .filter(Boolean)
      .map((base) => path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
      .find((file) => fs.existsSync(file));
  }
  if (process.platform === 'darwin') {
    const apps = [
      'Google Chrome.app/Contents/MacOS/Google Chrome',
      'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      'Brave Browser.app/Contents/MacOS/Brave Browser',
      'Chromium.app/Contents/MacOS/Chromium',
    ];
    return ['/Applications', path.join(os.homedir(), 'Applications')]
      .flatMap((dir) => apps.map((app) => path.join(dir, app)))
      .find((file) => fs.existsSync(file));
  }
  return undefined;
}

// ---- One Falcon at a time, and a window that always opens somewhere (Nod plan 4.3) ----
const FALCON_DIR = path.join(os.homedir(), '.falcon');
const WINDOW_FILE = path.join(FALCON_DIR, 'window.json');
const appArgs = (address) => [`--app=${address}`, `--user-data-dir=${path.join(FALCON_DIR, 'window')}`, '--window-size=520,760', '--no-first-run', '--no-default-browser-check'];
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Brings Falcon's open window forward, with the same calls as the icon by the clock (tray.ps1). False when none is open.
function focusWindow() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  const script = [
    '$ids = @(Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*\\.falcon\\window*" } | ForEach-Object { $_.ProcessId })',
    'if (-not $ids) { exit 1 }',
    '$p = Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1',
    'if (-not $p) { exit 1 }',
    'try {',
    '  Add-Type -Namespace FalconLaunch -Name Win -MemberDefinition \'[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr hWnd, int nCmdShow);\'',
    '  [FalconLaunch.Win]::ShowWindowAsync($p.MainWindowHandle, 9) | Out-Null',
    '  [FalconLaunch.Win]::SetForegroundWindow($p.MainWindowHandle) | Out-Null',
    '} catch { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null }',
    'exit 0',
  ].join('\n');
  return new Promise((resolve) => execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, timeout: 15000 }, (err) => resolve(!err)));
}

// Nothing works: a message box with where the log is, so the owner has something to send.
function showProblem() {
  const logs = path.join(FALCON_DIR, 'logs').replace(/'/g, "''");
  const text = `Falcon could not open his window. Please send the files in ${logs} to the person who set Falcon up.`;
  console.log(text);
  if (process.platform !== 'win32') return;
  try {
    spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('${text}', 'Falcon') | Out-Null`],
      { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* the console line above is all there is */ }
}

// No Edge, or Edge showed no window: the default browser, with the window key after # (never sent to a server).
function openElsewhere(address, stillMissing = () => false) {
  if (process.platform === 'darwin') { spawn('open', [address], { stdio: 'ignore' }); return; }
  if (process.platform !== 'win32') { console.log('Open this address in a browser:\n' + address); return; }
  let child;
  try { child = spawn('explorer.exe', [address], { stdio: 'ignore', detached: true }); } catch { showProblem(); return; }
  child.on('error', () => showProblem());
  child.unref();
  // A minute later still no window: say where the log is.
  setTimeout(() => { if (stillMissing()) showProblem(); }, 60000).unref();
}

// A second double-click on the icon: bring the running Falcon forward (or open a window to him, for example
// after his window was closed during setup) and stop here. Only Falcon's own answer counts, because an old
// window.json can name a port another program uses now.
async function bringForward(info) {
  if (process.env.FALCON_NO_WINDOW === '1') return;
  if (await focusWindow()) return;
  const address = `http://127.0.0.1:${info.port}/#token=${info.token}`;
  const edge = findAppBrowser();
  if (edge) spawn(edge, appArgs(address), { stdio: 'ignore', detached: true }).unref();
  else openElsewhere(address);
}
const savedWindow = readWindowInfo(WINDOW_FILE);
if (await falconAnswers(savedWindow?.port)) {
  await bringForward(savedWindow);
  console.log('Falcon is already running.');
  process.exit(0);
}
// The first seconds of a start, before Falcon answers: a lock file made only when absent covers them.
const releaseLock = takeStartLock(path.join(FALCON_DIR, 'start.lock'));
if (!releaseLock) {
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const info = readWindowInfo(WINDOW_FILE);
    if (await falconAnswers(info?.port, { timeoutMs: 1000 })) { await bringForward(info); break; }
  }
  process.exit(0);
}
process.on('exit', () => releaseLock());

let window = null;
// Falcon stops when his window has been closed for a while, or when the user presses Quit in Settings.
const onIdle = async (reason) => {
  try { server?.journal?.record('stop', { reason: typeof reason === 'string' ? reason.slice(0, 20) : 'idle' }); await server?.journal?.flush(); } catch { /* stopping anyway */ }
  try { window?.kill(); } catch { /* already gone */ }
  await server.close();
  process.exit(0);
};
// The same local address every time, so the window keeps what the browser remembers for it between
// starts (the microphone permission, small choices). If that address is taken, a free one is chosen once
// and kept as preferredPort in window.json, so the next starts use it again and the window keeps its choices.
let server;
for (const port of portChoices(savedWindow)) {
  try { server = await startServer({ port, onIdle }); break; } catch (err) { if (port === 0) throw err; }
}
const preferredPort = server.port !== FALCON_PORT ? server.port : undefined;
const url = `http://127.0.0.1:${server.port}/#token=${server.token}`;
// Where the keyboard shortcut (Ctrl+Alt+Space, held by the icon by the clock) finds this window to ask it
// to listen. Readable by this user only; replaced at every start. Once the window is open it also holds the
// browser's process id and when it was opened, so the apps skill never types or clicks into Falcon's own
// window (it checks the window in front against this process, not against the name msedge).
function saveWindowInfo(more = {}) {
  const extra = { ...(preferredPort ? { preferredPort } : {}), ...more };
  try {
    const where = path.join(os.homedir(), '.falcon', 'window.json');
    fs.mkdirSync(path.dirname(where), { recursive: true });
    fs.writeFileSync(where, JSON.stringify({ port: server.port, token: server.token, ...extra }), { mode: 0o600 });
  } catch { /* the shortcut still brings the window forward */ }
}
saveWindowInfo();
releaseLock();   // he answers from now on: a second start finds him through window.json
startFacts();

// Windows: Falcon's icon among the hidden icons, by the clock. It stays when the window is closed, so he
// can be opened again from there. The icon allows only one copy of itself, so starting it again is harmless.
const tray = path.join(path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url)))), 'installer', 'tray.ps1');
// FALCON_NO_WINDOW=1: the server alone, for automatic checks (the switch to a new version is tested this way).
const noWindow = process.env.FALCON_NO_WINDOW === '1';
if (!noWindow && process.platform === 'win32' && fs.existsSync(tray)) {
  try {
    spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', tray, '-Node', process.execPath, '-Launch', fileURLToPath(import.meta.url)],
      { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* Falcon works without the icon */ }
}
const browser = noWindow ? null : findAppBrowser();

if (browser) {
  const started = Date.now();
  window = spawn(browser, [
    `--app=${url}`,
    `--user-data-dir=${path.join(os.homedir(), '.falcon', 'window')}`,
    '--window-size=520,760',
    '--no-first-run',
    '--no-default-browser-check',
  ], { stdio: 'ignore' });
  if (window.pid) saveWindowInfo({ pid: window.pid, openedAt: started });
  console.log('Falcon is running. Close his window to stop.');
  // Edge would not start, or started but no window reached Falcon within 30 s: the default browser instead.
  let elsewhere = false;
  const instead = () => { if (elsewhere || server.windowSeen()) return; elsewhere = true; server.journal?.record('window', { mode: 'fallback', ms: Date.now() - started }); openElsewhere(url, () => !server.windowSeen()); };
  window.on('error', instead);
  setTimeout(instead, 30000).unref();
  window.on('exit', async () => {
    // If the browser handed the window to another process, keep serving: Falcon stops by himself once
    // his window has been gone for half a minute (see onIdle above).
    if (Date.now() - started < 5000) return;
    // Setup (or other work) under way: keep serving; he stops by himself once idle (watchForGoodbye), and
    // opening Falcon again shows the setup where it is.
    if (server.busy()) return;
    await server.close();
    process.exit(0);
  });
} else if (noWindow) {
  console.log('Falcon is serving without a window: ' + url);
} else if (process.platform === 'darwin') {
  // No app-mode browser on this Mac: open Falcon as a page in the default browser (Safari).
  spawn('open', [url], { stdio: 'ignore' });
  console.log('Falcon is running in your browser. Press Ctrl+C here to stop.');
} else if (process.platform === 'win32') {
  // No Edge on this PC: the default browser.
  openElsewhere(url, () => !server.windowSeen());
  console.log('Falcon is running in your browser.');
} else {
  console.log('Open this address in a browser:\n' + url);
}
server.journal?.record('window', { mode: browser ? 'app' : noWindow ? 'none' : 'default_browser' });

// Start-up facts for the problem journal (Nod plan 4.5, after recordStart in Nod's desktop/main/main.mjs):
// versions, the port, and how long the engine took to answer. Facts only.
function startFacts() {
  const journal = server.journal;
  if (!journal) return;
  const began = Date.now();
  let app = {};
  try { app = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json'), 'utf8')); } catch { /* unknown */ }
  journal.record('start', {
    falcon: String(app.version || ''), engineTestedWith: String(app.falconEngine || ''), node: process.versions.node,
    os: `${os.type()} ${os.release()}`, port: server.port, preferredPort: server.port !== FALCON_PORT, uptimeSeconds: Math.round(os.uptime()),
  });
  // The engine may take minutes on a busy PC: note when it first answers, or that it did not within 10 minutes.
  const check = setInterval(async () => {
    const ms = Date.now() - began;
    if (await engineReady().catch(() => false)) { clearInterval(check); journal.record('engine_ready', { ms }); }
    else if (ms > 600000) { clearInterval(check); journal.record('engine_not_ready', { ms }); }
  }, 3000);
  check.unref();
}
