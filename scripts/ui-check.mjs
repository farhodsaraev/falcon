// Window smoke check (Nod plan 5.9): Falcon's window, in headless Edge, in a few made-up states, with a
// stand-in engine. Fails on any JavaScript error in the window, or when a state is slow or very large.
// It keeps a PNG of every state. It never starts the real Falcon or engine and never touches ~/.falcon.
//   node scripts/ui-check.mjs [--out <folder>] [--edge <path to msedge.exe>]
// Without Edge it says so and ends as "skipped" (exit 0).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The states to look at. `query` is added to the window's address; `chats` fills the past-chats panel first.
export const STATES = [
  { name: 'empty-chat', query: 'screen=main', width: 520 },
  { name: 'long-russian-answer', query: 'screen=main&preview=russian', width: 520 },
  { name: 'approval-cards', query: 'screen=main&preview=cards', width: 520 },
  { name: 'error-line', query: 'screen=main&preview=error', width: 520 },
  { name: 'fifty-past-chats', query: 'screen=main&preview=wide', width: 1120, chats: 50 },
  { name: 'show-more', query: 'screen=main&preview=worked', width: 1120, wide: true },
  { name: 'voice-listening', query: 'screen=main&preview=voice', width: 520 },
  { name: 'first-run-choices', query: 'screen=setup', width: 520 },
  { name: 'introduction', query: 'screen=intro', width: 520 },
];

// Generous on purpose: a slow CI computer must pass, a real slowdown or runaway page must not.
export const BUDGETS = { firstPaintMs: 1500, elements: 3000, interactiveMs: 8000 };

/** The DevToolsActivePort file Edge writes: the port on line 1, the browser's address on line 2. */
export function parseDevToolsActivePort(text) {
  const [portLine = '', pathLine = ''] = String(text || '').split(/\r?\n/).map((s) => s.trim());
  const port = Number(portLine);
  if (!/^\d+$/.test(portLine) || port < 1 || port > 65535 || !pathLine.startsWith('/devtools/browser/')) return null;
  return { port, path: pathLine };
}

/** The budget problems of one state's measures, in plain words (empty when within budget). */
export function budgetProblems(measures, budgets = BUDGETS) {
  const problems = [];
  if (typeof measures.firstPaintMs !== 'number') problems.push('no first paint was recorded');
  else if (measures.firstPaintMs >= budgets.firstPaintMs) problems.push(`first paint took ${Math.round(measures.firstPaintMs)} ms (budget ${budgets.firstPaintMs} ms)`);
  if (typeof measures.interactiveMs === 'number' && measures.interactiveMs >= budgets.interactiveMs) problems.push(`ready to use after ${Math.round(measures.interactiveMs)} ms (budget ${budgets.interactiveMs} ms)`);
  if (typeof measures.elements !== 'number') problems.push('the page element count could not be read');
  else if (measures.elements >= budgets.elements) problems.push(`${measures.elements} page elements (budget ${budgets.elements})`);
  return problems;
}

/** Where Edge usually is on Windows, first one found; null when absent. */
export function findEdge(env = process.env, exists = fs.existsSync) {
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA, 'C:\\Program Files (x86)', 'C:\\Program Files'].filter(Boolean);
  for (const root of roots) {
    const file = path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    if (exists(file)) return file;
  }
  return null;
}

/** `count` made-up past chats over the last few weeks, newest first. */
export function sampleChats(count, now = Date.now()) {
  return Array.from({ length: count }, (_, i) => ({
    id: `ui-check-${i}`,
    date: new Date(now - i * 9 * 3600000).toISOString(),
    title: i % 3 === 1 ? `Найди счёт за октябрь номер ${i}` : `Open the quarterly review, slide ${i}`,
    exchanges: [{ question: `Question ${i}`, answer: `Answer ${i}, sir.` }],
  }));
}

/** The command-line options: --out <folder>, --edge <path>. */
export function parseArgs(argv) {
  const options = { out: '', edge: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') options.out = argv[++i] || '';
    else if (argv[i] === '--edge') options.edge = argv[++i] || '';
  }
  return options;
}

// ---- A small DevTools (CDP) client over Node's own WebSocket ----
function connect(url) {
  const socket = new WebSocket(url);
  let nextId = 1;
  const waiting = new Map();
  const listeners = new Set();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id && waiting.has(message.id)) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message}`)); else resolve(message.result);
    } else if (message.method) for (const listener of listeners) listener(message);
  });
  const opened = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('could not connect to Edge')), { once: true });
  });
  return opened.then(() => ({
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => { if (waiting.delete(id)) reject(new Error(`${method} timed out`)); }, 30000);
    }),
    on: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    close: () => { try { socket.close(); } catch { /* already closed */ } },
  }));
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check, ms, what) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// Recorded in the page from its very start: long tasks (over 50 ms) for the time to interactive.
const PAGE_PROBE = `window.__uiLong = [];
try { new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__uiLong.push(e.startTime + e.duration); }).observe({ type: 'longtask', buffered: true }); } catch {}`;

const MEASURE = `(() => {
  const paint = performance.getEntriesByType('paint');
  const fp = paint.find((p) => p.name === 'first-paint') || paint.find((p) => p.name === 'first-contentful-paint');
  const nav = performance.getEntriesByType('navigation')[0];
  const load = nav ? nav.loadEventEnd : 0;
  const lastLong = Math.max(0, ...(window.__uiLong || []));
  return JSON.stringify({ firstPaintMs: fp ? fp.startTime : null, loadMs: load, interactiveMs: Math.max(load, fp ? fp.startTime : 0, lastLong),
    longTasks: (window.__uiLong || []).length, elements: document.getElementsByTagName('*').length });
})()`;

async function visit(cdp, url, state) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const errors = [];
  let loaded = false;
  const off = cdp.on((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Page.loadEventFired') loaded = true;
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push(`exception: ${String(d.exception?.description || d.text).split('\n')[0]}${d.url ? ` (${d.url}:${d.lineNumber + 1})` : ''}`);
    }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
      errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    }
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      errors.push(`log: ${m.params.entry.text}${m.params.entry.url ? ` (${m.params.entry.url})` : ''}`);
    }
  });
  try {
    const s = (method, params) => cdp.send(method, params, sessionId);
    await Promise.all([s('Page.enable'), s('Runtime.enable'), s('Log.enable')]);
    await s('Emulation.setDeviceMetricsOverride', { width: state.width, height: 820, deviceScaleFactor: 1, mobile: false });
    await s('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_PROBE });
    if (state.wide) await s('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('falcon-wide', 'yes'); } catch {}" });
    await s('Page.navigate', { url });
    await waitFor(() => loaded, 20000, `${state.name} to load`);
    // Ready to use: loaded, then half a second with no new long task (at most 8 s).
    let lastCount = -1; let quietSince = Date.now();
    const until = Date.now() + 8000;
    while (Date.now() < until && Date.now() - quietSince < 500) {
      const count = (await s('Runtime.evaluate', { expression: '(window.__uiLong || []).length', returnByValue: true })).result.value;
      if (count !== lastCount) { lastCount = count; quietSince = Date.now(); }
      await delay(100);
    }
    await delay(300);   // the window's own first fetches (state, chats) land
    const measures = JSON.parse((await s('Runtime.evaluate', { expression: MEASURE, returnByValue: true })).result.value);
    const shot = await s('Page.captureScreenshot', { format: 'png' });
    return { measures, errors, png: Buffer.from(shot.data, 'base64') };
  } finally {
    off();
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGKILL');
  } catch { /* already gone */ }
}

async function removeFolder(dir) {
  for (let i = 0; i < 20; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch { await delay(250); }   // Edge lets go of its files a moment after it ends
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const edge = options.edge || findEdge();
  if (!edge || !fs.existsSync(edge)) {
    console.log('ui-check: Microsoft Edge was not found, so the window smoke check was skipped.');
    return 0;
  }
  const out = path.resolve(options.out || fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-ui-check-shots-')));
  fs.mkdirSync(out, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-ui-check-'));
  const profileDir = path.join(work, 'falcon');
  const edgeDir = path.join(work, 'edge');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(edgeDir, { recursive: true });
  const chatsFile = path.join(profileDir, 'chats.json');

  let server = null; let browser = null; let cdp = null;
  const results = [];
  try {
    const { startServer } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app', 'server.js')).href);
    // A stand-in engine: nothing set up, nothing on the internet, every file in the temporary folder.
    server = await startServer({ engine: {
      fastLane: async () => null,
      directLine: null,
      journal: null,
      moveEngineHome: null,
      findEngine: () => null,
      profileFile: () => path.join(profileDir, 'profile.json'),
      envFile: () => path.join(profileDir, '.env'),
      chatsFile: () => chatsFile,
      workspaceDir: () => path.join(profileDir, 'workspace'),
      learnedDir: () => path.join(profileDir, 'learned'),
      scoutProgressFile: () => path.join(profileDir, 'scout-progress.json'),
      scoutFolder: () => path.join(profileDir, 'scout'),
      voiceKey: { get: async () => null, set: async () => {} },
      readGateway: () => null,
      engineReady: async () => false,
      runEngine: async () => ({ code: 0, out: '' }),
      runEngineInWindow: async () => ({ code: 0, out: '' }),
      installEngine: async () => ({ code: 1, out: '' }),
      openPath: () => {},
      runInstaller: () => {},
      fetch: async () => { throw new Error('offline'); },
    } });

    browser = spawn(edge, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${edgeDir}`, '--no-first-run',
      '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
      '--disable-component-update', '--mute-audio', 'about:blank'], { stdio: 'ignore', windowsHide: true });
    browser.on('error', () => {});
    const portFile = path.join(edgeDir, 'DevToolsActivePort');
    const active = await waitFor(() => { try { return parseDevToolsActivePort(fs.readFileSync(portFile, 'utf8')); } catch { return null; } }, 30000, 'Edge to start');
    cdp = await connect(`ws://127.0.0.1:${active.port}${active.path}`);

    for (const state of STATES) {
      if (state.chats) fs.writeFileSync(chatsFile, JSON.stringify(sampleChats(state.chats)));
      else fs.rmSync(chatsFile, { force: true });
      const url = `http://127.0.0.1:${server.port}/?${state.query}#token=${server.token}`;
      let result;
      try { result = await visit(cdp, url, state); } catch (error) { result = { measures: {}, errors: [`the check itself failed: ${error.message}`], png: null }; }
      const shot = result.png ? path.join(out, `${state.name}.png`) : '';
      if (shot) fs.writeFileSync(shot, result.png);
      const problems = [...result.errors, ...budgetProblems(result.measures)];
      results.push({ state: state.name, ...result.measures, errors: result.errors, problems, screenshot: shot });
      const m = result.measures;
      const fmt = (v) => (typeof v === 'number' ? `${Math.round(v)} ms` : '-');
      console.log(`${problems.length ? 'FAIL' : 'ok  '} ${state.name.padEnd(20)} first paint ${fmt(m.firstPaintMs)}, ready ${fmt(m.interactiveMs)}, ${m.elements ?? '-'} elements`);
      for (const p of problems) console.log(`       ${p}`);
    }
  } catch (error) {
    console.error(`ui-check: could not run: ${error.message}`);
    results.push({ state: '(setup)', problems: [error.message] });
  } finally {
    if (cdp) { await cdp.send('Browser.close').catch(() => {}); cdp.close(); }
    await delay(300);
    killTree(browser);
    if (server) await server.close().catch(() => {});
    await removeFolder(work);
  }
  fs.writeFileSync(path.join(out, 'ui-check.json'), JSON.stringify({ budgets: BUDGETS, results }, null, 2));
  const failed = results.filter((r) => r.problems.length);
  console.log(`\nui-check: ${results.length - failed.length} of ${results.length} states passed. Screenshots: ${out}`);
  return failed.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code), (error) => { console.error(error); process.exit(1); });
}
