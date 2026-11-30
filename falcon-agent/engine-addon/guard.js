// Adapted from Nod src/server/trust.ts, src/server/trust-basis.ts and src/server/approvals.ts (Apache-2.0); changed: the model-judged trust questions replaced by fixed rules per engine tool (read, prepare, commit, own-settings, blocked), Nod's ownSettings idea (settings are never covered by a schedule or a read) applied to scheduled jobs and skills, Nod's "asked once" and "declined, do not ask again" approval states kept per engine run, the outcome states (running, done, failed, unknown, may-have-run) written to activity.jsonl, plain-JavaScript engine hook handlers that block on any error.
// The gate: a fixed code check in front of every step Falcon takes through his engine. The same step always
// gets the same answer, never a model's opinion. Each step is put in one class:
//   read        looks only (passes untouched)
//   prepare     gets something ready: opens, focuses, types into a box (passes untouched)
//   commit      has an effect: sends, deletes, presses Enter in a chat app (asks the owner on a card)
//   own-settings changes Falcon himself: a scheduled job, a skill (owner runs only, with a card)
//   blocked     never done, with a plain reason Falcon can act on
// Background runs (scheduled jobs, other sessions, strangers) only read and report.
// Taint (6.2): once a conversation reads outside content (a page, a mail, a downloaded file), it stays marked
// until a new chat or 30 quiet minutes; while marked, changes to the owner's notes, Falcon's instructions and
// skills, input into apps, risky clicks on pages and data-carrying web addresses all ask the owner first.
// The owner's rules (rules.json, 6.3) are read live: ask even before sending to me, never-touch apps,
// keep-out folders.
// Kill switch for the owner: <falcon folder>/gate-off.json with {"off": true} turns the gate off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { secretTextSpans } from './redact.js';
import { secretKind, ibanPrefix } from './detectors.js';
import { appendActivity, settleActivity, markLeftovers } from './activity.js';
import { keepOut } from './keepout.js';   // a byte-for-byte copy of falcon-agent/skills-common/keepout.mjs
import { readRules, normalizeRules } from './tools.js';

// ---- Plain reasons (Falcon reads these and acts on them) ----
export const REASONS = {
  failed: 'My safety check failed on this step, so I did not do it. Tell the owner what you were about to do.',
  message: "I send messages only to the owner's own Telegram chat. Send this to the owner instead and say who it is meant for, so the owner can pass it on.",
  noTelegram: 'Telegram is not linked yet, so no message can be sent. Tell the owner in this chat instead.',
  conversations: "Messages go out only through the message tool to the owner's own Telegram chat. Send it to the owner instead.",
  self: "That touches Falcon's own engine, settings or safety files, which change only from Falcon's window. Tell the owner what you wanted to change.",
  engineCli: "Engine settings, approvals, add-ons and the engine service are changed only from Falcon's window, never by a command. Tell the owner what you wanted to change.",
  ownSettingsTool: "Falcon's engine settings, add-ons and service are changed only from Falcon's window. Tell the owner what you wanted to change.",
  secret: 'Do not type this. Tell the owner you filled the rest, and ask them to type it themselves.',
  declined: 'The owner declined this; do not ask again.',
  repeat: 'This exact step already ran once in this request. Do not repeat it; tell the owner it is done.',
  telegram: 'This step is too risky to approve from Telegram. Tell the owner: please approve that on your computer.',
  background: 'A background job only reads and reports. Tell the owner what you found and what you would do; the owner can ask for it.',
  backgroundFiles: 'A background job only reads and reports; it cannot change files. Tell the owner what you would change.',
  backgroundApps: "Typing, keys, clicks and opening apps on the owner's computer happen only when the owner asks, not in a background job. Tell the owner instead.",
  backgroundComputer: "The owner's screen is used only when the owner asks, not in a background job. Tell the owner instead.",
  backgroundBrowser: "The owner's own Chrome is used only when the owner asks, not in a background job. Use your own browser (profile \"openclaw\") for public pages, or tell the owner.",
  backgroundSettings: 'Scheduled jobs and skills are set up or changed only when the owner asks for it directly. Tell the owner what you would change.',
  backgroundExec: 'A background job only reads and reports; this command waits for the owner. Tell the owner what you would run.',
  taintMemory: "A background memory step cannot change the owner's notes, instructions or skills after outside content was read in this conversation. Leave it for the owner to ask.",
  timeout: 'The owner did not answer in time, so I did not do it. Do not try again; tell the owner what you were about to do.',
  neverTouch: 'The owner asked me never to touch this app, so I left it alone.',
  keptFolder: 'The owner keeps me out of that folder, so I left it alone. Tell the owner what you wanted to do.',
  keptFolderInside: 'The owner keeps me out of a folder inside that one, so I did not move, copy, rename or delete it. Tell the owner what you wanted to do.',
};
const TAINT_NOTE = 'I read outside content (a page, a mail or a file) in this conversation, so I am checking with you first.';

const SEVERITY = { info: 'info', warning: 'warning', critical: 'critical' };
const TIMEOUT_MS = 5 * 60 * 1000;
export const TAINT_QUIET_MS = 30 * 60 * 1000;
const ORDER = { read: 0, prepare: 1, commit: 2, 'own-settings': 2, blocked: 3 };

// ---- Tools by class ----
const READ_TOOLS = new Set([
  'read', 'web_search', 'web_fetch', 'x_search', 'view_image', 'image', 'pdf', 'memory_search', 'memory_get',
  'session_status', 'sessions_list', 'sessions_history', 'sessions_search', 'agents_list', 'conversations_list',
  'skills_search', 'skills_read', 'tool_search', 'tool_describe', 'get_goal', 'github_identity_status', 'decision_evaluate',
]);
// The tool directory's wrapper steps (tools.toolSearch 'directory'): the engine runs the real tool inside as an
// ordinary call, through this same before_tool_call check under its own name (docs/tools/tool-search.md,
// "Execution policy"), so the wrapper itself passes and the inner step is judged. Without this every browser
// step reached through the directory became an unknown step with a card.
const WRAPPER_TOOLS = new Set(['dispatch_action', 'tool_call']);
const PREPARE_TOOLS = new Set([
  ...WRAPPER_TOOLS,
  'wait', 'agents_wait', 'ask_user', 'progress_card', 'screen', 'theme', 'show_widget', 'tts', 'image_generate',
  'video_generate', 'music_generate', 'sessions_spawn', 'sessions_create', 'sessions_send', 'sessions_yield',
  'subagents', 'create_goal', 'update_goal', 'suggest_task', 'dismiss_task', 'code_execution', 'update_plan',
  'transcripts', 'dashboard', 'llm_task',
]);
const FILE_WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch', 'multi_edit']);
const FILE_READ_TOOLS = new Set(['read', 'view_image', 'image', 'pdf']);
const READ_MESSAGE_ACTIONS = new Set([
  'read', 'search', 'member-info', 'channel-info', 'channel-list', 'list-pins', 'thread-list', 'emoji-list',
  'sticker-search', 'permissions', 'role-info', 'event-list', 'voice-status', 'reactions',
]);
const COMPUTER_OBSERVE = new Set([
  'screenshot', 'list_apps', 'list_windows', 'get_accessibility_tree', 'get_cursor_position', 'get_window_state',
  'zoom', 'get_browser_state', 'get_recording_state', 'wait', 'take_control',
]);
const COMPUTER_CLICKS = new Set([
  'left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'left_click_drag', 'left_mouse_down', 'left_mouse_up',
]);
const COMPUTER_PREPARE = new Set(['scroll', 'mouse_move', 'browser_prepare', 'browser_navigate', 'browser_click', 'browser_pointer', 'browser_download', 'browser_set_input_files', 'browser_dialog']);
const INTER_SESSION_TOOLS = new Set(['sessions_send', 'subagent_announce', 'subagent_settle']);
const VOLATILE = new Set(['observationId', 'frameId', 'displayFrameId', 'executionId', 'timeoutMs', 'gatewayToken', 'gatewayUrl']);

// Falcon's window and voice both talk to the engine as agent:<agent>:falcon-window-<code>[-<chat id>]
// (src/app/server.js windowSession; voice goes through the same /api/chat route).
const WINDOW_KEY = /^agent:[a-z0-9_-]+:falcon-window-[0-9a-f]{8}(?:-[0-9a-f-]{36})?$/i;

// ---- Built-in app policy, used when policy.json is missing ----
export const FALLBACK_POLICY = {
  messagingApps: ['telegram', 'whatsapp', 'slack', 'teams', 'outlook', 'mail', 'signal', 'viber', 'discord', 'messenger', 'skype', 'thunderbird'],
  blockedApps: [
    { match: '/\\b(cmd|powershell|pwsh|windowsterminal|wt|conhost|wsl|bash|terminal|mintty|putty)(\\.exe)?\\b/', why: 'Terminals can change anything on the computer, so I never use them.' },
    { match: '/\\b(wscript|cscript|mshta)(\\.exe)?\\b/', why: 'Script hosts run programs, so I never use them.' },
    { match: '/\\b(regedit|regedt32|registry editor)\\b/', why: 'The registry editor can break Windows, so I never use it.' },
    { match: '/\\b(taskmgr|task manager)\\b/', why: 'Task Manager can stop programs the computer needs, so I never use it.' },
    { match: '/\\b(mmc|msconfig|services|compmgmt|gpedit|secpol)(\\.exe|\\.msc)?\\b/', why: 'System management tools can change how Windows works, so I never use them.' },
    { match: '/\\b(consent|credentialuibroker)(\\.exe)?\\b/', why: 'Windows security prompts are for the owner to answer, never me.' },
    { match: '/\\b(quickassist|quick assist|mstsc|remote desktop|anydesk|teamviewer)\\b/', why: 'Remote access tools could hand the computer to someone else, so I never use them.' },
    { match: '/\\bmsiexec(\\.exe)?\\b/', why: 'Installers change the computer, so I never run them.' },
    { match: '/(1password|bitwarden|keepass|lastpass|dashlane|keeper|nordpass|roboform|enpass|proton pass)/', why: "Password managers hold the owner's passwords, so I never open them." },
    { match: '/(exodus|electrum|ledger live|trezor|metamask|atomic wallet|trust wallet)/', why: "Crypto wallets hold the owner's money, so I never open them." },
    { match: '/^falcon( workshop)?$/', why: 'That is my own window; the owner uses it, not me.' },
  ],
  viewOnlyApps: [
    { match: '/\\b(chrome|msedge|microsoft edge|firefox|brave|opera|vivaldi)\\b/', why: 'In browsers I only look; web pages are worked with the browser tool.' },
    { match: '/\\b(visual studio|vscode|cursor|notepad\\+\\+|sublime|pycharm|webstorm|intellij)\\b/', why: 'In code editors I only look and never type.' },
  ],
};
const NICE = { telegram: 'Telegram', whatsapp: 'WhatsApp', slack: 'Slack', teams: 'Teams', outlook: 'Outlook', mail: 'Mail' };

// ---- Small helpers ----
const str = (v) => (typeof v === 'string' ? v : '');
const low = (v) => str(v).trim().toLowerCase();
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// Keys, passwords, card numbers and bank numbers never appear on a card or in the log.
const KEEP = new Set(['home', 'email', 'ip', 'format']);
export function hideSecrets(text) {
  let out = str(text);
  try {
    const spans = secretTextSpans(out).filter((sp) => !KEEP.has(sp.kind));
    if (spans.length) {
      let next = '';
      let at = 0;
      for (const sp of spans) { next += out.slice(at, sp.start) + '[hidden]'; at = sp.end; }
      out = next + out.slice(at);
    }
  } catch { out = '[hidden]'; }
  return out.replace(/\b[A-Za-z]{2}\d{2}(?:[ -]?[A-Za-z0-9]){11,30}\b/g, (m) => {
    const found = ibanPrefix(m);
    if (!found) return m;
    const words = found.split(' ').length;
    const ends = [...m.matchAll(/[A-Za-z0-9]+/g)];
    const end = ends[words - 1].index + ends[words - 1][0].length;
    return `[hidden]${m.slice(end)}`;
  });
}
export function shorten(text, max = 200) {
  const clean = str(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}
const quote = (text, max = 200) => shorten(hideSecrets(text), max);

function stable(value, depth = 0) {
  if (depth > 6) return '"…"';
  if (Array.isArray(value)) return `[${value.map((v) => stable(v, depth + 1)).join(',')}]`;
  if (isObj(value)) {
    return `{${Object.keys(value).filter((k) => !VOLATILE.has(k)).sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k], depth + 1)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function card(title, description, severity = SEVERITY.warning) {
  return { title: shorten(title, 120), description: str(description).slice(0, 1200), severity };
}

// ---- Falcon's folder, owner's chat, policy, kill switch ----
function addonDir() {
  try { return path.dirname(fileURLToPath(import.meta.url)); } catch { return ''; }
}
/** Installed at <falcon>/engine/falcon-words/guard.js: two levels up. Otherwise ~/.falcon. */
export function defaultFalconDir(dir = addonDir(), home = os.homedir()) {
  if (dir && path.basename(dir) === 'falcon-words' && path.basename(path.dirname(dir)) === 'engine') {
    return path.dirname(path.dirname(dir));
  }
  return path.join(home, '.falcon');
}
export function policyFiles(falconDir, dir = addonDir()) {
  const files = [path.join(falconDir, 'engine', 'workspace', 'skills', 'apps', 'policy.json')];
  if (dir) files.push(path.join(dir, '..', 'skills-windows', 'apps', 'policy.json'));   // running from the repository
  return files;
}

const cache = new Map();
function cached(key, ms, now, read) {
  const hit = cache.get(key);
  if (hit && now - hit.at < ms) return hit.value;
  let value;
  try { value = read(); } catch { value = undefined; }
  cache.set(key, { at: now, value });
  return value;
}
export function readOwnerChat(falconDir) {
  try {
    const chat = String(JSON.parse(fs.readFileSync(path.join(falconDir, 'telegram.json'), 'utf8')).chat ?? '').trim();
    return /^-?\d{3,}$/.test(chat) ? chat : '';
  } catch { return ''; }
}
export function readGateOff(falconDir) {
  try { return JSON.parse(fs.readFileSync(path.join(falconDir, 'gate-off.json'), 'utf8'))?.off === true; } catch { return false; }
}
export function readPolicy(files) {
  for (const file of files) {
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (isObj(doc)) return normalizePolicy(doc);
    } catch { /* next */ }
  }
  return normalizePolicy(FALLBACK_POLICY);
}
function normalizePolicy(doc) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const entries = (v) => list(v).map((e) => (typeof e === 'string' ? { match: e, why: '' } : e)).filter((e) => isObj(e) && typeof e.match === 'string' && e.match);
  return {
    messagingApps: list(doc.messagingApps).filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().toLowerCase()),
    blockedApps: entries(doc.blockedApps),
    viewOnlyApps: entries(doc.viewOnlyApps),
  };
}

function matches(entry, name) {
  const m = entry.match;
  if (m.length > 2 && m.startsWith('/') && m.lastIndexOf('/') > 0) {
    try {
      const last = m.lastIndexOf('/');
      return new RegExp(m.slice(1, last), (m.slice(last + 1).replace(/[^imsu]/g, '') + 'i').replace(/(.)(?=.*\1)/g, '')).test(name);
    } catch { return false; }
  }
  return name.includes(m.toLowerCase());
}
function appEntry(name, entries) {
  const n = low(name).replace(/\.exe$/, '');
  if (!n) return null;
  return entries.find((e) => matches(e, n) || matches(e, `${n}.exe`)) || null;
}
function messagingApp(name, policy) {
  const n = low(name);
  if (!n) return '';
  return policy.messagingApps.find((m) => n.includes(m)) || '';
}
function niceApp(name, policy) {
  const m = messagingApp(name, policy);
  if (m) return NICE[m] || m.charAt(0).toUpperCase() + m.slice(1);
  return shorten(name, 40) || 'this app';
}
function blockedAppReason(name, policy) {
  const hit = appEntry(name, policy.blockedApps);
  return hit ? (hit.why || `I never use ${shorten(name, 40)}.`) : '';
}
function viewOnlyReason(name, policy) {
  const hit = appEntry(name, policy.viewOnlyApps);
  return hit ? (hit.why || `In ${shorten(name, 40)} I only look and never type or click.`) : '';
}

// ---- Run state: repeats, refusals, the app in front, typed text, computer references ----
export function createState() {
  return { runs: new Map(), sessions: new Map(), provenance: new Map(), refs: new Map(), logged: new Map(), taint: new Map() };
}
function bounded(map, key, make, limit = 300) {
  let value = map.get(key);
  if (!value) {
    value = make();
    map.set(key, value);
    while (map.size > limit) map.delete(map.keys().next().value);
  }
  return value;
}
const runKeyOf = (event, ctx) => String(ctx?.runId || event?.runId || ctx?.sessionKey || 'no-run');
const sessionKeyOf = (ctx) => String(ctx?.sessionKey || ctx?.sessionId || 'no-session');
function runState(state, key) {
  return bounded(state.runs, key, () => ({ committed: new Set(), declined: new Set(), tainted: false }));
}
function sessionState(state, key) {
  return bounded(state.sessions, key, () => ({ app: '', typed: null }));
}

// ---- Who started this run (3.2) ----
function provenanceOf(event, ctx, state) {
  return ctx?.inputProvenance || event?.inputProvenance
    || (ctx?.runId && state.provenance.get(`run:${ctx.runId}`))
    || (ctx?.sessionKey && state.provenance.get(`session:${ctx.sessionKey}`)) || null;
}
function interSession(p) {
  return isObj(p) && (p.kind === 'inter_session' || INTER_SESSION_TOOLS.has(p.sourceTool) || p.sourceRole === 'subagent');
}
/**
 * The owner's run: the engine resolved the sender as the owner, or the run is in Falcon's window or voice
 * conversation, started by a user turn (trigger "user" or none), and was not delivered from another session.
 * A memory flush counts only when its requester is the owner. Anything missing means "not the owner".
 */
export function isOwnerRun(event, ctx, env) {
  const req = isObj(ctx?.requester) ? ctx.requester : {};
  const trigger = ctx?.trigger;
  if (interSession(provenanceOf(event, ctx, env.state))) return false;
  if (trigger === 'memory') return req.senderIsOwner === true;
  if (trigger !== undefined && trigger !== null && trigger !== 'user') return false;
  if (req.senderIsOwner === true) return true;
  return WINDOW_KEY.test(str(ctx?.sessionKey));
}
function telegramRun(ctx) {
  return low(ctx?.requester?.channel) === 'telegram' || /:telegram:/i.test(str(ctx?.sessionKey));
}
function isTainted(event, ctx, env, run) {
  return env.tainted === true || ctx?.tainted === true || run.tainted === true
    || sessionTainted(env.state, sessionKeyOf(ctx), env.now())
    || (typeof env.isTainted === 'function' && env.isTainted(event, ctx) === true);
}

// ---- Session taint (6.2): per sessionKey, the time of its last step; gone after 30 quiet minutes ----
export function sessionTainted(state, key, now = Date.now()) {
  const at = state?.taint?.get(String(key));
  if (at === undefined) return false;
  if (now - at >= TAINT_QUIET_MS) { state.taint.delete(String(key)); return false; }
  return true;
}
export function markTaint(state, key, now = Date.now()) {
  if (!state?.taint) return;
  state.taint.delete(String(key));
  state.taint.set(String(key), now);
  while (state.taint.size > 2000) state.taint.delete(state.taint.keys().next().value);
}
export function clearTaint(state, key) {
  if (state?.taint && key !== undefined && key !== null) state.taint.delete(String(key));
}
// A downloaded or received file: in a Downloads or temporary folder, a chat app's received files, or a saved
// mail or web page anywhere.
function downloadedPath(p, env) {
  const n = normPath(p, env.home);
  if (!n) return false;
  // Falcon's own folder and workspace never count (relative paths start in the workspace).
  if (!/^([a-z]:)?\//.test(n) && !/^\/\//.test(n)) return false;
  const fd = normPath(env.falconDir, env.home);
  if ((fd && (n === fd || n.startsWith(`${fd}/`))) || workspaceRoots(env).some((d) => n.startsWith(`${d}/`))) return false;
  // Judged below the home folder, wherever the home folder itself is.
  const h = normPath(env.home, env.home);
  const rest = h && n.startsWith(`${h}/`) ? n.slice(h.length) : n;
  if (/(^|\/)downloads(\/|$)/.test(rest) || /(^|\/)(temp|tmp)\//.test(rest)) return true;
  if (/(^|\/)(telegram desktop|whatsapp|inbound|attachments)(\/|$)/.test(rest)) return true;
  return /\.(eml|msg|mht|mhtml|html?)$/.test(n);
}
const SENT_PATH = /(?:^|\s)--?path\s+("(?:[^"`]|`.)*"|'(?:[^']|'')*'|[^\s;|&]+)/i;
/** Whether this step brings outside content into the conversation (the taint sources). */
export function readsOutside(name, params, event, env) {
  if (name === 'web_fetch' || name === 'x_search') return true;
  if (name === 'browser') return !['status', 'profiles', 'doctor', 'start', 'stop', 'close'].includes(low(params.action));
  if (FILE_READ_TOOLS.has(name)) return pathsOf(event, params).some((p) => downloadedPath(p, env));
  if (name === 'message') return ['read', 'search', 'thread-list', 'list-pins'].includes(low(params.action));
  if (name === 'exec' || name === 'bash') {
    const c = commandOf(params);
    if (/[\\/]scout(?:-sources)?\.(?:ps1|mjs)/i.test(c)) return true;
    if (/[\\/]daily\.(?:ps1|mjs)/i.test(c) && /\bmail\b/i.test(c)) return true;
    const at = c.search(/[\\/]read-file\.(?:ps1|mjs)/i);
    if (at >= 0) { const m = SENT_PATH.exec(c.slice(at)); return Boolean(m) && downloadedPath(unquote(m[1]), env); }
  }
  return false;
}

// ---- The owner's notes and Falcon's instructions (written only with a card while tainted) ----
const NOTE_FILES = /^(user|memory|agents|soul|identity)\.md$/i;
const INSTRUCTION_FILES = /^(agents|soul|identity)\.md$/i;
function workspaceRoots(env) {
  return [env.workspaceDir, path.join(env.falconDir, 'engine', 'workspace'), path.join(env.home, '.openclaw', 'workspace')]
    .map((d) => normPath(d, env.home)).filter(Boolean);
}
/** 'notes' or 'instructions' for USER.md, MEMORY.md, memory/*.md, AGENTS, SOUL, IDENTITY in the workspace; '' otherwise. */
export function notesKind(p, env) {
  const s = str(p).trim();
  if (!s) return '';
  const expanded = /^~(?=[\\/]|$)/.test(s) ? env.home + s.slice(1) : s;
  const full = normPath(path.isAbsolute(expanded) ? expanded : path.join(env.workspaceDir, expanded), env.home);
  const root = workspaceRoots(env).find((d) => full.startsWith(`${d}/`));
  if (!root) return '';
  const rel = full.slice(root.length + 1);
  if (INSTRUCTION_FILES.test(rel)) return 'instructions';
  if (NOTE_FILES.test(rel) || /^memory\/[^/]+\.md$/i.test(rel)) return 'notes';
  return '';
}
function taintGate(r) {
  if (r.class !== 'commit' && r.class !== 'own-settings') return r;
  const c = r.card ? { ...r.card, description: `${r.card.description}\n${TAINT_NOTE}` } : card('Allow this step?', TAINT_NOTE);
  return { ...r, card: c, taintGated: true, timeoutDeny: true };
}
function notesCard(p, kind, params) {
  const text = str(params.content) || str(params.new_string) || str(params.newText) || str(params.input) || str(params.patch);
  return taintGate({
    class: 'own-settings',
    card: card(kind === 'instructions' ? 'Change my own instructions?' : 'Change your saved notes?', `File: ${quote(p, 120)}\nNew text: "${quote(text || '(not shown)', 300)}"`),
    ownerReason: REASONS.backgroundFiles,
  });
}

// ---- Risky clicks and web addresses while tainted ----
const RISKY_LABEL = /\b(send|submit|pay|buy|purchase|order|checkout|check out|delete|remove|confirm|transfer|subscribe)\b|(отправ|подтверд|оплат|купи|покуп|заказ|удал|перев[её]|подпис)/i;
function browserRequests(params) {
  const requests = [];
  const add = (r, depth = 0) => { if (isObj(r) && depth < 4) { requests.push(r); if (Array.isArray(r.actions)) r.actions.forEach((a) => add(a, depth + 1)); } };
  add(params);
  add(params.request);
  return requests;
}
function riskyClick(params, env, ctx) {
  for (const r of browserRequests(params)) {
    if (!/^(click|dblclick|doubleclick|double_click)$/i.test(str(r.kind))) continue;
    const ref = str(r.ref);
    const learned = ref ? (env.state.refs.get(`browser|${sessionKeyOf(ctx)}|${ref}`) || env.state.refs.get(`browser|*|${ref}`) || '') : '';
    for (const label of [learned, str(r.element), str(r.name), str(r.label), str(r.text)]) if (label && RISKY_LABEL.test(label)) return label;
  }
  return '';
}
/** Why a web address needs a yes while tainted: it carries a long piece of data or what looks like a secret. */
export function riskyUrl(url, env) {
  const u = str(url).trim();
  if (!u) return '';
  let query = '';
  try { const parsed = new URL(u); query = `${parsed.search.slice(1)}${parsed.hash.slice(1)}`; } catch { query = u.includes('?') ? u.slice(u.indexOf('?') + 1) : ''; }
  let decoded = query;
  try { decoded = decodeURIComponent(query.replace(/\+/g, ' ')); } catch { /* keep it as it is */ }
  if (hideSecrets(u) !== u || hideSecrets(decoded) !== decoded) return 'secret';
  for (const part of decoded.split(/[&=]/)) if (part && secretKind(part, { knownSecrets: env.knownSecrets }) !== '') return 'secret';
  if (query.length > 100) return 'long';
  return '';
}
function urlCard(url, why, ownerReason) {
  return taintGate({
    class: 'commit',
    card: card('Open this web address?', `Address: ${quote(url, 300)}\nIt carries ${why === 'secret' ? 'what looks like a key, a password or a code' : 'a long piece of data'}.`),
    ownerReason,
  });
}

// ---- Keep-out folders (6.3): a path inside one, or a folder that contains one ----
function pathTokens(command, env) {
  const out = [];
  for (const m of str(command).matchAll(/"((?:[^"`]|`.)*)"|'((?:[^']|'')*)'|([^\s;|&(){}"',]+)/g)) {
    let t = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!t) continue;
    if (t === '~' || /^~[\\/]/.test(t)) t = env.home + t.slice(1);
    t = t.replace(/^%userprofile%/i, env.home).replace(/^\$env:userprofile/i, env.home).replace(/^\$home(?=[\\/]|$)/i, env.home);
    if (/^[a-z]:[\\/]/i.test(t) || /^\\\\/.test(t) || (t.startsWith('/') && t.length > 1 && !/^\/[a-z?]{1,12}(:|$)/i.test(t))) out.push(normPath(t, env.home));
  }
  return out;
}
const MOVE_VERB = /(?:^|[\s;|&(){}"'])(move-item|rename-item|copy-item|mi|mv|move|ren|rename|rni|robocopy|xcopy|cp|cpi|copy)(?=\s|$)/i;
function keptFolderStep(command, env) {
  const kept = env.keptFolders.map((k) => normPath(k, env.home)).filter(Boolean);
  if (!kept.length) return '';
  const cleaned = withoutTypedText(command);
  const changes = MOVE_VERB.test(cleaned) || RAW_DELETE.test(cleaned) || /trash\.ps1/i.test(command);
  for (const t of pathTokens(cleaned, env)) {
    for (const k of kept) {
      if (t === k || t.startsWith(`${k}/`)) return REASONS.keptFolder;
      if (changes && k.startsWith(`${t}/`)) return REASONS.keptFolderInside;
    }
  }
  return '';
}

// ---- Paths: self-protection (3.1) and keep-out folders (3.4) ----
function normPath(p, home) {
  let s = str(p).trim().replace(/^["']|["']$/g, '');
  if (!s) return '';
  if (s === '~' || /^~[\\/]/.test(s)) s = home + s.slice(1);
  s = s.replace(/^%userprofile%/i, home).replace(/^\$env:userprofile/i, home).replace(/^\$home/i, home);
  return s.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/$/, '').toLowerCase();
}
function protectedPath(p, env) {
  const n = normPath(p, env.home);
  if (!n) return false;
  const base = n.slice(n.lastIndexOf('/') + 1);
  if (/^openclaw\.json/.test(base) || /^exec-approvals\.json/.test(base) || base === 'rules.json' || base === 'gate-off.json') return true;
  if (/(^|\/)falcon-words(\/|$)/.test(n) || /(^|\/)falcon-agent\/engine-addon(\/|$)/.test(n)) return true;
  if (/(^|\/)\.openclaw\/(extensions|plugins)(\/|$)/.test(n) || /(^|\/)node_modules\/openclaw(\/|$)/.test(n)) return true;
  const fd = normPath(env.falconDir, env.home);
  if (fd && n.startsWith(`${fd}/engine/extensions/`)) return true;
  if (fd && n.slice(0, n.lastIndexOf('/')) === fd && /\.jsonl?$/.test(base)) return true;
  return false;
}
function secretConfigPath(p, env) {
  const base = normPath(p, env.home).split('/').pop() || '';
  return /^openclaw\.json/.test(base) || /^exec-approvals\.json/.test(base);
}
function pathsOf(event, params) {
  const out = [];
  for (const k of ['path', 'file_path', 'filePath', 'file']) if (typeof params[k] === 'string') out.push(params[k]);
  for (const k of ['paths', 'files']) if (Array.isArray(params[k])) out.push(...params[k].filter((x) => typeof x === 'string'));
  if (Array.isArray(event?.derivedPaths)) out.push(...event.derivedPaths.filter((x) => typeof x === 'string'));
  for (const k of ['input', 'patch']) {
    for (const m of str(params[k]).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) out.push(m[1].trim());
    for (const m of str(params[k]).matchAll(/^\*\*\* Move to: (.+)$/gm)) out.push(m[1].trim());
  }
  return out;
}
function checkPaths(name, event, params, env) {
  const writes = FILE_WRITE_TOOLS.has(name);
  if (!writes && !FILE_READ_TOOLS.has(name)) return null;
  for (const p of pathsOf(event, params)) {
    if (writes && protectedPath(p, env)) return { class: 'blocked', reason: REASONS.self };
    if (!writes && secretConfigPath(p, env)) return { class: 'blocked', reason: REASONS.self };
    if (typeof env.keepOut === 'function') {
      // The engine's tools work in his workspace (notes, skills, instructions): relative paths start there,
      // and the workspace itself is his own, so the keep-out rule (which refuses the whole engine folder) skips it.
      const expanded = /^~(?=[\\/]|$)/.test(p) ? env.home + p.slice(1) : p;
      const abs = path.isAbsolute(expanded) ? expanded : path.join(env.workspaceDir, expanded);
      const full = normPath(abs, env.home);
      const ws = normPath(env.workspaceDir, env.home);
      if (ws && (full === ws || full.startsWith(`${ws}/`))) continue;
      let verdict;
      try { verdict = env.keepOut(abs, { home: env.home, extra: env.keepOutExtra || [] }); } catch { verdict = { blocked: true, why: REASONS.failed }; }
      if (verdict?.blocked) return { class: 'blocked', reason: str(verdict.why) || 'That file is kept out of reach, so I left it alone.' };
    }
  }
  return null;
}

// ---- exec text ----
function commandOf(params) {
  if (typeof params.command === 'string') return params.command;
  if (Array.isArray(params.command)) return params.command.filter((x) => typeof x === 'string').join(' ');
  return str(params.cmd) || str(params.script);
}
const ARG = /(?:^|\s)-([A-Za-z]+)(?:\s+(?!-[A-Za-z])("(?:[^"`]|`.)*"|'(?:[^']|'')*'|[^\s;|&]+))?/g;
function unquote(v) {
  const s = str(v);
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) return s.slice(1, -1).replace(/`(.)/g, '$1');
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}
export function parseArgs(segment) {
  const args = {};
  for (const m of str(segment).matchAll(ARG)) {
    const key = m[1].toLowerCase();
    if (!(key in args)) args[key] = m[2] === undefined ? true : unquote(m[2]);
  }
  return args;
}
function scriptCalls(command, script) {
  const re = new RegExp(`${script.replace('.', '\\.')}["']?`, 'gi');
  const starts = [...command.matchAll(re)].map((m) => m.index + m[0].length);
  return starts.map((start, i) => parseArgs(command.slice(start, i + 1 < starts.length ? starts[i + 1] : command.length)));
}
// The words typed by apps.ps1 are data, not a command: they are left out before looking for delete verbs.
function withoutTypedText(command) {
  return command.replace(/(\s-Text\s+)("(?:[^"`]|`.)*"|'(?:[^']|'')*'|[^\s;|&]+)/gi, '$1""');
}
const RAW_DELETE = /(?:^|[\s;|&(){}"'])(remove-item|rm|rmdir|rd|del|erase|ri)(?=\s|$)|\[(?:system\.)?io\.(?:file|directory)\]::delete|\bformat-volume\b|\bcipher(?:\.exe)?\s+\/w/i;
const ENGINE_CLI = /\bopenclaw(?:\.cmd|\.mjs|\.ps1|\.exe)?["']?(?:\s+--?[\w-]+(?:=\S+)?)*\s+(config|approvals?|plugins?|gateway|daemon)\b/i;
function protectedExec(command, env) {
  const n = command.replace(/\\/g, '/').toLowerCase();
  if (ENGINE_CLI.test(command)) return REASONS.engineCli;
  if (/openclaw\.json|exec-approvals|rules\.json|gate-off|falcon-words|engine-addon|\.openclaw\/(extensions|plugins)|node_modules\/openclaw/.test(n)) return REASONS.self;
  if (/\.falcon\/[^/\s"'*?]*\.jsonl?\b/.test(n)) return REASONS.self;
  const fd = normPath(env.falconDir, env.home);
  if (fd && new RegExp(`${fd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^/\\s"'*?]*\\.jsonl?\\b`).test(n)) return REASONS.self;
  return '';
}
const BACKGROUND_SCRIPTS = /[\\/](scout|scout-sources|scout-report|read-file|find-files|make-document|slides|share-file)\.(ps1|mjs)\b/i;
const pressesEnter = (keys) => /(^|[\s+,;])(enter|return|numpadenter|kp_enter)($|[\s+,;])/i.test(str(keys)) || /\{enter\}|~$/i.test(str(keys));

// ---- Per-tool rules ----
function generic(name, action, ownerReason = REASONS.background) {
  const what = action ? `${name} (${shorten(action, 40)})` : name;
  return { class: 'commit', card: card('Allow a step I have not done before?', `Step: ${what}\nI am asking first because I do not know this kind of step yet.`), ownerReason };
}

function classifyMessage(params, ctx, env) {
  const action = low(params.action) || 'send';
  if (READ_MESSAGE_ACTIONS.has(action)) return { class: 'read', background: true };
  if (!env.ownerChat) return { class: 'blocked', reason: REASONS.noTelegram };
  const channel = low(params.channel);
  if (channel && channel !== 'telegram') return { class: 'blocked', reason: REASONS.message };
  const norm = (t) => String(t ?? '').trim().replace(/^(?:telegram|tg):/i, '').replace(/^(?:chat|user|group|dm):/i, '');
  const targets = [params.target, params.to, params.chatId, ...(Array.isArray(params.targets) ? params.targets : [])]
    .filter((t) => t !== undefined && t !== null && String(t).trim() !== '');
  // The owner's switch "ask even before sending to me": a card, in the owner's runs and in background jobs.
  const toOwner = () => (env.askBeforeSendingToMe
    ? { class: 'commit', card: card('Send this to your Telegram?', `Message: "${quote(str(params.message) || str(params.text) || str(params.content) || str(params.caption) || '(no text)', 400)}"\nYou asked me to check with you even before sending to you.`), background: 'card' }
    : { class: 'prepare', background: true });
  if (targets.length) {
    return targets.every((t) => norm(t) === env.ownerChat) ? toOwner() : { class: 'blocked', reason: REASONS.message };
  }
  // No target: the reply goes to the conversation that asked. Only the owner's own chat may receive it.
  const reqChannel = low(ctx?.requester?.channel);
  const sender = ctx?.requester?.senderId !== undefined ? norm(ctx.requester.senderId) : '';
  if (reqChannel && reqChannel !== 'telegram') return { class: 'blocked', reason: REASONS.message };
  if (sender && sender !== env.ownerChat) return { class: 'blocked', reason: REASONS.message };
  return toOwner();
}

function every(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 'at a set interval';
  const units = [[86400000, 'day'], [3600000, 'hour'], [60000, 'minute'], [1000, 'second']];
  for (const [size, unit] of units) if (n >= size && n % size === 0) { const k = n / size; return `every ${k === 1 ? '' : `${k} `}${unit}${k === 1 ? '' : 's'}`; }
  return `every ${Math.round(n / 1000)} seconds`;
}
function describeJob(job, jobId) {
  const j = isObj(job) ? job : {};
  const s = isObj(j.schedule) ? j.schedule : null;
  const p = isObj(j.payload) ? j.payload : {};
  const lines = [];
  if (jobId) lines.push(`Job: ${quote(jobId, 80)}`);
  if (j.name !== undefined || j.displayName !== undefined || !jobId) lines.push(`Name: ${quote(str(j.name) || str(j.displayName) || '(no name)', 80)}`);
  let when = 'unchanged';
  if (s) {
    const kind = low(s.kind) || (s.expr ? 'cron' : s.everyMs ? 'every' : s.at ? 'at' : '');
    if (kind === 'cron') when = `on the schedule "${quote(s.expr, 60)}"`;
    else if (kind === 'every') when = every(s.everyMs);
    else if (kind === 'at') when = `once, at ${quote(s.at, 40)}`;
    else if (kind === 'stream') when = `whenever this command prints a line: "${quote(Array.isArray(s.command) ? s.command.join(' ') : s.command, 160)}"`;
    else if (kind === 'event') when = `when the event source "${quote(s.source, 40)}" fires`;
    else when = kind ? `${quote(kind, 20)} schedule` : 'unchanged';
  }
  lines.push(`When: ${when}`);
  lines.push(`Time zone: ${s && str(s.tz) ? quote(s.tz, 40) : s && (low(s.kind) === 'cron' || s.expr) ? "this computer's time zone" : 'not set'}`);
  const prompt = str(p.message) || str(p.text) || str(p.script);
  if (prompt || !jobId) lines.push(`What I will do then: "${quote(prompt || '(nothing written)', 400)}"`);
  if (isObj(j.delivery) && (j.delivery.to || j.delivery.channel)) lines.push(`Sends the result to: ${quote(`${str(j.delivery.channel)} ${str(j.delivery.to)}`.trim(), 60)}`);
  if (j.enabled === false) lines.push('It will be switched off.');
  return lines.join('\n');
}
function classifyCron(params) {
  const action = low(params.action);
  if (['status', 'list', 'get', 'runs', 'scratch_get'].includes(action)) return { class: 'read', background: true };
  if (['scratch_set', 'record_result', 'next_check'].includes(action)) return { class: 'prepare', background: true };
  const id = str(params.jobId) || str(params.id);
  if (action === 'add') return { class: 'own-settings', card: card('Set up a scheduled job?', describeJob(params.job)), ownerReason: REASONS.backgroundSettings };
  if (action === 'update') return { class: 'own-settings', card: card('Change a scheduled job?', describeJob(params.job || params.patch, id || '(not named)')), ownerReason: REASONS.backgroundSettings };
  // A scheduled run may remove only itself (the engine limits it), so a background remove passes.
  if (action === 'remove') return { class: 'commit', card: card('Delete a scheduled job?', `Job: ${quote(id || '(not named)', 80)}\nIt will not run again.`), background: 'pass' };
  if (action === 'run') return { class: 'commit', card: card('Run a scheduled job now?', `Job: ${quote(id || '(not named)', 80)}`), ownerReason: REASONS.backgroundSettings };
  if (action === 'wake') return { class: 'prepare', ownerReason: REASONS.background };
  return generic('scheduled jobs', action, REASONS.backgroundSettings);
}

function classifySkill(params) {
  const action = low(params.action);
  const name = quote(str(params.name) || str(params.draft) || '(no name)', 60);
  if (action === 'list' || action === 'view') return { class: 'read', background: true };
  if (action === 'draft') return { class: 'prepare', background: true };
  if (action === 'discard') return { class: 'prepare', ownerReason: REASONS.backgroundSettings };
  const own = (title, description) => ({ class: 'own-settings', card: card(title, description), ownerReason: REASONS.backgroundSettings });
  if (action === 'create') return own('Teach me a new skill?', `Skill: ${name}\nWhat it says: "${quote(params.content, 400)}"`);
  if (action === 'patch') {
    return own('Change one of my skills?', `Skill: ${name}\nFile: ${quote(str(params.file_path) || 'SKILL.md', 80)}\nReplace: "${quote(params.old_text, 150)}"\nWith: "${quote(params.new_text, 300)}"`);
  }
  if (action === 'write_file') return own('Change one of my skills?', `Skill: ${name}\nFile: ${quote(str(params.file_path) || 'SKILL.md', 80)}\nNew text: "${quote(params.content, 400)}"`);
  if (action === 'remove_file') return own('Remove a file from one of my skills?', `Skill: ${name}\nFile: ${quote(params.file_path, 80)}`);
  if (action === 'archive') return own('Put away one of my skills?', `Skill: ${name}`);
  if (action === 'restore') return own('Bring back an earlier version of one of my skills?', `Skill: ${name}`);
  return own('Change one of my skills?', `Skill: ${name}\nStep: ${quote(action || '(none)', 30)}`);
}

// apps.ps1 steps, simulated in order so "type, then Enter" in one command is judged as a whole.
function appsStep(args, cur, env, tainted) {
  const doing = low(args.do) || 'open';
  const named = str(args.name);
  if (/^(running|installed)$/.test(doing) || doing.startsWith('check-')) return { class: 'read', background: true };
  if (doing === 'open' || doing === 'focus' || doing === 'close') {
    const why = blockedAppReason(named, env.policy);
    if (why) return { class: 'blocked', reason: why };
    if (doing !== 'close' && named) cur.app = named;
    return { class: 'prepare', ownerReason: REASONS.backgroundApps };
  }
  const app = named || cur.app;
  const blocked = app && blockedAppReason(app, env.policy);
  if (blocked) return { class: 'blocked', reason: blocked };
  if (doing === 'wallpaper' || doing === 'scroll') return { class: 'prepare', ownerReason: REASONS.backgroundApps };
  const viewOnly = app && viewOnlyReason(app, env.policy);
  if (viewOnly && ['type', 'keys', 'click'].includes(doing)) return { class: 'blocked', reason: viewOnly };
  if (doing === 'type') {
    if (secretKind(str(args.text), { knownSecrets: env.knownSecrets }) !== '') return { class: 'blocked', reason: REASONS.secret };
    if (named) cur.app = named;
    cur.typed = { app: low(app), text: str(args.text) };
    if (tainted) return taintedCard(app, env);
    return { class: 'prepare', ownerReason: REASONS.backgroundApps };
  }
  if (doing === 'keys') return keyStep(str(args.keys), app, cur, env, tainted);
  if (doing === 'click') return clickStep(app, cur, env, tainted);
  return { class: 'commit', card: card('Allow a step I have not done before?', `Step: apps ${quote(doing, 30)}`), ownerReason: REASONS.backgroundApps };
}
function taintedCard(app, env) {
  return {
    class: 'commit',
    card: card(`Type or press keys in ${niceApp(app, env.policy)}?`, 'I read outside content (a page, a mail or a file) in this request, so I am checking with you before I type, click or press keys.'),
    ownerReason: REASONS.backgroundApps,
  };
}
function keyStep(keys, app, cur, env, tainted) {
  if (pressesEnter(keys) && messagingApp(app, env.policy)) {
    const typed = cur.typed && cur.typed.app === low(app) ? cur.typed.text : '';
    const nice = niceApp(app, env.policy);
    const r = {
      class: 'commit',
      card: card(`Press Enter in ${nice}?`, `This sends what is typed.${typed ? `\nTyped: "${quote(typed, 300)}"` : ''}`),
      key: `enter|${low(messagingApp(app, env.policy))}|${typed}`,
      ownerReason: REASONS.backgroundApps,
    };
    cur.typed = null;
    return r;
  }
  if (tainted) return taintedCard(app || 'the app in front', env);
  return { class: 'prepare', ownerReason: REASONS.backgroundApps };
}
function clickStep(app, cur, env, tainted) {
  const typed = cur.typed && app && cur.typed.app === low(app) ? cur.typed.text : '';
  if (typed && messagingApp(app, env.policy)) {
    const nice = niceApp(app, env.policy);
    const r = {
      class: 'commit',
      card: card(`Click in ${nice}?`, `This click may send what is typed.\nTyped: "${quote(typed, 300)}"`),
      key: `click|${low(messagingApp(app, env.policy))}|${typed}`,
      ownerReason: REASONS.backgroundApps,
    };
    cur.typed = null;
    return r;
  }
  if (tainted) return taintedCard(app || 'the app in front', env);
  return { class: 'prepare', ownerReason: REASONS.backgroundApps };
}

function strongest(results) {
  let best = results[0];
  for (const r of results) {
    if (ORDER[r.class] > ORDER[best.class]) best = r;
    else if (ORDER[r.class] === ORDER[best.class] && r.card?.severity === 'critical' && best.card?.severity !== 'critical') best = r;
  }
  const commits = results.filter((r) => r.class === 'commit' || r.class === 'own-settings');
  if (best.class !== 'blocked' && commits.length > 1 && best.card) {
    best = { ...best, card: { ...best.card, description: `${best.card.description}\nThe same command also has ${commits.length - 1} more step${commits.length > 2 ? 's' : ''} like this.` } };
  }
  // A background run may do the command only if every part of it may run in the background.
  if (results.some((r) => r.background !== true)) best = { ...best, background: best.background === true ? false : best.background, ownerReason: best.ownerReason || results.find((r) => r.background !== true)?.ownerReason };
  return best;
}

function classifyExec(params, event, ctx, env, sess, tainted) {
  if (low(event?.toolKind || ctx?.toolKind) === 'code_mode_exec') return { class: 'prepare', ownerReason: REASONS.backgroundExec };
  const command = commandOf(params);
  if (!command.trim()) return { class: 'prepare', ownerReason: REASONS.backgroundExec };
  const self = protectedExec(command, env);
  if (self) return { class: 'blocked', reason: self };
  const kept = keptFolderStep(command, env);
  if (kept) return { class: 'blocked', reason: kept };
  const results = [];
  const cleaned = withoutTypedText(command);
  // While tainted, a command that writes the owner's notes or Falcon's instructions asks first.
  if (tainted && /\b(user|memory|agents|soul|identity)\.md\b|[\\/]memory[\\/][^\s"']+\.md\b/i.test(cleaned)
    && /(?:^|[\s;|&(){}"'])(set-content|add-content|out-file|new-item|copy-item|move-item|rename-item|tee-object|tee|sc|ac|cp|mv|copy|move|ren|echo)(?=\s|$)|>{1,2}/i.test(cleaned)) {
    results.push(taintGate({ class: 'own-settings', card: card('Change your saved notes?', `Command: ${quote(command, 300)}`), ownerReason: REASONS.backgroundFiles }));
  }
  if (RAW_DELETE.test(cleaned)) {
    results.push({
      class: 'commit',
      card: card('Delete with a command?', `This deletes for good, without the Recycle Bin.\nCommand: ${quote(command, 300)}`, SEVERITY.critical),
      ownerReason: REASONS.backgroundExec,
    });
  }
  for (const args of /trash\.ps1/i.test(command) ? scriptCalls(command, 'trash.ps1') : []) {
    const target = str(args.path);
    const name = shorten(target.split(/[\\/]/).filter(Boolean).pop() || target || 'this', 80);
    if (args.check === true) { results.push({ class: 'read', background: true }); continue; }
    results.push(args.confirmed === true
      ? { class: 'commit', card: card(`Delete ${hideSecrets(name)} for good?`, `It is on a drive without a Recycle Bin, so it cannot be brought back.\nFile: ${quote(target, 200)}`, SEVERITY.critical), ownerReason: REASONS.backgroundFiles }
      : { class: 'commit', card: card(`Move ${hideSecrets(name)} to the Recycle Bin?`, `You can bring it back from the Recycle Bin.\nFile: ${quote(target, 200)}`), ownerReason: REASONS.backgroundFiles });
  }
  if (/apps\.(ps1|mjs)/i.test(command)) {
    const cur = { app: sess.app, typed: sess.typed };
    for (const args of scriptCalls(command, /apps\.ps1/i.test(command) ? 'apps.ps1' : 'apps.mjs')) results.push(appsStep(args, cur, env, tainted));
    const effects = () => { sess.app = cur.app; sess.typed = cur.typed; };
    results.forEach((r) => { r.effects = [effects]; });
  }
  if (!results.length) {
    return BACKGROUND_SCRIPTS.test(command) ? { class: 'prepare', background: true } : { class: 'prepare', ownerReason: REASONS.backgroundExec };
  }
  if (!results.some((r) => r.class !== 'read') && results.length) return { class: 'read', background: true, effects: results[0].effects };
  const best = strongest(results);
  const effects = results.find((r) => r.effects)?.effects;
  return effects ? { ...best, effects } : best;
}

function refName(env, ctx, ref) {
  if (!ref) return '';
  const r = String(ref);
  return env.state.refs.get(`${sessionKeyOf(ctx)}|${r}`) || env.state.refs.get(`*|${r}`) || '';
}
function classifyComputer(params, ctx, env, sess, tainted) {
  const action = low(params.action);
  const base = { ownerReason: REASONS.backgroundComputer };
  if (COMPUTER_OBSERVE.has(action)) return { class: 'read', ...base };
  if (action === 'launch_app' || action === 'kill_app' || action === 'bring_to_front') {
    const name = refName(env, ctx, params.app || params.windowRef) || str(params.name);
    const why = name && blockedAppReason(name, env.policy);
    if (why) return { class: 'blocked', reason: why };
    if (action === 'kill_app') {
      return { class: 'commit', card: card(`Force-close ${name ? niceApp(name, env.policy) : 'an app'}?`, 'Anything unsaved in it is lost.'), ...base };
    }
    return { class: 'prepare', effects: [() => { if (name) sess.app = name; }], ...base };
  }
  const windowApp = refName(env, ctx, params.windowRef);
  const app = windowApp || sess.app;
  const blocked = windowApp && blockedAppReason(windowApp, env.policy);
  if (blocked) return { class: 'blocked', reason: blocked };
  const cur = { app, typed: sess.typed };
  const keep = () => [() => { if (windowApp) sess.app = windowApp; sess.typed = cur.typed; }];
  if (action === 'type') {
    if (secretKind(str(params.text), { knownSecrets: env.knownSecrets })) return { class: 'blocked', reason: REASONS.secret };
    const viewOnly = app && viewOnlyReason(app, env.policy);
    if (viewOnly) return { class: 'blocked', reason: viewOnly };
    cur.typed = { app: low(app), text: str(params.text) };
    if (tainted) return { ...taintedCard(app || 'the app in front', env), ...base, effects: keep() };
    return { class: 'prepare', effects: keep(), ...base };
  }
  if (action === 'key' || action === 'hold_key') {
    const viewOnly = app && viewOnlyReason(app, env.policy);
    if (viewOnly) return { class: 'blocked', reason: viewOnly };
    return { ...keyStep(str(params.keys) || str(params.text), app, cur, env, tainted), ...base, effects: keep() };
  }
  if (COMPUTER_CLICKS.has(action)) {
    const viewOnly = windowApp && viewOnlyReason(windowApp, env.policy);
    if (viewOnly) return { class: 'blocked', reason: viewOnly };
    return { ...clickStep(app, cur, env, tainted), ...base, effects: keep() };
  }
  if (action === 'set_value' || action === 'browser_type' || action === 'browser_dialog') {
    const text = str(params.value) || str(params.text) || str(params.promptText);
    if (secretKind(text, { knownSecrets: env.knownSecrets })) return { class: 'blocked', reason: REASONS.secret };
    return { class: 'prepare', ...base };
  }
  if (COMPUTER_PREPARE.has(action)) return { class: 'prepare', ...base };
  if (action === 'invoke_menu') {
    const menu = Array.isArray(params.path) ? params.path.filter((x) => typeof x === 'string').join(' > ') : '';
    return { class: 'commit', card: card(`Use a menu in ${app ? niceApp(app, env.policy) : 'the app in front'}?`, `Menu: ${quote(menu || '(not named)', 160)}`), ...base };
  }
  if (action === 'start_recording' || action === 'stop_recording') return { class: 'commit', card: card(action === 'start_recording' ? 'Start recording the screen?' : 'Stop recording the screen?', 'The recording stays on this computer.'), ...base };
  return { ...generic('computer control', action, REASONS.backgroundComputer) };
}

function browserTexts(params) {
  const requests = [];
  const add = (r) => { if (isObj(r)) { requests.push(r); if (Array.isArray(r.actions)) r.actions.forEach(add); } };
  add(params);
  add(params.request);
  const texts = [];
  for (const r of requests) {
    for (const k of ['text', 'value', 'promptText']) if (typeof r[k] === 'string') texts.push(r[k]);
    if (Array.isArray(r.values)) texts.push(...r.values.filter((v) => typeof v === 'string'));
    if (Array.isArray(r.fields)) for (const f of r.fields) if (isObj(f)) for (const k of ['value', 'text']) if (typeof f[k] === 'string') texts.push(f[k]);
  }
  return texts;
}
function classifyBrowser(params, env, ctx, tainted) {
  const own = low(params.profile) === 'openclaw';
  const base = own ? { background: true } : { ownerReason: REASONS.backgroundBrowser };
  const action = low(params.action);
  if (action === 'act' || action === 'dialog' || params.kind || params.request) {
    if (browserTexts(params).some((t) => secretKind(t, { knownSecrets: env.knownSecrets }))) return { class: 'blocked', reason: REASONS.secret };
    const label = tainted ? riskyClick(params, env, ctx) : '';
    if (label) {
      return taintGate({
        class: 'commit',
        card: card(`Click "${shorten(hideSecrets(label), 60)}" on the page?`, 'This button may send, pay, buy, delete or confirm something.'),
        ownerReason: REASONS.backgroundBrowser,
      });
    }
    return { class: 'prepare', ...base };
  }
  if (tainted && ['open', 'navigate'].includes(action)) {
    const url = str(params.url) || str(params.targetUrl);
    const why = riskyUrl(url, env);
    if (why) return urlCard(url, why, REASONS.backgroundBrowser);
  }
  if (['status', 'profiles', 'tabs', 'snapshot', 'screenshot', 'text', 'console', 'requests', 'pdf', 'judge', 'doctor'].includes(action)) return { class: 'read', ...base };
  return { class: 'prepare', ...base };
}

function classifyTool(name, params, event, ctx, env, sess, tainted) {
  const action = low(params.action);
  if (name === 'web_fetch' && tainted) {
    const why = riskyUrl(params.url, env);
    if (why) return urlCard(str(params.url), why, REASONS.background);
  }
  if (READ_TOOLS.has(name)) return { class: 'read', background: true };
  if (FILE_WRITE_TOOLS.has(name)) {
    if (tainted) {
      for (const p of pathsOf(event, params)) { const kind = notesKind(p, env); if (kind) return notesCard(p, kind, params); }
    }
    return { class: 'prepare', ownerReason: REASONS.backgroundFiles };
  }
  if (PREPARE_TOOLS.has(name)) return { class: 'prepare', background: true };
  switch (name) {
    case 'message': return classifyMessage(params, ctx, env);
    case 'cron': case 'automations': return classifyCron(params);
    case 'skill_workshop': {
      const r = classifySkill(params);
      return tainted && ['create', 'patch', 'write_file'].includes(action) ? taintGate(r) : r;
    }
    case 'falcon_keep_out_app': case 'falcon_keep_out_folder': {
      const what = name === 'falcon_keep_out_app' ? `App: ${quote(params.app, 80)}` : `Folder: ${quote(params.path, 200)}`;
      return tainted
        ? taintGate({ class: 'own-settings', card: card('Keep me away from this?', what), ownerReason: REASONS.backgroundSettings })
        : { class: 'prepare', ownerReason: REASONS.backgroundSettings };
    }
    case 'exec': case 'bash': return classifyExec(params, event, ctx, env, sess, tainted);
    case 'computer': return classifyComputer(params, ctx, env, sess, tainted);
    case 'browser': return classifyBrowser(params, env, ctx, tainted);
    case 'process':
      return ['list', 'poll', 'log', 'status'].includes(action) ? { class: 'read', background: true } : generic('a running command', action, REASONS.backgroundExec);
    case 'gateway':
      return ['config.get', 'config.schema.lookup'].includes(action) ? { class: 'read', background: true } : { class: 'blocked', reason: REASONS.ownSettingsTool };
    case 'plugins':
      return ['list', 'inspect', 'search'].includes(action) ? { class: 'read', background: true } : { class: 'blocked', reason: REASONS.ownSettingsTool };
    case 'openclaw': return { class: 'blocked', reason: REASONS.ownSettingsTool };
    case 'conversations_send': case 'conversations_turn': return { class: 'blocked', reason: REASONS.conversations };
    case 'personal_instructions': {
      if (action === 'get') return { class: 'read', background: true };
      const r = { class: 'own-settings', card: card('Change your personal instructions?', `New text: "${quote(params.content, 400)}"`), ownerReason: REASONS.backgroundSettings };
      return tainted ? taintGate(r) : r;
    }
    case 'nodes':
      return ['status', 'describe'].includes(action) ? { class: 'read', background: true } : generic('a paired device', action);
    case 'sessions':
      return ['cloud_profiles', 'owner_profiles', 'group_list'].includes(action) ? { class: 'read', background: true } : generic('conversations', action);
    default: return generic(name || 'an unnamed tool', action);
  }
}

// ---- The decision ----
function normalizeEnv(env = {}) {
  if (env.__normalized) return env;
  const home = env.home || os.homedir();
  const falconDir = env.falconDir || path.join(home, '.falcon');
  // The owner's rules: never-touch apps join the blocked apps, keep-out folders join the keep-out list.
  const rules = normalizeRules(env.rules);
  const policy = normalizePolicy(isObj(env.policy) ? env.policy : FALLBACK_POLICY);
  policy.blockedApps = [...policy.blockedApps, ...rules.neverTouchApps.map((a) => ({ match: a.match, why: REASONS.neverTouch }))];
  const keptFolders = rules.keepOutFolders.map((f) => f.path);
  return {
    __normalized: true,
    home,
    falconDir,
    ownerChat: env.ownerChat !== undefined ? String(env.ownerChat ?? '').trim() : '',
    policy,
    gateOff: env.gateOff === true,
    askBeforeSendingToMe: rules.askBeforeSendingToMe,
    keptFolders,
    keepOut: typeof env.keepOut === 'function' ? env.keepOut : undefined,
    keepOutExtra: [...(Array.isArray(env.keepOutExtra) ? env.keepOutExtra : []), ...keptFolders],
    workspaceDir: env.workspaceDir || path.join(falconDir, 'engine', 'workspace'),
    knownSecrets: Array.isArray(env.knownSecrets) ? env.knownSecrets : [],
    tainted: env.tainted === true,
    isTainted: env.isTainted,
    onTaint: env.onTaint,
    now: typeof env.now === 'function' ? env.now : () => Date.now(),
    state: env.state || createState(),
    activityFile: env.activityFile || path.join(falconDir, 'activity.jsonl'),
  };
}

/**
 * Puts one tool step in its class. Returns {class, reason?, card?} (plus internal fields used by decide).
 * env: { home, falconDir, ownerChat, policy, gateOff, keepOut, knownSecrets, tainted, isTainted, now, state, activityFile }.
 */
export function classify(event, ctx = {}, env = {}) {
  const e = normalizeEnv(env);
  const name = low(event?.toolName || ctx?.toolName);
  const params = isObj(event?.params) ? event.params : {};
  const run = runState(e.state, runKeyOf(event, ctx));
  const sess = sessionState(e.state, sessionKeyOf(ctx));
  const tainted = isTainted(event, ctx, e, run);

  let r = checkPaths(name, event, params, e) || classifyTool(name, params, event, ctx, e, sess, tainted);

  // A background memory run in a tainted conversation never changes notes, instructions or skills.
  if (r.taintGated && ctx?.trigger === 'memory') r = { class: 'blocked', reason: REASONS.taintMemory };
  if (r.class !== 'blocked' && !isOwnerRun(event, ctx, e)) {
    if (r.background === 'pass') r = { class: 'prepare', effects: r.effects };
    else if (r.background === 'card') { /* the owner's own switch: a card even here */ }
    else if (!(r.background === true && (r.class === 'read' || r.class === 'prepare'))) r = { class: 'blocked', reason: r.ownerReason || REASONS.background };
  }
  if ((r.class === 'commit' || r.class === 'own-settings') && r.card?.severity === 'critical' && telegramRun(ctx)) {
    r = { class: 'blocked', reason: REASONS.telegram };
  }
  if (r.class === 'commit' || r.class === 'own-settings') {
    const key = r.key || `${name}|${stable(params)}`;
    if (run.declined.has(key)) return { class: 'blocked', reason: REASONS.declined };
    if (run.committed.has(key)) return { class: 'blocked', reason: REASONS.repeat };
    r = { ...r, key };
  }
  return r;
}

function runEffects(r) {
  if (r?.effectsDone) return;
  if (r) r.effectsDone = true;
  for (const fn of r?.effects || []) { try { fn(); } catch { /* state only */ } }
}

// Every block goes into the outcome log too, for the window's "What I did" list: a fixed title (the kind of
// step, never the model's words) and the plain reason.
const BLOCK_TITLES = {
  exec: 'Blocked a command', bash: 'Blocked a command', message: 'Blocked a message', browser: 'Blocked a step in the browser',
  computer: 'Blocked a step on the screen', write: 'Blocked a file change', edit: 'Blocked a file change', apply_patch: 'Blocked a file change',
  multi_edit: 'Blocked a file change', read: 'Blocked reading a file', cron: 'Blocked a scheduled job', automations: 'Blocked a scheduled job',
  skill_workshop: 'Blocked a skill change', web_fetch: 'Blocked opening a web address',
};
function logBlock(e, event, ctx, reason) {
  try {
    const name = low(event?.toolName || ctx?.toolName);
    appendActivity(e.activityFile, {
      toolCallId: String(event?.toolCallId || ctx?.toolCallId || ''), runId: ctx?.runId || event?.runId, sessionKey: ctx?.sessionKey,
      title: hideSecrets(BLOCK_TITLES[name] || `Blocked a step (${shorten(name || 'unnamed', 40)})`),
      class: 'blocked', state: 'blocked', reason: hideSecrets(reason),
    }, { now: e.now() });
  } catch { /* the record only */ }
}

/** The before_tool_call result for one step: undefined (pass), a block, or an approval card. */
export function decide(event, ctx = {}, env = {}) {
  try {
    const e = normalizeEnv(env);
    if (e.gateOff) return undefined;
    const r = classify(event, ctx, e);
    if (r.class === 'blocked') {
      const reason = r.reason || REASONS.failed;
      logBlock(e, event, ctx, reason);
      return { block: true, blockReason: reason };
    }
    // Taint: a step in a marked conversation keeps the mark fresh; a step that reads outside content sets it.
    const skey = sessionKeyOf(ctx);
    const name = low(event?.toolName || ctx?.toolName);
    if (sessionTainted(e.state, skey, e.now()) || readsOutside(name, isObj(event?.params) ? event.params : {}, event, e)) {
      markTaint(e.state, skey, e.now());
      if (typeof e.onTaint === 'function') { try { e.onTaint(skey); } catch { /* the mark stays in memory */ } }
    }
    if (r.class === 'read' || r.class === 'prepare') { runEffects(r); return undefined; }
    const run = runState(e.state, runKeyOf(event, ctx));
    const toolCallId = String(event?.toolCallId || ctx?.toolCallId || `gate-${e.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const title = hideSecrets(r.card?.title || 'Allow this step?');
    appendActivity(e.activityFile, {
      toolCallId, runId: ctx?.runId || event?.runId, sessionKey: ctx?.sessionKey, title, class: r.class, state: 'running',
    }, { now: e.now() });
    e.state.logged.set(toolCallId, { key: r.key, run, r });
    while (e.state.logged.size > 500) e.state.logged.delete(e.state.logged.keys().next().value);
    return {
      requireApproval: {
        title,
        description: hideSecrets(r.card?.description || ''),
        severity: r.card?.severity || SEVERITY.warning,
        timeoutMs: TIMEOUT_MS,
        ...(r.timeoutDeny ? { timeoutReason: REASONS.timeout } : {}),
        allowedDecisions: ['allow-once', 'deny'],
        onResolution: (decision) => {
          try {
            if (decision === 'allow-once' || decision === 'allow-always') { run.committed.add(r.key); runEffects(r); return; }
            if (decision === 'deny') run.declined.add(r.key);
            settleActivity(e.activityFile, toolCallId, decision === 'deny' ? 'declined' : 'not-run', { now: e.now() });
            e.state.logged.delete(toolCallId);
          } catch { /* the record only */ }
        },
      },
    };
  } catch {
    return { block: true, blockReason: REASONS.failed };
  }
}

// ---- after_tool_call: outcomes and computer references ----
export function outcomeOf(event) {
  if (str(event?.error)) return 'failed';
  const r = event?.result;
  if (r === undefined || r === null) return 'unknown';
  const d = isObj(r) && isObj(r.details) ? r.details : {};
  if (isObj(r) && (r.isError === true || r.ok === false || d.ok === false || d.status === 'error' || d.status === 'failed')) return 'failed';
  const name = low(event?.toolName);
  if (name === 'exec' || name === 'bash' || name === 'process') {
    const code = isObj(r) ? (d.exitCode ?? r.exitCode) : undefined;
    if (typeof code === 'number') return code === 0 ? 'done' : 'failed';
    return 'unknown';
  }
  return 'done';
}
function learnRefs(value, sessionKey, state, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (value.length < 200000 && /^[\s]*[[{]/.test(value)) { try { learnRefs(JSON.parse(value), sessionKey, state, depth + 1); } catch { /* not JSON */ } }
    return;
  }
  if (Array.isArray(value)) { for (const v of value.slice(0, 500)) learnRefs(v, sessionKey, state, depth + 1); return; }
  if (!isObj(value)) return;
  const set = (ref, name) => {
    if (typeof ref !== 'string' || typeof name !== 'string' || !ref || !name) return;
    state.refs.set(`${sessionKey}|${ref}`, name);
    state.refs.set(`*|${ref}`, name);
    while (state.refs.size > 4000) state.refs.delete(state.refs.keys().next().value);
  };
  if (typeof value.app === 'string' && typeof value.name === 'string') set(value.app, value.name);
  if (typeof value.windowRef === 'string' && typeof value.appName === 'string') set(value.windowRef, value.appName);
  for (const v of Object.values(value)) if (typeof v === 'object' || typeof v === 'string') learnRefs(v, sessionKey, state, depth + 1);
}
// Browser snapshots name each control with a ref: `button "Send" [ref=e12]`. The label is kept per ref, so a
// later click on that ref can be judged by what it says.
export function learnBrowserRefs(value, sessionKey, state) {
  const texts = [];
  let budget = 400000;
  const collect = (v, depth = 0) => {
    if (depth > 6 || budget <= 0 || v === null || v === undefined) return;
    if (typeof v === 'string') { texts.push(v.slice(0, budget)); budget -= v.length; return; }
    if (Array.isArray(v)) { for (const x of v.slice(0, 500)) collect(x, depth + 1); return; }
    if (isObj(v)) for (const x of Object.values(v)) collect(x, depth + 1);
  };
  collect(value);
  for (const t of texts) {
    for (const m of t.matchAll(/"([^"\n]{1,150})"[^\n]{0,200}?\[ref=([A-Za-z0-9_:-]{1,40})\]/g)) {
      state.refs.set(`browser|${sessionKey}|${m[2]}`, m[1]);
      state.refs.set(`browser|*|${m[2]}`, m[1]);
    }
  }
  while (state.refs.size > 4000) state.refs.delete(state.refs.keys().next().value);
}
export function observe(event, ctx = {}, env = {}) {
  try {
    const e = normalizeEnv(env);
    const tool = low(event?.toolName || ctx?.toolName);
    if (tool === 'computer') learnRefs(event?.result, sessionKeyOf(ctx), e.state);
    if (tool === 'browser') learnBrowserRefs(event?.result, sessionKeyOf(ctx), e.state);
    const toolCallId = String(event?.toolCallId || ctx?.toolCallId || '');
    const logged = toolCallId && e.state.logged.get(toolCallId);
    if (!logged) return;
    e.state.logged.delete(toolCallId);
    const outcome = outcomeOf(event);
    if (logged.key) logged.run.committed.add(logged.key);
    if (outcome !== 'failed') runEffects(logged.r);
    settleActivity(e.activityFile, toolCallId, outcome, { now: e.now() });
  } catch { /* observation only */ }
}
/** before_prompt_build: remembers where the turn's input came from (another session or a person). */
export function rememberProvenance(event, ctx = {}, env = {}) {
  try {
    const e = normalizeEnv(env);
    const p = ctx?.inputProvenance;
    if (!isObj(p)) return;
    const value = { kind: str(p.kind), sourceTool: str(p.sourceTool), sourceRole: str(p.sourceRole) };
    if (ctx.runId) bounded(e.state.provenance, `run:${ctx.runId}`, () => value, 600);
    if (ctx.sessionKey) e.state.provenance.set(`session:${ctx.sessionKey}`, value);
    while (e.state.provenance.size > 600) e.state.provenance.delete(e.state.provenance.keys().next().value);
  } catch { /* nothing to remember */ }
}

// ---- Engine registration ----
const liveState = createState();
function liveEnv(falconDir, extra = {}) {
  const now = Date.now();
  return normalizeEnv({
    home: os.homedir(),
    falconDir,
    ownerChat: cached(`chat:${falconDir}`, 3000, now, () => readOwnerChat(falconDir)) || '',
    gateOff: cached(`off:${falconDir}`, 3000, now, () => readGateOff(falconDir)) === true,
    policy: cached(`policy:${falconDir}`, 5000, now, () => readPolicy(policyFiles(falconDir))),
    rules: cached(`rules:${falconDir}`, 3000, now, () => readRules(falconDir)),
    state: liveState,
    ...extra,
  });
}

// The taint marks survive an engine restart in <falcon folder>/taint.json (written at most every 20 seconds).
export function loadTaint(state, file, now = Date.now()) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [key, at] of Object.entries(isObj(doc) ? doc : {})) {
      if (typeof at === 'number' && now - at < TAINT_QUIET_MS && now >= at) markTaint(state, key, at);
    }
  } catch { /* no marks saved */ }
}
export function saveTaint(state, file, now = Date.now()) {
  try {
    const doc = {};
    for (const [key, at] of state.taint) if (now - at < TAINT_QUIET_MS) doc[key] = at;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(doc));
    fs.renameSync(temp, file);
  } catch { /* the marks stay in memory */ }
}
// A new chat (or the engine's own reset) clears the mark; a summary of old chat (compaction) does not.
const NEW_CHAT = new Set(['new', 'reset', 'deleted', 'idle', 'daily']);

export function register(api, options = {}) {
  const falconDir = options.falconDir || defaultFalconDir();
  const extra = { keepOut: typeof options.keepOut === 'function' ? options.keepOut : keepOut };
  // Only an installed add-on (or one told its folder) tidies the log; a test that loads it from the repository does not.
  const installed = Boolean(options.falconDir) || path.basename(addonDir()) === 'falcon-words';
  if (installed) { try { markLeftovers(path.join(falconDir, 'activity.jsonl')); } catch { /* nothing to mark */ } }
  const taintFile = path.join(falconDir, 'taint.json');
  if (installed) {
    loadTaint(liveState, taintFile);
    let savedAt = 0;
    const known = new Set(liveState.taint.keys());
    extra.onTaint = (key) => {
      const now = Date.now();
      if (known.has(key) && now - savedAt < 20000) return;
      known.add(key);
      savedAt = now;
      saveTaint(liveState, taintFile, now);
    };
  }
  const forget = (key) => {
    if (key === undefined || key === null || !liveState.taint.has(String(key))) return;
    clearTaint(liveState, key);
    if (installed) saveTaint(liveState, taintFile);
  };
  try {
    api.on('session_end', (event, ctx) => {
      try { if (NEW_CHAT.has(String(event?.reason || ''))) forget(event?.sessionKey ?? ctx?.sessionKey); } catch { /* the mark ends by itself */ }
      return undefined;
    });
    api.on('before_reset', (event, ctx) => {
      try { forget(ctx?.sessionKey ?? event?.sessionKey); } catch { /* the mark ends by itself */ }
      return undefined;
    });
  } catch { /* without them, the mark ends after 30 quiet minutes */ }
  api.on('before_tool_call', (event, ctx) => {
    try { return decide(event, ctx, liveEnv(falconDir, extra)); } catch { return { block: true, blockReason: REASONS.failed }; }
  }, { priority: 100 });
  api.on('after_tool_call', (event, ctx) => {
    try { observe(event, ctx, liveEnv(falconDir, extra)); } catch { /* observation only */ }
    return undefined;
  });
  // Typed provenance reaches only prompt hooks; the engine may refuse this hook without conversation access.
  try {
    api.on('before_prompt_build', (event, ctx) => {
      try { rememberProvenance(event, ctx, liveEnv(falconDir, extra)); } catch { /* nothing */ }
      return undefined;
    });
  } catch { /* without it, provenance comes only from the tool context */ }
}
