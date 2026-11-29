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
const TRASH = path.join(here, '..', 'falcon-agent', 'skills-windows', 'files', 'trash.ps1');
const windows = process.platform === 'win32';

// Off Windows, one test stands in for the rest and is skipped under this exact title.
if (!windows) test('apps policy: the Windows apps checks run only on Windows', { skip: 'needs Windows PowerShell' }, () => {});

function powershell(args) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const apps = (...args) => powershell(['-File', APPS, ...args]);

windows && test('apps policy: the scripts parse without syntax errors', () => {
  for (const file of [APPS, SCREENSHOT, TRASH]) {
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
  assert.match(source, /Adapted from Nod src\/server\/computer-use\.ts, src\/web\/lib\/app-search\.ts and desktop\/main\/computer-helper\.mjs \(Apache-2\.0\); changed: /);
  assert.doesNotMatch(source, /win = 0x5B|windows = 0x5B/, 'no Windows key in the modifier map');
  const loads = source.split('\n').filter((line) => /UIAutomationClient/.test(line));
  assert.equal(loads.length, 1, 'UI Automation is loaded in one place');
  assert.match(source, /That is a password box\. Please type it yourself\./);
  assert.match(source, /I could not bring \$app to the front, so I typed nothing\./);
  assert.match(fs.readFileSync(SCREENSHOT, 'utf8'), /passwordFocused/);
});

// A misheard app name: checked against a made-up list of apps, so nothing is opened.
windows && test('apps policy: a slightly misheard app name finds the one app it is closest to', () => {
  const list = ['Microsoft Excel', 'Spotify', 'Word', 'Notepad', 'Visual Studio Code', 'Excel Uninstall', 'Paint', 'Pint',
    'Microsoft Edge', 'Telegram Desktop'].join(';');
  const expected = {
    exel: 'Microsoft Excel',            // one letter missing
    spotfy: 'Spotify',
    spotfiy: 'Spotify',                 // two letters swapped
    notepda: 'Notepad',
    telegarm: 'Telegram Desktop',
    vscode: 'Visual Studio Code',       // an abbreviation
    word: 'Word',                       // the plain steps still come first
    pant: null,                         // Paint and Pint are equally close: ask which
    wrd: null,                          // too short to guess at
    xyzzy: null,
  };
  for (const [name, app] of Object.entries(expected)) {
    const r = apps('-Do', 'check-find', '-Name', name, '-Text', list);
    assert.equal(r.code, 0, `${name}: ${r.out} ${r.err}`);
    const reply = JSON.parse(r.out);
    assert.equal(reply.app, app, `${name}: ${r.out}`);
    if (name === 'pant') assert.deepEqual(reply.similar.slice(0, 2), ['Paint', 'Pint']);
  }
});

windows && test('apps policy: a misheard name never finds an uninstaller or setup entry', () => {
  const r = apps('-Do', 'check-find', '-Name', 'exel', '-Text', 'Excel Uninstall;Excel Setup;Notepad');
  const reply = JSON.parse(r.out);
  assert.equal(reply.app, null, r.out);
  assert.equal(reply.similar.length, 0, r.out);
});

windows && test('apps policy: accents do not matter', () => {
  const r = powershell(['-Command', `& '${APPS.replace(/'/g, "''")}' -Do check-find -Name ('Caf' + [char]0xE9 + ' mocha') -Text 'Cafe Mocha;Notepad'`]);
  assert.equal(JSON.parse(r.out).app, 'Cafe Mocha', r.out + r.err);
});

windows && test('apps policy: screen pictures are short-lived files in the engine\'s media folder', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(SCREENSHOT, 'utf8');
  assert.match(source, /"\.openclaw\\media\\screen"/);
  assert.match(source, /screen-" \+ \$now\.ToString\("yyyyMMdd-HHmmss-fff"\)/);
  assert.match(source, /AddMinutes\(-10\)/);
  assert.match(source, /capturedAt/);
  assert.doesNotMatch(source, /\$out = Join-Path \$PSScriptRoot/, 'the picture is no longer kept beside the script');
  const mac = fs.readFileSync(path.join(here, '..', 'falcon-agent', 'skills-mac', 'screen', 'screenshot.mjs'), 'utf8');
  assert.match(mac, /'\.openclaw', 'media', 'screen'/);
  assert.match(mac, /capturedAt/);
  assert.match(mac, /10 \* 60 \* 1000/);
});

// ---- Keep-out apps (policy.json). Every check below is a refusal or a test-only action: nothing is
// opened, no window is brought forward and no key is pressed.
const POLICY = path.join(here, '..', 'falcon-agent', 'skills-windows', 'apps', 'policy.json');

test('apps policy: policy.json has exactly the agreed shape, and every pattern works in JavaScript too', async () => {
  const fs = await import('node:fs');
  const text = fs.readFileSync(POLICY, 'utf8');
  const policy = JSON.parse(text);
  assert.deepEqual(Object.keys(policy), ['messagingApps', 'blockedApps', 'viewOnlyApps']);
  assert.deepEqual(policy.messagingApps, ['telegram', 'whatsapp', 'slack', 'teams', 'outlook', 'mail']);
  for (const entry of [...policy.blockedApps, ...policy.viewOnlyApps]) {
    assert.deepEqual(Object.keys(entry), ['match', 'why']);
    assert.ok(entry.why.length > 20 && entry.why.endsWith('.'), `a plain sentence: ${entry.why}`);
    if (entry.match.startsWith('/')) {
      assert.ok(entry.match.endsWith('/') && entry.match.length > 2);
      assert.doesNotThrow(() => new RegExp(entry.match.slice(1, -1), 'i'));
    } else {
      assert.equal(entry.match, entry.match.toLowerCase());
    }
  }
  assert.ok([...text].every((c) => c.charCodeAt(0) < 128), 'plain ASCII');
});

windows && test('apps policy: the Windows refusals are kept, browsers and code editors are view only', () => {
  const blocked = ['cmd', 'powershell', 'powershell_ise', 'pwsh', 'WindowsTerminal', 'wt', 'conhost', 'wsl', 'bash', 'mintty',
    'wscript', 'cscript', 'mshta', 'rundll32', 'regsvr32', 'python', 'pythonw', 'node',
    'mmc', 'regedit', 'regedt32', 'taskmgr', 'gpedit', 'msconfig', 'secpol', 'lusrmgr', 'compmgmt', 'services', 'eventvwr', 'devmgmt',
    'diskmgmt', 'consent', 'CredentialUIBroker', 'LogonUI', 'LockApp', 'SecHealthUI', 'quickassist', 'msra', 'mstsc', 'shutdown',
    'schtasks', 'certutil', 'reg', 'sc', 'net', 'wmic', 'msiexec', 'rstrui', 'resmon', 'perfmon', 'netplwiz', 'SystemPropertiesAdvanced',
    'SearchHost', 'StartMenuExperienceHost', 'ShellExperienceHost',
    'KeePass', 'KeePassXC', '1Password', 'Bitwarden', 'Dashlane', 'LastPass', 'NordPass', 'Enpass', 'Keeper',
    'Exodus', 'Electrum', 'Ledger Live', 'Trezor Suite', 'Atomic Wallet',
    'Command Prompt', 'Windows PowerShell', 'Terminal', 'Registry Editor', 'Task Manager', 'Event Viewer', 'Remote Desktop Connection',
    'Quick Assist', 'Windows Security', 'Run', 'regedit.exe', 'falcon'];
  const view = ['msedge', 'chrome', 'firefox', 'brave', 'opera', 'vivaldi', 'Google Chrome', 'Microsoft Edge',
    'Code', 'Code - Insiders', 'Cursor', 'Windsurf', 'devenv', 'idea64', 'Visual Studio Code',
    'SystemSettings', 'Settings', 'control', 'explorer', 'File Explorer'];
  const allowed = ['notepad', 'Telegram', 'WINWORD', 'EXCEL', 'Calculator', 'Spotify', 'Paint', 'Photos', 'Zoom', 'Thunderbird', 'Netflix',
    'ApplicationFrameHost', 'Network Speed Test', 'Screen Sketch'];
  const r = apps('-Do', 'check-policy', '-Text', [...blocked, ...view, ...allowed].join(';'));
  assert.equal(r.code, 0, r.out + r.err);
  const got = Object.fromEntries(JSON.parse(r.out).results.map((x) => [x.name, x]));
  for (const name of blocked) assert.equal(got[name].kind, 'blocked', name);
  for (const name of view) assert.equal(got[name].kind, 'view', name);
  for (const name of allowed) assert.equal(got[name].kind, 'use', name);
  assert.match(got.cmd.why, /terminals/);
  assert.match(got.KeePass.why, /password managers/);
  assert.match(got.msedge.why, /web browsers/);
  assert.match(got.Settings.why, /quick shortcuts/);
});

windows && test('apps policy: open judges the program an entry really starts, not the launcher', () => {
  const sys = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}';
  const list = [
    `Command Prompt|${sys}${path.sep}cmd.exe`,
    `My Helper|${sys}${path.sep}regedit.exe`,
    `Quiet Console|${sys}${path.sep}whoami.exe`,
    `Text Pad|${sys}${path.sep}notepad.exe`,
    'Shiny Shell|Microsoft.WindowsTerminal_8wekyb3d8bbwe!App',
    'Run|Microsoft.Windows.Shell.RunDialog',
    'Settings|windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel',
    'Browser|MSEdge',
    'Calculator|Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
  ].join(';');
  const expected = {
    'Command Prompt': 'blocked',
    'My Helper': 'blocked',          // an innocent name on regedit.exe
    'Quiet Console': 'blocked',      // a console program: not a windowed app (the header check)
    'Text Pad': 'use',
    'Shiny Shell': 'blocked',        // the Terminal's AppID under another name
    'Run': 'blocked',
    'Settings': 'view',
    'Browser': 'view',
    'Calculator': 'use',
  };
  for (const [name, kind] of Object.entries(expected)) {
    const r = apps('-Do', 'check-open', '-Name', name, '-Text', list);
    assert.equal(r.code, 0, `${name}: ${r.out} ${r.err}`);
    const reply = JSON.parse(r.out);
    assert.equal(reply.app, name, r.out);
    assert.equal(reply.kind, kind, `${name}: ${r.out}`);
  }
  const quiet = JSON.parse(apps('-Do', 'check-open', '-Name', 'Quiet Console', '-Text', list).out);
  assert.match(quiet.why, /not a windowed app/);
});

windows && test('apps policy: the windowed-program header check', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const sys = path.join(process.env.SystemRoot || 'C:/Windows', 'System32');
  const check = (file) => JSON.parse(apps('-Do', 'check-exe', '-Path', file).out).windowed;
  assert.equal(check(path.join(sys, 'notepad.exe')), true);
  assert.equal(check(path.join(sys, 'whoami.exe')), false);
  const text = path.join(os.tmpdir(), `falcon-not-a-program-${process.pid}.exe`);
  fs.writeFileSync(text, 'MZ but not really a program');
  assert.equal(check(text), false);
  fs.rmSync(text, { force: true });
  assert.equal(check(path.join(sys, 'no-such-program.exe')), null);
});

windows && test('apps policy: keep-out apps are refused by name before anything is found, brought forward or pressed', () => {
  const cases = [
    [['-Do', 'type', '-Name', 'regedit', '-Text', 'x'], /system and security tools.*So I did not type in regedit\./],
    [['-Do', 'keys', '-Name', 'KeePass', '-Keys', 'enter'], /password managers.*So I did not press keys in KeePass\./],
    [['-Do', 'focus', '-Name', 'Task Manager'], /system and security tools.*So I did not bring it to the front\./],
    [['-Do', 'open', '-Name', 'Registry Editor'], /system and security tools.*So I did not open it\./],
    [['-Do', 'open', '-Name', 'powershell'], /terminals.*So I did not open it\./],
    [['-Do', 'type', '-Name', 'Settings', '-Text', 'x'], /only looks at Windows Settings.*So I did not type in Settings\./],
    [['-Do', 'keys', '-Name', 'File Explorer', '-Keys', 'delete'], /File Explorer.*So I did not press keys in File Explorer\./],
  ];
  for (const [args, why] of cases) {
    const r = apps(...args);
    assert.equal(r.code, 1, `${args.join(' ')}: ${r.out} ${r.err}`);
    const reply = JSON.parse(r.out);
    assert.equal(reply.ok, false);
    assert.match(reply.error, why, args.join(' '));
  }
});

windows && test('apps policy: Falcon\'s own window is found by the process id the app saved', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-window-'));
  fs.mkdirSync(path.join(home, '.falcon'));
  const saved = path.join(home, '.falcon', 'window.json');
  const isFalcon = (id) => {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', APPS, '-Do', 'check-falcon', '-ProcessId', String(id)],
      { encoding: 'utf8', timeout: 60000, env: { ...process.env, USERPROFILE: home } });
    return JSON.parse((r.stdout || '').trim()).falcon;
  };
  // Not Edge: never Falcon's window, whatever the file says.
  fs.writeFileSync(saved, JSON.stringify({ port: 1, token: 't', pid: process.pid, openedAt: Date.now() }));
  assert.equal(isFalcon(process.pid), false);
  // A running Edge process, if there is one: Falcon's when the saved id and start time match, not otherwise.
  const edge = powershell(['-Command', "$p = Get-Process msedge -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { '{0} {1}' -f $p.Id, ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() }"]).out;
  if (!edge) return;
  const [id, started] = edge.split(' ').map(Number);
  const line = powershell(['-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${id}").CommandLine`]).out;
  if (line.toLowerCase().includes('.falcon')) return; // the real Falcon window: the command-line fallback says yes anyway
  fs.writeFileSync(saved, JSON.stringify({ port: 1, token: 't', pid: id, openedAt: started + 1500 }));
  assert.equal(isFalcon(id), true);
  fs.writeFileSync(saved, JSON.stringify({ port: 1, token: 't', pid: id, openedAt: started - 3600000 }));
  assert.equal(isFalcon(id), false, 'a reused process id does not count');
  fs.writeFileSync(saved, JSON.stringify({ port: 1, token: 't', pid: id + 4 }));
  assert.equal(isFalcon(id), false);
});

test('apps policy: the app saves its window\'s process id for the apps skill', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(path.join(here, '..', 'src', 'app', 'launch.js'), 'utf8');
  assert.ok(source.includes('saveWindowInfo({ pid: window.pid, openedAt: started })'));
  assert.ok(source.includes('JSON.stringify({ port: server.port, token: server.token, ...extra })'));
});
