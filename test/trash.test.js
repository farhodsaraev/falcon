import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The Windows delete-to-Recycle-Bin script. These checks use -Check, which deletes nothing, on files
// made for the test in a temporary folder; the refusals stop before anything could be deleted.
const here = path.dirname(fileURLToPath(import.meta.url));
const TRASH = path.join(here, '..', 'falcon-agent', 'skills-windows', 'files', 'trash.ps1');
const windows = process.platform === 'win32';

if (!windows) test('trash: the Windows delete checks run only on Windows', { skip: 'needs Windows PowerShell' }, () => {});

function trash(...args) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', TRASH, ...args], { encoding: 'utf8', timeout: 60000 });
  return { code: r.status, reply: JSON.parse((r.stdout || '').trim() || '{}'), err: (r.stderr || '').trim() };
}

windows && test('trash: a plain file would go to the Recycle Bin; programs and protected places are refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-trash-'));
  try {
    const note = path.join(dir, 'note.txt');
    fs.writeFileSync(note, 'hello');
    for (const name of ['tool.exe', 'helper.DLL', 'script.ps1', 'shortcut.lnk', 'setup.msi', 'page.hta', 'site.url', 'disk.iso', 'x.settingcontent-ms']) fs.writeFileSync(path.join(dir, name), 'x');
    fs.mkdirSync(path.join(dir, 'with-program'));
    fs.writeFileSync(path.join(dir, 'with-program', 'run.bat'), 'x');
    fs.mkdirSync(path.join(dir, 'plain'));
    fs.writeFileSync(path.join(dir, 'plain', 'a.txt'), 'x');

    let r = trash('-Path', note, '-Check');
    assert.equal(r.code, 0, JSON.stringify(r));
    assert.equal(r.reply.ok, true);
    assert.equal(r.reply.recycleBin, true);
    assert.equal(r.reply.deleted, false);
    assert.ok(fs.existsSync(note), '-Check deletes nothing');

    r = trash('-Path', path.join(dir, 'plain'), '-Check');
    assert.equal(r.reply.ok, true, JSON.stringify(r));
    assert.equal(r.reply.kind, 'folder');

    for (const name of ['tool.exe', 'helper.DLL', 'script.ps1', 'shortcut.lnk', 'setup.msi', 'page.hta', 'site.url', 'disk.iso', 'x.settingcontent-ms']) {
      r = trash('-Path', path.join(dir, name), '-Check');
      assert.equal(r.code, 1, name);
      assert.match(r.reply.error, /is a program or part of one/, name);
      assert.ok(fs.existsSync(path.join(dir, name)));
    }
    r = trash('-Path', path.join(dir, 'with-program'), '-Check');
    assert.match(r.reply.error, /holds a program or part of one \(run\.bat\)/);

    r = trash('-Path', 'note.txt', '-Check');
    assert.match(r.reply.error, /full path/);
    r = trash('-Path', path.join(dir, 'missing.txt'), '-Check');
    assert.match(r.reply.error, /There is no file or folder/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

windows && test('trash: Windows, Program Files, Falcon\'s folder, drives and main folders are never deleted', () => {
  const falcon = path.join(os.homedir(), '.falcon');
  const cases = [
    [path.join(process.env.SystemRoot || 'C:\\Windows', 'win.ini'), /never delete from/],
    [process.env.ProgramFiles || 'C:\\Program Files', /never delete from/],
    [os.homedir(), /holds .*\.falcon|whole drive or one of your main folders/],
    [path.parse(os.homedir()).root, /holds|whole drive/],
    [path.join(os.homedir(), 'Desktop'), /whole drive or one of your main folders/],
  ];
  if (fs.existsSync(falcon)) cases.push([falcon, /never delete from/]);
  for (const [target, error] of cases) {
    if (!fs.existsSync(target)) continue;
    const r = trash('-Path', target, '-Check');
    assert.equal(r.code, 1, `${target}: ${JSON.stringify(r)}`);
    assert.match(r.reply.error, error, target);
  }
});

windows && test('trash: the script deletes only through the Recycle Bin and asks first off the fixed disks', () => {
  const source = fs.readFileSync(TRASH, 'utf8');
  assert.match(source, /Adapted from Nod src\/server\/local-files\.ts \(Apache-2\.0\)/);
  assert.match(source, /RecycleOption\]::SendToRecycleBin/);
  assert.doesNotMatch(source, /Remove-Item|DeletePermanently/);
  assert.match(source, /needsConfirmation = \$true/);
  assert.match(source, /\$forGood -and -not \$Confirmed/);
  assert.ok(/^[\x00-\x7F]*$/.test(source), 'ASCII only, for Windows PowerShell 5.1');
});
