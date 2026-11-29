// Checks of the Windows installer, uninstaller and tray icon (Nod plan 4.1, 4.2, 4.7, 4.10) without
// running them: each PowerShell function under test is lifted out of its script by the PowerShell parser
// and run alone, with a made-up install folder, made-up facts or a stand-in Falcon on a local port.
// Nothing here touches the real Falcon, his folder or ~/.falcon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installer = path.join(root, 'installer');
const INSTALL = path.join(installer, 'install.ps1');
const UNINSTALL = path.join(installer, 'uninstall.ps1');
// Checks for the maker's copy: an installed Falcon (and its self-repair workshop) carries only the
// uninstaller and the tray, not the installer or the GitHub workflows.
const check = fs.existsSync(INSTALL) ? test : test.skip;
const TRAY = path.join(installer, 'tray.ps1');
const WORKFLOW = path.join(root, '.github', 'workflows', 'install-test.yml');

// PowerShell exists only on Windows; elsewhere these checks are not registered at all.
const winTest = process.platform === 'win32' ? check : () => {};
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Runs PowerShell code after defining the named functions of a script (and nothing else of it).
// The code's last output is read as JSON.
function ps(script, functions, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-installer-test-'));
  const file = path.join(dir, 'run.ps1');
  fs.writeFileSync(file, [
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    '$MarkerName = ".falcon-installation"',
    '$tokens = $null; $errors = $null',
    `$ast = [System.Management.Automation.Language.Parser]::ParseFile(${quote(script)}, [ref]$tokens, [ref]$errors)`,
    `$wanted = @(${functions.map(quote).join(', ')})`,
    '$found = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true) | Where-Object { $wanted -contains $_.Name })',
    'if ($found.Count -lt $wanted.Count) { throw ("missing functions: " + (($wanted | Where-Object { ($found | ForEach-Object Name) -notcontains $_ }) -join ", ")) }',
    '. ([scriptblock]::Create((($found | ForEach-Object { $_.Extent.Text }) -join "`n")))',
    body,
  ].join('\r\n'));
  return new Promise((resolve, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, timeout: 120000 }, (err, stdout, stderr) => {
      fs.rmSync(dir, { recursive: true, force: true });
      if (err) { reject(new Error(`${err.message}\n${stdout}\n${stderr}`)); return; }
      const lines = stdout.trim().split(/\r?\n/);
      try { resolve(JSON.parse(lines[lines.length - 1])); } catch { reject(new Error(`no JSON from PowerShell:\n${stdout}\n${stderr}`)); }
    });
  });
}

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-installer-fake-')); }
function put(file, text = 'x') { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }

winTest('the installer, uninstaller and tray scripts parse without errors and are plain ASCII', async () => {
  for (const file of [INSTALL, UNINSTALL, TRAY]) {
    const result = await ps(file, [], `
      $e = $null; $t = $null
      [void][System.Management.Automation.Language.Parser]::ParseFile(${quote(file)}, [ref]$t, [ref]$e)
      @{ errors = @($e | ForEach-Object { "$($_.Extent.StartLineNumber): $($_.Message)" }) } | ConvertTo-Json -Compress`);
    assert.deepEqual(result.errors, [], `${path.basename(file)}: ${result.errors}`);
    assert.ok(!/[^\x00-\x7f]/.test(fs.readFileSync(file, 'latin1')), `${path.basename(file)} has non-ASCII characters`);
  }
});

winTest('install.ps1 keeps param() at the top and runs everything else inside & { }', async () => {
  const result = await ps(INSTALL, [], `
    $statements = @($ast.EndBlock.Statements)
    @{ params = @($ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
       count = $statements.Count
       first = $statements[0].Extent.Text.Substring(0, 3)
       begin = [bool]$ast.BeginBlock; process = [bool]$ast.ProcessBlock } | ConvertTo-Json -Compress`);
  assert.equal(result.count, 1, 'one statement at the top level');
  assert.equal(result.first, '& {');
  assert.equal(result.begin, false);
  assert.equal(result.process, false);
  for (const name of ['InstallDir', 'ZipUrl', 'Channel', 'Version', 'Force', 'NoShortcuts', 'NoLaunch', 'AllowAdmin']) assert.ok(result.params.includes(name), name);
  const text = fs.readFileSync(INSTALL, 'utf8');
  assert.match(text, /\$MarkerName = "\.falcon-installation"/);
  assert.match(text, /Start-Transcript -Path \$log/);
  assert.match(text, /falcon-install\.log/);
  assert.match(text, /if \(\$failed -and \$PSCommandPath\) \{ exit 1 \}/, 'only a run as a file ends with an exit code');
  assert.match(text, /Please send that file to the person who set Falcon up\./);
  // Nod's x64-only and Windows 11 limits stay out: Falcon installs on ARM64 and Windows 10 too.
  assert.doesNotMatch(text, /22000|Is64BitOperatingSystem|Architecture -ne 9/);
});

winTest('an app folder counts as Falcon\'s only with the marker, as an old install, or when empty', async () => {
  const dir = tempDir();
  try {
    put(path.join(dir, 'marked', '.falcon-installation'));
    put(path.join(dir, 'old', 'src', 'app', 'launch.js'));
    put(path.join(dir, 'old', 'falcon-agent', 'install-falcon.mjs'));
    put(path.join(dir, 'half', 'src', 'app', 'launch.js'));     // launch.js alone is not enough
    put(path.join(dir, 'foreign', 'readme.txt'));
    fs.mkdirSync(path.join(dir, 'empty'));
    put(path.join(dir, 'afile'));
    const expected = { marked: 'marked', old: 'old', half: 'foreign', foreign: 'foreign', empty: 'empty', afile: 'foreign', missing: 'missing' };
    for (const script of [INSTALL, UNINSTALL]) {
      const result = await ps(script, ['Get-FalconFolderKind'], `
        $out = @{}
        foreach ($name in ${Object.keys(expected).map(quote).join(', ')}) { $out[$name] = Get-FalconFolderKind (Join-Path ${quote(dir)} $name) }
        $out | ConvertTo-Json -Compress`);
      assert.deepEqual(result, expected, path.basename(script));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

winTest('only Falcon\'s folders are removed; another program\'s folder is kept', async () => {
  const dir = tempDir();
  try {
    for (const script of [INSTALL, UNINSTALL]) {
      put(path.join(dir, 'marked', '.falcon-installation'));
      put(path.join(dir, 'marked', 'src', 'app', 'server.js'));
      put(path.join(dir, 'old', 'src', 'app', 'launch.js'));
      put(path.join(dir, 'old', 'falcon-agent', 'install-falcon.mjs'));
      put(path.join(dir, 'foreign', 'keep-me.txt'));
      fs.mkdirSync(path.join(dir, 'empty'), { recursive: true });
      const result = await ps(script, ['Get-FalconFolderKind', 'Remove-FalconFolder'], `
        $out = @{}
        foreach ($name in 'marked', 'old', 'foreign', 'empty', 'missing') { $out[$name] = Remove-FalconFolder (Join-Path ${quote(dir)} $name) 1 }
        $out | ConvertTo-Json -Compress`);
      assert.deepEqual(result, { marked: true, old: true, foreign: false, empty: true, missing: true }, path.basename(script));
      assert.ok(fs.existsSync(path.join(dir, 'foreign', 'keep-me.txt')));
      assert.ok(!fs.existsSync(path.join(dir, 'marked')) && !fs.existsSync(path.join(dir, 'old')) && !fs.existsSync(path.join(dir, 'empty')));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

winTest('the installer marks a staged copy, and an old install gets the marker', async () => {
  const dir = tempDir();
  try {
    put(path.join(dir, 'app', 'src', 'app', 'launch.js'));
    put(path.join(dir, 'app', 'falcon-agent', 'install-falcon.mjs'));
    fs.mkdirSync(path.join(dir, 'app.new'));
    const result = await ps(INSTALL, ['Get-FalconFolderKind', 'Set-FalconMarker'], `
      $before = Get-FalconFolderKind (Join-Path ${quote(dir)} 'app')
      Set-FalconMarker (Join-Path ${quote(dir)} 'app')
      Set-FalconMarker (Join-Path ${quote(dir)} 'app.new')
      @{ before = $before; app = Get-FalconFolderKind (Join-Path ${quote(dir)} 'app'); staged = Get-FalconFolderKind (Join-Path ${quote(dir)} 'app.new') } | ConvertTo-Json -Compress`);
    assert.deepEqual(result, { before: 'old', app: 'marked', staged: 'marked' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

winTest('the swap renames a folder, and gives up plainly while a file in it is held open', async () => {
  const dir = tempDir();
  try {
    put(path.join(dir, 'app', 'a.txt'));
    put(path.join(dir, 'held', 'b.txt'));
    const result = await ps(INSTALL, ['Rename-WithRetry'], `
      $free = Rename-WithRetry (Join-Path ${quote(dir)} 'app') 'app.previous' 2
      $stream = [IO.File]::Open((Join-Path ${quote(dir)} 'held\\b.txt'), 'Open', 'Read', 'None')
      $started = Get-Date
      try { $held = Rename-WithRetry (Join-Path ${quote(dir)} 'held') 'held.previous' 2 } finally { $stream.Close() }
      @{ free = $free; held = $held; seconds = ((Get-Date) - $started).TotalSeconds } | ConvertTo-Json -Compress`);
    assert.equal(result.free, true);
    assert.equal(result.held, false);
    assert.ok(result.seconds >= 0.9, 'it waited between tries');
    assert.ok(fs.existsSync(path.join(dir, 'app.previous', 'a.txt')));
    assert.ok(fs.existsSync(path.join(dir, 'held', 'b.txt')), 'the held folder stays where it was');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

winTest('preflight: refuses an administrator window unless allowed, an old Windows, a full disk and no internet', async () => {
  const cases = {
    fine: {},
    admin: { Elevated: true },
    adminAllowed: { Elevated: true, AllowAdmin: true },
    oldWindows: { Build: 17134 },
    oldestAllowed: { Build: 17763 },
    unknownBuild: { Build: 0 },
    fullDisk: { FreeBytes: 1073741824 },
    unknownSpace: { FreeBytes: null },
    noGithub: { GithubAnswers: false },
    noGithubButLocal: { NeedGithub: false, GithubAnswers: false },
    noNodejs: { NeedNodejs: true, NodejsAnswers: false },
    noNodejsNotNeeded: { NeedNodejs: false, NodejsAnswers: false },
    noEdge: { HasEdge: false },
  };
  const base = { Elevated: false, AllowAdmin: false, Build: 26100, FreeBytes: 10737418240, HasEdge: true, NeedGithub: true, GithubAnswers: true, NeedNodejs: false, NodejsAnswers: true };
  const toPs = (v) => (v === null ? '$null' : typeof v === 'boolean' ? (v ? '$true' : '$false') : String(v));
  const body = Object.entries(cases).map(([name, change]) => {
    const facts = { ...base, ...change };
    return `$out[${quote(name)}] = Get-PreflightProblems ${Object.entries(facts).map(([k, v]) => `-${k} ${toPs(v)}`).join(' ')}`;
  }).join('\r\n');
  const r = await ps(INSTALL, ['Get-PreflightProblems'], `$out = [ordered]@{}\r\n${body}\r\n$out | ConvertTo-Json -Depth 4 -Compress`);
  const stops = (name) => r[name].Stop.length;
  assert.equal(stops('fine'), 0);
  assert.equal(r.fine.Warn.length, 0);
  assert.equal(stops('admin'), 1);
  assert.match(r.admin.Stop[0], /administrator/);
  assert.match(r.admin.Stop[0], /normal PowerShell window/);
  assert.equal(stops('adminAllowed'), 0);
  assert.equal(stops('oldWindows'), 1);
  assert.match(r.oldWindows.Stop[0], /17134/);
  assert.equal(stops('oldestAllowed'), 0);
  assert.equal(stops('unknownBuild'), 0);
  assert.equal(stops('fullDisk'), 1);
  assert.match(r.fullDisk.Stop[0], /1\.5 GB/);
  assert.equal(stops('unknownSpace'), 0);
  assert.equal(stops('noGithub'), 1);
  assert.match(r.noGithub.Stop[0], /github\.com/);
  assert.equal(stops('noGithubButLocal'), 0);
  assert.equal(r.noGithubButLocal.Warn.length, 1);
  assert.equal(stops('noNodejs'), 1);
  assert.match(r.noNodejs.Stop[0], /nodejs\.org/);
  assert.equal(stops('noNodejsNotNeeded'), 0);
  assert.equal(stops('noEdge'), 0);
  assert.match(r.noEdge.Warn[0], /Edge/);
});

winTest('preflight looks up the free space of the install drive, and of a network path not at all', async () => {
  const r = await ps(INSTALL, ['Get-FreeBytes', 'Get-WindowsBuild', 'Test-Elevated'], `
    @{ temp = Get-FreeBytes (Join-Path $env:TEMP 'no-such-folder\\Falcon'); unc = Get-FreeBytes '\\\\server\\share\\Falcon'
       build = Get-WindowsBuild; elevated = Test-Elevated } | ConvertTo-Json -Compress`);
  assert.ok(r.temp > 0);
  assert.equal(r.unc, null);
  assert.ok(r.build >= 17763);
  assert.equal(typeof r.elevated, 'boolean');
});

// A stand-in Falcon (or a stand-in other program) on a local port.
async function standIn({ falcon = true, token = 'secret-token' } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, token: req.headers['x-falcon-token'] || '', body });
      if (req.method === 'GET' && req.url === '/') { res.end(falcon ? '<html><h1>F A L C O N</h1></html>' : '<html>another program</html>'); return; }
      if (req.method === 'POST' && req.url === '/api/quit') {
        if (req.headers['x-falcon-token'] !== token) { res.statusCode = 401; res.end('{"error":"no"}'); return; }
        res.end('{"ok":true}');
        return;
      }
      res.statusCode = 404; res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

winTest('the check after the swap: Falcon answers only with a fresh window.json and a page saying F A L C O N', async () => {
  const dir = tempDir();
  const falcon = await standIn();
  const other = await standIn({ falcon: false });
  try {
    const good = path.join(dir, 'window.json');
    const wrong = path.join(dir, 'window-other.json');
    const missing = path.join(dir, 'none.json');
    put(good, JSON.stringify({ port: falcon.port, token: 'secret-token' }));
    put(wrong, JSON.stringify({ port: other.port, token: 'secret-token' }));
    const r = await ps(INSTALL, ['Read-WindowInfo', 'Invoke-FalconLocal', 'Test-FalconAnswers'], `
      $past = (Get-Date).AddMinutes(-5)
      @{ good = Test-FalconAnswers ${quote(good)} $past 0
         other = Test-FalconAnswers ${quote(wrong)} $past 0
         missing = Test-FalconAnswers ${quote(missing)} $past 0
         stale = Test-FalconAnswers ${quote(good)} (Get-Date).AddMinutes(5) 1 } | ConvertTo-Json -Compress`);
    assert.deepEqual(r, { good: true, other: false, missing: false, stale: false });
  } finally { await falcon.close(); await other.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

winTest('the gentle quit sends the token only to a Falcon, in X-Falcon-Token, in both installer and uninstaller', async () => {
  for (const script of [INSTALL, UNINSTALL]) {
    const dir = tempDir();
    const falcon = await standIn();
    const other = await standIn({ falcon: false });
    try {
      const good = path.join(dir, 'window.json');
      const wrong = path.join(dir, 'window-other.json');
      const badToken = path.join(dir, 'window-bad.json');
      put(good, JSON.stringify({ port: falcon.port, token: 'secret-token' }));
      put(wrong, JSON.stringify({ port: other.port, token: 'secret-token' }));
      put(badToken, JSON.stringify({ port: falcon.port, token: 'wrong' }));
      const r = await ps(script, ['Read-WindowInfo', 'Invoke-FalconLocal', 'Send-FalconQuit'], `
        @{ good = Send-FalconQuit ${quote(good)} 5; other = Send-FalconQuit ${quote(wrong)} 5; refused = Send-FalconQuit ${quote(badToken)} 5
           missing = Send-FalconQuit ${quote(path.join(dir, 'none.json'))} 5 } | ConvertTo-Json -Compress`);
      assert.deepEqual(r, { good: true, other: false, refused: false, missing: false }, path.basename(script));
      const quits = falcon.seen.filter((s) => s.url === '/api/quit');
      assert.equal(quits.length, 2);
      assert.equal(quits[0].token, 'secret-token');
      assert.equal(quits[0].method, 'POST');
      assert.ok(other.seen.every((s) => s.url === '/' && !s.token), 'another program never gets the token');
    } finally { await falcon.close(); await other.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

winTest('the install flow stages into app.new, swaps with retries, checks the answer and can roll back', () => {
  const text = fs.readFileSync(INSTALL, 'utf8');
  const order = ['Copy-Falcon $local $appNew', 'Stop-Falcon $app $windowFile', 'Rename-WithRetry $app "app.previous"', 'Rename-WithRetry $appNew "app"', 'Test-FalconAnswers $windowFile $since 90', 'Rename-WithRetry $appPrevious "app"', 'Remove-FalconFolder $appPrevious'];
  let at = -1;
  for (const step of order) {
    const next = text.indexOf(step, at + 1);
    assert.ok(next > at, `${step} comes after the step before it`);
    at = next;
  }
  assert.match(text, /if \(\$kind -eq "foreign"\) \{ Stop-Plain/);
  assert.match(text, /\$until = \(Get-Date\)\.AddSeconds\(20\)/, 'force only after 20 s');
  // The download and the Node.js install happen before the running Falcon is closed.
  assert.ok(text.indexOf('Invoke-WebRequest -UseBasicParsing $FalconZipUrl') < text.indexOf('Stop-Falcon $app $windowFile'));
  assert.ok(text.indexOf('Installing Node.js...') < text.indexOf('Stop-Falcon $app $windowFile'));
  // Temporary files are cleaned up in finally.
  assert.match(text, /\} finally \{\r?\n\s+# Temporary files go/);
});

winTest('the uninstaller asks gently first and removes only Falcon\'s folders', () => {
  const text = fs.readFileSync(UNINSTALL, 'utf8');
  assert.match(text, /Send-FalconQuit \(Join-Path \$env:USERPROFILE "\.falcon\\window\.json"\)/);
  assert.match(text, /AddSeconds\(20\)/);
  assert.doesNotMatch(text, /Remove-Item \(Join-Path \$InstallDir "app"\) -Recurse/, 'no blind removal of the app folder');
});

winTest('the tray icon reads its picture through memory, so Falcon\'s folder is never held', () => {
  const text = fs.readFileSync(TRAY, 'utf8');
  assert.match(text, /\[System\.Drawing\.Image\]::FromStream\(\$stream\)/);
  assert.doesNotMatch(text, /Image\]::FromFile/);
});

winTest('keeping awake: only on mains power, during a long run, or with the switch on and Telegram or the briefing', async () => {
  const now = 1_800_000_000_000;
  const cases = {
    nothing: { files: {}, mains: true, want: false },
    battery: { files: { 'busy.json': { until: now + 60000 }, 'awake.json': { on: true }, 'telegram.json': { chat: '42' } }, mains: false, want: false },
    longRun: { files: { 'busy.json': { until: now + 60000 } }, mains: true, want: true },
    longRunOver: { files: { 'busy.json': { until: now - 1 } }, mains: true, want: false },
    switchOnly: { files: { 'awake.json': { on: true } }, mains: true, want: false },
    switchAndTelegram: { files: { 'awake.json': { on: true }, 'telegram.json': { chat: '12345' } }, mains: true, want: true },
    telegramNoSwitch: { files: { 'awake.json': { on: false }, 'telegram.json': { chat: '12345' } }, mains: true, want: false },
    emptyChat: { files: { 'awake.json': { on: true }, 'telegram.json': { chat: ' ' } }, mains: true, want: false },
    switchAndBriefing: { files: { 'awake.json': { on: true }, 'briefing-on.json': { on: true } }, mains: true, want: true },
    briefingOff: { files: { 'awake.json': { on: true }, 'briefing-on.json': { on: false } }, mains: true, want: false },
    briefingOffTelegram: { files: { 'awake.json': { on: true }, 'briefing-on.json': { on: false }, 'telegram.json': { chat: '9' } }, mains: true, want: true },
    switchNotABool: { files: { 'awake.json': { on: 'yes' }, 'telegram.json': { chat: '9' } }, mains: true, want: false },
    brokenFiles: { files: { 'awake.json': '{not json', 'telegram.json': '{' }, mains: true, want: false },
  };
  const base = tempDir();
  try {
    const lines = [];
    for (const [name, c] of Object.entries(cases)) {
      const dir = path.join(base, name);
      fs.mkdirSync(dir);
      for (const [file, value] of Object.entries(c.files)) put(path.join(dir, file), typeof value === 'string' ? value : JSON.stringify(value));
      lines.push(`$out[${quote(name)}] = Get-AwakeWanted ${quote(dir)} ${now} ${c.mains ? '$true' : '$false'}`);
    }
    const r = await ps(TRAY, ['Read-FalconJson', 'Get-AwakeWanted'], `$out = [ordered]@{}\r\n${lines.join('\r\n')}\r\n$out | ConvertTo-Json -Compress`);
    for (const [name, c] of Object.entries(cases)) assert.equal(r[name], c.want, name);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

winTest('the tray\'s Windows calls compile, and a power request can be made, held and released', async () => {
  // Only in this short-lived test process: Windows drops the request when it ends.
  const r = await ps(TRAY, [], `
    $addType = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type' -and $n.Extent.Text -like '*PowerCreateRequest*' }, $true) | Select-Object -First 1
    . ([scriptblock]::Create($addType.Extent.Text))
    $reason = New-Object FalconTray.Win+PowerReason
    $reason.Version = 0; $reason.Flags = 1; $reason.Text = "Falcon installer test"
    $handle = [FalconTray.Win]::PowerCreateRequest([ref]$reason)
    $made = $handle -ne [IntPtr]::Zero -and $handle -ne [IntPtr]::new(-1)
    $held = $made -and [FalconTray.Win]::PowerSetRequest($handle, 1)
    $released = $made -and [FalconTray.Win]::PowerClearRequest($handle, 1)
    @{ made = $made; held = [bool]$held; released = [bool]$released } | ConvertTo-Json -Compress`);
  assert.deepEqual(r, { made: true, held: true, released: true });
});

check('the install test runs nightly, passes -AllowAdmin, pins every action and keeps the logs of a failure', () => {
  // Git on Windows may check the file out with CRLF line endings.
  const text = fs.readFileSync(WORKFLOW, 'utf8').replace(/\r\n/g, '\n');
  assert.match(text, /schedule:\n\s+- cron: '[^']+'/);
  assert.match(text, /concurrency:\n\s+group: install-test-\$\{\{ github\.event_name \}\}-\$\{\{ github\.ref \}\}\n\s+cancel-in-progress: \$\{\{ github\.event_name == 'push' \}\}/);
  assert.match(text, /paths-ignore:\n\s+- 'docs\/\*\*'\n\s+- 'README\.md'\n\s+schedule:/, 'only docs/** and README.md are ignored');
  assert.doesNotMatch(text, /'\*\*?\/?\*\.md'/);
  assert.match(text, /install\.ps1 -NoLaunch -AllowAdmin/);
  const uses = [...text.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 3);
  for (const u of uses) assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${u} is pinned by commit`);
  assert.match(text, /if: failure\(\)\n\s+uses: actions\/upload-artifact@/);
  assert.match(text, /falcon-install\.log/);
  assert.match(text, /GITHUB_STEP_SUMMARY/);
});
