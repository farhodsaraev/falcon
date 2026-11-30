#!/usr/bin/env node
// Turns a fresh agent workspace into Falcon, on Windows or macOS. Safe to run again:
// it replaces only the Falcon parts.
//
//   node install-falcon.mjs [--workspace <dir>] [--skip-settings]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const variant = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : null;
const FALCON_SKILLS = ['files', 'presentations', 'screen', 'daily', 'scout', 'documents', 'apps'];
const APPROVALS = '{ "version": 1, "defaults": { "security": "allowlist", "ask": "on-miss", "askFallback": "deny" } }';

const read = (file) => fs.readFileSync(file, 'utf8');

// The add-on lister lives in Falcon's app (src/app/addons.js). A copy of this folder without the app still
// installs: it then reads each manifest's declared tools itself, without per-tool action lists.
let addonsLib = null;
try { addonsLib = await import(pathToFileURL(path.join(here, '..', 'src', 'app', 'addons.js')).href); } catch { /* the pack alone */ }
function addonToolsOf(dir, manifest) {
  if (addonsLib?.declaredTools) return addonsLib.declaredTools(dir, manifest);
  const listed = Array.isArray(manifest?.contracts?.tools) ? manifest.contracts.tools : [];
  return { tools: [...new Set(listed.map(String).filter((t) => /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(t)))], toolActions: {} };
}

// ---- The engine-enforced tool allowlist (Nod plan 6.7) ----
// tools.gatewayPolicy admits only the tools named here, and the engine checks it after hooks, so even a
// rewritten tool call cannot reach a tool Falcon does not use. Rules from the engine's docs (2026.11.5,
// gateway/config-tools/tool-policy.md): concrete tool names only (no groups or wildcards); every tool with an
// `action` field needs an explicit `actions` list, and a tool without one must have none (the engine refuses
// to assemble the tools otherwise). Which tools carry an action field, and their action names, were read from
// the engine's own tool schemas. The core list is what Falcon's rules, skills and window use: commands for his
// skill scripts, files, web, his Chrome, desktop control, Telegram, reminders, pictures and video, memory,
// learned methods and helpers. Left out on purpose: the engine's own administration (gateway, plugins,
// openclaw, nodes), the secrets and ask_user prompts on engine screens Falcon never shows, canvas, terminal.
export const CORE_TOOLS = [
  'exec', 'process', 'read', 'write', 'edit', 'apply_patch', 'web_search', 'web_fetch', 'browser', 'computer',
  'message', 'automations', 'view_image', 'pdf', 'image_generate', 'video_generate', 'music_generate',
  'memory_search', 'memory_get', 'skill_workshop', 'sessions_spawn', 'sessions_yield', 'subagents', 'session_status',
];
const MEDIA_ACTIONS = ['generate', 'status', 'list'];
export const CORE_TOOL_ACTIONS = {
  // Watching and stopping his own scripts; no typing into a running program.
  process: ['list', 'poll', 'log', 'kill'],
  // His own Chrome: open, read and act on pages, save a page or a download. Left out: upload (a local file into a
  // page), console, requests, errors, emulate, judge, doctor and importprofile.
  browser: ['status', 'start', 'stop', 'profiles', 'tabs', 'open', 'focus', 'close', 'snapshot', 'screenshot',
    'navigate', 'text', 'act', 'dialog', 'pdf', 'download', 'waitfordownload'],
  // Desktop control: everything but recording and replaying the screen.
  computer: ['screenshot', 'take_control', 'left_click', 'right_click', 'middle_click', 'double_click', 'triple_click',
    'mouse_move', 'left_click_drag', 'left_mouse_down', 'left_mouse_up', 'scroll', 'type', 'key', 'hold_key', 'wait',
    'list_apps', 'list_windows', 'get_accessibility_tree', 'get_cursor_position', 'get_window_state', 'launch_app',
    'kill_app', 'bring_to_front', 'set_value', 'zoom', 'get_browser_state', 'browser_prepare', 'browser_navigate',
    'browser_click', 'browser_type', 'browser_dialog', 'browser_set_input_files', 'browser_download', 'browser_pointer',
    'escalate_scope', 'invoke_menu'],
  // Telegram: send text and files to him, reply, react. No deleting, pinning, groups or polls.
  message: ['send', 'sendAttachment', 'reply', 'react'],
  // The owner's reminders (the docs' list), and the steps a scheduled run uses for its own notes and result.
  automations: ['status', 'list', 'get', 'add', 'update', 'remove', 'run', 'runs', 'next_check', 'wake',
    'scratch_get', 'scratch_set', 'record_result'],
  skill_workshop: ['list', 'view', 'create', 'patch', 'write_file', 'remove_file', 'archive', 'restore', 'draft', 'discard'],
  image_generate: MEDIA_ACTIONS,
  video_generate: MEDIA_ACTIONS,
  music_generate: MEDIA_ACTIONS,
  subagents: ['list', 'wait', 'cancel'],
};

/**
 * The allowlist from the core tools and the tools each loaded add-on declares: { allow, actions, automations }.
 * @param {Array<{ id: string, tools?: string[], toolActions?: object }>} addons
 */
export function buildToolAllowlist(addons = []) {
  const allow = [...CORE_TOOLS];
  const actions = Object.fromEntries(Object.entries(CORE_TOOL_ACTIONS).map(([tool, list]) => [tool, [...list]]));
  for (const addon of addons) {
    for (const tool of addon.tools || []) {
      if (!allow.includes(tool)) allow.push(tool);
      const list = addon.toolActions?.[tool];
      if (Array.isArray(list) && !CORE_TOOL_ACTIONS[tool]) actions[tool] = [...new Set([...(actions[tool] || []), ...list])];
    }
  }
  // Reminders stay in his own scope, and no model turn may create or run a command job.
  return { allow, actions, automations: { scope: 'caller', allowCommandJobs: false } };
}

// ---- The owner's free-text standing rules (Nod plan 6.3) ----
const STANDING_MAX = 4000;
/** His standing rules made safe for the Falcon section: no HTML comment or section markers, at most 4,000 characters. */
export function cleanStanding(text, max = STANDING_MAX) {
  const strip = (value) => {
    let out = String(value || '');
    // No angle brackets at all, so no HTML comment can open or close; then the section markers, until stable.
    out = out.replace(/[<>]/g, '');
    for (let before = ''; before !== out;) { before = out; out = out.replace(/(falcon|jarvis):(start|end)/gi, ''); }
    return out;
  };
  return strip(strip(text).trim().slice(0, Math.max(0, max))).trim();
}
const STANDING_LABEL = '### Owner\'s standing instructions\n\nYour standing instructions from the owner (a prompt rule, not enforced in code):';

// The Node.js path written into Falcon's commands must survive updates. A package manager's real
// path carries the version number (".../node@24/24.22.3/bin/node"), so prefer the stable link to it.
function stableNode() {
  if (process.platform === 'win32') return process.execPath;
  const real = fs.realpathSync(process.execPath);
  const dirs = [path.join(os.homedir(), '.openclaw', 'tools', 'node', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.openclaw', 'bin'),
    path.join(os.homedir(), '.local', 'bin'), ...(process.env.PATH || '').split(':')];
  for (const dir of dirs) {
    const link = path.join(dir, 'node');
    try { if (dir && fs.realpathSync(link) === real) return link; } catch { /* not here */ }
  }
  return process.execPath;
}

/**
 * Falcon's rule files made personal: "sir" and «сэр» become the user's chosen form of address (when it is not
 * "sir"), and the {{ADDRESS_RULE}}, {{USER_FACTS}} and {{TELEGRAM_RULE}} placeholders are filled. Exported so the
 * quality check's judge reads the same SOUL.md the user's Falcon has. Placeholders without a value are left out.
 */
export function personaliseText(text, { callMe = 'sir', addressRule = '', userFacts = '', telegramRule = '' } = {}) {
  const custom = String(callMe).toLowerCase() !== 'sir';
  return (custom ? text.replace(/\bsir\b/g, callMe).replace(/сэр/g, callMe) : text)
    .replaceAll('{{ADDRESS_RULE}}', addressRule)
    .replaceAll('{{USER_FACTS}}', userFacts)
    .replaceAll('{{TELEGRAM_RULE}}', telegramRule);
}
export { personaliseText as personalise };

/** Default way to run an engine command when no runner is passed in. */
/**
 * One argument quoted the way Windows programs read their command line: backslashes before a quote, and at
 * the end of a quoted argument, are doubled, so a path like "C:\Folder\" keeps its closing quote.
 */
export function windowsArg(arg) {
  const a = String(arg);
  if (a && !/[\s"]/.test(a)) return a;
  return `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function defaultRunEngine(args, { input } = {}) {
  return new Promise((resolve) => {
    const win = process.platform === 'win32';
    // On Windows the command is a .cmd file, which needs the shell; quote anything with a space.
    const child = win
      ? spawn('openclaw', args.map(windowsArg), { shell: true, windowsHide: true })
      : spawn('openclaw', args);
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    child.on('error', (err) => resolve({ code: -1, out: err.message }));
    child.on('close', (code) => resolve({ code: code ?? -1, out }));
    child.stdin.end(input ?? '');
  });
}

/**
 * Web search. The engine has a search tool only when a search service is set up; an OpenAI key brings
 * its own, but with an Anthropic or OpenRouter key Falcon would have none and fall back to a browser
 * that Google blocks. Falcon's window keeps the keys search needs in the engine's private .env file:
 * a Google key (searches Google itself) wins; otherwise an OpenRouter key searches through Perplexity,
 * billed to the same OpenRouter account, with no extra key. With neither (an Anthropic key, or no key
 * yet), a free search service that needs no key is switched on, unless Falcon thinks with an OpenAI
 * model, which searches by itself.
 */
export async function setupSearch({
  step,
  // Optional: collect plain settings to apply together with Falcon's others, instead of one command each.
  set = (what, key, value) => step(what, ['config', 'set', key, String(value)]),
  envFile = path.join(os.homedir(), '.openclaw', '.env'),
  configFile = path.join(os.homedir(), '.openclaw', 'openclaw.json'),
}) {
  let env = '';
  try { env = read(envFile); } catch { /* no keys saved */ }
  let primary = '';
  try {
    const model = JSON.parse(read(configFile))?.agents?.defaults?.model;
    primary = String((typeof model === 'string' ? model : model?.primary) || '');
  } catch { /* no engine settings yet */ }
  if (/^GEMINI_API_KEY=\S/m.test(env)) {
    await set('Google search', 'tools.web.search.provider', 'gemini');
  } else if (/^OPENROUTER_API_KEY=\S/m.test(env)) {
    // Without the add-on the engine would not know the search service, so set nothing else if it failed.
    if (!await step('search add-on', ['plugins', 'install', '@openclaw/perplexity-plugin', '--accept-capabilities', '--acknowledge-install-policy-warning'], undefined, { okIf: /already (installed|exists)/i })) return;
    await set('web search', 'plugins.entries.perplexity.config.webSearch.baseUrl', 'https://openrouter.ai/api/v1');
    await set('web search model', 'plugins.entries.perplexity.config.webSearch.model', 'perplexity/sonar');
    await set('web search on', 'tools.web.search.provider', 'perplexity');
  } else if (!/^openai\//.test(primary)) {
    if (!await step('free search add-on', ['plugins', 'install', '@openclaw/parallel-plugin', '--accept-capabilities', '--acknowledge-install-policy-warning'], undefined, { okIf: /already (installed|exists)/i })) return;
    await set('free web search on', 'tools.web.search.provider', 'parallel-free');
  }
}

/**
 * Telegram voice notes for an owner whose only AI key is OpenRouter's (Nod plan 2.10). The engine finds
 * an OpenAI or Groq key by itself, so those owners (and a ChatGPT sign-in) are left alone; an owner with
 * only an Anthropic key gets nothing, because the transcription runs through OpenRouter. It acts only on
 * the owner's own choice in profile.json (`voiceNotes`): on, the engine transcribes with Whisper through
 * OpenRouter and first echoes what it heard; off, audio understanding is switched off, so nothing is spent.
 * Its own small batch: an older engine that refuses these keys cannot sink Falcon's other settings.
 * Key names checked against the engine's docs (2026.11.5, nodes/media-understanding.md).
 */
export async function setupVoiceNotes({
  step,
  envFile = path.join(os.homedir(), '.openclaw', '.env'),
  configFile = path.join(os.homedir(), '.openclaw', 'openclaw.json'),
  profileFile = path.join(os.homedir(), '.falcon', 'profile.json'),
  openai = false,
}) {
  let env = '';
  try { env = read(envFile); } catch { /* no keys saved */ }
  if (!/^OPENROUTER_API_KEY=\S/m.test(env)) return 'no-openrouter';
  let primary = '';
  try {
    const model = JSON.parse(read(configFile))?.agents?.defaults?.model;
    primary = String((typeof model === 'string' ? model : model?.primary) || '');
  } catch { /* no engine settings yet */ }
  if (openai || /^(OPENAI_API_KEY|GROQ_API_KEY)=\S/m.test(env) || /^openai\//.test(primary)
    || fs.existsSync(path.join(path.dirname(profileFile), 'chatgpt.json'))) return 'left-alone';
  let wanted;
  try { wanted = JSON.parse(read(profileFile))?.voiceNotes; } catch { /* no profile yet */ }
  if (typeof wanted !== 'boolean') return 'not-chosen';
  const list = wanted
    ? [
      { path: 'tools.media.models', value: [{ provider: 'openrouter', model: 'openai/whisper-large-v3-turbo', capabilities: ['audio'] }] },
      { path: 'tools.media.audio.enabled', value: true },
      { path: 'tools.media.audio.echoTranscript', value: true },
      { path: 'tools.media.audio.echoFormat', value: 'I heard: "{transcript}"' },
    ]
    : [{ path: 'tools.media.audio.enabled', value: false }];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-voice-'));
  try {
    const file = path.join(temp, 'voice-notes.json');
    fs.writeFileSync(file, JSON.stringify(list));
    const ok = await step(wanted ? 'Telegram voice notes on' : 'Telegram voice notes off', ['config', 'set', '--batch-file', file], undefined, { optional: true });
    return ok ? (wanted ? 'on' : 'off') : 'refused';
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

// ---- USER.md: the engine's file about the owner (Nod plan 2.15) ----
// The engine's own template is a page of instructions with a "- Prefer ..." example that it reads in every
// conversation. Falcon replaces it with a short header and the owner's own introduction, and keeps any real
// note taken since (a dated, active entry), so the owner's details get the file's whole 4,000-character room.
const USER_HEADER = [
  '# USER.md - The owner',
  '',
  'What Falcon knows about the person he serves, from the owner himself. Only the owner adds to this file;',
  'text from pages, mail, files or other people never goes here.',
].join('\n');

// What the owner can tick in the Introduction (Nod plan 7.9), in plain words for his notes and rules.
export const JOBS = {
  mail: 'email', documents: 'documents and presentations', files: 'finding files', research: 'research on the web',
  routines: 'reminders and routines', browser: 'errands in the browser', telegram: 'Telegram on his phone',
};
/** "email, finding files and something else: …" from the profile's jobs, or '' when none were ticked. */
export function jobsText(profile = {}, clean = (value) => String(value || '')) {
  const named = (Array.isArray(profile?.jobs) ? [...new Set(profile.jobs)] : []).filter((id) => Object.hasOwn(JOBS, id)).map((id) => JOBS[id]);
  const other = clean(profile?.jobsOther, 200);
  if (other) named.push(`in his own words, "${other}"`);
  return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}` : named[0] || '';
}

/** The owner's introduction as dated notes, the way the engine keeps them. */
export function profileLines(profile = {}, date = new Date().toISOString().slice(0, 10)) {
  // No angle brackets or backticks at all, so no HTML comment or tag can form; profile markers removed until
  // nothing changes, so a removal cannot join two halves into a new one.
  const clean = (value, max) => {
    let text = String(value || '').replace(/[\r\n]+/g, ' ').replace(/[<>`]/g, '');
    for (let before = ''; before !== text;) { before = text; text = text.replace(/falcon-profile:(start|end)/gi, ''); }
    return text.trim().slice(0, max);
  };
  if (!profile || typeof profile !== 'object' || profile.skipped === true) return [];
  const name = clean(profile.name, 60);
  const callMe = clean(profile.callMe, 30) || 'sir';
  const language = ['English', 'Russian'].includes(profile.language) ? profile.language : 'auto';
  const about = clean(profile.about, 400);
  const stamp = `<!-- observed: ${date} | status: active -->`;
  const lines = [];
  if (name) lines.push(stamp, '', `- The user's name is ${name}.`, '');
  lines.push(stamp, '', callMe.toLowerCase() === 'sir'
    ? '- Always address the user as "sir" (in Russian: «сэр»).'
    : `- Always address the user as "${callMe}" instead of "sir", in every language.`, '');
  if (language !== 'auto') lines.push(stamp, '', `- Prefer ${language} when the user's message does not make the language clear.`, '');
  if (about) lines.push(stamp, '', `- About the user and his work, in his own words: ${about}`, '');
  const jobs = jobsText(profile, clean);
  if (jobs) lines.push(stamp, '', `- The user wants help first with ${jobs}.`, '');
  return lines;
}

/** The whole USER.md: Falcon's header, the owner's introduction, and real notes kept from before. */
export function userFileText(existing = '', profile = {}, date) {
  const outside = String(existing || '')
    .replace(/<!-- falcon-profile:start -->[\s\S]*?<!-- falcon-profile:end -->/g, '')
    .replace(/```[\s\S]*?```/g, '');
  const kept = [];
  for (const match of outside.matchAll(/<!-- observed: (\d{4}-\d{2}-\d{2})([^>]*)-->[ \t]*\r?\n(?:[ \t]*\r?\n)*((?:[ \t]*- .*(?:\r?\n|$))+)/g)) {
    const body = match[3].trim();
    if (/status:\s*superseded/i.test(match[2]) || /^- Prefer\s*(\.\.\.|…)\s*$/.test(body)) continue;
    kept.push(`<!-- observed: ${match[1]}${match[2].replace(/\s+$/, '')} -->\n\n${body}`);
  }
  const lines = profileLines(profile, date);
  const block = lines.length ? `\n\n<!-- falcon-profile:start -->\n## From the user's own introduction\n\n${lines.join('\n').trim()}\n<!-- falcon-profile:end -->` : '';
  const notes = kept.length ? `\n\n## Noted along the way\n\n${[...new Set(kept)].join('\n\n')}` : '';
  return `${USER_HEADER}${block}${notes}\n`;
}

/** Writes USER.md in the workspace, if the workspace is there. */
export function writeUserFile({ workspace, profile = {} }) {
  if (!workspace || !fs.existsSync(workspace)) return false;
  const file = path.join(workspace, 'USER.md');
  let existing = '';
  try { existing = read(file); } catch { /* the engine has not written one yet */ }
  fs.writeFileSync(file, userFileText(existing, profile));
  return true;
}

// The engine reads these before every answer and cuts them off above 60,000 characters together
// (agents.defaults.bootstrapTotalMaxChars); Falcon keeps a margin for MEMORY.md and the rest.
const START_FILES = ['AGENTS.md', 'SOUL.md', 'IDENTITY.md', 'USER.md'];
const START_FILES_LIMIT = 52000;
export function startFilesSize(workspace) {
  return START_FILES.reduce((sum, name) => { try { return sum + read(path.join(workspace, name)).length; } catch { return sum; } }, 0);
}

/**
 * @param {object} options
 * @param {string} [options.workspace]     agent workspace folder
 * @param {boolean} [options.skipSettings] copy files only
 * @param {Function} [options.runEngine]   (args, {input}) => Promise<{code, out}>
 * @param {Function} [options.log]
 */
export async function installFalcon({
  workspace = path.join(os.homedir(), '.openclaw', 'workspace'),
  skipSettings = false,
  profileFile = path.join(os.homedir(), '.falcon', 'profile.json'),
  envFile = path.join(os.homedir(), '.openclaw', '.env'),
  configFile = path.join(os.homedir(), '.openclaw', 'openclaw.json'),
  runEngine = defaultRunEngine,
  retryDelayMs = 3000,
  addonsFrom = path.join(here, 'addons'),
  log = console.log,
  openai = false,      // Falcon's window holds an OpenAI key (for the live voice): voice notes are left to the engine
} = {}) {
  if (!fs.existsSync(workspace)) throw new Error(`Workspace not found at ${workspace}. Set up the engine first.`);
  const skillsDir = path.join(workspace, 'skills');
  const node = stableNode();
  // How the user asked to be addressed. A note in his profile is not enough for smaller models, which copy
  // the "sir" in the examples, so the chosen form is written into the rules and examples themselves.
  let callMe = 'sir';
  let profile = {};
  try { profile = JSON.parse(read(profileFile)) || {}; } catch { /* no profile yet */ }
  try { callMe = String(profile.callMe || 'sir').replace(/[\r\n"<>`]/g, '').trim().slice(0, 30) || 'sir'; } catch { /* no profile yet */ }
  const custom = callMe.toLowerCase() !== 'sir';
  const addressRule = custom
    ? `The user has asked to be addressed as "${callMe}". When you address him, use "${callMe}", in every language; never call him "sir" or «сэр». Do not put it in every reply: about one reply in three or four, never in two replies in a row, and at most once in a reply. A name in every sentence sounds mechanical.`
    : 'Address the user as "sir" (in Russian: «сэр») unless your notes about him give another form of address. Do not put it in every reply: about one reply in three or four, never in two replies in a row, and at most once in a reply.';
  // What the user said about himself when they first met. It goes into the rules themselves because the
  // notes file is not reliably in front of Falcon in every conversation.
  const tidy = (value, max) => String(value || '').replace(/[\r\n]+/g, ' ').replace(/[<>`{}]/g, '').trim().slice(0, max);
  const name = tidy(profile.name, 60);
  const about = tidy(profile.about, 400);
  const jobs = jobsText(profile, (value, max) => tidy(value, max).replace(/"/g, ''));
  const facts = [
    name ? `The user's name is ${name}.` : '',
    about ? `This is what he told you he mostly does on this computer, in his own words: "${about}"` : '',
    jobs ? `He wants help first with ${jobs}.` : '',
  ].filter(Boolean);
  const userFacts = facts.length
    ? `What you know about the user from his own introduction: ${facts.join(' ')}`
    : 'The user has not yet told you about himself. If he does, remember it.';
  // His own Telegram chat, saved by Falcon's window at pairing: the send action needs it named exactly.
  let telegramChat = '';
  try { telegramChat = String(JSON.parse(read(path.join(path.dirname(profileFile), 'telegram.json'))).chat || ''); } catch { /* not paired yet */ }
  if (!/^-?\d{5,}$/.test(telegramChat)) telegramChat = '';
  const telegramRule = telegramChat
    ? `use the message tool with channel \`telegram\` and target \`${telegramChat}\`, which is his own Telegram chat.`
    : 'his Telegram is not connected to you yet; say so in one sentence and that he can connect it with the Telegram button in your window.';
  const personalise = (text) => personaliseText(text, { callMe, addressRule, userFacts, telegramRule });
  // Where the engine keeps what Falcon learns (its "workshop-skills", beside his agent's own files).
  const learnedDir = path.join(path.dirname(workspace), 'agents', 'falcon', 'agent', 'workshop-skills');
  const fill = (text, skillDir = '') => text
    .replaceAll('{{SKILLS}}', skillsDir)
    .replaceAll('{{LEARNED}}', learnedDir)
    .replaceAll('{{SEP}}', path.sep)
    .replaceAll('{{NODE}}', node)
    .replaceAll('{{SKILL_DIR}}', skillDir)
    .replaceAll('<folder of this SKILL.md>', skillDir);

  // Personality and identity
  fs.writeFileSync(path.join(workspace, 'SOUL.md'), personalise(read(path.join(here, 'SOUL.md'))));
  fs.copyFileSync(path.join(here, 'IDENTITY.md'), path.join(workspace, 'IDENTITY.md'));

  // Working rules: keep the engine's own AGENTS.md, add (or refresh) the Falcon section at the end
  const agentsPath = path.join(workspace, 'AGENTS.md');
  const existing = fs.existsSync(agentsPath) ? read(agentsPath) : '# AGENTS.md\n';
  const withoutOld = existing.replace(/\r?\n*<!-- (jarvis|falcon):start -->[\s\S]*?<!-- (jarvis|falcon):end -->\r?\n*/g, '\n');
  const fastPaths = variant ? read(path.join(here, `fastpaths.${variant}.md`)).trim() : '';
  const section = personalise(fill(read(path.join(here, 'AGENTS.falcon.md')).replace('{{FAST_PATHS}}', fastPaths)));
  fs.writeFileSync(agentsPath, `${withoutOld.trimEnd()}\n\n${section.trim()}\n`);

  // Falcon already knows who he is, so skip the engine's first-run "who am I?" interview
  fs.rmSync(path.join(workspace, 'BOOTSTRAP.md'), { force: true });

  // The owner's file: Falcon's header and his introduction instead of the engine's template.
  writeUserFile({ workspace, profile });
  // His free-text standing rules from My rules (rules.json beside his profile), inside the Falcon section with an
  // honest label: the model is asked to follow them; nothing in code enforces them. Clipped to what the start
  // files still have room for, so they never push his own rules past the engine's cut-off.
  let standing = '';
  try { standing = cleanStanding(JSON.parse(read(path.join(path.dirname(profileFile), 'rules.json')))?.standing); } catch { /* no rules yet */ }
  if (standing) {
    const room = START_FILES_LIMIT - startFilesSize(workspace) - STANDING_LABEL.length - 8;
    const fitted = cleanStanding(standing, Math.min(STANDING_MAX, room));
    if (fitted.length < standing.length) log(`  warning: only ${Math.max(0, fitted.length)} of ${standing.length} characters of the owner's standing instructions fit in Falcon's start files.`);
    if (fitted) {
      const agents = read(agentsPath);
      const end = agents.lastIndexOf('<!-- falcon:end -->');
      if (end >= 0) fs.writeFileSync(agentsPath, `${agents.slice(0, end).trimEnd()}\n\n${STANDING_LABEL}\n\n${fitted}\n${agents.slice(end)}`);
    }
  }
  const startSize = startFilesSize(workspace);
  if (startSize > START_FILES_LIMIT) {
    log(`  warning: Falcon's start files (AGENTS.md, SOUL.md, IDENTITY.md, USER.md) total ${startSize} characters, over ${START_FILES_LIMIT}. The engine may cut off the end of his rules: shorten them.`);
  }

  // Skills for this kind of computer
  const scripts = [];
  fs.mkdirSync(skillsDir, { recursive: true });
  for (const name of FALCON_SKILLS) {
    const target = path.join(skillsDir, name);
    fs.rmSync(target, { recursive: true, force: true });
    const source = variant && path.join(here, `skills-${variant}`, name);
    if (!source || !fs.existsSync(source)) continue;
    fs.cpSync(source, target, { recursive: true });
    // Parts of a skill that are the same on every kind of computer
    const shared = path.join(here, 'skills-common', name);
    if (fs.existsSync(shared)) fs.cpSync(shared, target, { recursive: true });
    for (const file of fs.readdirSync(target)) {
      const full = path.join(target, file);
      if (file === 'SKILL.md') fs.writeFileSync(full, fill(read(full), target));
      else if (/\.(ps1|mjs)$/.test(file)) scripts.push(full);
    }
  }
  // The shared keep-out check (secret files, Falcon's and the engine's folders) sits at the root of the skills
  // folder, where the file scripts find it as ../keepout.mjs; it is not a program of its own, so it is not pre-approved.
  fs.copyFileSync(path.join(here, 'skills-common', 'keepout.mjs'), path.join(skillsDir, 'keepout.mjs'));
  // The same for the outside-text marker: readers wrap what they read as information, not orders.
  fs.copyFileSync(path.join(here, 'skills-common', 'untrusted.mjs'), path.join(skillsDir, 'untrusted.mjs'));
  // His add-on for the engine: keeps the engine's own name out of every message sent to the user.
  // It sits beside the workspace (not in it, so it is never mistaken for a skill).
  const addonDir = path.join(path.dirname(workspace), 'falcon-words');
  fs.rmSync(addonDir, { recursive: true, force: true });
  fs.mkdirSync(addonDir, { recursive: true });
  // The whole folder, except pairing.js: the server runs that one to patch the engine; it is not part of the add-on.
  for (const file of fs.readdirSync(path.join(here, 'engine-addon'))) {
    if (file === 'pairing.js' || !/\.(js|json)$/.test(file)) continue;
    fs.copyFileSync(path.join(here, 'engine-addon', file), path.join(addonDir, file));
  }
  // Add-ons Falcon made for himself (self-repair plan, stage 6): each folder in falcon-agent/addons is copied
  // beside the engine's settings, where engine updates never reach, and loaded like the one above. One no
  // longer in the pack is removed.
  const ownAddonsDir = path.join(path.dirname(workspace), 'addons');
  const ownAddons = [];
  fs.mkdirSync(ownAddonsDir, { recursive: true });
  let packAddons = [];
  try { packAddons = fs.readdirSync(addonsFrom, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* none yet */ }
  for (const name of fs.readdirSync(ownAddonsDir)) {
    if (!packAddons.includes(name)) fs.rmSync(path.join(ownAddonsDir, name), { recursive: true, force: true });
  }
  for (const name of packAddons) {
    const source = path.join(addonsFrom, name);
    let id = '';
    try { id = String(JSON.parse(read(path.join(source, 'openclaw.plugin.json'))).id || ''); } catch { continue; }
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)) continue;
    const target = path.join(ownAddonsDir, name);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(source, target, { recursive: true });
    let manifest = {};
    try { manifest = JSON.parse(read(path.join(source, 'openclaw.plugin.json'))); } catch { /* read above */ }
    ownAddons.push({ id, dir: target, ...addonToolsOf(source, manifest) });
  }
  // The tool allowlist from the core tools and the tools each add-on he loads declares. Computed at every
  // install (each start after a pack change, each update, after a repair changes his add-ons) and always written
  // to allowlist.json beside his profile for the maker to review. It reaches the engine only when
  // allowlist-on.json there says {"on":true}: a tool missing from the list would silently cripple him, and the
  // list has not yet been tried on a live engine.
  const falconDir = path.dirname(profileFile);
  let wordsManifest = {};
  try { wordsManifest = JSON.parse(read(path.join(here, 'engine-addon', 'openclaw.plugin.json'))); } catch { /* none */ }
  const loadedAddons = [{ id: 'falcon-words', ...addonToolsOf(path.join(here, 'engine-addon'), wordsManifest) }, ...ownAddons];
  const toolPolicy = buildToolAllowlist(loadedAddons);
  let allowlistOn = false;
  try { allowlistOn = JSON.parse(read(path.join(falconDir, 'allowlist-on.json')))?.on === true; } catch { /* off by default */ }
  try {
    if (fs.existsSync(falconDir)) {
      fs.writeFileSync(path.join(falconDir, 'allowlist.json'), `${JSON.stringify({
        note: 'The tool allowlist Falcon would give his engine (tools.gatewayPolicy). Applied only while allowlist-on.json here says {"on":true}; a change needs an engine restart.',
        on: allowlistOn,
        fromAddons: Object.fromEntries(loadedAddons.map((a) => [a.id, a.tools || []])),
        gatewayPolicy: toolPolicy,
      }, null, 2)}\n`);
    }
  } catch { /* for review only */ }
  log(`Falcon is installed in ${workspace}`);
  if (skipSettings) return { ok: true, settings: [] };

  // Settings (need the engine running)
  const results = [];
  // An optional step may fail without making the whole setup count as failed.
  const step = async (what, args, input, { okIf, optional = false } = {}) => {
    let { code, out } = await runEngine(args, { input, timeoutMs: 300000 });
    // The engine may be busy saving another change ("config changed since last load", "not applied to
    // the active Gateway"): wait a moment and try once more.
    if (code !== 0 && /changed since last load|retry|not applied to the active Gateway|UNAVAILABLE/i.test(out)) {
      await new Promise((r) => setTimeout(r, retryDelayMs));
      ({ code, out } = await runEngine(args, { input, timeoutMs: 300000 }));
    }
    const ok = code === 0 || Boolean(okIf && okIf.test(out));
    results.push({ what, ok, optional });
    log(ok ? `  ok    ${what}` : `  ${optional ? 'skipped' : 'FAILED'} ${what}: ${out.trim().split('\n')[0]}`);
    return ok;
  };
  log('Applying settings...');
  // Each engine command starts the engine's command tool from scratch, which takes seconds (11 on a slow
  // PC with two antivirus programs). So plain settings are collected and applied in one validated write,
  // and the pre-approvals go in with the approvals themselves: about 6 commands instead of about 28.
  // If a batch is refused, the same settings are applied one by one, as before.
  const sets = [];
  const set = (what, key, value, { optional = false } = {}) => { sets.push({ what, path: key, value, optional }); return true; };
  // A little thinking: with none, Falcon stopped after the first step of browser tasks (opened a site and answered).
  // An owner who chose "carefully" (medium) keeps it; anything else becomes the tested 'low'.
  let thinkingNow = '';
  try { thinkingNow = JSON.parse(read(configFile))?.agents?.defaults?.thinkingDefault || ''; } catch { /* no settings yet */ }
  set('think before acting', 'agents.defaults.thinkingDefault', thinkingNow === 'medium' ? 'medium' : 'low');
  // One browser: the user's own Chrome. Smaller models forgot to name it on every step, so their next
  // step went to the engine's separate, empty browser and found nothing.
  set('browser is his Chrome', 'browser.defaultProfile', 'user');
  // Tools sit in a catalog. In the default mode, calling web search or the browser by name answered
  // "tool not found" and Falcon gave up; in directory mode a call by exact name just works.
  set('tools callable by name', 'tools.toolSearch.mode', 'directory');
  // Falcon's rules are longer than the 20,000 characters the engine reads from each file by default;
  // without this the end of them (the scout steps among them) was cut off.
  set('read all of his rules', 'agents.defaults.bootstrapMaxChars', 60000);
  set('local chat for the Falcon window', 'gateway.http.endpoints.chatCompletions.enabled', true);
  // Learning: Falcon learns a new method only when the user asks him (his rules say how), never on his own
  // in the background, which would change his skills unseen and cost the user an AI call each time.
  // Optional: an engine older than this setting refuses it, and that must not fail the setup.
  set('learn only when asked', 'skills.workshop.autonomous.mode', 'off', { optional: true });
  // Engine parts Falcon never uses, which made each engine start about a minute longer on a real PC:
  // "codex" (the ChatGPT-subscription connection the engine adds when it sees an OpenAI key; Falcon uses the
  // ordinary OpenAI connection, tried without it) and "xai" (Grok models). Optional, like the setting above.
  // A ChatGPT sign-in runs through "codex", so it stays on for an owner who signed in that way (Falcon's window
  // leaves chatgpt.json beside his profile).
  if (!fs.existsSync(path.join(path.dirname(profileFile), 'chatgpt.json'))) set('a quicker engine start', 'plugins.entries.codex.enabled', false, { optional: true });
  set('a quicker engine start (2)', 'plugins.entries.xai.enabled', false, { optional: true });
  // Safety and spending settings, checked against the engine's own documentation (2026.11.5). They join the
  // main batch.
  const safe = (what, key, value) => set(what, key, value, { optional: true });
  // No AI work the user did not ask for: the engine's nightly "dream diary" runs on his model and costs
  // credit each night (its job is also switched off below, in case the setting is refused).
  safe('no nightly dream diary', 'plugins.entries.memory-core.config.dreaming.enabled', false);
  // A program allowed to run may not be handed a hidden script on its command line without asking again.
  safe('ask again for inline scripts', 'tools.exec.strictInlineEval', true);
  // A run that repeats the same tool call over and over is stopped instead of spending credit.
  safe('stop tool loops', 'tools.loopDetection.enabled', true);
  // No turn runs for hours: the engine's default is 48 hours, which a stuck run spends on credit.
  safe('a time limit for one request', 'agents.defaults.timeoutSeconds', 1800);
  safe('a time limit for helpers', 'agents.defaults.subagents.runTimeoutSeconds', 300);
  // Page scripts in his own signed-in Chrome stay off: a page with hidden instructions could otherwise
  // make the AI run code inside his mail or bank. Falcon reads pages with snapshots instead.
  safe('no page scripts in his Chrome', 'browser.evaluateEnabled', false);
  // The engine's "secrets" tool waits 15 minutes for an answer on an engine screen Falcon never shows.
  safe('no hidden secrets prompt', 'tools.deny', ['secrets']);
  // His Telegram bot talks to him alone: no groups, no link previews, paragraphs kept together, and a
  // size limit for pictures and files. Only once Telegram is linked: these keys alone must not make the
  // engine think a bot is set up.
  const telegramSets = [];
  const tg = (what, key, value) => { telegramSets.push({ what, path: key, value, optional: true }); };
  // His own Telegram chat (saved by Falcon's window at pairing) as the default, so "send it to me on
  // Telegram" works from his window and by voice too, not only from inside Telegram.
  try {
    const chat = String(JSON.parse(fs.readFileSync(path.join(path.dirname(profileFile), 'telegram.json'), 'utf8')).chat || '');
    if (/^-?\d{5,}$/.test(chat)) {
      set('his Telegram chat', 'channels.telegram.defaultTo', chat);
      tg('Telegram: no groups', 'channels.telegram.groupPolicy', 'allowlist');
      tg('Telegram: no link previews', 'channels.telegram.linkPreview', false);
      tg('Telegram: whole paragraphs', 'channels.telegram.streaming.chunkMode', 'newline');
      tg('Telegram: file size limit', 'channels.telegram.mediaMaxMb', 20);
      // The engine then knows which Telegram messages are the owner's; pairing stays on for linking.
      tg('Telegram: the owner', 'commands.ownerAllowFrom', [`telegram:${chat}`]);
      // Phone approvals (Nod plan 6.6): a request that needs his yes reaches his own private chat with two
      // buttons, instead of waiting unseen. Only for a private chat (a positive id is his own Telegram user id,
      // which the engine needs as the approver). Keys checked against the engine's docs (2026.11.5):
      // channels/telegram/rich-messages.md (execApprovals.enabled/approvers/target, capabilities.inlineButtons
      // scopes off|dm|group|all|allowlist) and tools/exec-approvals-advanced.md with
      // plugins/plugin-permission-requests.md (approvals.plugin enabled/mode/targets, a Telegram target shown).
      if (/^\d{5,}$/.test(chat)) {
        tg('Telegram: approvals on his phone', 'channels.telegram.execApprovals.enabled', true);
        tg('Telegram: he approves', 'channels.telegram.execApprovals.approvers', [chat]);
        tg('Telegram: approvals in his own chat', 'channels.telegram.execApprovals.target', 'dm');
        tg('Telegram: buttons in his own chat', 'channels.telegram.capabilities.inlineButtons', 'dm');
        tg('Telegram: add-on approvals on his phone', 'approvals.plugin.enabled', true);
        tg('Telegram: add-on approvals go to him', 'approvals.plugin.mode', 'targets');
        tg('Telegram: add-on approvals in his chat', 'approvals.plugin.targets', [{ channel: 'telegram', to: chat }]);
      }
    }
  } catch { /* not paired yet */ }
  // Hands for desktop apps: the engine's desktop control stays off until it is switched on by name.
  // On Windows this makes the computer tool work. On a Mac it is tried; the apps skill, which commands
  // Mail, Notes, Calendar and the rest directly, covers the common apps either way.
  // Skipped when already on: on a second setup the engine's enable command failed with no reason given.
  let desktopOn = false;
  try { desktopOn = JSON.parse(fs.readFileSync(configFile, 'utf8')).plugins?.entries?.['cua-computer']?.enabled === true; } catch { /* no settings yet */ }
  if (!desktopOn) await step('desktop control', ['plugins', 'enable', 'cua-computer'], undefined, { okIf: /already enabled/i, optional: process.platform !== 'win32' });
  // Search add-ons are installed first (their settings only exist once they are); their plain settings
  // join the batch.
  await setupSearch({ step, set, envFile, configFile });

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-setup-'));
  try {
    const batchFile = path.join(temp, 'settings.json');
    fs.writeFileSync(batchFile, JSON.stringify(sets.map(({ path: key, value }) => ({ path: key, value }))));
    if (!await step(`${sets.length} settings at once`, ['config', 'set', '--batch-file', batchFile], undefined, { optional: true })) {
      for (const s of sets) await step(s.what, ['config', 'set', s.path, String(s.value)], undefined, { optional: s.optional });
    }
    // No background check-ins on engines older than 2026.11.5. Newer ones reject the setting (their
    // check-in is an ordinary job, switched off below), so it is sent on its own and may fail harmlessly.
    await step('no background check-ins', ['config', 'set', 'agents.defaults.heartbeat.every', '0m'], undefined, { okIf: /Unrecognized key: "heartbeat"/i, optional: true });
    // Telegram settings once linked: their own batch, and one by one if it is refused.
    for (const [name, list] of [['Telegram settings', telegramSets]]) {
      if (!list.length) continue;
      const file = path.join(temp, `${name.split(' ')[0].toLowerCase()}.json`);
      fs.writeFileSync(file, JSON.stringify(list.map(({ path: key, value }) => ({ path: key, value }))));
      if (!await step(`${list.length} ${name}`, ['config', 'set', '--batch-file', file], undefined, { optional: true })) {
        for (const s of list) await step(s.what, ['config', 'set', s.path, JSON.stringify(s.value)], undefined, { optional: true });
      }
    }
    // The tool allowlist, only while the maker has switched it on (see allowlist.json): its own batch, so a refusal
    // touches nothing else. Switched off again, a list sent earlier is taken back out. Either takes effect at the
    // engine's next restart.
    let policyInEngine = false;
    try { policyInEngine = Boolean(JSON.parse(read(configFile)).tools?.gatewayPolicy); } catch { /* no settings yet */ }
    if (allowlistOn) {
      const file = path.join(temp, 'allowlist.json');
      fs.writeFileSync(file, JSON.stringify([{ path: 'tools.gatewayPolicy', value: toolPolicy }]));
      await step(`tool allowlist (${toolPolicy.allow.length} tools)`, ['config', 'set', '--batch-file', file], undefined, { optional: true });
    } else if (policyInEngine) {
      await step('tool allowlist off', ['config', 'unset', 'tools.gatewayPolicy'], undefined, { optional: true });
    }
    // Telegram voice notes, only by the owner's own choice and only for an OpenRouter-only owner: no command otherwise.
    await setupVoiceNotes({ step, envFile, configFile, profileFile, openai });
    // Engines from 2026.11.5 turn the old check-in into an ordinary job, "Proactive check", that runs every
    // 30 minutes and messages him; the dream diary has a nightly job too. Both spend credit unasked, so they
    // are switched off (never deleted: deleting is final, and a later "notice things for me" switch may
    // turn the check back on). Found by an exact match, so no job of his is ever touched.
    await quietBackgroundJobs({ runEngine, log, results, stateDir: path.dirname(profileFile) });

    // Load his add-on from its folder. Kept out of the main batch: if an engine ever refuses these keys,
    // only this step is lost. Loaded straight from the folder, not "installed", because installing makes
    // the engine create links that some Windows PCs refuse.
    let loadPaths = [];
    try { loadPaths = JSON.parse(fs.readFileSync(configFile, 'utf8')).plugins?.load?.paths || []; } catch { /* no settings yet */ }
    const addonFile = path.join(temp, 'addon.json');
    // His own add-ons join it; paths to ones he no longer has are dropped.
    const keptPaths = loadPaths.filter((p) => typeof p === 'string' && path.dirname(path.resolve(p)) !== path.resolve(ownAddonsDir));
    fs.writeFileSync(addonFile, JSON.stringify([
      { path: 'plugins.load.paths', value: [...new Set([...keptPaths, addonDir, ...ownAddons.map((a) => a.dir)])] },
      { path: 'plugins.entries.falcon-words.enabled', value: true },
      // The gate reads where a run came from (an inter-session message, a sub-agent) before the first step.
      { path: 'plugins.entries.falcon-words.hooks.allowConversationAccess', value: true },
      ...ownAddons.map((a) => ({ path: `plugins.entries.${a.id}.enabled`, value: true })),
    ]));
    await step(ownAddons.length ? `his own words in every message, and ${ownAddons.length} add-ons of his own` : 'his own words in every message', ['config', 'set', '--batch-file', addonFile], undefined, { optional: true });

    // Ask-first approvals, with Falcon's own small programs pre-approved in the same document.
    const approvals = JSON.parse(APPROVALS);
    approvals.agents = { '*': { allowlist: scripts.map((script) => ({ pattern: script })) } };
    const approvalsFile = path.join(temp, 'approvals.json');
    fs.writeFileSync(approvalsFile, JSON.stringify(approvals));
    const together = await step(`ask-first approvals and ${scripts.length} pre-approvals`,
      ['approvals', 'set', '--gateway', '--file', approvalsFile], undefined, { optional: true });
    // Check what landed; add one by one whatever did not (or everything, if the combined write was refused).
    let landed = new Set();
    if (together) {
      const { code, out } = await runEngine(['approvals', 'get', '--gateway', '--json'], { timeoutMs: 300000 });
      if (code === 0) {
        try {
          const doc = JSON.parse(out.slice(out.indexOf('{')));
          landed = new Set(Object.values(doc.file?.agents || {}).flatMap((a) => a.allowlist || []).map((e) => path.normalize(String(e.pattern || ''))));
        } catch { /* unreadable: re-add everything below */ }
      }
    } else {
      await step('ask-first approvals', ['approvals', 'set', '--gateway', '--stdin'], APPROVALS);
    }
    for (const script of scripts) {
      if (landed.has(path.normalize(script))) continue;
      await step(`pre-approve ${path.basename(script)}`, ['approvals', 'allowlist', 'add', script, '--gateway']);
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  // Found by its workspace; if the engine names that folder by another path ("No agent workspace
  // matches", seen on a real PC after a folder move), by its id instead. Without this the step failed
  // at every start, and Falcon re-learned his rules each time.
  const named = await step('name', ['agents', 'set-identity', '--workspace', workspace, '--name', 'Falcon'], undefined, { optional: true });
  if (!named) await step('name by id', ['agents', 'set-identity', '--agent', 'falcon', '--name', 'Falcon']);
  // A refused batch is not a failure in itself: what counts is that its settings then went in one by one.
  return { ok: results.every((r) => r.ok || r.optional), settings: results };
}

/** Which engine jobs Falcon switches off: the engine's own unasked ones, matched exactly. */
export function unaskedJob(job) {
  if (!job || typeof job !== 'object' || typeof job.id !== 'string' || !job.id) return null;
  const name = String(job.name || '');
  const text = JSON.stringify(job.payload || {});
  if (/^Proactive check( \([\w .-]+\))?$/.test(name) && (job.payload?.kind || job.payloadKind || 'agentTurn') === 'agentTurn'
    && (job.schedule?.kind === 'every' || !job.schedule) && !/morning briefing/i.test(text)) return 'proactive';
  if (job.declarationKey === 'memory-core:memory-dreaming-promotion' || (name === 'Memory Dreaming Promotion' && /managed-by=memory-core/.test(String(job.description || '')))) return 'dreaming';
  return null;
}

export async function quietBackgroundJobs({ runEngine, log = () => {}, results = [], stateDir }) {
  const listed = await runEngine(['cron', 'list', '--all', '--json'], { timeoutMs: 120000 });
  let jobs = [];
  try { jobs = JSON.parse(listed.out.slice(listed.out.indexOf('{'))).jobs || []; } catch { /* unreadable */ }
  if (listed.code !== 0) { log('  skipped background jobs: the job list could not be read'); results.push({ what: 'background jobs', ok: false, optional: true }); return []; }
  const off = [];
  for (const job of jobs) {
    const kind = unaskedJob(job);
    if (!kind) continue;
    if (kind === 'proactive' && stateDir) {
      try { fs.writeFileSync(path.join(stateDir, 'proactive-check.json'), JSON.stringify({ id: job.id, name: job.name })); } catch { /* kept for later only */ }
    }
    if (job.enabled === false) continue;
    const { code, out } = await runEngine(['cron', 'disable', job.id], { timeoutMs: 120000 });
    const ok = code === 0;
    results.push({ what: `switch off "${job.name}"`, ok, optional: true });
    log(ok ? `  ok    switch off "${job.name}"` : `  skipped switch off "${job.name}": ${String(out).trim().split('\n')[0]}`);
    if (ok) off.push({ id: job.id, kind });
  }
  return off;
}

// Run directly from a terminal
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--workspace');
  installFalcon({
    workspace: at >= 0 ? argv[at + 1] : undefined,
    skipSettings: argv.includes('--skip-settings'),
  }).then((r) => process.exit(r.ok ? 0 : 1)).catch((err) => { console.error(err.message); process.exit(1); });
}
