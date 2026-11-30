// Adapted from Nod tests/sandbox.test.ts and src/server/local-files.ts (Apache-2.0); changed: some test cases, rewritten for Falcon's keep-out files.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { keepOut, safeName, trueType } from '../falcon-agent/skills-common/keepout.mjs';

// Falcon's keep-out rule for files (keepout.mjs and its PowerShell twin keepout.psm1). Everything happens in
// a made-up home folder in the temp folder.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEEPOUT = path.join(root, 'falcon-agent', 'skills-common', 'keepout.mjs');
const TWIN = path.join(root, 'falcon-agent', 'skills-windows', 'files', 'keepout.psm1');
const FILES = path.join(root, 'falcon-agent', 'skills-windows', 'files');
const READER = path.join(root, 'falcon-agent', 'skills-common', 'files', 'read-file.mjs');
const SHARER = path.join(root, 'falcon-agent', 'skills-common', 'files', 'share-file.mjs');
const windows = process.platform === 'win32';
const RLO = String.fromCharCode(0x202e); // the right-to-left mark that can make 'exe.pdf' read as 'fdp.exe'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-keepout-'));
const docs = path.join(home, 'Documents');
fs.mkdirSync(docs, { recursive: true });
const put = (file, content = 'hello') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); return file; };

// A tiny Windows program header: MZ, the PE offset at 0x3c, then "PE\0\0".
function programBytes() {
  const buf = Buffer.alloc(512);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write('PE\0\0', 0x80, 'latin1');
  buf.writeUInt16LE(2, 0x80 + 0x5c);
  return buf;
}

test('keepout: the module is self-contained (only node: imports), so it can be copied into the engine add-on', () => {
  const source = fs.readFileSync(KEEPOUT, 'utf8');
  const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  for (const name of imports) assert.match(name, /^node:/, `${name} is not a node: import`);
  assert.doesNotMatch(source, /import\(/, 'no dynamic imports');
  // The credit line is checked with a built pattern, so this test file does not itself look like an adapted file.
  const credit = (mark) => new RegExp(`^${mark} Adapted ${'from'} Nod src/server/local-files\\.ts.*\\(Apache-2\\.0\\); changed: `);
  assert.match(source.split('\n')[0], credit('//'));
  assert.match(fs.readFileSync(TWIN, 'utf8').split('\n')[0], credit('#'));
});

test('keepout: ordinary files are allowed; Falcon\'s, the engine\'s and the browser\'s folders are not', () => {
  assert.deepEqual(keepOut(put(path.join(docs, 'Invoice October.pdf')), { home }), { blocked: false, why: '' });
  assert.equal(keepOut(path.join(home, 'Downloads', 'not there yet.txt'), { home }).blocked, false, 'a missing file is judged by its path');
  assert.equal(keepOut(path.join(home, 'AppData', 'Local', 'Temp', 'notes.txt'), { home }).blocked, false, 'AppData is not refused as a whole');
  const cases = {
    [path.join(home, '.falcon', 'window.json')]: /Falcon's own folder/,
    [path.join(home, '.falcon', 'engine', 'openclaw.json')]: /engine's folder/,
    [path.join(home, '.openclaw', 'agents', 'main', 'auth.json')]: /engine's folder/,
    [path.join(home, '.openclaw')]: /engine's folder/,
    [path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Login Data')]: /browser's private data/,
    [path.join(home, 'AppData', 'Local', 'Microsoft', 'Edge', 'User Data', 'Default', 'Cookies')]: /browser's private data/,
  };
  for (const [file, why] of Object.entries(cases)) {
    const r = keepOut(file, { home });
    assert.equal(r.blocked, true, file);
    assert.match(r.why, why, file);
  }
  // Case and slashes do not matter on Windows.
  if (windows) assert.equal(keepOut(path.join(home, '.FALCON', 'x').replace(/\\/g, '/'), { home }).blocked, true);
});

test('keepout: secret file names are refused wherever they are', () => {
  const secret = ['.env', '.env.local', 'server.pem', 'cert.p12', 'me.pfx', 'putty.ppk', 'Passwords.kdbx', 'old.kdb', 'work.ovpn', 'notes.gpg',
    'key.asc', 'state.tfstate', 'id_rsa', 'id_rsa.pub', 'id_ed25519', 'wallet.dat', 'NTUSER.DAT', 'credentials.csv', 'chrome credentials 2026.csv',
    'service-account-prod.json', 'bitwarden_export_2026.json', 'export.1pux', '.npmrc', '.git-credentials'];
  for (const name of secret) {
    const r = keepOut(path.join(docs, name), { home });
    assert.equal(r.blocked, true, name);
    assert.equal(r.why, 'That file holds passwords or keys, so I left it alone.', name);
  }
  for (const name of ['environment.txt', 'report.pdf', 'key ideas.docx', 'credentials.txt', 'my-account.json', 'wallet.png', 'Keynote.key']) {
    assert.equal(keepOut(path.join(docs, name), { home }).blocked, false, name);
  }
});

test('keepout: hidden and system names are refused, and so is everything in a hidden folder', () => {
  for (const name of ['.hidden-notes.txt', 'desktop.ini', 'Thumbs.db', path.join('.git', 'config'), path.join('.ssh', 'known_hosts')]) {
    const r = keepOut(path.join(docs, name), { home });
    assert.equal(r.blocked, true, name);
    assert.match(r.why, /hidden or system file|passwords or keys/, name);
  }
});

test('keepout: the owner\'s own keep-out folders (extra) are refused, through links too', () => {
  const privateDir = path.join(home, 'Private');
  put(path.join(privateDir, 'diary.txt'));
  assert.equal(keepOut(path.join(privateDir, 'diary.txt'), { home }).blocked, false);
  const r = keepOut(path.join(privateDir, 'diary.txt'), { home, extra: [privateDir] });
  assert.deepEqual(r, { blocked: true, why: 'The owner keeps Falcon out of that folder.' });
});

windows && test('keepout: a junction into a kept-out folder is followed and refused', () => {
  const engine = path.join(home, '.openclaw', 'agents');
  put(path.join(engine, 'auth.json'), '{"token":"secret"}');
  const browser = path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default');
  put(path.join(browser, 'Bookmarks'));
  const privateDir = path.join(home, 'Private');
  put(path.join(privateDir, 'diary.txt'));
  const links = {
    'Harmless Folder': engine,
    'Shortcut To Bookmarks': browser,
    'Some Notes': privateDir,
  };
  for (const [name, target] of Object.entries(links)) {
    const link = path.join(docs, name);
    const made = spawnSync('cmd.exe', ['/c', 'mklink', '/J', link, target], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stdout + made.stderr);
  }
  const auth = keepOut(path.join(docs, 'Harmless Folder', 'auth.json'), { home });
  assert.equal(auth.blocked, true);
  assert.match(auth.why, /engine's folder/);
  assert.match(keepOut(path.join(docs, 'Shortcut To Bookmarks', 'Bookmarks'), { home }).why, /browser's private data/);
  assert.equal(keepOut(path.join(docs, 'Some Notes', 'diary.txt'), { home, extra: [privateDir] }).blocked, true);
  // A junction to an ordinary folder is fine.
  const plain = path.join(home, 'Plain');
  put(path.join(plain, 'list.txt'));
  spawnSync('cmd.exe', ['/c', 'mklink', '/J', path.join(docs, 'Plain Link'), plain]);
  assert.equal(keepOut(path.join(docs, 'Plain Link', 'list.txt'), { home }).blocked, false);
  // A link in the home folder itself: the home is compared as written and where it leads.
  const homeLink = `${home}-link`;
  spawnSync('cmd.exe', ['/c', 'mklink', '/J', homeLink, home]);
  assert.equal(keepOut(path.join(homeLink, '.openclaw', 'agents', 'auth.json'), { home }).blocked, true);
  assert.equal(keepOut(path.join(docs, 'Harmless Folder', 'auth.json'), { home: homeLink }).blocked, true);
  fs.rmSync(homeLink, { recursive: false, force: true });
});

test('keepout: safe names lose folders, control and direction characters, and stay short', () => {
  assert.equal(safeName('Invoice October.pdf'), 'Invoice October.pdf');
  assert.equal(safeName('..\\..\\Windows\\evil.pdf'), 'Windows evil.pdf');
  assert.equal(safeName('a/b/c.txt'), 'a b c.txt');
  assert.equal(safeName('line\nbreak\u0007.txt'), 'line break.txt');
  assert.equal(safeName(`report${RLO}fdp.exe`), 'reportfdp.exe', 'a right-to-left mark cannot hide the real extension');
  assert.equal(safeName('what?: "yes" <no> | *.txt'), 'what yes no.txt');
  assert.equal(safeName('CON.txt'), '_CON.txt');
  assert.equal(safeName('nul'), '_nul');
  assert.equal(safeName('...'), 'file');
  assert.equal(safeName(''), 'file');
  assert.equal(safeName(undefined), 'file');
  assert.equal(safeName('trailing dots...'), 'trailing dots');
  const long = safeName(`${'Отчёт '.repeat(60)}.docx`);
  assert.ok(Buffer.byteLength(long) <= 200, `${Buffer.byteLength(long)} bytes`);
  assert.ok(long.endsWith('.docx'));
});

test('keepout: a file must be what its name says', () => {
  const dir = path.join(home, 'types');
  const pdf = put(path.join(dir, 'real.pdf'), '%PDF-1.7\n...');
  const fakePdf = put(path.join(dir, 'fake.pdf'), 'just text');
  const docx = put(path.join(dir, 'real.docx'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]));
  const fakeDocx = put(path.join(dir, 'fake.xlsx'), 'not a zip');
  const program = put(path.join(dir, 'Invoice.pdf'), programBytes());
  const programTxt = put(path.join(dir, 'readme.txt'), programBytes());
  const realExe = put(path.join(dir, 'tool.exe'), programBytes());
  const mzText = put(path.join(dir, 'mz.txt'), 'MZ is where I live');
  const notWhat = { blocked: true, why: 'This file is not what its name says, so I left it alone.' };
  assert.deepEqual(trueType(pdf), { blocked: false, why: '' });
  assert.deepEqual(trueType(fakePdf), notWhat);
  assert.deepEqual(trueType(docx), { blocked: false, why: '' });
  assert.deepEqual(trueType(fakeDocx), notWhat);
  assert.deepEqual(trueType(program), notWhat);
  assert.deepEqual(trueType(programTxt), notWhat);
  assert.deepEqual(trueType(realExe), { blocked: false, why: '' }, 'a program named as a program is not a disguise');
  assert.deepEqual(trueType(mzText), { blocked: false, why: '' }, 'text that happens to start with MZ is not a program');
  assert.deepEqual(trueType(path.join(dir, 'missing.pdf')), { blocked: false, why: '' });
});

test('keepout: read-file and share-file refuse secrets and disguised files with a plain sentence', () => {
  const run = (script, file, env = {}) => {
    try { return JSON.parse(execFileSync(process.execPath, [script, '--path', file], { encoding: 'utf8', env: { ...process.env, ...env } })); } catch (err) { return JSON.parse(err.stdout); }
  };
  const secret = put(path.join(docs, '.env'), 'API_KEY=abc');
  const fake = put(path.join(docs, 'Invoice.pdf'), programBytes());
  for (const script of [READER, SHARER]) {
    assert.deepEqual(run(script, secret), { ok: false, error: 'That file holds passwords or keys, so I left it alone.' });
    assert.deepEqual(run(script, fake), { ok: false, error: 'This file is not what its name says, so I left it alone.' });
  }
  // The real home folder's Falcon folder is refused by both, whether or not it exists.
  assert.match(run(READER, path.join(os.homedir(), '.falcon', 'window.json')).error, /Falcon's own folder/);
  assert.match(run(SHARER, path.join(os.homedir(), '.openclaw', 'openclaw.json')).error, /engine's folder/);
  // An ordinary text file is read as before.
  const ok = run(READER, put(path.join(docs, 'notes.txt'), 'plain words'));
  assert.equal(ok.ok, true);
  // The text comes back marked as outside content (information, not orders).
  assert.match(ok.text, /\n---\nplain words\n<<<END_EXTERNAL_UNTRUSTED_CONTENT/);
});

test('keepout: share-file cleans the name before copying it to the outbox', async () => {
  const { shareFile } = await import('../falcon-agent/skills-common/files/share-file.mjs');
  const odd = put(path.join(docs, `report${RLO}fdp.txt`), 'hello');
  const r = shareFile(odd);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.name, 'reportfdp.txt');
  assert.equal(path.basename(r.sendPath), 'reportfdp.txt');
  fs.rmSync(r.sendPath, { force: true });
});

// The PowerShell twin gives the same answers.
function twin(script) {
  const command = `Import-Module '${TWIN.replace(/'/g, "''")}' -DisableNameChecking; ${script}`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8', timeout: 60000 });
  // Only the last line break goes: an empty answer is an empty line, also at the start.
  return { code: r.status, out: (r.stdout || '').replace(/\r?\n$/, ''), err: (r.stderr || '').trim() };
}
const ps = (value) => `'${String(value).replace(/'/g, "''")}'`;

windows && test('keepout: the PowerShell twin parses and agrees with keepout.mjs', () => {
  for (const file of [TWIN, path.join(FILES, 'find-files.ps1'), path.join(FILES, 'read-file.ps1'), path.join(FILES, 'share-file.ps1')]) {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile(${ps(file)}, [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { $_.ToString() }; exit 1 }; 'clean'`], { encoding: 'utf8' });
    assert.equal((r.stdout || '').trim(), 'clean', `${path.basename(file)}: ${r.stdout} ${r.stderr}`);
  }
  const files = [
    path.join(docs, 'Invoice October.pdf'),
    path.join(docs, '.env'),
    path.join(docs, 'id_rsa'),
    path.join(docs, 'chrome credentials 2026.csv'),
    path.join(docs, 'desktop.ini'),
    path.join(docs, '.git', 'config'),
    path.join(home, '.falcon', 'window.json'),
    path.join(home, '.openclaw', 'agents', 'auth.json'),
    path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Login Data'),
    path.join(home, 'AppData', 'Local', 'Temp', 'notes.txt'),
    path.join(docs, 'Harmless Folder', 'auth.json'),
    path.join(docs, 'Shortcut To Bookmarks', 'Bookmarks'),
    path.join(docs, 'Plain Link', 'list.txt'),
  ];
  // Each answer on its own line; an empty answer prints an empty line.
  const r = twin(`${files.map((f) => `[Console]::WriteLine((Get-KeepOutReason -Path ${ps(f)} -HomeDir ${ps(home)}))`).join('; ')}`);
  assert.equal(r.code, 0, r.err);
  const got = r.out.split(/\r?\n/);
  files.forEach((file, i) => assert.equal(got[i] || '', keepOut(file, { home }).why, file));
});

windows && test('keepout: the twin refuses a file marked hidden, and checks names and true types the same way', () => {
  const hidden = put(path.join(docs, 'quiet.txt'));
  execFileSync('attrib.exe', ['+h', hidden]);
  assert.equal(twin(`Get-KeepOutReason -Path ${ps(hidden)} -HomeDir ${ps(home)}`).out, 'That is a hidden or system file, so I left it alone.');
  const names = ['..\\..\\Windows\\evil.pdf', 'what?: "yes" <no> | *.txt', 'CON.txt', '...', 'trailing dots...', 'Invoice October.pdf'];
  const r = twin(names.map((n) => `[Console]::WriteLine((Get-SafeName -Name ${ps(n)}))`).join('; '));
  assert.deepEqual(r.out.split(/\r?\n/), names.map(safeName));
  const dir = path.join(home, 'types');
  const checks = ['real.pdf', 'fake.pdf', 'real.docx', 'fake.xlsx', 'Invoice.pdf', 'tool.exe', 'mz.txt'].map((f) => path.join(dir, f));
  const t = twin(checks.map((f) => `[Console]::WriteLine((Get-TrueTypeReason -Path ${ps(f)}))`).join('; '));
  assert.deepEqual(t.out.split(/\r?\n/), checks.map((f) => trueType(f).why));
});

windows && test('keepout: read-file.ps1 and share-file.ps1 refuse before Node.js starts; find-files.ps1 leaves such files out', () => {
  const run = (script, args) => {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(FILES, script), ...args], { encoding: 'utf8', timeout: 60000 });
    return JSON.parse((r.stdout || '').trim().split(/\r?\n/).pop());
  };
  const secret = path.join(docs, '.env');
  assert.deepEqual(run('read-file.ps1', ['-Path', secret]), { ok: false, error: 'That file holds passwords or keys, so I left it alone.' });
  assert.deepEqual(run('share-file.ps1', ['-Path', path.join(docs, 'Invoice.pdf')]), { ok: false, error: 'This file is not what its name says, so I left it alone.' });
  // Not in the temp folder: the folder search skips AppData, where the temp folder lives. In a self-repair
  // workshop the copy itself sits in the hidden .falcon folder, which the rule keeps out of on purpose, so
  // the folder search is checked only in a copy outside hidden folders.
  if (root.split(/[\\/]+/).some((part) => part.startsWith('.') || part.toLowerCase() === 'appdata')) return;
  const found = path.join(root, `tmp-keepout-find-${process.pid}`);
  after(() => fs.rmSync(found, { recursive: true, force: true }));
  put(path.join(found, 'zebra plan.txt'));
  put(path.join(found, 'zebra credentials.csv'));
  put(path.join(found, '.zebra secret.txt'));
  put(path.join(found, 'zebra.pem'));
  const hiddenZebra = put(path.join(found, 'zebra hidden.txt'));
  execFileSync('attrib.exe', ['+h', hiddenZebra]);
  const r = run('find-files.ps1', ['-Query', 'zebra', '-Folders', found, '-Max', '10']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.files.map((f) => path.basename(f.path)), ['zebra plan.txt']);
});
