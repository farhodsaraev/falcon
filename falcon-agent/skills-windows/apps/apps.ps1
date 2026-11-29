# Falcon's hands for Windows apps: open any installed app by name, bring an open one to the front,
# list what is open, or ask an app to close the normal way. Prints one line of JSON.
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do open -Name "Telegram"
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do focus -Name "Telegram"
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do running
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do installed [-Name "part of a name"]
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do close -Name "Notepad"
# Apps are found the way the Start menu lists them, so desktop and Store apps both work. Uninstallers,
# setup and repair entries are never started.
# Adapted from Nod src/server/computer-use.ts, src/web/lib/app-search.ts and desktop/main/computer-helper.mjs (Apache-2.0); changed: systemShortcut() rewritten in PowerShell for apps.ps1, plus Falcon's Run-box, password-box and foreground-window checks; searchApps ranking rewritten in PowerShell for Find-App, accepting only a single best match; the Windows entries of blockedApps and viewOnlyApps moved into policy.json (with Start menu names and AppIDs added) and checked here for open, focus, type, keys, click and scroll; the windowed-program header check (windowsProgram) rewritten in PowerShell for the .exe behind an app.
# Keep-out apps: policy.json beside this script lists apps Falcon never uses (blocked) and apps he only looks
# at (view only: no typing, keys or clicks). Falcon's own window (its Edge process id, saved by the app in
# ~\.falcon\window.json) is never typed or clicked into.
param(
  [ValidateSet("open", "focus", "running", "installed", "close", "type", "click", "keys", "scroll", "wallpaper", "check-shortcut", "check-find", "check-policy", "check-open", "check-exe", "check-falcon")][string]$Do = "open",
  [string]$Path = "",            # for -Do wallpaper: a picture file to use; without it, the next built-in picture
  [string]$Name = "",
  [string]$Text = "",
  [int]$X = -1,
  [int]$Y = -1,
  [ValidateSet("left", "right", "double")][string]$Button = "left",
  [string]$Keys = "",
  [ValidateSet("up", "down")][string]$Direction = "down",
  [int]$Amount = 3,
  [int]$Times = 1,              # for -Do keys: press the key this many times (volume steps)
  [int]$ProcessId = 0           # for -Do check-falcon only: the process to test against Falcon's saved window
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Say($object) { Write-Output ($object | ConvertTo-Json -Compress -Depth 4); exit 0 }
function Fail([string]$message) { Write-Output (@{ ok = $false; error = $message } | ConvertTo-Json -Compress); exit 1 }

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class FalconWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, int data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  public static IntPtr At(int x, int y) { var p = new POINT(); p.X = x; p.Y = y; IntPtr h = WindowFromPoint(p); return h == IntPtr.Zero ? h : GetAncestor(h, 2); }
  [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint WindowPid(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder text, int size);
  public static uint PidOf(IntPtr h) { uint p = 0; WindowPid(h, out p); return p; }
  public static string ClassOf(IntPtr h) { var b = new System.Text.StringBuilder(256); GetClassName(h, b, 256); return b.ToString(); }
  public static string TitleOf(IntPtr h) { var b = new System.Text.StringBuilder(512); GetWindowText(h, b, 512); return b.ToString(); }
  // Windows lets only the app that has the keyboard pick the front window, so borrow its input queue
  // for a moment instead of pressing a key (Alt opens menus in some apps).
  public static void Front(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    uint mine = GetCurrentThreadId();
    uint theirs = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    bool joined = theirs != 0 && theirs != mine && AttachThreadInput(mine, theirs, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    if (joined) AttachThreadInput(mine, theirs, false);
  }
}
"@

$unsafe = '(?i)\b(uninstall|uninstaller|setup|repair|remove|deinstall|unins\d*)\b|unins\d*\.exe'
function Installed {
  Get-StartApps | Where-Object { $_.Name -notmatch $unsafe -and $_.AppID -notmatch $unsafe }
}
# A slightly misheard name ("exel", "spotfy") still finds the app: names are compared without accents
# (NFKD, marks removed), then one letter away (or two letters swapped) for words of 4 or more letters,
# then as an abbreviation. Only a single best match is accepted; otherwise the caller lists the choices.
function Normalize-Name([string]$value) {
  $d = $value.Normalize([Text.NormalizationForm]::FormKD)
  $b = New-Object System.Text.StringBuilder
  foreach ($c in $d.ToCharArray()) {
    $cat = [Globalization.CharUnicodeInfo]::GetUnicodeCategory($c)
    if ($cat -ne "NonSpacingMark" -and $cat -ne "SpacingCombiningMark" -and $cat -ne "EnclosingMark") { [void]$b.Append($c) }
  }
  return ($b.ToString().ToLowerInvariant() -replace '[^\p{L}\p{N}]+', ' ').Trim()
}
function Rest([string]$s, [int]$from) { if ($from -ge $s.Length) { return "" } return $s.Substring($from) }
function Test-OneEditAway([string]$query, [string]$word) {
  if ([Math]::Abs($query.Length - $word.Length) -gt 1) { return $false }
  $i = 0
  while ($i -lt [Math]::Min($query.Length, $word.Length) -and $query[$i] -ceq $word[$i]) { $i++ }
  if ($query.Length -ne $word.Length) {
    if ($query.Length -gt $word.Length) { return ((Rest $query ($i + 1)) -ceq (Rest $word $i)) }
    return ((Rest $query $i) -ceq (Rest $word ($i + 1)))
  }
  if ((Rest $query ($i + 1)) -ceq (Rest $word ($i + 1))) { return $true }
  return ($i + 1 -lt $query.Length -and $query[$i] -ceq $word[$i + 1] -and $query[$i + 1] -ceq $word[$i] -and (Rest $query ($i + 2)) -ceq (Rest $word ($i + 2)))
}
function Test-Abbreviation([string]$query, [string[]]$words) {
  if ($query.Length -lt 4 -or $words.Count -lt 2) { return $false }
  $initials = -join ($words[0..($words.Count - 2)] | ForEach-Object { $_[0] })
  if (-not $query.StartsWith($initials, [StringComparison]::Ordinal)) { return $false }
  $tail = $query.Substring($initials.Length)
  $last = $words[-1]
  if ($tail.Length -lt 3 -or $tail[0] -cne $last[0]) { return $false }
  $position = 0
  foreach ($letter in $tail.ToCharArray()) {
    $next = $last.IndexOf($letter, $position)
    if ($next -lt 0 -or $next - $position -gt 1) { return $false }
    $position = $next + 1
  }
  return $true
}
function Get-AppRank([string]$name, [string]$query) {
  # Lower is better; -1 means no match.
  $terms = @($query -split ' ')
  $words = @($name -split ' ')
  if ($name -ceq $query) { return -2 }
  if ($name.StartsWith($query, [StringComparison]::Ordinal)) { return -1 }
  $ranks = foreach ($t in $terms) {
    if ($words -ccontains $t) { 0 }
    elseif (@($words | Where-Object { $_.StartsWith($t, [StringComparison]::Ordinal) }).Count) { 1 }
    elseif ($name.Contains($t)) { 2 }
    elseif ($t.Length -ge 4 -and @($words | Where-Object { Test-OneEditAway $t $_ }).Count) { 3 }
    elseif (Test-Abbreviation $t $words) { 4 }
    else { return 1e9 }
  }
  $ranks = @($ranks)
  return (($ranks | Measure-Object -Maximum).Maximum * 100 + ($ranks | Measure-Object -Sum).Sum)
}
function Find-Close([string]$want, $apps) {
  # Every app that matches the misheard name, best first (ties keep the Start menu's order).
  $q = Normalize-Name $want
  if (-not $q) { return @() }
  $i = 0
  return @($apps | ForEach-Object { [pscustomobject]@{ app = $_; rank = (Get-AppRank (Normalize-Name $_.Name) $q); index = $i++ } } |
    Where-Object { $_.rank -lt 1e9 } | Sort-Object rank, index)
}
function Find-App([string]$want, $apps = $null) {
  if ($null -eq $apps) { $apps = @(Installed) }
  $w = $want.Trim()
  $hit = $apps | Where-Object { $_.Name -ieq $w } | Select-Object -First 1
  if (-not $hit) { $hit = $apps | Where-Object { $_.Name -like "$w*" } | Sort-Object { $_.Name.Length } | Select-Object -First 1 }
  if (-not $hit) { $hit = $apps | Where-Object { $_.Name -like "*$w*" } | Sort-Object { $_.Name.Length } | Select-Object -First 1 }
  if (-not $hit) {
    $close = @(Find-Close $w $apps)
    if ($close.Count -eq 1 -or ($close.Count -gt 1 -and $close[0].rank -lt $close[1].rank)) { $hit = $close[0].app }
  }
  return $hit
}
function Similar-Apps([string]$want, $apps) {
  $fuzzy = @(Find-Close $want $apps | ForEach-Object { $_.app.Name })
  $start = $want.Substring(0, [Math]::Min(3, $want.Length))
  $plain = @($apps | Where-Object { $_.Name -like "*$start*" } | ForEach-Object { $_.Name })
  return @(($fuzzy + $plain) | Select-Object -Unique | Select-Object -First 5)
}
function Windows {
  Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
    Select-Object @{ n = "app"; e = { $_.ProcessName } }, @{ n = "title"; e = { $_.MainWindowTitle } }, Id, MainWindowHandle
}
function Find-Window([string]$want) {
  $w = $want.Trim()
  $all = @(Windows)
  $hit = $all | Where-Object { $_.app -ieq $w -or $_.app -ieq ($w -replace '\s', '') } | Select-Object -First 1
  if (-not $hit) { $hit = $all | Where-Object { $_.app -like "*$($w -replace '\s', '')*" -or $_.title -like "*$w*" } | Select-Object -First 1 }
  return $hit
}
function Bring-Front($window) {
  [FalconWin]::Front([IntPtr]$window.MainWindowHandle)
}

# Clicks and scrolls use the coordinates of the screen picture (the screen skill's screenshot, at most
# 1600 pixels wide), turned into real screen pixels here, so scaling such as 150% does not matter.
[void][FalconWin]::SetProcessDPIAware()
$screenW = [FalconWin]::GetSystemMetrics(0); $screenH = [FalconWin]::GetSystemMetrics(1)
$pictureScale = [Math]::Min(1.0, 1600 / $screenW)
function To-Screen([int]$px, [int]$py) {
  $sx = [int][Math]::Round($px / $pictureScale); $sy = [int][Math]::Round($py / $pictureScale)
  if ($px -lt 0 -or $py -lt 0 -or $sx -ge $screenW -or $sy -ge $screenH) { Fail "That point is outside the screen picture ($([int]($screenW * $pictureScale)) x $([int]($screenH * $pictureScale)))." }
  return @($sx, $sy)
}
$named = @{ enter = 0x0D; return = 0x0D; esc = 0x1B; escape = 0x1B; tab = 0x09; space = 0x20; backspace = 0x08; delete = 0x2E; del = 0x2E
  up = 0x26; down = 0x28; left = 0x25; right = 0x27; home = 0x24; end = 0x23; pageup = 0x21; pagedown = 0x22
  volumeup = 0xAF; volumedown = 0xAE; playpause = 0xB3; nexttrack = 0xB0; prevtrack = 0xB1
  f1 = 0x70; f2 = 0x71; f3 = 0x72; f4 = 0x73; f5 = 0x74; f6 = 0x75; f7 = 0x76; f8 = 0x77; f9 = 0x78; f10 = 0x79; f11 = 0x7A; f12 = 0x7B }
# No Windows key: every Windows-key combination is a system shortcut (Win+R opens the Run box).
$mods = @{ ctrl = 0x11; control = 0x11; shift = 0x10; alt = 0x12 }

# System shortcuts reach Windows itself rather than the app in front (the Run box, the task switcher,
# the Start menu, Ctrl+Alt+Del, Task Manager), so they could get round the owner's approvals. They are
# refused before anything is pressed.
$shortcutNames = @{ command = "cmd"; meta = "cmd"; super = "cmd"; win = "cmd"; windows = "cmd"; lwin = "cmd"; rwin = "cmd"
  logo = "cmd"; mod4 = "cmd"; control = "ctrl"; ctl = "ctrl"; option = "opt"; alt = "opt"; escape = "esc" }
$systemKeys = @("opt+space", "opt+tab", "opt+shift+tab", "ctrl+opt+tab", "ctrl+esc", "opt+f1", "ctrl+opt+backspace", "opt+f2",
  "opt+f3", "opt+f4", "ctrl+opt+delete", "ctrl+opt+del", "ctrl+shift+esc", "ctrl+opt+t", "ctrl+opt+l", "ctrl+opt+up",
  "ctrl+opt+down", "ctrl+opt+left", "ctrl+opt+right", "print", "shift+print", "opt+print") + @(1..12 | ForEach-Object { "ctrl+opt+f$_" })
function Test-SystemShortcut([string]$combo) {
  $parts = @(($combo.ToLower() -replace '\s', '') -split '\+' | ForEach-Object { if ($shortcutNames.ContainsKey($_)) { $shortcutNames[$_] } else { $_ } })
  $key = $parts[-1]
  $held = @(if ($parts.Count -gt 1) { $parts[0..($parts.Count - 2)] })
  if ($parts -contains "cmd" -or $parts -contains "print" -or $parts -contains "sysrq") { return $true }
  foreach ($blocked in $systemKeys) {
    $needed = @($blocked -split '\+')
    if ($needed[-1] -ne $key) { continue }
    $all = $true
    if ($needed.Count -gt 1) { foreach ($n in $needed[0..($needed.Count - 2)]) { if ($held -notcontains $n) { $all = $false } } }
    if ($all) { return $true }
  }
  return $false
}

# Checks made just before typing or pressing keys, after the window has been brought forward.
function Test-PasswordFocus {
  # UI Automation (the Windows interface that reads controls) is loaded only here, as it takes a moment.
  # Best effort: if it cannot tell, typing goes ahead.
  try {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    return [bool]($el -and $el.Current.IsPassword)
  } catch { return $false }
}
function Test-FalconWindow([IntPtr]$h) {
  # Falcon's own window is Edge in app mode. The app saves the Edge process id in ~\.falcon\window.json when
  # it opens the window; the profile folder on the command line (~\.falcon\window, preview-window) and the
  # title are the fallbacks when Edge handed the window to another process.
  return (Test-FalconProcess ([FalconWin]::PidOf($h)) ([FalconWin]::TitleOf($h)))
}
function Test-FalconProcess([int]$id, [string]$title = "") {
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if (-not $p -or $p.ProcessName -ne "msedge") { return $false }
  try {
    $saved = Get-Content -LiteralPath (Join-Path $env:USERPROFILE ".falcon\window.json") -Raw -ErrorAction Stop | ConvertFrom-Json
    if ($saved.pid -and [int]$saved.pid -eq $id) {
      # A process id can be reused later: it counts only for a process started when the window was opened.
      if (-not $saved.openedAt) { return $true }
      $opened = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$saved.openedAt).LocalDateTime
      if ([Math]::Abs(($p.StartTime - $opened).TotalMinutes) -lt 2) { return $true }
    }
  } catch { }
  try {
    $line = [string](Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction Stop).CommandLine
    if ($line -like "*\.falcon\*window*") { return $true }
  } catch { }
  return ($title -match '^Falcon( Workshop)?$')
}

# ---- Keep-out apps (policy.json) ----
$policy = $null
try { $policy = Get-Content -LiteralPath (Join-Path $PSScriptRoot "policy.json") -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $policy = $null }
function Test-PolicyMatch([string]$match, [string[]]$keys) {
  # An entry is a lowercase piece of a name, or a /regular expression/ (case does not matter).
  if ($match.Length -gt 2 -and $match.StartsWith("/") -and $match.EndsWith("/")) {
    $rx = $match.Substring(1, $match.Length - 2)
    foreach ($k in $keys) { if ($k -match $rx) { return $true } }
    return $false
  }
  $needle = $match.ToLowerInvariant()
  foreach ($k in $keys) { if ($k.Contains($needle)) { return $true } }
  return $false
}
function Get-AppRule([string[]]$keys) {
  # kind: "blocked" (never used), "view" (looked at only) or "use". Without a readable policy.json nothing is used.
  if (-not $policy) { return @{ kind = "blocked"; why = "Falcon's list of apps to keep out of is missing or broken." } }
  $keys = @($keys | Where-Object { $_ } | ForEach-Object { $_.ToLowerInvariant().Trim() } | Select-Object -Unique)
  foreach ($entry in @($policy.blockedApps)) { if ($entry.match -and (Test-PolicyMatch $entry.match $keys)) { return @{ kind = "blocked"; why = [string]$entry.why } } }
  foreach ($entry in @($policy.viewOnlyApps)) { if ($entry.match -and (Test-PolicyMatch $entry.match $keys)) { return @{ kind = "view"; why = [string]$entry.why } } }
  return @{ kind = "use"; why = "" }
}
function Get-NameKeys([string]$value) {
  # A name as said, plus its program-file form: "regedit.exe" -> "regedit", "Task Manager" -> "taskmanager".
  $v = $value.Trim()
  return @($v, ($v -replace '\.(exe|msc|lnk)$', ''), ($v -replace '\s', ''))
}
function Get-WindowRule([IntPtr]$h) {
  if ($h -eq [IntPtr]::Zero) { return @{ kind = "use"; why = "" } }
  if (Test-FalconWindow $h) { return @{ kind = "blocked"; why = "That is Falcon's own window, and he never works in it." } }
  $p = Get-Process -Id ([FalconWin]::PidOf($h)) -ErrorAction SilentlyContinue
  if (-not $p) { return @{ kind = "use"; why = "" } }
  $keys = @($p.ProcessName)
  # Store apps (Settings, Calculator) live inside a shared host program: what counts is the window's title.
  if ($p.ProcessName -eq "ApplicationFrameHost") { $keys += [FalconWin]::TitleOf($h) }
  return (Get-AppRule $keys)
}
# Known folders that Start menu AppIDs begin with ("{1AC14E77-...}\cmd.exe" is System32\cmd.exe).
$knownFolders = @{
  "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}" = [Environment]::GetFolderPath("System")
  "{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}" = [Environment]::GetFolderPath("SystemX86")
  "{F38BF404-1D43-42F2-9305-67DE0B28FC23}" = [Environment]::GetFolderPath("Windows")
  "{6D809377-6AF0-444B-8957-A3773F02200E}" = [Environment]::GetFolderPath("ProgramFiles")
  "{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}" = [Environment]::GetFolderPath("ProgramFilesX86")
}
function Resolve-AppTarget($app) {
  # The program a Start menu entry really starts: a path in its AppID, or the target of its shortcut.
  $id = [string]$app.AppID
  if ($id -match '^(\{[0-9A-Fa-f-]{36}\})\\(.+)$' -and $knownFolders.ContainsKey($matches[1].ToUpper())) { return (Join-Path $knownFolders[$matches[1].ToUpper()] $matches[2]) }
  if ($id -match '^[A-Za-z]:\\') { return $id }
  if ($id -like "Microsoft.AutoGenerated.*") {
    $roots = @((Join-Path $env:ProgramData "Microsoft\Windows\Start Menu\Programs"), (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"))
    foreach ($root in $roots) {
      if (-not (Test-Path -LiteralPath $root)) { continue }
      $lnk = Get-ChildItem -LiteralPath $root -Recurse -Filter "*.lnk" -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -ieq $app.Name } | Select-Object -First 1
      if ($lnk) {
        try { $target = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk.FullName).TargetPath; if ($target) { return [Environment]::ExpandEnvironmentVariables($target) } } catch { }
      }
    }
  }
  return ""
}
function Test-WindowedProgram([string]$file) {
  # Nod's header check: an .exe is a windowed program when its PE header says subsystem 2 (Windows GUI).
  # $null: the file could not be read.
  try {
    $stream = [IO.File]::OpenRead($file)
    try { $header = New-Object byte[] 1024; $read = $stream.Read($header, 0, 1024) } finally { $stream.Close() }
  } catch { return $null }
  if ($read -lt 0x40 -or $header[0] -ne 0x4D -or $header[1] -ne 0x5A) { return $false }
  $pe = [BitConverter]::ToInt32($header, 0x3C)
  if ($pe -lt 0 -or $pe + 0x5E -gt $read) { return $false }
  if ($header[$pe] -ne 0x50 -or $header[$pe + 1] -ne 0x45 -or $header[$pe + 2] -ne 0 -or $header[$pe + 3] -ne 0) { return $false }
  return ([BitConverter]::ToUInt16($header, $pe + 0x5C) -eq 2)
}
function Get-OpenRule($app) {
  # For open, the app is judged by what it really starts, not by the launcher (explorer.exe) that starts it.
  $id = [string]$app.AppID
  $keys = @(Get-NameKeys $app.Name) + @($id)
  $keys += (($id -split '[\\!]')[-1] -replace '\.(exe|msc|lnk)$', '')
  if ($id -match '^([^_!\\]+)_[a-z0-9]+!') { $keys += $matches[1] }
  $target = Resolve-AppTarget $app
  if ($target) {
    $leaf = [IO.Path]::GetFileName($target)
    $keys += @($leaf, [IO.Path]::GetFileNameWithoutExtension($leaf))
    if ($leaf -like "*.msc") { $keys += "mmc" }
  }
  $rule = Get-AppRule $keys
  if ($rule.kind -eq "blocked") { return $rule }
  if ($target -and $target -like "*.exe" -and (Test-Path -LiteralPath $target)) {
    if ((Test-WindowedProgram $target) -eq $false) { return @{ kind = "blocked"; why = "$($app.Name) is not a windowed app, and Falcon never starts programs like that." } }
  }
  return $rule
}
function Assert-Allowed($rule, [string]$what, [bool]$isInput = $true) {
  # Blocked apps are refused for everything; view-only apps only for typing, keys and clicks.
  if ($rule.kind -eq "blocked" -or ($isInput -and $rule.kind -eq "view")) { Fail "$($rule.why) So I did not $what." }
}
function Assert-SafeTarget($win, [string]$app, [string]$what = "type anything") {
  $front = [FalconWin]::GetForegroundWindow()
  if ($win) {
    # A dialog of the app (its own Save box) has the same root owner or the same process, and counts.
    $target = [IntPtr]$win.MainWindowHandle
    $same = $front -ne [IntPtr]::Zero -and ($front -eq $target -or
      ([FalconWin]::GetAncestor($front, 3) -eq [FalconWin]::GetAncestor($target, 3)) -or
      ([FalconWin]::PidOf($front) -eq [uint32]$win.Id))
    if (-not $same) { Fail "I could not bring $app to the front, so I typed nothing." }
  } elseif ($front -ne [IntPtr]::Zero -and (Test-FalconWindow $front)) {
    Fail "Falcon's own window is in front, so I typed nothing. Say which app to use with -Name."
  }
  # The window that would get the keys: a keep-out app, a view-only app or Falcon's own window refuses.
  if ($front -ne [IntPtr]::Zero) { Assert-Allowed (Get-WindowRule $front) $what }
  if ($front -ne [IntPtr]::Zero -and [FalconWin]::ClassOf($front) -eq "#32770") {
    $owner = Get-Process -Id ([FalconWin]::PidOf($front)) -ErrorAction SilentlyContinue
    if ($owner -and $owner.ProcessName -eq "explorer") { Fail "The Windows Run box is in front, so I typed nothing." }
  }
  if (Test-PasswordFocus) { Fail "That is a password box. Please type it yourself." }
}

switch ($Do) {
  "check-shortcut" {
    # For the automatic checks only: which of these combinations (separated by ;) are system shortcuts.
    # It presses nothing.
    Say @{ ok = $true; results = @($Keys -split ';' | Where-Object { $_ } | ForEach-Object { @{ keys = $_; system = (Test-SystemShortcut $_) } }) }
  }
  "check-find" {
    # For the automatic checks only: which app -Name would open among the made-up app names in -Text
    # (separated by ;), with the same keep-out rule as the real list. It opens nothing.
    $fake = @($Text -split ';' | Where-Object { $_ } | ForEach-Object { [pscustomobject]@{ Name = $_; AppID = $_ } } | Where-Object { $_.Name -notmatch $unsafe })
    $hit = Find-App $Name $fake
    Say @{ ok = $true; name = $Name; app = $(if ($hit) { $hit.Name } else { $null }); similar = @(if (-not $hit) { Similar-Apps $Name $fake }) }
  }
  "check-policy" {
    # For the automatic checks only: how the keep-out list treats each program or app name in -Text
    # (separated by ;). It touches no window.
    Say @{ ok = $true; results = @($Text -split ';' | Where-Object { $_ } | ForEach-Object { $r = Get-AppRule (Get-NameKeys $_); @{ name = $_; kind = $r.kind; why = $r.why } }) }
  }
  "check-open" {
    # For the automatic checks only: what open would decide for -Name among made-up Start menu entries in
    # -Text ("Name|AppID", separated by ;), judged by the program each really starts. It starts nothing.
    $fake = @($Text -split ';' | Where-Object { $_ } | ForEach-Object { $part = $_ -split '\|', 2; [pscustomobject]@{ Name = $part[0]; AppID = $(if ($part.Count -gt 1) { $part[1] } else { $part[0] }) } } | Where-Object { $_.Name -notmatch $unsafe })
    $hit = Find-App $Name $fake
    if (-not $hit) { Say @{ ok = $true; name = $Name; app = $null } }
    $r = Get-OpenRule $hit
    Say @{ ok = $true; name = $Name; app = $hit.Name; target = (Resolve-AppTarget $hit); kind = $r.kind; why = $r.why }
  }
  "check-exe" {
    # For the automatic checks only: whether -Path is a windowed program (Nod's header check). Runs nothing.
    Say @{ ok = $true; path = $Path; windowed = (Test-WindowedProgram $Path) }
  }
  "check-falcon" {
    # For the automatic checks only: whether -ProcessId is Falcon's own window process. Touches no window.
    Say @{ ok = $true; processId = $ProcessId; falcon = (Test-FalconProcess $ProcessId) }
  }
  "wallpaper" {
    # Changes the desktop picture. With -Path, to that picture; without, to the next of the pictures that
    # come with Windows (or, with -Name, the next whose folder or file name contains those words).
    Add-Type -Namespace FalconDesk -Name Wall -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool SystemParametersInfo(uint action, uint param, string value, uint flags);'
    $current = ""
    try { $current = [string](Get-ItemProperty "HKCU:\Control Panel\Desktop" -Name WallPaper -ErrorAction Stop).WallPaper } catch { }
    if ($Path) {
      if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { Fail "There is no picture at $Path." }
      if ([IO.Path]::GetExtension($Path) -notmatch '^\.(jpe?g|png|bmp)$') { Fail "That file is not a picture Windows can use as a desktop background (jpg, png or bmp)." }
      $pick = (Resolve-Path -LiteralPath $Path).Path
      $count = 1
    } else {
      $roots = @((Join-Path $env:SystemRoot "Web\Wallpaper"), (Join-Path $env:SystemRoot "Web\4K\Wallpaper")) | Where-Object { Test-Path $_ }
      $all = @($roots | ForEach-Object { Get-ChildItem -LiteralPath $_ -Recurse -File -Include *.jpg, *.jpeg, *.png -ErrorAction SilentlyContinue } |
        Where-Object { $_.Length -gt 100kb } | Sort-Object FullName)
      if ($Name) { $words = @($Name -split '\s+' | Where-Object { $_ }); $all = @($all | Where-Object { $f = $_.FullName; -not ($words | Where-Object { $f -notlike "*$_*" }) }) }
      if ($all.Count -eq 0) { Fail "I found no built-in desktop pictures on this computer." }
      $count = $all.Count
      $at = -1
      for ($i = 0; $i -lt $all.Count; $i++) { if ($all[$i].FullName -ieq $current) { $at = $i } }
      # From a picture of his own, start somewhere new each time rather than always at the first.
      if ($at -lt 0) { $at = (Get-Random -Minimum 0 -Maximum $all.Count) - 1 }
      $pick = $all[($at + 1) % $all.Count].FullName
    }
    if (-not [FalconDesk.Wall]::SystemParametersInfo(20, 0, $pick, 3)) { Fail "Windows did not accept that picture." }
    Say @{ ok = $true; picture = $pick; name = [IO.Path]::GetFileNameWithoutExtension($pick); set = (Split-Path (Split-Path $pick -Parent) -Leaf); previous = $current; choices = $count }
  }
  "click" {
    if ($X -lt 0 -or $Y -lt 0) { Fail "Give the point to click as -X and -Y from the screen picture." }
    $p = To-Screen $X $Y
    # The window under that point decides: no clicks into keep-out apps, view-only apps, File Explorer or
    # Falcon's own window.
    $under = [FalconWin]::At($p[0], $p[1])
    Assert-Allowed (Get-WindowRule $under) "click there"
    [void][FalconWin]::SetCursorPos($p[0], $p[1])
    Start-Sleep -Milliseconds 80
    $down = 0x02; $up = 0x04
    if ($Button -eq "right") { $down = 0x08; $up = 0x10 }
    $times = $(if ($Button -eq "double") { 2 } else { 1 })
    for ($i = 0; $i -lt $times; $i++) { [FalconWin]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero); [FalconWin]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60 }
    Start-Sleep -Milliseconds 400
    Say @{ ok = $true; clicked = @($X, $Y); button = $Button; note = "Take a new screen picture to see the result." }
  }
  "scroll" {
    # Scrolling only looks, so it is refused only over keep-out apps and Falcon's own window.
    if ($X -ge 0 -and $Y -ge 0) { $p = To-Screen $X $Y; Assert-Allowed (Get-WindowRule ([FalconWin]::At($p[0], $p[1]))) "scroll there" $false; [void][FalconWin]::SetCursorPos($p[0], $p[1]) }
    else { Assert-Allowed (Get-WindowRule ([FalconWin]::GetForegroundWindow())) "scroll" $false }
    $delta = 120 * [Math]::Max(1, [Math]::Min(20, $Amount)) * $(if ($Direction -eq "up") { 1 } else { -1 })
    [FalconWin]::mouse_event(0x0800, 0, 0, $delta, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 300
    Say @{ ok = $true; scrolled = $Direction; amount = $Amount }
  }
  "keys" {
    # One key or a combination: "enter", "esc", "ctrl+f", "ctrl+shift+n", "down". To close an app, use -Do close.
    if (-not $Keys) { Fail "Say which keys to press, for example ctrl+f or enter." }
    if (Test-SystemShortcut $Keys) { Fail "$Keys is a Windows system shortcut, so I did not press it. To close an app, use -Do close." }
    $parts = @($Keys.ToLower() -split '\+' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $held = @(); $main = $null
    foreach ($k in $parts) {
      if ($mods.ContainsKey($k)) { $held += $mods[$k] }
      elseif ($named.ContainsKey($k)) { $main = $named[$k] }
      elseif ($k.Length -eq 1 -and $k -match '[a-z0-9]') { $main = [int][char]$k.ToUpper() }
      else { Fail "I do not know the key '$k'." }
    }
    if ($null -eq $main -and $held.Count -eq 0) { Fail "Say which keys to press." }
    # Volume and media keys go to Windows itself, not to the window in front, so they are always allowed.
    $media = $held.Count -eq 0 -and @(0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB2, 0xB3) -contains $main
    $win = $null
    if ($Name) {
      Assert-Allowed (Get-AppRule (Get-NameKeys $Name)) "press keys in $Name"
      $win = Find-Window $Name; if (-not $win) { Fail "$Name has no open window." }
      Assert-Allowed (Get-WindowRule ([IntPtr]$win.MainWindowHandle)) "press keys in $Name"
      Bring-Front $win; Start-Sleep -Milliseconds 300
    }
    if (-not $media) { Assert-SafeTarget $win $Name "press keys" }
    foreach ($m in $held) { [FalconWin]::keybd_event([byte]$m, 0, 0, [UIntPtr]::Zero) }
    if ($null -ne $main) {
      for ($i = 0; $i -lt [Math]::Max(1, [Math]::Min(50, $Times)); $i++) {
        [FalconWin]::keybd_event([byte]$main, 0, 0, [UIntPtr]::Zero); [FalconWin]::keybd_event([byte]$main, 0, 2, [UIntPtr]::Zero)
        if ($Times -gt 1) { Start-Sleep -Milliseconds 30 }
      }
    }
    [array]::Reverse($held)
    foreach ($m in $held) { [FalconWin]::keybd_event([byte]$m, 0, 2, [UIntPtr]::Zero) }
    Start-Sleep -Milliseconds 300
    Say @{ ok = $true; pressed = $Keys }
  }
  "type" {
    # Puts text where the cursor is, in one go: the text goes on the clipboard, Ctrl+V pastes it, and
    # whatever the user had on the clipboard is put back. Any language, any length; it never presses Enter.
    if (-not $Text) { Fail "Say what to type." }
    $win = $null
    if ($Name) {
      Assert-Allowed (Get-AppRule (Get-NameKeys $Name)) "type in $Name"
      $win = Find-Window $Name
      if (-not $win) { Fail "$Name has no open window. Open it first." }
      Assert-Allowed (Get-WindowRule ([IntPtr]$win.MainWindowHandle)) "type in $Name"
      Bring-Front $win
      Start-Sleep -Milliseconds 300
    }
    Assert-SafeTarget $win $Name "type anything"
    $saved = $null
    try { $saved = Get-Clipboard -Raw -ErrorAction Stop } catch { $saved = $null }
    Set-Clipboard -Value $Text
    Start-Sleep -Milliseconds 150
    [FalconWin]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero); [FalconWin]::keybd_event(0x56, 0, 0, [UIntPtr]::Zero)
    [FalconWin]::keybd_event(0x56, 0, 2, [UIntPtr]::Zero); [FalconWin]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 400
    if ($null -ne $saved) { Set-Clipboard -Value $saved } else { try { Set-Clipboard -Value $null } catch { } }
    Say @{ ok = $true; typed = $Text.Length; into = $(if ($Name) { $Name } else { "the active window" }) }
  }
  "running" {
    Say @{ ok = $true; windows = @(Windows | ForEach-Object { @{ app = $_.app; title = $_.title } }) }
  }
  "installed" {
    $list = @(Installed | Where-Object { -not $Name -or $_.Name -like "*$Name*" } | ForEach-Object { $_.Name } | Sort-Object -Unique)
    Say @{ ok = $true; count = $list.Count; apps = @($list | Select-Object -First 60) }
  }
  "focus" {
    if (-not $Name) { Fail "Say which app to bring to the front." }
    Assert-Allowed (Get-AppRule (Get-NameKeys $Name)) "bring it to the front" $false
    $win = Find-Window $Name
    if (-not $win) { Fail "$Name has no open window. Open it first." }
    Assert-Allowed (Get-WindowRule ([IntPtr]$win.MainWindowHandle)) "bring it to the front" $false
    Bring-Front $win
    Say @{ ok = $true; app = $win.app; title = $win.title }
  }
  "close" {
    if (-not $Name) { Fail "Say which app to close." }
    $win = Find-Window $Name
    if (-not $win) { Say @{ ok = $true; closed = $false; note = "$Name was not open." } }
    $p = Get-Process -Id $win.Id
    [void]$p.CloseMainWindow()
    # Wait up to three seconds, but no longer than it takes the window to go.
    for ($i = 0; $i -lt 15; $i++) {
      Start-Sleep -Milliseconds 200
      $p.Refresh()
      if ($p.HasExited -or @(Windows | Where-Object { $_.MainWindowHandle -eq $win.MainWindowHandle }).Count -eq 0) { break }
    }
    $p.Refresh()
    # Store apps (Calculator, Photos) live inside a shared host program that never exits: what counts
    # is whether the app's own window is gone. Name such an app by what the user called it.
    $shown = $(if ($win.app -eq "ApplicationFrameHost") { $win.title } else { $win.app })
    $still = @(Windows | Where-Object { $_.MainWindowHandle -eq $win.MainWindowHandle })
    if ($p.HasExited -or $still.Count -eq 0) { Say @{ ok = $true; closed = $true; app = $shown } }
    Say @{ ok = $true; closed = $false; app = $shown; note = "It is still open; it is probably asking whether to save." }
  }
  "open" {
    if (-not $Name) { Fail "Say which app to open." }
    Assert-Allowed (Get-AppRule (Get-NameKeys $Name)) "open it" $false
    $already = Find-Window $Name
    if ($already) { Assert-Allowed (Get-WindowRule ([IntPtr]$already.MainWindowHandle)) "open it" $false; Bring-Front $already; Say @{ ok = $true; app = $already.app; title = $already.title; alreadyOpen = $true } }
    $all = @(Installed)
    $app = Find-App $Name $all
    if (-not $app) {
      $close = @(Similar-Apps $Name $all)
      Fail ("No app called $Name is installed." + $(if ($close.Count) { " Similar: " + ($close -join ", ") + "." } else { "" }))
    }
    # Judged by the program the entry really starts, not by explorer.exe, which starts it.
    Assert-Allowed (Get-OpenRule $app) "open it" $false
    Start-Process explorer.exe -ArgumentList "shell:AppsFolder\$($app.AppID)"
    # Wait for its window, then bring it to the front so the next step can work in it.
    $win = $null
    $words = @($app.Name -split '\s+' | Where-Object { $_.Length -gt 2 })
    for ($i = 0; $i -lt 60 -and -not $win; $i++) {
      Start-Sleep -Milliseconds 250
      foreach ($w in @($app.Name) + $words) { if (-not $win) { $win = Find-Window $w } }
    }
    if ($win) { Bring-Front $win; Say @{ ok = $true; app = $app.Name; title = $win.title; started = $true } }
    Say @{ ok = $true; app = $app.Name; started = $true; note = "Started; its window has not appeared yet. Look at the screen before the next step." }
  }
}
