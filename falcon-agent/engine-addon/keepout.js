// Adapted from Nod src/server/local-files.ts, src/server/keep-out.ts and src/providers/agent-browser/downloads.ts (Apache-2.0); changed: privateName() and secretNames rewritten as keepOut() with Falcon's own folders, the engine's folder and browser profiles added and AppData no longer refused as a whole; the owner's keep-out list is a plain list of folders passed in (no database); downloadName() turned into safeName(), which cleans a name instead of refusing it; the %PDF- check widened into trueType() for Office files and programs with a document name.
//
// Falcon's keep-out rule for files, shared by the files skill (read-file.mjs, share-file.mjs) and copied
// as it is into the engine add-on (keepout.js), so it uses nothing but Node's own modules.
//
//   keepOut(filePath, { home, extra }) -> { blocked, why }   a file or folder Falcon must not read, find or send
//   safeName(name)                     -> a plain file name, safe to save under on any computer
//   trueType(file)                     -> { blocked, why }   a file whose first bytes do not match its name
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const win = process.platform === 'win32';
const fold = (value) => (win || process.platform === 'darwin' ? value.toLowerCase() : value);

// File names that hold passwords, keys or money (Nod's secretNames, plus Falcon's additions).
export const SECRET_NAMES = [
  /\.(pem|p12|pfx|ppk|kdbx|kdb|keychain|keychain-db|ovpn|gpg|asc|tfstate|1pux|1pif|env)$/i,
  /^\.env(\..*)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)/i,
  /^wallet\.dat$/i,
  /^ntuser\.dat/i,
  /credentials.*\.csv$/i,
  /^service-account.*\.json$/i,
  /^bitwarden_export/i,
  /^(\.npmrc|\.netrc|_netrc|\.pgpass|\.git-credentials)$/i,
];
// Windows' own hidden files, refused by name (the hidden mark itself is checked by the PowerShell twin).
const SYSTEM_NAMES = new Set(['desktop.ini', 'thumbs.db', '$recycle.bin', 'system volume information', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys']);

const WHY = {
  falcon: "That is inside Falcon's own folder, which he keeps out of.",
  engine: "That is inside the engine's folder, which holds Falcon's settings and keys, so he keeps out of it.",
  browser: 'That is inside a web browser\'s private data (saved passwords and sign-ins), so Falcon keeps out of it.',
  secret: 'That file holds passwords or keys, so I left it alone.',
  hidden: 'That is a hidden or system file, so I left it alone.',
  owner: 'The owner keeps Falcon out of that folder.',
};

function inside(root, target) {
  const rel = path.relative(fold(root), fold(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The real place a path points to, through junctions and links. A missing tail is kept as written. */
export function realPath(target) {
  const full = path.resolve(String(target));
  const resolve = fs.realpathSync.native || fs.realpathSync;
  let head = full;
  const tail = [];
  for (;;) {
    try {
      return path.join(resolve(head), ...tail.reverse());
    } catch {
      const up = path.dirname(head);
      if (up === head) return full;
      tail.push(path.basename(head));
      head = up;
    }
  }
}

function roots(home) {
  const local = path.join(home, 'AppData', 'Local');
  const support = path.join(home, 'Library', 'Application Support');
  const browsers = [
    path.join(local, 'Google', 'Chrome', 'User Data'),
    path.join(local, 'Google', 'Chrome Beta', 'User Data'),
    path.join(local, 'Chromium', 'User Data'),
    path.join(local, 'Microsoft', 'Edge', 'User Data'),
    path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data'),
    path.join(home, 'AppData', 'Roaming', 'Mozilla', 'Firefox', 'Profiles'),
    path.join(home, 'AppData', 'Roaming', 'Opera Software'),
    path.join(support, 'Google', 'Chrome'),
    path.join(support, 'Microsoft Edge'),
    path.join(support, 'BraveSoftware'),
    path.join(support, 'Firefox', 'Profiles'),
    path.join(home, '.config', 'google-chrome'),
    path.join(home, '.config', 'chromium'),
    path.join(home, '.mozilla'),
  ];
  return [
    { dir: path.join(home, '.falcon', 'engine'), why: WHY.engine },
    { dir: path.join(home, '.openclaw'), why: WHY.engine },
    { dir: path.join(home, '.falcon'), why: WHY.falcon },
    ...browsers.map((dir) => ({ dir, why: WHY.browser })),
  ];
}

function nameProblem(name) {
  if (!name) return '';
  if (SECRET_NAMES.some((pattern) => pattern.test(name))) return WHY.secret;
  if (name.startsWith('.') || SYSTEM_NAMES.has(name.toLowerCase())) return WHY.hidden;
  return '';
}

// Falcon's, the engine's and the browsers' folders, and the owner's keep-out folders.
function folderProblem(target, home, extra) {
  for (const { dir, why } of roots(home)) if (inside(dir, target)) return why;
  for (const dir of extra) if (dir && inside(dir, target)) return WHY.owner;
  return '';
}
// Every part of the path after the drive or root: a hidden folder hides what is in it.
function partProblem(target) {
  for (const part of target.slice(path.parse(target).root.length).split(/[\\/]+/)) {
    const why = nameProblem(part);
    if (why) return why;
  }
  return '';
}

/**
 * Whether Falcon must keep out of a file or folder. The path is checked as written and where it really
 * leads (junctions and links), against Falcon's and the engine's folders, browser profiles, hidden and
 * system names, secret file names, and the owner's own keep-out folders (extra).
 */
export function keepOut(filePath, { home = os.homedir(), extra = [] } = {}) {
  if (!filePath || typeof filePath !== 'string') return { blocked: true, why: 'Say which file, with its full path.' };
  const written = path.resolve(filePath);
  const real = realPath(written);
  const homes = [...new Set([path.resolve(home), realPath(home)])];
  const extras = [...new Set((Array.isArray(extra) ? extra : [extra]).filter(Boolean).flatMap((dir) => [path.resolve(String(dir)), realPath(String(dir))]))];
  // The folders first, for every spelling of the path and of the home folder (a short name such as
  // RUNNER~1 and its long form), so the reason names the folder, not only a hidden name in it.
  const targets = [...new Set([written, real])];
  for (const target of targets) {
    for (const h of homes) {
      const why = folderProblem(target, h, extras);
      if (why) return { blocked: true, why };
    }
  }
  for (const target of targets) {
    const why = partProblem(target);
    if (why) return { blocked: true, why };
  }
  return { blocked: false, why: '' };
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const NAME_BYTES = 200;

/**
 * A plain file name: no folders, no control or direction characters, nothing Windows refuses, at most
 * 200 bytes with the extension kept. Never empty.
 */
export function safeName(name) {
  let clean = String(name ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ \./g, '.')
    .trim()
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');
  if (!clean) clean = 'file';
  if (RESERVED.test(clean)) clean = `_${clean}`;
  if (Buffer.byteLength(clean) > NAME_BYTES) {
    const dot = clean.lastIndexOf('.');
    const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : '';
    let stem = '';
    for (const ch of clean.slice(0, clean.length - ext.length)) {
      if (Buffer.byteLength(stem + ch + ext) > NAME_BYTES) break;
      stem += ch;
    }
    clean = `${stem.trimEnd()}${ext}`;
  }
  return clean;
}

const NOT_WHAT_IT_SAYS = 'This file is not what its name says, so I left it alone.';
const ZIP_KINDS = new Set(['docx', 'docm', 'dotx', 'xlsx', 'xlsm', 'xltx', 'pptx', 'pptm', 'potx', 'odt', 'ods', 'odp', 'epub']);
const PROGRAM_KINDS = new Set(['exe', 'dll', 'com', 'scr', 'sys', 'cpl', 'ocx', 'drv', 'efi', 'mui', 'node', 'pyd', 'ax']);

function firstBytes(file, size = 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size);
    const read = fs.readSync(fd, buf, 0, size, 0);
    return buf.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

/** A Windows program: "MZ" at the start and a "PE" header where the start says it is. */
export function isProgram(head) {
  if (head.length < 0x40 || head[0] !== 0x4d || head[1] !== 0x5a) return false;
  const pe = head.readUInt32LE(0x3c);
  return pe + 4 <= head.length && head.toString('latin1', pe, pe + 4) === 'PE\0\0';
}

/**
 * Whether a file's first bytes match its name: a .pdf starts with %PDF-, an Office file is a zip, and a
 * program never wears a document's name.
 */
export function trueType(file) {
  let head;
  try { head = firstBytes(file); } catch { return { blocked: false, why: '' }; }
  const kind = path.extname(String(file)).slice(1).toLowerCase();
  if (isProgram(head) && !PROGRAM_KINDS.has(kind)) return { blocked: true, why: NOT_WHAT_IT_SAYS };
  if (kind === 'pdf' && head.toString('latin1', 0, 5) !== '%PDF-') return { blocked: true, why: NOT_WHAT_IT_SAYS };
  if (ZIP_KINDS.has(kind) && !(head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04)) return { blocked: true, why: NOT_WHAT_IT_SAYS };
  return { blocked: false, why: '' };
}
