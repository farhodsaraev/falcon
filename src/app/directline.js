// Falcon's direct line to his engine: one standing local connection instead of a new web request (and a
// freshly started command-line program) for every question. Over it the answer arrives as it is written,
// every step he takes is announced as it happens, and a running request can really be stopped.
// If the line cannot be opened, the window falls back to the engine's web address, as before.
import path from 'node:path';

export class DirectLineUnavailable extends Error {}

const CONNECT_TIMEOUT_MS = 8000;
// The engine's own files (its notes, settings): in Falcon's folder, or where older installs kept them.
const ENGINE_FILES = /[\\/](?:\.openclaw|\.falcon[\\/]engine)[\\/]/;
// A program from something Falcon learned: by its folder, or by the engine's short title for the step.
const LEARNED_STEP = /[\\/]workshop-skills[\\/]|\blearned[- ]skills?\b/i;

/**
 * @param {object} options
 * @param {Function} options.readGateway  () => { port, token } | null
 * @param {Function} [options.WebSocketImpl]
 */
export function createDirectLine({ readGateway, WebSocketImpl = globalThis.WebSocket, connectTimeoutMs = CONNECT_TIMEOUT_MS } = {}) {
  let ws = null;
  let ready = null;          // promise of an open, greeted connection
  let counter = 0;
  const pending = new Map(); // request id -> { resolve, reject, timer }
  const runs = new Map();    // run id -> (event, payload) => void
  const watchers = new Map(); // conversation key -> { onStep, seen }
  const followers = new Set(); // { sessionKey, onEnd }: told when a run in that conversation has finished
  // Approvals pushed by the engine the moment they are asked (Nod plan 2.1). Names checked against the
  // engine's protocol docs (2026.11.5): scope operator.approvals; exec.approval.list and plugin.approval.list;
  // events exec.approval.requested/resolved, plugin.approval.requested/resolved (and plugin.approval.removed
  // on a timeout); answered with approval.resolve { id, kind, decision }.
  let approvalHandlers = null; // { requested(item, kind), resolved(id), synced(ids) }
  let approvalsListed = false; // the waiting approvals were loaded on this connection: pushes can be trusted
  let withoutApprovals = false; // the engine refused the approvals scope once: connect without it from then on

  async function loadApprovals() {
    if (!approvalHandlers) return;
    try {
      const [exec, plugin] = await Promise.all([send('exec.approval.list', {}), send('plugin.approval.list', {})]);
      const ids = new Set();
      for (const [kind, list] of [['exec', exec], ['plugin', plugin]]) {
        for (const item of (Array.isArray(list) ? list : list?.approvals || [])) {
          if (!item?.id) continue;
          ids.add(String(item.id));
          try { approvalHandlers.requested(item, kind); } catch { /* display only */ }
        }
      }
      try { approvalHandlers.synced?.(ids); } catch { /* display only */ }
      approvalsListed = true;
    } catch { approvalsListed = false; /* the window keeps asking the engine's command line instead */ }
  }

  function drop(reason) {
    const error = new DirectLineUnavailable(reason);
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(error); }
    pending.clear();
    for (const handler of [...runs.values()]) handler('closed', {});
    approvalsListed = false;
    ready = null;
    try { ws?.close(); } catch { /* already closed */ }
    ws = null;
  }

  function send(method, params, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const id = `f${++counter}`;
      const timer = setTimeout(() => { pending.delete(id); reject(new DirectLineUnavailable(`${method} was not answered`)); }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      try { ws.send(JSON.stringify({ type: 'req', id, method, params })); } catch { clearTimeout(timer); pending.delete(id); reject(new DirectLineUnavailable('the line is closed')); }
    });
  }

  function connect() {
    if (ready) return ready;
    const gateway = readGateway();
    if (!gateway || !WebSocketImpl) return Promise.reject(new DirectLineUnavailable('the engine is not set up'));
    const attempt = new Promise((resolve, reject) => {
      const socket = new WebSocketImpl(`ws://127.0.0.1:${gateway.port}`);
      ws = socket;
      const timer = setTimeout(() => { if (ws === socket) drop('no answer'); reject(new DirectLineUnavailable('the engine did not answer on its direct line')); }, connectTimeoutMs);
      timer.unref?.();
      socket.onerror = () => { /* onclose follows */ };
      socket.onclose = () => { clearTimeout(timer); if (ws === socket) drop('the line closed'); reject(new DirectLineUnavailable('the line closed')); };
      socket.onmessage = (message) => {
        let frame;
        try { frame = JSON.parse(message.data); } catch { return; }
        if (frame.type === 'event' && frame.event === 'connect.challenge') {
          // A local helper program that holds the engine's own token: the engine's documented way for
          // software on the same computer. It asks for what a conversation needs, and to see and answer
          // approvals (never admin rights).
          const askedApprovals = !withoutApprovals;
          send('connect', {
            minProtocol: 4, maxProtocol: 4,
            client: { id: 'gateway-client', version: '0.2.0', platform: process.platform, mode: 'backend' },
            role: 'operator', scopes: ['operator.read', 'operator.write', ...(askedApprovals ? ['operator.approvals'] : [])], caps: ['tool-events'], commands: [], permissions: {},
            auth: { token: gateway.token }, locale: 'en-US', userAgent: 'falcon-window',
          }, connectTimeoutMs).then(() => { clearTimeout(timer); resolve(); if (askedApprovals) loadApprovals(); }, (err) => {
            clearTimeout(timer);
            // Refused perhaps for the approvals scope: the next attempt asks only for what a conversation needs.
            if (askedApprovals) withoutApprovals = true;
            if (ws === socket) drop('refused');
            reject(err);
          });
          return;
        }
        // Approvals asked anywhere (the window, Telegram, a scheduled job), and answered or expired anywhere.
        if (frame.type === 'event' && approvalHandlers && /^(exec|plugin)\.approval\.(requested|resolved|removed)$/.test(frame.event || '')) {
          const [kind, , what] = frame.event.split('.');
          const p = frame.payload || {};
          try {
            if (what === 'requested') { if (p.id) approvalHandlers.requested(p, kind); }
            // How it ended, when the engine says: the owner's answer, or gone by itself (a timeout).
            else if (p.id) approvalHandlers.resolved(String(p.id), { decision: String(p.decision || p.resolution?.decision || ''), removed: what === 'removed' });
          } catch { /* display only */ }
          return;
        }
        if (frame.type === 'res') {
          const waiting = pending.get(frame.id);
          if (!waiting) return;
          pending.delete(frame.id);
          clearTimeout(waiting.timer);
          if (frame.ok) waiting.resolve(frame.payload);
          else waiting.reject(new DirectLineUnavailable(String(frame.error?.message || 'the engine refused the request')));
          return;
        }
        // A step starting in a conversation someone is watching (a request sent the engine's web way).
        if (frame.type === 'event' && frame.event === 'agent' && watchers.size) {
          const p = frame.payload || {};
          const starting = (p.stream === 'item' && p.data?.kind === 'tool' && p.data?.phase === 'start') || (p.stream === 'tool' && p.data?.phase === 'start');
          if (starting) {
            const id = p.data.toolCallId || p.data.itemId || '';
            for (const [key, watcher] of watchers) {
              if (!String(p.sessionKey || '').endsWith(`:${key}`) && p.sessionKey !== key) continue;
              if (id && watcher.seen.has(id)) continue;      // announced twice by the engine, shown once
              if (id) watcher.seen.add(id);
              try { watcher.onStep({ name: p.data.name, args: p.data.args || {}, meta: p.data.meta || '' }); } catch { /* display only */ }
            }
          }
        }
        // A run finishing in a conversation someone follows. Its closing words arrive here whole,
        // with the "MEDIA:" lines (a picture or video he made) that the answer itself leaves out.
        if (frame.type === 'event' && frame.event === 'agent' && followers.size) {
          const p = frame.payload || {};
          if (p.stream === 'lifecycle' && p.data?.phase === 'end') {
            const reply = p.data.terminalReply || {};
            const media = [reply.mediaUrl, ...(Array.isArray(reply.mediaUrls) ? reply.mediaUrls : [])].filter((m) => typeof m === 'string' && m);
            for (const follower of followers) {
              if (!String(p.sessionKey || '').endsWith(`:${follower.sessionKey}`) && p.sessionKey !== follower.sessionKey) continue;
              try { follower.onEnd({ runId: String(p.runId || ''), text: String(reply.text || ''), media }); } catch { /* display only */ }
            }
          }
        }
        if (frame.type === 'event' && (frame.event === 'chat' || frame.event === 'agent')) {
          const handler = runs.get(frame.payload?.runId);
          if (typeof handler === 'function') handler(frame.event, frame.payload);
        }
      };
    });
    ready = attempt;
    attempt.catch(() => { if (ready === attempt) ready = null; });
    return attempt;
  }

  /**
   * Sends one message into a conversation and resolves with the full answer when it is finished.
   * Throws DirectLineUnavailable (with `.started === false`) if the request never reached the engine,
   * so the caller may send it another way; an AbortError when `signal` stopped it.
   *   onDelta(text)          each new piece of the answer
   *   onStep({ name, args }) each tool he starts
   *   onEvent(event, payload) every engine event of this run, untouched (the quality check's step trace)
   */
  async function chat({ sessionKey, message, onDelta = () => {}, onStep = () => {}, onEvent = null, signal }) {
    try { await connect(); } catch (err) { err.started = false; throw err; }
    const runId = `falcon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let full = '';
    let gap = false;
    let passage = '';      // what he has written since the last step
    let settle;
    const finished = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    finished.catch(() => {});
    const stopped = () => Object.assign(new Error('stopped'), { name: 'AbortError' });
    runs.set(runId, (event, payload) => {
      if (event === 'closed') return settle.reject(Object.assign(new DirectLineUnavailable('the line closed while he was working'), { started: true }));
      if (onEvent) { try { onEvent(event, payload); } catch { /* watching only */ } }
      if (event === 'agent') {
        if (payload.stream === 'tool' && payload.data?.phase === 'start') {
          // Words written before a step and words written after it are separate passages.
          if (full && !/\s$/.test(full)) gap = true;
          try { onStep({ name: payload.data.name, args: payload.data.args || {} }); } catch { /* display only */ }
        }
        return;
      }
      if (payload.state === 'delta' && payload.deltaText) {
        const piece = gap ? `\n\n${payload.deltaText}` : payload.deltaText;
        if (gap) passage = '';
        gap = false;
        passage += payload.deltaText;
        full += piece;
        try { onDelta(piece); } catch { /* display only */ }
      }
      else if (payload.state === 'final') {
        // The closing message carries the whole last passage: pass on whatever the pieces did not cover.
        const last = (payload.message?.content || []).filter((part) => part.type === 'text').map((part) => part.text).join('');
        if (gap) passage = '';
        if (last && last !== passage && !(passage === '' && full.includes(last))) {
          const rest = last.startsWith(passage) ? last.slice(passage.length) : (full ? `\n\n${last}` : last);
          full += rest;
          try { onDelta(rest); } catch { /* display only */ }
        }
        settle.resolve(full);
      } else if (payload.state === 'aborted') settle.reject(stopped());
      else if (payload.state === 'error') settle.reject(Object.assign(new Error(String(payload.errorMessage || payload.error?.message || 'the engine reported an error')), { started: true }));
    });
    const onAbort = () => {
      send('chat.abort', { sessionKey, runId }, 10000).catch(() => {});
      // Do not wait for the engine to confirm before letting go of the window.
      setTimeout(() => settle.reject(stopped()), 1500).unref?.();
    };
    try {
      if (signal?.aborted) throw stopped();
      try { await send('chat.send', { sessionKey, message, idempotencyKey: runId }); } catch (err) { err.started = false; throw err; }
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
      return await finished;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      runs.delete(runId);
    }
  }

  /** Reports each step started in a conversation, however the request was sent. Returns a function that ends the watch. */
  function watch(sessionKey, onStep) {
    watchers.set(sessionKey, { onStep, seen: new Set() });
    connect().catch(() => {});   // without the line there are simply no step notices
    return () => { watchers.delete(sessionKey); };
  }

  /**
   * Reports every run that finishes in a conversation, whoever started it: { runId, text, media }.
   * This is how a picture or video made in the background is noticed: the engine starts a run of its
   * own when one is ready. Returns a function that ends the following.
   */
  function follow(sessionKey, onEnd) {
    const follower = { sessionKey, onEnd };
    followers.add(follower);
    connect().catch(() => {});   // without the line there are simply no notices
    return () => { followers.delete(follower); };
  }

  /**
   * The stored record of a conversation: the engine's `sessions.get` ({ key, limit }) answers { messages }, with
   * the step results the live events leave out (engine protocol docs 2026.11.5, rpc-session-control.md).
   * Used by the quality check after an attempt. Resolves with the messages; throws when the engine refused.
   */
  async function history(sessionKey, { limit = 200 } = {}) {
    await connect();
    const answer = await send('sessions.get', { key: sessionKey, limit }, 30000);
    return Array.isArray(answer?.messages) ? answer.messages : [];
  }

  /** Tells the engine to abandon whatever is running in a conversation. */
  function stop(sessionKey) {
    return connect().then(() => send('chat.abort', { sessionKey }, 10000)).then(() => true, () => false);
  }

  /** Where pushed approvals go: { requested(item, kind), resolved(id), synced(ids) }. */
  function onApprovals(handlers) {
    approvalHandlers = handlers;
    if (ready && ws) ready.then(() => { if (!approvalsListed) loadApprovals(); }, () => {});
  }

  /**
   * Answers one approval with the engine's kind-agnostic method; an engine without it gets the older
   * per-kind one. Resolves with the engine's answer; throws when neither reached it (the caller then uses
   * the engine's command line).
   */
  async function resolveApproval({ id, kind, decision }) {
    await connect();
    try { return await send('approval.resolve', { id, kind, decision }); }
    catch (err) {
      if (!/unknown method|not found|unsupported/i.test(String(err?.message || ''))) throw err;
      return send(`${kind === 'plugin' ? 'plugin' : 'exec'}.approval.resolve`, { id, decision });
    }
  }

  return {
    chat, watch, follow, stop, connect, onApprovals, resolveApproval, history,
    close: () => drop('closed'),
    connected: () => Boolean(ready && ws),
    // True while the line is open and has loaded the waiting approvals: the window then needs no polling.
    approvalsLive: () => Boolean(ready && ws && approvalsListed),
  };
}

/**
 * One line, in the user's own terms, for a step Falcon has just started. Never names the machinery:
 * it says what is being done for him, not which tool does it.
 */
export function stepText({ name, args = {}, meta = '' }, russian = false) {
  // Watching a conversation, the engine gives a short title for the step instead of its details.
  if (meta && !Object.keys(args).length) {
    if (name === 'web_search') args = { query: meta.replace(/^for\s+/i, '').replace(/\s*\((?:top|first)\s+\d+\)\s*$/i, '').replace(/^["“]|["”]$/g, '') };
    else if (name === 'web_fetch' || name === 'browser') args = { url: /^https?:/.test(meta) ? meta : (meta.match(/https?:\/\/\S+/) || [''])[0] };
    else if (name === 'read' || name === 'write' || name === 'edit') args = { path: meta };
    else if (name === 'exec') args = { command: meta, title: meta };
  }
  const say = (en, ru) => (russian ? ru : en);
  const short = (text, max = 48) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
  const host = (url) => { try { return new URL(String(url)).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const file = (p) => path.win32.basename(String(p || '').replace(/\//g, '\\'));
  const command = String(args.command || '');
  switch (name) {
    case 'exec':
      // A program from something he learned (by its folder, or, when only the engine's title is known, by its words).
      if (LEARNED_STEP.test(command)) return say('Using something I learned', 'Применяю то, чему научился');
      if (/slides\.(ps1|mjs)/.test(command)) return say('Working on the presentation', 'Работаю с презентацией');
      if (/find-files\.(ps1|mjs)/.test(command)) return say('Looking for the file', 'Ищу файл');
      if (/read-file\.(ps1|mjs)/.test(command)) return say('Reading the file', 'Читаю файл');
      if (/share-file\.(ps1|mjs)/.test(command)) return say('Getting the file ready to send', 'Готовлю файл к отправке');
      if (/screenshot\.(ps1|mjs)/.test(command)) return say('Looking at the screen', 'Смотрю на экран');
      if (/make-document\.(ps1|mjs)/.test(command)) return say('Making the document', 'Создаю документ');
      if (/scout[\w.-]*\.(ps1|mjs)/.test(command)) return say('Scouting public sources', 'Изучаю открытые источники');
      if (/daily\.mjs/.test(command)) return say('Checking your day', 'Смотрю ваш день');
      if (/apps\.(ps1|mjs)/.test(command)) return say('Working in the app', 'Работаю в приложении');
      // His own short title for the step ("List pictures for a nature wallpaper"), when there is one.
      if (args.title && !/[\\/]|powershell|\.ps1|\.mjs|cmd |node /i.test(args.title)) return short(args.title, 60);
      return say('Running a command', 'Выполняю команду');
    case 'web_search': return args.query ? say(`Searching the web: ${short(args.query)}`, `Ищу в интернете: ${short(args.query)}`) : say('Searching the web', 'Ищу в интернете');
    case 'web_fetch': return host(args.url) ? say(`Reading ${host(args.url)}`, `Читаю ${host(args.url)}`) : say('Reading a page', 'Читаю страницу');
    case 'browser': return host(args.url || args.targetUrl) ? say(`Working in the browser: ${host(args.url || args.targetUrl)}`, `Работаю в браузере: ${host(args.url || args.targetUrl)}`) : say('Working in the browser', 'Работаю в браузере');
    case 'read': {
      const p = String(args.path || args.file_path || '');
      if (ENGINE_FILES.test(p)) return say('Checking my notes', 'Сверяюсь с заметками');
      return file(p) ? say(`Reading ${short(file(p), 40)}`, `Читаю ${short(file(p), 40)}`) : say('Reading a file', 'Читаю файл');
    }
    case 'write': case 'edit': case 'apply_patch': {
      const p = String(args.path || args.file_path || '');
      if (ENGINE_FILES.test(p)) return say('Preparing the details', 'Готовлю данные');
      return say('Writing a file', 'Записываю файл');
    }
    case 'memory_search': case 'memory_get': return say('Checking my memory', 'Вспоминаю');
    case 'skill_workshop': {
      const action = String(args.action || '');
      if (['create', 'patch', 'write_file'].includes(action)) return say('Saving what I learned', 'Запоминаю, как это делать');
      if (['archive', 'restore', 'remove_file'].includes(action)) return say('Updating what I learned', 'Обновляю то, чему научился');
      return say('Checking what I have learned', 'Проверяю, чему я научился');
    }
    case 'message': return say('Sending it to you', 'Отправляю вам');
    case 'image': case 'view_image': return say('Looking at the picture', 'Смотрю на изображение');
    case 'image_generate': return say('Painting the picture', 'Рисую изображение');
    case 'video_generate': return say('Making the video', 'Создаю видео');
    case 'music_generate': return say('Composing the music', 'Сочиняю музыку');
    case 'computer': return say('Working on the screen', 'Работаю на экране');
    default: return say('Working on it', 'Работаю над этим');
  }
}

/**
 * Which of Falcon's skills a step uses, so the window can light that skill up while he works:
 * files, apps, screen, browser, slides, pictures, scout, memory, or '' when it is none of them.
 */
export function stepSkill({ name, args = {}, meta = '' }) {
  const command = String(args.command || (name === 'exec' ? meta : '') || '');
  switch (name) {
    case 'exec':
      if (LEARNED_STEP.test(command)) return 'learned';
      if (/slides\.(ps1|mjs)/.test(command)) return 'slides';
      if (/make-document\.(ps1|mjs)/.test(command)) return 'documents';
      if (/(find-files|read-file|share-file)\.(ps1|mjs)/.test(command)) return 'files';
      if (/screenshot\.(ps1|mjs)/.test(command)) return 'screen';
      if (/scout[\w.-]*\.(ps1|mjs)/.test(command)) return 'scout';
      if (/apps\.(ps1|mjs)/.test(command)) return 'apps';
      return '';
    case 'web_search': return 'search';
    case 'web_fetch': case 'browser': {
      // His mail and calendar are pages in the user's own Chrome.
      const where = String(args.url || args.targetUrl || meta || '');
      return /(mail\.google|calendar\.google|outlook\.(live|office)|mail\.yandex|mail\.ru)\b/i.test(where) ? 'mail' : 'browser';
    }
    case 'message': return 'telegram';
    case 'read': case 'write': case 'edit': case 'apply_patch': {
      const p = String(args.path || args.file_path || (name === 'read' ? meta : '') || '');
      if (/[\\/]workshop-skills[\\/]/i.test(p)) return 'learned';
      return ENGINE_FILES.test(p) ? '' : 'files';
    }
    case 'skill_workshop': return 'learned';
    case 'memory_search': case 'memory_get': return 'memory';
    case 'image': case 'view_image': case 'computer': return 'screen';
    case 'image_generate': case 'video_generate': case 'music_generate': return 'pictures';
    default: return '';
  }
}

// ---- Honest Stop (Nod plan 3.6) ----
// Steps that only look, read or get something ready. Everything else may send, submit, delete or change
// something, and an unknown step counts as one of those: the honest default.
const LOOKING_TOOLS = new Set(['web_search', 'web_fetch', 'read', 'memory_search', 'memory_get', 'image', 'view_image',
  'image_generate', 'video_generate', 'music_generate', 'sessions_list', 'session_status']);
const LOOKING_SCRIPTS = /(find-files|read-file|share-file|screenshot|scout[\w.-]*|daily|slides|make-document)\.(ps1|mjs)/i;
const LOOKING_BROWSER = /^(open|navigate|goto|snapshot|screenshot|tabs|status|start|focus|scroll|wait|read|console|pdf)$/i;
const LOOKING_SKILL = /^(list|status|read|read_file|view|show|get|search)$/i;

/** True when a step Falcon has started may send, submit, delete or change something for the owner. */
export function actingStep({ name, args = {}, meta = '' } = {}) {
  if (LOOKING_TOOLS.has(name)) return false;
  switch (name) {
    case 'exec': {
      const command = String(args.command || meta || '');
      if (!command || LEARNED_STEP.test(command)) return true;               // unknown, or a program he wrote himself
      if (/apps\.(ps1|mjs)/i.test(command)) {
        // Opening, focusing and typing get a message ready; a key such as Enter or a click may send it.
        if (/-Keys?\b|-Click\b|\{?enter\}?|-Do\s+["']?(press|click|key|send)/i.test(command)) return true;
        return !/-Do\s+["']?(open|focus|type|list|windows|find|read|status)\b/i.test(command);
      }
      return !LOOKING_SCRIPTS.test(command) || /\b(remove-item|del|erase|rd|rmdir|rm|move-item)\b/i.test(command);
    }
    case 'browser': {
      const action = String(args.action || args.kind || args.request?.kind || '');
      if (action) return !LOOKING_BROWSER.test(action);
      return !/https?:\/\//.test(String(args.url || args.targetUrl || meta || ''));
    }
    case 'write': case 'edit': case 'apply_patch':
      return !ENGINE_FILES.test(String(args.path || args.file_path || meta || ''));
    case 'skill_workshop': return !LOOKING_SKILL.test(String(args.action || ''));
    case 'cron': return !/^(list|status|runs)$/i.test(String(args.action || ''));
    default: return true;   // message, computer, gateway and any tool not known here
  }
}

/** The site a step read, when it read one ("bbc.com"); '' otherwise. */
export function readHost({ name, args = {}, meta = '' } = {}) {
  if (name !== 'web_fetch' && name !== 'browser') return '';
  const url = String(args.url || args.targetUrl || (/https?:\/\/\S+/.exec(meta) || [''])[0] || '');
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** How an approval ended, from the engine's own words: 'allowed', 'denied', 'expired' or '' (not said). */
export function approvalOutcome({ decision = '', removed = false } = {}) {
  if (removed) return 'expired';
  if (/^allow/i.test(decision)) return 'allowed';
  if (/^(deny|denied|reject)/i.test(decision)) return 'denied';
  if (/^(expire|timeout)/i.test(decision)) return 'expired';
  return '';
}

const RU_NAME = { sir: 'сэр', madam: 'мадам', boss: 'босс' };
/**
 * Falcon's own sentence after a stop, a timeout or a failure: whether anything that sends, submits or
 * deletes had started since the owner's message. `name` may be '' when the sentence before already said it.
 */
export function actingLine({ step = '', name = '', russian = false } = {}) {
  const who = russian ? (RU_NAME[String(name).toLowerCase()] || name) : name;
  const end = who ? `, ${who}.` : '.';
  if (!step) {
    return russian ? `С момента вашего сообщения ничего не отправлено, не подтверждено и не удалено${end}`
      : `Nothing was sent, submitted or deleted since your message${end}`;
  }
  const what = String(step).replace(/\s+/g, ' ').trim().replace(/[.?!…]+$/, '').slice(0, 90);
  return russian ? `Один шаг уже был начат: «${what}». Пожалуйста, проверьте его, прежде чем просить снова${end}`
    : `One step had already started: “${what}”. Please check it before asking again${end}`;
}
