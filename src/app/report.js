// Adapted from Nod src/server/bug-report.ts, src/server/feedback.ts, src/shared/feedback.ts and src/web/components/feedback-diagnostics.tsx (Apache-2.0); changed: plain JavaScript, no database (Falcon's journal, install log, window errors and engine state instead), the report format renamed falcon-problem-report-v1, no chat text at all, everything through Falcon's shared redactor in report mode, saved as one zip on the Desktop with Falcon's zip writer, the engine's own diagnostics export cleaned once more inside it, and a plain section list for the window.
// "Save a problem report": one file the owner sends to the person who set Falcon up. It holds facts about
// this PC and the last 24 hours, never chat text. Every value is either from a fixed list, a number, an
// alias (s1, s2 for sessions), an age instead of a time, or text masked by the shared redactor.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRedactor, redactText } from './redact.js';
import { zip } from '../../falcon-agent/skills-common/documents/make-document.mjs';

export const REPORT_BYTES = 512 * 1024;
const ENGINE_ZIP_LIMIT = 8 * 1024 * 1024;
const DAY = 86_400_000;

/** What a report holds, in the order the window lists it before saving. */
export const REPORT_SECTIONS = [
  ['system', 'Falcon and engine versions, Windows version, memory and uptime'],
  ['runtime', 'The AI model in use and the engine\'s status'],
  ['settings', 'Your settings as yes/no answers (never the keys themselves)'],
  ['changes', 'The state of personal changes and repairs (not their wording)'],
  ['usage', 'How often each kind of event happened in the last 24 hours'],
  ['failures', 'What failed in the last 24 hours, with how often'],
  ['journal', 'Other events of the last 24 hours (facts only, no chat text)'],
  ['installLog', 'The end of the install log'],
  ['windowErrors', 'The window\'s last errors'],
  ['engineDiagnostics', 'The engine\'s own cleaned diagnostics (engine-diagnostics.zip)'],
];
const PROTECTED = ['failures', 'installLog'];

const PROVIDERS = ['openrouter', 'openai', 'anthropic', 'google', 'chatgpt', 'groq', 'deepseek', 'mistral', 'xai'];
const ENGINE_STATES = ['ready', 'asleep', 'not-set-up', 'updating'];
const REPAIR_PHASES = ['preparing', 'writing', 'testing', 'reviewing', 'fixing', 'switching', 'ready', 'failed', 'stopped', 'refused', 'approved', 'done'];
const CHANGE_STATES = ['applied', 'off', 'tests-failed', 'did-not-fit'];
const ERROR_TYPES = ['error', 'rejection', 'render'];
const ALIASES = { session: 's', sessionkey: 's', sessionid: 's', chat: 'c', chatid: 'c', run: 'r', runid: 'r', turn: 't', turnid: 't' };
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const TEXT_ENTRY = /\.(md|txt|json|jsonl|log|csv|ya?ml)$/i;

export const choice = (value, allowed, fallback = 'unknown') => (typeof value === 'string' && allowed.includes(value) ? value : fallback);
export const amount = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.round(value)) : null);
const bounded = (value, pattern) => (typeof value === 'string' && pattern.test(value) ? value : null);

/** Long text keeps its start and end (Nod's clip): at most about 6000 characters. */
export function clip(value) {
  const encoded = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  return encoded.length <= 6000 ? value : { preview: encoded.slice(0, 4000), tail: encoded.slice(-1500), truncated: true };
}

const MODEL_WORDS = new Set(`gpt claude gemini gemma llama deepseek qwen qwq mistral mixtral codestral devstral phi grok kimi glm
  minimax command nova titan sonnet opus haiku fable mythos mini nano pro max flash lite turbo preview latest instruct chat coder
  code codex reasoner thinking vision large medium small tiny base plus ultra exp experimental it gguf openai anthropic google meta
  mistralai xai ai microsoft amazon cohere moonshotai zai nvidia bedrock vertex us eu global oss free nitro online high low compatible
  openrouter auto chatgpt groq whisper`.split(/\s+/));

/** A model id only when it is made of known model words (so no custom name or path slips in); otherwise null. */
export function modelName(value) {
  return typeof value === 'string' && value.length <= 120 && /^[A-Za-z0-9][\w.:/@-]*$/.test(value)
    && (value.toLowerCase().match(/[a-z]+/g) ?? []).every((word) => word.length <= 2 || MODEL_WORDS.has(word)) ? value : null;
}

/** The report's text cleaner: known secrets and key shapes, then the report mode (home folder, e-mail, card numbers). */
export function reportCleaner(knownSecrets = []) {
  const redactor = createRedactor({ knownSecrets });
  const text = (value) => redactText(redactor.text(String(value ?? '')), { knownSecrets, mode: 'report' });
  const value = (input) => {
    const visit = (item) => {
      if (typeof item === 'string') return text(item);
      if (Array.isArray(item)) return item.map(visit);
      if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([k, v]) => [text(k), visit(v)]));
      return item;
    };
    return visit(redactor.deep(input));
  };
  return { text, value };
}

/** Desktop folder of this user (OneDrive moves it on many PCs). */
export function desktopFolder(home = os.homedir()) {
  return [path.join(home, 'Desktop'), path.join(home, 'OneDrive', 'Desktop')].find((p) => fs.existsSync(p)) || home;
}

// ---- Reading a zip (the engine's export), to clean it before it goes inside the report ----
/** The entries of a plain zip: { name, data } for each stored or deflated file. Throws on anything else. */
export function readZip(buffer) {
  const endAt = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error('not a zip');
  const count = buffer.readUInt16LE(endAt + 10);
  let at = buffer.readUInt32LE(endAt + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buffer.readUInt16LE(at + 10);
    const packedSize = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localAt = buffer.readUInt32LE(at + 42);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    const dataAt = localAt + 30 + buffer.readUInt16LE(localAt + 26) + buffer.readUInt16LE(localAt + 28);
    const packed = buffer.subarray(dataAt, dataAt + packedSize);
    if (method !== 0 && method !== 8) throw new Error('unknown zip method');
    entries.push({ name, data: method === 0 ? Buffer.from(packed) : zlib.inflateRawSync(packed, { maxOutputLength: ENGINE_ZIP_LIMIT }) });
  }
  return entries;
}

/** The engine's export cleaned once more: text files masked in report mode, anything else left out. */
export function cleanEngineZip(buffer, clean) {
  const files = {};
  const left = [];
  let total = 0;
  for (const entry of readZip(buffer)) {
    const name = entry.name.replace(/\\/g, '/');
    if (!TEXT_ENTRY.test(name) || name.split('/').some((p) => p === '..' || !p) || /^[A-Za-z]:/.test(name)) { left.push(clean.text(name)); continue; }
    const text = clean.text(entry.data.toString('utf8'));
    total += Buffer.byteLength(text);
    if (total > ENGINE_ZIP_LIMIT) { left.push(clean.text(name)); continue; }
    files[clean.text(name)] = text;
  }
  if (left.length) files['left-out.txt'] = `Left out by Falcon (not text, or too large):\n${left.join('\n')}\n`;
  return zip(files);
}

function readTail(file, bytes = 48_000) {
  const handle = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(handle);
    const buffer = Buffer.alloc(Math.min(size, bytes));
    fs.readSync(handle, buffer, 0, buffer.length, size - buffer.length);
    // PowerShell transcripts are often UTF-16.
    const text = buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.subarray(2).toString('utf16le')
      : buffer.length > 3 && buffer[1] === 0 && buffer[3] === 0 ? buffer.toString('utf16le') : buffer.toString('utf8');
    return { text, cut: size > buffer.length };
  } finally { fs.closeSync(handle); }
}

/**
 * Builds the report. Everything about this PC is passed in, so checks run on made-up values.
 * @returns {Promise<{ json: string, sections: object }>}
 */
export async function buildReport({
  now = Date.now(), app = {}, engineVersion = '', model = '', provider = '', engineState = 'unknown', settings = {},
  personal = [], repair = null, journal = null, installLogFile = '', windowErrors = [], knownSecrets = [],
  uptimeSeconds = Math.round(process.uptime()), engineDiagnostics = 'unavailable',
} = {}) {
  const clean = reportCleaner(knownSecrets);
  const aliases = new Map();
  const alias = (kind, value) => {
    if ((typeof value !== 'string' && typeof value !== 'number') || value === '') return null;
    let values = aliases.get(kind);
    if (!values) aliases.set(kind, (values = new Map()));
    if (!values.has(value)) values.set(value, `${kind}${values.size + 1}`);
    return values.get(value);
  };
  // Ids become aliases, times become ages, text is masked and clipped.
  const facts = (data) => {
    const visit = (item, key = '') => {
      const prefix = ALIASES[key.toLowerCase().replace(/[-_]/g, '')];
      if (prefix && (typeof item === 'string' || typeof item === 'number')) return alias(prefix, item);
      if (typeof item === 'string') {
        if (ISO_TIME.test(item) && Number.isFinite(Date.parse(item))) return { ageMs: amount(now - Date.parse(item)) };
        return clip(item);
      }
      if (Array.isArray(item)) return item.map((x) => visit(x));
      if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, visit(v, k)]));
      return item;
    };
    return visit(clean.value(data));
  };
  const sections = {};
  const lists = {};
  const mark = (name, status, rows = 0, truncated = false) => { sections[name] = { status, rows, truncated }; };

  // The journal: failures deduplicated with counts, other events as they came, the usage counts of both.
  let coverage = { hours: 24, dropped: 0, truncated: false, unavailable: true };
  let entries = [];
  if (journal) {
    try {
      const snapshot = await journal({ sinceMs: DAY });
      coverage = snapshot.coverage;
      entries = snapshot.entries.filter((e) => e.at <= now + 60_000 && e.at >= now - DAY);
    } catch { /* stays unavailable */ }
  }
  const usage = {};
  for (const entry of entries) usage[entry.event] = (usage[entry.event] || 0) + 1;
  const repeated = new Map();
  const others = [];
  for (const entry of entries) {
    const data = facts(entry.data);
    if (entry.event === 'failure' || entry.event === 'window_error') {
      const error = data?.error || {};
      const key = JSON.stringify([entry.event, data?.what, error.name, error.code, error.status, error.message ?? data?.message]);
      const previous = repeated.get(key);
      repeated.delete(key);
      repeated.set(key, {
        event: entry.event,
        count: (previous?.count ?? 0) + Math.max(1, amount(data?.context?.count) ?? amount(data?.count) ?? 1),
        firstAgeMs: previous?.firstAgeMs ?? amount(now - entry.at),
        lastAgeMs: amount(now - entry.at),
        data,
      });
    } else {
      const last = others.at(-1);
      const same = last && last.event === entry.event && JSON.stringify(last.data) === JSON.stringify(data);
      if (same) { last.count += 1; last.lastAgeMs = amount(now - entry.at); }
      else others.push({ event: entry.event, count: 1, ageMs: amount(now - entry.at), lastAgeMs: amount(now - entry.at), data });
    }
  }
  lists.failures = [...repeated.values()].slice(-150);
  lists.journal = others.slice(-1000);
  const journalStatus = coverage.unavailable && !entries.length ? 'unavailable' : 'collected';
  mark('usage', journalStatus, Object.keys(usage).length);
  mark('failures', journalStatus, lists.failures.length, repeated.size > lists.failures.length);
  mark('journal', journalStatus, lists.journal.length, Boolean(coverage.truncated || coverage.dropped) || others.length > lists.journal.length);

  // The end of the install log: lines with their own times become ages.
  lists.installLog = [];
  if (installLogFile) {
    try {
      const { text, cut } = readTail(installLogFile);
      const lines = text.split(/\r?\n/).slice(cut ? 1 : 0).filter((l) => l.trim());
      lists.installLog = lines.slice(-200).map((line) => {
        const stamp = /^\[?(\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?)\]? ?/.exec(line);
        const at = stamp ? Date.parse(stamp[1].replace(' ', 'T')) : NaN;
        return { ageMs: Number.isFinite(at) ? amount(now - at) : null, line: clean.text(line.slice(stamp?.[0].length ?? 0)).slice(0, 4000) };
      });
      mark('installLog', 'collected', lists.installLog.length, cut || lines.length > 200);
    } catch (error) { mark('installLog', error?.code === 'ENOENT' ? 'not-found' : 'unavailable'); }
  } else mark('installLog', 'not-found');

  // The window's last errors, as it sent them.
  lists.windowErrors = (Array.isArray(windowErrors) ? windowErrors : []).slice(-10).map((e) => ({
    type: choice(e?.type, ERROR_TYPES, 'error'),
    count: Math.max(1, amount(e?.count) ?? 1),
    ageMs: amount(e?.ageMs ?? (Number.isFinite(e?.at) ? now - e.at : null)),
    message: clean.text(String(e?.message || '')).slice(0, 2000),
    ...(e?.stack ? { stack: clip(clean.text(String(e.stack)).slice(0, 8000)) } : {}),
  }));
  mark('windowErrors', 'collected', lists.windowErrors.length);

  const personalStates = {};
  for (const change of Array.isArray(personal) ? personal : []) {
    const state = choice(change?.state, CHANGE_STATES, 'other');
    personalStates[state] = (personalStates[state] || 0) + 1;
  }
  const flags = {};
  for (const [name, value] of Object.entries(settings || {}).slice(0, 40)) {
    if (/^[A-Za-z][\w]{0,40}$/.test(name)) flags[name] = value ? 'yes' : 'no';
  }
  mark('system', 'collected');
  mark('runtime', 'collected');
  mark('settings', 'collected', Object.keys(flags).length);
  mark('changes', 'collected', (Array.isArray(personal) ? personal.length : 0) + (repair ? 1 : 0));
  mark('engineDiagnostics', choice(engineDiagnostics, ['collected', 'unavailable', 'not-supported', 'too-large', 'skipped'], 'unavailable'));

  const family = /^(?:[\w-]+\/)*?(gpt|claude|gemini|llama|deepseek|qwen|mistral|grok|kimi|glm)/i.exec(String(model || ''))?.[1];
  const report = {
    format: 'falcon-problem-report-v1',
    purpose: 'support-debugging',
    generatedAt: new Date(now).toISOString(),
    chatTextIncluded: false,
    system: {
      falcon: bounded(app.version, /^[\w.+-]{1,40}$/),
      engineTestedWith: bounded(app.falconEngine, /^[\w.+-]{1,40}$/),
      engine: bounded(engineVersion, /^[\w.+-]{1,40}$/),
      os: bounded(os.type(), /^[\w .-]{1,40}$/),
      osRelease: bounded(os.release(), /^[\w .+~-]{1,80}$/),
      osVersion: bounded(typeof os.version === 'function' ? os.version() : '', /^[\w .+~()-]{1,80}$/),
      arch: bounded(os.arch(), /^[\w-]{1,20}$/),
      cpus: os.cpus().length,
      memoryMb: Math.round(os.totalmem() / 1_048_576),
      freeMemoryMb: Math.round(os.freemem() / 1_048_576),
      processMemoryMb: Math.round(process.memoryUsage.rss() / 1_048_576),
      node: bounded(process.versions.node, /^[\w.+-]{1,40}$/),
      falconUptimeSeconds: amount(uptimeSeconds),
      computerUptimeSeconds: amount(os.uptime()),
      timeZone: bounded(Intl.DateTimeFormat().resolvedOptions().timeZone, /^[\w+/-]{1,64}$/),
      utcOffsetMinutes: -new Date(now).getTimezoneOffset(),
    },
    runtime: {
      provider: choice(provider, PROVIDERS, provider ? 'other' : 'unknown'),
      modelFamily: family ? family.toLowerCase() : (model ? 'custom' : 'unknown'),
      model: (() => { const id = modelName(model); return id && clean.text(id) === id ? id : null; })(),
      engine: choice(engineState, ENGINE_STATES),
    },
    settings: flags,
    changes: {
      personal: personalStates,
      repair: repair ? { phase: choice(repair.phase, REPAIR_PHASES, 'other'), ageMs: amount(Number.isFinite(repair.startedAt) ? now - repair.startedAt : null) } : null,
    },
    usage,
    coverage: { hours: 24, journal: coverage, truncated: false, sections },
    ...lists,
  };
  // Nod's budget: while too large, drop the oldest row of the largest list (the protected ones last).
  let json = JSON.stringify(report, null, 2);
  while (Buffer.byteLength(json) > REPORT_BYTES) {
    const filled = Object.entries(lists).filter(([, rows]) => rows.length);
    const pool = filled.some(([name]) => !PROTECTED.includes(name)) ? filled.filter(([name]) => !PROTECTED.includes(name)) : filled;
    const largest = pool.sort((a, b) => JSON.stringify(b[1]).length - JSON.stringify(a[1]).length)[0];
    if (!largest) break;
    largest[1].shift();
    sections[largest[0]].truncated = true;
    sections[largest[0]].rows = largest[1].length;
    report.coverage.truncated = true;
    json = JSON.stringify(report, null, 2);
  }
  return { json, sections };
}

/** "Falcon problem report 2026-11-29.zip", or " (2)" and so on when that name is taken. */
export function reportName(folder, now = Date.now()) {
  const d = new Date(now);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  for (let n = 1; n < 100; n++) {
    const name = `Falcon problem report ${date}${n > 1 ? ` (${n})` : ''}.zip`;
    if (!fs.existsSync(path.join(folder, name))) return name;
  }
  return `Falcon problem report ${date} ${d.getTime()}.zip`;
}

const README = `Falcon problem report

This file helps the person who set Falcon up to see what went wrong. It holds facts about this computer and
Falcon's last 24 hours. It holds no conversations. Keys, passwords, e-mail addresses, card numbers and the
Windows user folder are masked.

report.json             versions, Windows, memory, the AI model in use, settings as yes/no, the state of
                        changes and repairs, failures and other events of the last 24 hours (with counts),
                        the end of the install log and the window's last errors
engine-diagnostics.zip  the engine's own diagnostics, cleaned by the engine and again by Falcon (when available)
`;

/**
 * Builds and saves the report zip in `folder` (the Desktop by default). `exportEngine(file)` writes the
 * engine's own diagnostics zip to `file` and resolves true, or false when the engine cannot.
 * @returns {Promise<{ ok: boolean, path?: string, name?: string, sections?: object, error?: string }>}
 */
export async function saveReport({ folder = desktopFolder(), exportEngine = null, tempDir = os.tmpdir(), now = Date.now(), ...options } = {}) {
  let engineZip = null;
  let engineDiagnostics = 'skipped';
  if (exportEngine) {
    const temp = path.join(tempDir, `falcon-engine-diagnostics-${process.pid}-${now}.zip`);
    try {
      if (await exportEngine(temp) && fs.existsSync(temp)) {
        if (fs.statSync(temp).size > ENGINE_ZIP_LIMIT) engineDiagnostics = 'too-large';
        else { engineZip = cleanEngineZip(fs.readFileSync(temp), reportCleaner(options.knownSecrets || [])); engineDiagnostics = 'collected'; }
      } else engineDiagnostics = 'unavailable';
    } catch { engineDiagnostics = 'unavailable'; engineZip = null; }
    finally { try { fs.rmSync(temp, { force: true }); } catch { /* the temp folder is cleaned by Windows */ } }
  }
  try {
    const { json, sections } = await buildReport({ ...options, now, engineDiagnostics });
    const files = { 'README.txt': README, 'report.json': json };
    if (engineZip) files['engine-diagnostics.zip'] = engineZip;
    fs.mkdirSync(folder, { recursive: true });
    const name = reportName(folder, now);
    const file = path.join(folder, name);
    fs.writeFileSync(file, zip(files), { flag: 'wx' });
    return { ok: true, path: file, name, sections };
  } catch {
    return { ok: false, error: 'The problem report could not be saved. Please try again.' };
  }
}
