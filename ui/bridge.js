// Adapted from Nod src/web/lib/api.ts, src/web/lib/streams.ts and src/web/lib/app-events.ts (Apache-2.0); changed: the request wrapper (signal, timeout, readable errors), the end-of-stream check and the live-feed reconnect rewritten for Falcon's window without React
// Connects the window to Falcon's local server on this PC. Both pages use it: Falcon's window and the Workshop.
import { splitEvents } from './lib/sse.js';

const params = new URLSearchParams(location.hash.slice(1));
// The token arrives in the address once; keep it for this window so a refresh does not lose it.
let token = params.get('token') || '';
// The Workshop opened from a conversation: the request Falcon handed over, to fill in.
export const handedAsk = params.get('ask') || '';
try {
  if (token) sessionStorage.setItem('falcon-token', token); else token = sessionStorage.getItem('falcon-token') || '';
} catch { /* storage unavailable */ }
history.replaceState(null, '', location.pathname + location.search);
const headers = { 'Content-Type': 'application/json', 'X-Falcon-Token': token };

// An old window key (Falcon was started again with a new one): only a fresh window helps.
export const UNAUTHORIZED = 'Please close this window and open Falcon again from the icon by the clock.';

export class FalconError extends Error {
  constructor(message, status = 0, reason = '') {
    super(message);
    this.name = 'FalconError';
    this.status = status;
    this.reason = reason;
  }
}

const lockedOutListeners = new Set();
let lockedOut = false;
function unauthorized() {
  if (lockedOut) return;
  lockedOut = true;
  for (const listener of lockedOutListeners) { try { listener(UNAUTHORIZED); } catch { /* keep telling the others */ } }
}
export function onUnauthorized(listener) {
  lockedOutListeners.add(listener);
  if (lockedOut) listener(UNAUTHORIZED);
}

// The caller's Stop signal and a time limit, together.
function withTimeout(signal, timeoutMs) {
  const timer = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
  if (!timer) return signal;
  if (!signal) return timer;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timer]);
  const both = new AbortController();
  for (const s of [signal, timer]) {
    if (s.aborted) { both.abort(s.reason); break; }
    s.addEventListener('abort', () => both.abort(s.reason), { once: true });
  }
  return both.signal;
}

// Slow routes (the engine at work, an install, a restart) get long limits or none, so a slow but healthy
// job is never shown as a failure. Everything else gives up after 30 seconds.
const MINUTE = 60000;
async function call(method, path, body, { signal, timeoutMs = 30000 } = {}) {
  const limited = withTimeout(signal, timeoutMs);
  let response;
  try {
    response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: limited });
  } catch (error) {
    if (error?.name === 'TimeoutError' || limited?.reason?.name === 'TimeoutError') throw new FalconError('Falcon took too long to answer. Please try again in a moment.', 0, 'timeout');
    if (error?.name === 'AbortError') throw error;
    throw new FalconError('Falcon could not be reached. Please try again.', 0, 'network');
  }
  if (response.status === 401) { unauthorized(); throw new FalconError(UNAUTHORIZED, 401, 'unauthorized'); }
  if (!response.ok) {
    const reply = await response.json().catch(() => null);
    const said = [reply?.error, reply?.message].find((value) => typeof value === 'string' && value.trim());
    throw new FalconError(said || `Falcon could not do that just now (error ${response.status}). Please try again.`, response.status, 'http');
  }
  return response.json();
}

// Who is asking and in which chat; Falcon's window fills these in.
export const context = { chatId: () => undefined, address: () => 'sir' };

export const falcon = {
  state: () => call('GET', '/api/state'),
  loadChats: () => call('GET', '/api/chats', undefined, { timeoutMs: MINUTE }),
  credit: () => call('GET', '/api/credit'),
  saveChats: (chats) => call('POST', '/api/chats', { chats }, { timeoutMs: MINUTE }),
  forgetChat: (id) => call('POST', '/api/chats/forget', { id }, { timeoutMs: MINUTE }),
  // Setup: { key, accepted, model } or { accepted, chatgpt: true } or { accepted, openrouterSignedIn: true }.
  setup: (choice) => call('POST', '/api/setup', choice, { timeoutMs: 0 }),
  // The engine installs while the owner reads and signs in: start it, see how far it is, copy a failure's details.
  prepare: (retry = false) => call('POST', '/api/setup/prepare', { retry }),
  prepareState: () => call('GET', '/api/setup/prepare'),
  setupDetails: () => call('GET', '/api/setup/details'),
  // OpenRouter sign-in in the browser: {ok, url, opened}; then the state every 2 s until done.
  openrouterSignIn: () => call('POST', '/api/openrouter/signin'),
  openrouterStatus: () => call('GET', '/api/openrouter/status'),
  openrouterCancel: () => call('POST', '/api/openrouter/cancel'),
  chatgptStatus: () => call('GET', '/api/chatgpt'),
  chatgptSignIn: () => call('POST', '/api/chatgpt/signin', undefined, { timeoutMs: 0 }),
  chatgptCancel: () => call('POST', '/api/chatgpt/cancel'),
  chatgptSignOut: () => call('POST', '/api/chatgpt/signout', undefined, { timeoutMs: 2 * MINUTE }),
  inspectKey: (key) => call('POST', '/api/key/inspect', { key }),
  voiceStatus: () => call('GET', '/api/voice'),
  voiceSetup: () => call('GET', '/api/voice/setup'),
  // Sends the window's connection offer; the server adds the key and Falcon's voice settings.
  async voiceSession(sdp) {
    const response = await fetch('/api/voice/session', { method: 'POST', headers: { 'Content-Type': 'application/sdp', 'X-Falcon-Token': token }, body: sdp });
    if (response.ok) return { ok: true, sdp: await response.text(), setupPending: response.headers.get('X-Falcon-Voice-Setup') === 'pending' };
    if (response.status === 401) { unauthorized(); return { ok: false, error: UNAUTHORIZED }; }
    let error = 'The voice could not be started.';
    try { error = (await response.json()).error || error; } catch { /* keep the default */ }
    return { ok: false, error };
  },
  about: () => call('GET', '/api/about'),
  updateStatus: () => call('GET', '/api/update', undefined, { timeoutMs: 2 * MINUTE }),
  update: () => call('POST', '/api/update', undefined, { timeoutMs: 0 }),
  answerApproval: (id, decision, kind) => call('POST', '/api/approval', { id, decision, kind }, { timeoutMs: MINUTE }),
  // The safety checks' switch (Settings > About): { off }.
  gate: () => call('GET', '/api/gate'),
  setGate: (off) => call('POST', '/api/gate', { off }),
  rules: () => call('GET', '/api/rules'),
  changeRules: (change) => call('POST', '/api/rules', change, { timeoutMs: 3 * MINUTE }),
  activity: () => call('GET', '/api/activity'),
  clearActivity: () => call('POST', '/api/activity/clear'),
  profile: () => call('GET', '/api/profile'),
  saveProfile: (profile) => call('POST', '/api/profile', profile, { timeoutMs: MINUTE }),
  saveKey: (key, model) => call('POST', '/api/key', { key, model }, { timeoutMs: 0 }),
  uninstallStatus: () => call('GET', '/api/uninstall'),
  uninstall: (deleteData) => call('POST', '/api/uninstall', { deleteData }, { timeoutMs: 2 * MINUTE }),
  searchStatus: () => call('GET', '/api/search'),
  saveSearchKey: (key) => call('POST', '/api/search', { key }, { timeoutMs: 2 * MINUTE }),
  openDossier: (name) => call('POST', '/api/dossier/open', { name }),
  quit: () => call('POST', '/api/quit'),
  dossierUrl: (name) => `/api/dossier/view?name=${encodeURIComponent(name)}&token=${encodeURIComponent(token)}`,
  learned: () => call('GET', '/api/learned', undefined, { timeoutMs: 3 * MINUTE }),
  learnedCount: () => call('GET', '/api/learned/count', undefined, { timeoutMs: MINUTE }),
  aiJobs: () => call('GET', '/api/ai-jobs', undefined, { timeoutMs: MINUTE }),
  repair: () => call('GET', '/api/repair', undefined, { timeoutMs: MINUTE }),
  repairStart: (request, agreed) => call('POST', '/api/repair/start', { request, agreed }, { timeoutMs: 3 * MINUTE }),
  repairStop: () => call('POST', '/api/repair/stop', undefined, { timeoutMs: 2 * MINUTE }),
  repairApprove: () => call('POST', '/api/repair/approve', undefined, { timeoutMs: 0 }),
  repairRefuse: () => call('POST', '/api/repair/refuse', undefined, { timeoutMs: 2 * MINUTE }),
  repairPreview: () => call('POST', '/api/repair/preview', undefined, { timeoutMs: 3 * MINUTE }),
  repairLog: () => call('GET', '/api/repair/log'),
  personal: () => call('GET', '/api/personal', undefined, { timeoutMs: MINUTE }),
  addons: () => call('GET', '/api/addons', undefined, { timeoutMs: 3 * MINUTE }),
  setPersonal: (id, on) => call('POST', '/api/personal/set', { id, on }, { timeoutMs: 0 }),
  adaptPersonal: (id, agreed) => call('POST', '/api/personal/adapt', { id, agreed }, { timeoutMs: 3 * MINUTE }),
  // The Workshop window: a second window, opened with this one's access.
  workshopUrl: (ask = '') => `/workshop#token=${encodeURIComponent(token)}${ask ? `&ask=${encodeURIComponent(ask)}` : ''}`,
  setCodingAi: (provider, model) => call('POST', '/api/ai-jobs', { coding: { provider, model } }, { timeoutMs: 3 * MINUTE }),
  setEverydayAi: (model) => call('POST', '/api/ai-jobs', { everyday: { model } }, { timeoutMs: 3 * MINUTE }),
  setBackupAi: (model) => call('POST', '/api/ai-jobs', { backup: { model } }, { timeoutMs: 3 * MINUTE }),
  // The AI's health (asked again when the window gets the focus back), and the keys Falcon holds.
  checkModel: () => call('POST', '/api/model/check', undefined, { timeoutMs: 2 * MINUTE }),
  keys: () => call('GET', '/api/keys', undefined, { timeoutMs: 2 * MINUTE }),
  removeKey: (provider) => call('POST', '/api/keys/remove', { provider }, { timeoutMs: 5 * MINUTE }),
  removeLearned: (name) => call('POST', '/api/learned/remove', { name }, { timeoutMs: 3 * MINUTE }),
  restoreLearned: (name) => call('POST', '/api/learned/restore', { name }, { timeoutMs: 3 * MINUTE }),
  allowProgram: (name, file) => call('POST', '/api/learned/allow', { name, file }, { timeoutMs: 3 * MINUTE }),
  briefing: () => call('GET', '/api/briefing', undefined, { timeoutMs: 3 * MINUTE }),
  setBriefing: (enabled, time) => call('POST', '/api/briefing', { enabled, time }, { timeoutMs: 3 * MINUTE }),
  briefingNow: () => call('POST', '/api/briefing/now', undefined, { timeoutMs: 0 }),
  connections: () => call('GET', '/api/connections', undefined, { timeoutMs: 3 * MINUTE }),
  telegramConnect: (token) => call('POST', '/api/telegram/connect', { token }, { timeoutMs: 0 }),
  telegramPair: (code) => call('POST', '/api/telegram/pair', { code }, { timeoutMs: 3 * MINUTE }),
  // Understanding Telegram voice notes (owners with an OpenRouter key): whether it can be offered, and the switch.
  voiceNotes: () => call('GET', '/api/voicenotes', undefined, { timeoutMs: MINUTE }),
  setVoiceNotes: (enabled) => call('POST', '/api/voicenotes', { enabled }, { timeoutMs: 5 * MINUTE }),
  // Keep this PC awake while plugged in: { available, on, failed }.
  awake: () => call('GET', '/api/awake'),
  setAwake: (on) => call('POST', '/api/awake', { on }),
  chromeTest: () => call('POST', '/api/chrome/test', undefined, { timeoutMs: 2 * MINUTE }),
  openFile: (path, reveal) => call('POST', '/api/file/open', { path, reveal }),
  // The problem journal and the problem report (Settings > About).
  journalErrors: (errors) => call('POST', '/api/journal', { errors }),
  showLog: () => call('POST', '/api/journal/show'),
  reportSections: () => call('GET', '/api/report'),
  saveReport: () => call('POST', '/api/report', undefined, { timeoutMs: 5 * MINUTE }),
  // Where the window loads a picture or video Falcon made (only one he offered here).
  mediaUrl: (id) => `/api/media?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`,

  // The live feed from the server. Each event's data is read on its own, so one unreadable event cannot
  // stop the others. When the feed opens, `open` runs (the server then resends what is pending); when it
  // drops, the state is asked for once (`closed`), and a feed the browser gave up on is opened again,
  // waiting longer each time, up to 30 seconds.
  listen(handlers, { open, closed } = {}) {
    let source = null;
    let timer = null;
    let delay = 1000;
    let opened = false;
    let asked = false;
    const ask = () => {
      if (asked) return;
      asked = true;
      call('GET', '/api/state', undefined, { timeoutMs: 15000 }).then((s) => closed?.(s, null), (error) => closed?.(null, error));
    };
    const connect = () => {
      if (lockedOut) return;
      source?.close();
      const events = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
      source = events;
      events.onopen = () => {
        if (source !== events) return;
        delay = 1000; opened = true; asked = false;
        open?.();
      };
      events.onerror = () => {
        if (source !== events) return;
        const gaveUp = events.readyState === EventSource.CLOSED;
        if (opened || gaveUp) ask();
        opened = false;
        if (gaveUp) {
          clearTimeout(timer);
          timer = setTimeout(() => { asked = false; connect(); }, delay);
          delay = Math.min(delay * 2, 30000);
        }
      };
      for (const [name, handler] of Object.entries(handlers)) {
        events.addEventListener(name, (event) => {
          let data;
          try { data = JSON.parse(event.data); } catch { return; }
          handler(data);
        });
      }
    };
    connect();
  },

  // Sends a message and calls onDelta for each piece of the answer as it arrives. `signal` lets the
  // caller stop the request (the Stop button). An answer that ends without its closing event, while
  // nobody stopped it, was cut off: the caller is told, and keeps what had arrived.
  async chat(text, { onDelta, onError, onActions, onScout, onDossier, onStep, onFile, onPending, onSummary, onWorkshop, onActing }, signal) {
    const address = context.address();
    const response = await fetch('/api/chat', { method: 'POST', headers, body: JSON.stringify({ text, conversation: context.chatId() }), signal });
    if (response.status === 401) { unauthorized(); return onError(UNAUTHORIZED); }
    if (!response.ok || !response.body) return onError(`I have lost my connection, ${address}.`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let ended = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, rest } = splitEvents(buffer);
        buffer = rest;
        for (const { event, data } of events) {
          let payload;
          try { payload = JSON.parse(data); } catch { continue; }
          if (event === 'done') ended = true;
          if (event === 'delta') onDelta(payload.text);
          if (event === 'actions' && onActions) onActions(payload.items);
          if (event === 'workshop' && onWorkshop) onWorkshop(payload.request);
          if (event === 'step' && onStep) onStep(payload.text, payload.skill || '');
          if (event === 'summary' && onSummary) onSummary(payload);
          if (event === 'acting' && onActing) onActing(payload.step || '');
          if (event === 'file' && onFile) onFile(payload);
          if (event === 'pending' && onPending) onPending(payload);
          if (event === 'scout' && onScout) onScout(payload);
          if (event === 'dossier' && onDossier) onDossier(payload.name);
          if (event === 'error') { ended = true; onError(payload.text, payload.details || ''); }
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;      // the owner pressed Stop
      // Otherwise the connection broke part-way: said below, like any other cut-off answer.
    }
    if (!ended && !signal?.aborted) onError(`The answer was cut off, ${address}. What I had so far is above.`);
  },
};
