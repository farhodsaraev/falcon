import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The Windows apps skill refuses system shortcuts before it presses anything, so these checks send no
// keys to any window. The shortcut list and its test cases are adapted from Nod (Apache-2.0).
const here = path.dirname(fileURLToPath(import.meta.url));
const APPS = path.join(here, '..', 'falcon-agent', 'skills-windows', 'apps', 'apps.ps1');
const SCREENSHOT = path.join(here, '..', 'falcon-agent', 'skills-windows', 'screen', 'screenshot.ps1');
const windows = process.platform === 'win32';

// Off Windows, one test stands in for the rest and is skipped under this exact title.
if (!windows) test('apps policy: the Windows apps checks run only on Windows', { skip: 'needs Windows PowerShell' }, () => {});

function powershell(args) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const apps = (...args) => powershell(['-File', APPS, ...args]);

windows && test('apps policy: both scripts parse without syntax errors', () => {
  for (const file of [APPS, SCREENSHOT]) {
    const command = `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${file.replace(/'/g, "''")}', [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { $_.ToString() }; exit 1 }; 'clean'`;
    const r = powershell(['-Command', command]);
    assert.equal(r.out, 'clean', `${path.basename(file)}: ${r.out} ${r.err}`);
  }
});

windows && test('apps policy: Win+R is refused before any key is pressed', () => {
  for (const keys of ['win+r', 'alt+f4', 'ctrl+alt+delete', 'win']) {
    const r = apps('-Do', 'keys', '-Keys', keys);
    assert.equal(r.code, 1, `${keys}: ${r.out} ${r.err}`);
    const reply = JSON.parse(r.out);
    assert.equal(reply.ok, false);
    assert.match(reply.error, /system shortcut, so I did not press it/);
  }
});

windows && test('apps policy: system shortcut vectors match the original rules', () => {
  const expected = {
    // From Nod's tests (Windows and Linux rules).
    'win+r': true, 'super+a': true, 'alt+tab': true, 'ctrl+esc': true, 'ctrl+alt+t': true, 'ctrl+alt+delete': true,
    'ctrl+alt+shift+t': true, 'alt+print+b': true, 'ctrl+shift+t': false, 'ctrl+n': false,
    // Falcon's own cases.
    'alt+f4': true, 'ctrl+shift+esc': true, 'windows+d': true, 'Win + L': true, 'print': true, 'ctrl+alt+f3': true,
    'alt+shift+tab': true, 'enter': false, 'ctrl+f': false, 'ctrl+shift+n': false, 'volumeup': false, 'down': false,
    'alt+f': false, 'esc': false,
  };
  const r = apps('-Do', 'check-shortcut', '-Keys', Object.keys(expected).join(';'));
  assert.equal(r.code, 0, r.out + r.err);
  const reply = JSON.parse(r.out);
  assert.equal(reply.ok, true);
  const got = Object.fromEntries(reply.results.map((x) => [x.keys, x.system]));
  assert.deepEqual(got, expected);
});

windows && test('apps policy: the script loads UI Automation only for typing and keys', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(APPS, 'utf8');
  assert.match(source, /Adapted from Nod src\/server\/computer-use\.ts \(Apache-2\.0\)/);
  assert.doesNotMatch(source, /win = 0x5B|windows = 0x5B/, 'no Windows key in the modifier map');
  const loads = source.split('\n').filter((line) => /UIAutomationClient/.test(line));
  assert.equal(loads.length, 1, 'UI Automation is loaded in one place');
  assert.match(source, /That is a password box\. Please type it yourself\./);
  assert.match(source, /I could not bring \$app to the front, so I typed nothing\./);
  assert.match(fs.readFileSync(SCREENSHOT, 'utf8'), /passwordFocused/);
});
