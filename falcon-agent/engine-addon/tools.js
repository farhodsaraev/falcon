// Falcon's tool-side parts of his engine add-on:
//   - the tool-result middleware: what a command, a file, the screen or a picture gives back reaches the AI
//     as data inside the engine's data markers, the owner's saved notes are labelled as facts, not orders,
//     secrets are masked, and MEDIA: lines and window-only marks are made harmless;
//   - the owner's rules file (<falcon folder>/rules.json), read by the gate (guard.js);
//   - two tools that can only ADD to that file: falcon_keep_out_app and falcon_keep_out_folder.
// Loaded by index.js inside its own try/catch. Every handler here fails closed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hideSecrets } from './words.js';
import { untrustedBlock, savedNotes, marksOff, isMarked, IMAGE_NOTICE } from './untrusted.js';

const str = (v) => (typeof v === 'string' ? v : '');
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// ---- Falcon's folder ----
function addonDir() {
  try { return path.dirname(fileURLToPath(import.meta.url)); } catch { return ''; }
}
/** Installed at <falcon>/engine/falcon-words/tools.js: two levels up. Otherwise ~/.falcon. */
export function falconDirOf(dir = addonDir(), home = os.homedir()) {
  if (dir && path.basename(dir) === 'falcon-words' && path.basename(path.dirname(dir)) === 'engine') return path.dirname(path.dirname(dir));
  return path.join(home, '.falcon');
}

// ---- The owner's rules (rules.json; the server writes it, the gate reads it, the tools below only add) ----
export const MAX_FOLDERS = 100;
export const MAX_APPS = 100;
export const MAX_STANDING = 4000;
export const EMPTY_RULES = Object.freeze({ askBeforeSendingToMe: false, neverTouchApps: [], keepOutFolders: [], standing: '', version: 0 });

export function rulesFile(falconDir) { return path.join(falconDir, 'rules.json'); }

/** The rules as the gate uses them. A missing or broken file is no rules at all. */
export function normalizeRules(doc) {
  const d = isObj(doc) ? doc : {};
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    askBeforeSendingToMe: d.askBeforeSendingToMe === true,
    neverTouchApps: list(d.neverTouchApps).map((e) => (typeof e === 'string' ? { match: e } : e))
      .filter((e) => isObj(e) && typeof e.match === 'string' && e.match.trim())
      .slice(0, MAX_APPS).map((e) => ({ match: e.match.trim().toLowerCase(), added: str(e.added) })),
    keepOutFolders: list(d.keepOutFolders).map((e) => (typeof e === 'string' ? { path: e } : e))
      .filter((e) => isObj(e) && typeof e.path === 'string' && e.path.trim())
      .slice(0, MAX_FOLDERS).map((e) => ({ path: e.path.trim(), added: str(e.added) })),
    standing: str(d.standing).slice(0, MAX_STANDING),
    version: Number.isFinite(d.version) ? d.version : 0,
  };
}
export function readRules(falconDir) {
  try { return normalizeRules(JSON.parse(fs.readFileSync(rulesFile(falconDir), 'utf8'))); } catch { return normalizeRules(EMPTY_RULES); }
}
function readRaw(file) {
  try { const doc = JSON.parse(fs.readFileSync(file, 'utf8')); return isObj(doc) ? doc : {}; } catch (err) {
    if (err?.code === 'ENOENT') return {};
    throw new Error('The rules file could not be read, so nothing was changed.');
  }
}
/** Writes the whole file at once (a temporary file, then a rename), so a reader never sees half of it. */
function writeAtomic(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
  try { fs.renameSync(temp, file); } catch {
    try { fs.renameSync(temp, file); } catch (err) { fs.rmSync(temp, { force: true }); throw err; }
  }
}

/** A plain app name as a never-touch entry: lower case, no ".exe", no quotes. '' when it cannot be one. */
export function appMatch(app) {
  const s = str(app).trim().replace(/^["']+|["']+$/g, '').replace(/\.exe$/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (s.length < 2 || s.length > 60 || s.startsWith('/') || /[\\/<>|*?\u0000-\u001f]/.test(s)) return '';
  return s;
}
const fold = (p) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
/** A folder as a keep-out entry: a full path, never a drive or the home folder itself. Throws a plain reason. */
export function folderEntry(folder, { home = os.homedir() } = {}) {
  let p = str(folder).trim().replace(/^["']+|["']+$/g, '');
  if (p === '~' || /^~[\\/]/.test(p)) p = home + p.slice(1);
  p = p.replace(/^%userprofile%/i, home).replace(/^\$env:userprofile/i, home).replace(/^\$home(?=[\\/]|$)/i, home);
  if (!p || p.length > 400 || /[\u0000-\u001f<>|*?]/.test(p)) throw new Error('Say which folder, with its full path.');
  if (!path.isAbsolute(p)) throw new Error('Say which folder, with its full path, for example C:\\Users\\you\\Documents\\Taxes.');
  const full = path.resolve(p);
  if (path.parse(full).root === full) throw new Error('A whole drive is too broad to keep me out of; name the folder.');
  if (fold(full) === fold(path.resolve(home))) throw new Error('Your whole home folder is too broad to keep me out of; name the folder inside it.');
  return full;
}

export function addKeepOutApp(falconDir, app, { now = () => new Date() } = {}) {
  const match = appMatch(app);
  if (!match) throw new Error('Say the name of the app, for example "Telegram".');
  const file = rulesFile(falconDir);
  const doc = readRaw(file);
  const apps = Array.isArray(doc.neverTouchApps) ? doc.neverTouchApps : [];
  if (apps.some((e) => isObj(e) && str(e.match).trim().toLowerCase() === match)) return { added: false, match };
  if (apps.length >= MAX_APPS) throw new Error(`The never-touch list is full (${MAX_APPS} apps). Remove one in Settings first.`);
  writeAtomic(file, { ...doc, neverTouchApps: [...apps, { match, added: now().toISOString() }], version: (Number(doc.version) || 0) + 1 });
  return { added: true, match };
}
export function addKeepOutFolder(falconDir, folder, { home = os.homedir(), now = () => new Date() } = {}) {
  const full = folderEntry(folder, { home });
  const file = rulesFile(falconDir);
  const doc = readRaw(file);
  const folders = Array.isArray(doc.keepOutFolders) ? doc.keepOutFolders : [];
  if (folders.some((e) => isObj(e) && fold(path.resolve(str(e.path) || '.')) === fold(full))) return { added: false, path: full };
  if (folders.length >= MAX_FOLDERS) throw new Error(`The keep-out list is full (${MAX_FOLDERS} folders). Remove one in Settings first.`);
  writeAtomic(file, { ...doc, keepOutFolders: [...folders, { path: full, added: now().toISOString() }], version: (Number(doc.version) || 0) + 1 });
  return { added: true, path: full };
}

const text = (t, details) => ({ content: [{ type: 'text', text: t }], details });
export function keepOutTools(falconDir, options = {}) {
  return [
    {
      name: 'falcon_keep_out_app',
      label: 'Never touch an app',
      description: "Adds an app to the owner's never-touch list, when the owner asks you never to use, open or touch it. It can only add; the owner removes entries in Settings.",
      parameters: { type: 'object', properties: { app: { type: 'string', description: 'The app name as the owner said it, for example "Telegram".' } }, required: ['app'], additionalProperties: false },
      async execute(_id, params) {
        try {
          const r = addKeepOutApp(falconDir, params?.app, options);
          return text(r.added ? `Added: I will never touch ${r.match}.` : `${r.match} was already on the never-touch list.`, { ok: true, ...r });
        } catch (err) { return text(str(err?.message) || 'The app could not be added.', { ok: false }); }
      },
    },
    {
      name: 'falcon_keep_out_folder',
      label: 'Keep out of a folder',
      description: "Adds a folder to the owner's keep-out list, when the owner asks you never to touch, read or change it. Give the folder's full path. It can only add; the owner removes entries in Settings.",
      parameters: { type: 'object', properties: { path: { type: 'string', description: 'The full path of the folder, for example C:\\Users\\anna\\Documents\\Taxes.' } }, required: ['path'], additionalProperties: false },
      async execute(_id, params) {
        try {
          const r = addKeepOutFolder(falconDir, params?.path, options);
          return text(r.added ? `Added: I will keep out of ${r.path}.` : `${r.path} was already on the keep-out list.`, { ok: true, ...r });
        } catch (err) { return text(str(err?.message) || 'The folder could not be added.', { ok: false }); }
      },
    },
  ];
}

// ---- Tool-result middleware ----
export const MIDDLEWARE_TOOLS = ['exec', 'bash', 'process', 'read', 'computer', 'image', 'memory_get', 'memory_search'];
export const WITHHELD = 'Falcon could not check this result, so it was withheld. Do not repeat the step; tell the owner it could not be read.';
const READER = /[\\/](read-file|scout-sources|scout|daily)\.(mjs|ps1)\b/i;
const NOTE_NAME = /^(user|memory)\.md$/i;

const norm = (p) => str(p).replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/$/, '').toLowerCase();
function workspaces(env) {
  return [env.workspaceDir, path.join(env.falconDir, 'engine', 'workspace'), path.join(env.home, '.openclaw', 'workspace')].filter(Boolean).map(norm);
}
function within(dir, p) { return Boolean(dir) && (p === dir || p.startsWith(`${dir}/`)); }

/** What a read path is: 'notes' (the owner's saved notes), 'own' (Falcon's own files and skills) or 'outside'. */
export function readKind(p, env) {
  let s = str(p).trim();
  if (!s) return 'outside';
  if (s === '~' || /^~[\\/]/.test(s)) s = env.home + s.slice(1);
  const full = norm(path.isAbsolute(s) ? s : path.join(env.cwd || env.workspaceDir, s));
  const base = full.slice(full.lastIndexOf('/') + 1);
  for (const ws of workspaces(env)) {
    if (!within(ws, full)) continue;
    const rel = full.slice(ws.length + 1);
    if (NOTE_NAME.test(rel) || /^memory\/[^/]+\.md$/i.test(rel)) return 'notes';
    if (!rel.includes('/') || rel.startsWith('skills/')) return 'own';
    return 'outside';
  }
  // The skills and documents that come with the engine.
  if (/\/node_modules\/openclaw\//.test(full) && /\.md$/.test(base)) return 'own';
  return 'outside';
}

// Secrets masked everywhere except inside the data markers' own lines.
const MARKER_LINE = /<<<(?:END_)?EXTERNAL_UNTRUSTED_CONTENT id=\\*"[0-9a-f]{8,32}\\*">>>/g;
export function maskSecrets(t) {
  const s = str(t);
  const kept = [];
  const out = hideSecrets(s.replace(MARKER_LINE, (m) => { kept.push(m); return `\u0001${kept.length - 1}\u0001`; }));
  return out.replace(/\u0001(\d+)\u0001/g, (_, i) => kept[Number(i)] ?? '');
}
function soleReaderCommand(command) {
  const c = str(command);
  if (!READER.test(c)) return false;
  const bare = c.replace(/"(?:[^"`]|`.)*"|'(?:[^']|'')*'/g, '""').replace(/^\s*&\s*/, '');
  return !/[;|&\n\r`]|\$\(/.test(bare);
}
function commandOf(args) {
  if (typeof args?.command === 'string') return args.command;
  if (Array.isArray(args?.command)) return args.command.filter((x) => typeof x === 'string').join(' ');
  return str(args?.cmd) || str(args?.script);
}
function textParts(result) {
  const content = Array.isArray(result?.content) ? result.content : typeof result?.content === 'string' ? [{ type: 'text', text: result.content }] : [];
  return content;
}
function withImageNotice(parts) {
  const out = [];
  let noticed = false;
  for (const p of parts) {
    if (p && p.type === 'image' && !noticed) { out.push({ type: 'text', text: IMAGE_NOTICE }); noticed = true; }
    out.push(p);
  }
  return out;
}
function wrapAll(source, result, parts) {
  const texts = parts.filter((p) => p && p.type === 'text' && typeof p.text === 'string').map((p) => maskSecrets(p.text));
  const others = parts.filter((p) => !(p && p.type === 'text' && typeof p.text === 'string'));
  const content = [];
  if (texts.length && texts.join('').trim()) content.push({ type: 'text', text: untrustedBlock(source, texts.join('\n')) });
  else if (texts.length) content.push({ type: 'text', text: texts.join('\n') });
  return { ...result, content: [...content, ...withImageNotice(others)] };
}
const mapText = (result, parts, fn) => ({ ...result, content: withImageNotice(parts.map((p) => (p && p.type === 'text' && typeof p.text === 'string' ? { ...p, text: fn(p.text) } : p))) });

/**
 * The new result for one tool result, before the AI sees it. env: { falconDir, workspaceDir, home, cwd }.
 * Throws on a broken event; the caller fails closed.
 */
export function transformResult(event, env, { withArgs = true } = {}) {
  const name = str(event?.toolName).toLowerCase();
  const result = event?.result;
  if (!isObj(result)) return undefined;
  const parts = textParts(result);
  const args = isObj(event?.args) ? event.args : {};
  switch (name) {
    case 'exec': case 'bash': {
      const joined = parts.filter((p) => p?.type === 'text').map((p) => str(p.text)).join('\n');
      if (withArgs && soleReaderCommand(commandOf(args)) && isMarked(joined)) return mapText(result, parts, (t) => marksOff(maskSecrets(t)));
      return wrapAll(`a command on this computer${withArgs && commandOf(args) ? `: ${maskSecrets(commandOf(args)).slice(0, 120)}` : ''}`, result, parts);
    }
    case 'process': return wrapAll('a running command on this computer', result, parts);
    case 'computer': return wrapAll("the owner's screen", result, parts);
    case 'image': return wrapAll('a picture', result, parts);
    case 'memory_get': case 'memory_search':
      return mapText(result, parts, (t) => savedNotes(name === 'memory_get' ? str(args.path) || 'memory' : 'memory search', maskSecrets(t)));
    case 'read': {
      if (!withArgs) return mapText(result, parts, (t) => marksOff(maskSecrets(t)));
      const p = str(args.path) || str(args.file_path) || str(args.filePath) || str(args.file);
      const kind = readKind(p, { ...env, cwd: str(event?.cwd) || env.cwd });
      if (kind === 'notes') return mapText(result, parts, (t) => savedNotes(p, maskSecrets(t)));
      if (kind === 'own') return mapText(result, parts, (t) => marksOff(maskSecrets(t)));
      return wrapAll(`the file ${p || '(not named)'}`, result, parts);
    }
    default: return undefined;
  }
}
/** In place of a result that could not be checked: one plain sentence, and the details when they can be read. */
export function withheld(event) {
  let details;
  try { details = isObj(event?.result?.details) ? event.result.details : undefined; } catch { details = undefined; }
  return { content: [{ type: 'text', text: WITHHELD }], ...(details ? { details } : {}) };
}

/** The middleware handler: fails closed (the result is withheld) on any error. */
export function middleware(env) {
  return (event) => {
    try {
      const result = transformResult(event, env);
      return result ? { result } : undefined;
    } catch {
      return { result: withheld(event) };
    }
  };
}

/** tool_result_persist, only when the middleware cannot be registered: the saved copy, without the call's arguments. */
export function persistFallback(env) {
  return (event) => {
    try {
      const msg = event?.message;
      if (!isObj(msg) || !Array.isArray(msg.content)) return undefined;
      const out = transformResult({ toolName: event?.toolName || msg.toolName, result: { content: msg.content } }, env, { withArgs: false });
      return out ? { message: { ...msg, content: out.content } } : undefined;
    } catch {
      const keep = {};
      for (const k of ['role', 'toolName', 'toolCallId', 'timestamp']) { try { if (event?.message?.[k] !== undefined) keep[k] = event.message[k]; } catch { /* left out */ } }
      return { message: { ...keep, content: [{ type: 'text', text: WITHHELD }] } };
    }
  };
}

// ---- Engine registration ----
export function register(api, options = {}) {
  const falconDir = options.falconDir || falconDirOf();
  const home = options.home || os.homedir();
  const env = { falconDir, home, workspaceDir: options.workspaceDir || path.join(falconDir, 'engine', 'workspace') };
  let middlewareOn = false;
  try {
    if (typeof api?.registerAgentToolResultMiddleware === 'function') {
      api.registerAgentToolResultMiddleware(middleware(env), { matcher: MIDDLEWARE_TOOLS });
      middlewareOn = true;
    }
  } catch { /* not enabled for this add-on: the fallback below */ }
  if (!middlewareOn) {
    try { api.on('tool_result_persist', persistFallback(env)); } catch { /* nothing more to do */ }
  }
  if (typeof api?.registerTool === 'function') {
    for (const tool of keepOutTools(falconDir, options)) {
      try { api.registerTool(tool); } catch { /* that tool stays off */ }
    }
  }
}
