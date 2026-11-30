// Falcon has no npm dependencies and no build step: every import is a file path or a node:* module, no
// package.json lists dependencies or install scripts, the window (ui/) never imports the app (src/), and
// the skill scripts never import the app's own code (src/app). A self-repair writer that adds a package
// would stop the owner's Falcon from starting, so the Workshop runs this too.
// Installed copies have no scripts/ or installer/ folder: only the folders that exist are walked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOLDERS = ['src', 'ui', 'scripts', 'falcon-agent', 'installer', 'test'];
const CODE = /\.(?:m|c)?js$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'fixtures']);

// Bare names that are allowed, each with its reason: a file and the exact specifier.
// (An add-on that must import an engine plugin API by name would go here.)
const ALLOWED = [];

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full, out); } else if (e.isFile()) out.push(full);
  }
  return out;
}
const rel = (file) => path.relative(root, file).replace(/\\/g, '/');
const files = FOLDERS.filter((f) => fs.existsSync(path.join(root, f))).flatMap((f) => walk(path.join(root, f)));
const code = files.filter((f) => CODE.test(f));

// Static imports and re-exports, side-effect imports, dynamic import() with a plain string, and require().
// Line comments are dropped first; code inside template strings (a test's pretend Falcon) is still read,
// which is fine: it must follow the same rules.
const IMPORTS = [
  /^\s*import\s+(?:[\w$*{}\s,]+?\s+from\s+)?['"]([^'"\n]+)['"]/gm,
  /^\s*export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+['"]([^'"\n]+)['"]/gm,
  /\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];
function importsOf(text) {
  const plain = text.replace(/^\s*\/\/.*$/gm, '');
  const found = [];
  for (const re of IMPORTS) for (const m of plain.matchAll(re)) found.push(m[1]);
  return found;
}
const isBare = (spec) => !/^(?:\.{1,2}\/|\/|node:|file:|data:|[a-zA-Z]:[\\/])/.test(spec) && spec !== '.' && spec !== '..';
const resolveFrom = (file, spec) => (/^\.{1,2}\//.test(spec) ? path.resolve(path.dirname(file), spec) : null);
const inside = (target, folder) => { const r = path.relative(path.join(root, folder), target); return r && !r.startsWith('..') && !path.isAbsolute(r); };

test('architecture: every import is a file path or a node:* module, never a package by name', () => {
  assert.ok(code.length > 20, 'the code was found');
  const bad = [];
  for (const file of code) {
    for (const spec of importsOf(fs.readFileSync(file, 'utf8'))) {
      if (!isBare(spec)) continue;
      if (ALLOWED.some((a) => a.file === rel(file) && a.spec === spec)) continue;
      bad.push(`${rel(file)} imports "${spec}"${builtinModules.includes(spec) ? ` (write node:${spec})` : ''}`);
    }
  }
  assert.deepEqual(bad, [], 'Falcon has no npm dependencies: use node:* modules or Falcon\'s own files');
});

test('architecture: no package.json lists dependencies or install scripts', () => {
  const manifests = files.filter((f) => path.basename(f) === 'package.json');
  const top = path.join(root, 'package.json');
  if (fs.existsSync(top)) manifests.push(top);
  assert.ok(manifests.length >= 1, 'a package.json was found');
  const bad = [];
  for (const file of manifests) {
    let pkg;
    try { pkg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { bad.push(`${rel(file)} is not valid JSON: ${err.message}`); continue; }
    for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies']) {
      const v = pkg[key];
      if (v && (Array.isArray(v) ? v.length : Object.keys(v).length)) bad.push(`${rel(file)} has ${key}: ${JSON.stringify(v)}`);
    }
    for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'preprepare', 'postprepare']) {
      if (pkg.scripts && pkg.scripts[hook]) bad.push(`${rel(file)} has an install script "${hook}": ${pkg.scripts[hook]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('architecture: the window (ui/) never imports the app (src/), and skill scripts never import src/app', () => {
  const bad = [];
  for (const file of code) {
    const fromUi = inside(file, 'ui');
    const fromSkill = /^falcon-agent\/skills-[^/]+\//.test(rel(file));
    if (!fromUi && !fromSkill) continue;
    for (const spec of importsOf(fs.readFileSync(file, 'utf8'))) {
      const target = resolveFrom(file, spec);
      if (!target) continue;
      if (fromUi && inside(target, 'src')) bad.push(`${rel(file)} (the window) imports ${spec}`);
      if (fromSkill && inside(target, path.join('src', 'app'))) bad.push(`${rel(file)} (a skill script) imports ${spec}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('architecture: the import reader finds every kind of import', () => {
  // Written with "@" for the quote, so that this file's own walk does not read the samples as imports.
  const sample = [
    'import fs from @node:fs@;',
    'import { a, b } from @./a.js@;',
    'import @./side.js@;',
    'export { x } from @../x.js@;',
    'export * from @lodash@;',
    'const m = await import(@left-pad@);',
    'const r = require(@express@);',
    '// import nothing from @commented-out@;',
  ].join('\n').replace(/@/g, "'");
  assert.deepEqual(importsOf(sample).sort(), ['../x.js', './a.js', './side.js', 'express', 'left-pad', 'lodash', 'node:fs'].sort());
  assert.deepEqual(importsOf(sample).filter(isBare).sort(), ['express', 'left-pad', 'lodash']);
  assert.equal(isBare('fs'), true, 'a Node.js module without node: counts as a bare name');
});
