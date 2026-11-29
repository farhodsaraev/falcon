// Licence rules (docs/nod-plan/README.md, section 9): no other project's name in what the owner or the
// AI model reads, no GPL code, and every file with adapted code is credited in NOTICE and says so itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const self = path.relative(root, fileURLToPath(import.meta.url)).replace(/\\/g, '/');
const rel = (file) => path.relative(root, file).replace(/\\/g, '/');

// Folders that are not part of the product: history, packages, plans (which may name the source), build output.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'docs', 'dist', '.claude']);
// The maker's full copy of the repository, as opposed to an installed Falcon or its workshop.
const fullRepo = fs.existsSync(path.join(root, 'scripts', 'release.mjs'));
const CODE = /\.(js|mjs|cjs|ps1|psm1|sh|cmd|css|html)$/i;
// The header form; built from parts so this file does not carry the header itself.
const SOURCE = ['N', 'od'].join('');
const COMMENT = String.raw`^\s*(?://|#|/\*+|\*|<!--|::|rem\b)`;
const HEADER = new RegExp(String.raw`${COMMENT}\s*Adapted from ${SOURCE} .+ \(Apache-2\.0\); changed: \S`, 'i');
const HEADER_ANY = new RegExp(String.raw`${COMMENT}\s*Adapted from ${SOURCE}\b`, 'i');
const IS_COMMENT = new RegExp(String.raw`${COMMENT}|^\s*$|^#!`, 'i');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full, out); }
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

// Text only: a file with a NUL byte near the start is binary (images, zips), and very large files are not ours.
function readText(file) {
  const stat = fs.statSync(file);
  if (stat.size > 5 * 1024 * 1024) return null;
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, 8192).includes(0)) return null;
  return buf.toString('utf8');
}

const allFiles = walk(root);
const textOf = new Map();
for (const file of allFiles) {
  const r = rel(file);
  if (r === 'NOTICE' || r.startsWith('LICENSES/')) continue;
  const text = readText(file);
  if (text !== null) textOf.set(r, text);
}

// The header sits at the top: in the comment lines the file starts with. Returns those header lines' indexes.
function headerLines(text) {
  const found = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && IS_COMMENT.test(lines[i]); i++) if (HEADER.test(lines[i])) found.push(i);
  return found;
}
const hasHeader = (text) => headerLines(text).length > 0;

test('the owner and the AI model never see the source project\'s name', () => {
  const checked = [...textOf.keys()].filter((r) =>
    r.startsWith('ui/')
    || /^falcon-agent\/[^/]+\.md$/.test(r)
    || (r.startsWith('falcon-agent/') && path.posix.basename(r) === 'SKILL.md'));
  assert.ok(checked.length > 0, 'found the window and guide files');
  const name = new RegExp(`\\b${SOURCE}\\b`);
  const found = [];
  for (const r of checked) {
    const text = textOf.get(r);
    // A code file may carry the credit header at its top; a guide the AI reads may not (it would read it).
    const exempt = new Set(CODE.test(r) ? headerLines(text) : []);
    text.split(/\r?\n/).forEach((line, i) => {
      if (exempt.has(i)) return;
      if (name.test(line) || /n8n/i.test(line)) found.push(`${r}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, []);
});

test('no GPL code: no phonemizer and no GPL licence header anywhere in the repository', () => {
  const phonemizer = new RegExp(['phonemi', 'zer|spello', 'phone|espeak[ -]?ng'].join(''), 'i');
  const gpl = new RegExp([
    'GNU (Lesser |Library |Affero )?General ', 'Public License',
    '|SPDX-License-Identifier:[^\\n]*\\b(A|L)?GPL',
    '|\\b(A|L)?GPL-[23]\\.0(-only|-or-later|\\+)?\\b',
  ].join(''), 'i');
  const found = [];
  for (const [r, text] of textOf) {
    if (r === self) continue;
    if (phonemizer.test(text)) found.push(`${r}: phonemizer code`);
    if (gpl.test(text)) found.push(`${r}: GPL licence text`);
  }
  assert.deepEqual(found, []);
});

test('each file with adapted code has the header line and is listed in NOTICE, and the other way round', () => {
  const notice = fs.readFileSync(path.join(root, 'NOTICE'), 'utf8').split(/\r?\n/);
  const start = notice.findIndex((line) => line.startsWith('Falcon files with adapted code.'));
  assert.ok(start >= 0, 'NOTICE has the list of files with adapted code');
  const end = notice.findIndex((line, i) => i > start && line.startsWith('Falcon files with adapted prompt wording'));
  assert.ok(end > start, 'NOTICE has the list of files with adapted prompt wording after it');
  const listed = notice.slice(start + 1, end)
    .filter((line) => /^ {4}\S/.test(line) && !line.trim().startsWith('('))
    .map((line) => line.trim());

  const problems = [];
  for (const r of listed) {
    const text = textOf.get(r);
    // An installed copy carries only what Falcon needs to run, so listed developer files may be absent there.
    if (!fs.existsSync(path.join(root, r))) { if (fullRepo) problems.push(`${r}: listed in NOTICE but does not exist`); }
    else if (text === undefined || !hasHeader(text)) problems.push(`${r}: listed in NOTICE but has no "Adapted from" header line at its top`);
  }
  for (const [r, text] of textOf) {
    if (r === self) continue;
    if (!text.split(/\r?\n/).some((line) => HEADER_ANY.test(line))) continue;
    if (!listed.includes(r)) problems.push(`${r}: has an "Adapted from" line but is not in the NOTICE list`);
    else if (!hasHeader(text)) problems.push(`${r}: its "Adapted from" line is not a full header at the top of the file`);
  }
  assert.deepEqual(problems, []);
});
