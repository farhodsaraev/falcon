# Falcon's hands for Windows apps: open any installed app by name, bring an open one to the front,
# list what is open, or ask an app to close the normal way. Prints one line of JSON.
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do open -Name "Telegram"
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do focus -Name "Telegram"
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do running
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do installed [-Name "part of a name"]
#   powershell -NoProfile -ExecutionPolicy Bypass -File apps.ps1 -Do close -Name "Notepad"
# Apps are found the way the Start menu lists them, so desktop and Store apps both work. Uninstallers,
# setup and repair entries are never started.
# Adapted from Nod src/server/computer-use.ts and src/web/lib/app-search.ts (Apache-2.0); changed: systemShortcut() rewritten in PowerShell for apps.ps1, plus Falcon's Run-box, password-box and foreground-window checks; searchApps ranking rewritten in PowerShell for Find-App, accepting only a single best match.
param(
  [ValidateSet("open", "focus", "running", "installed", "close", "type", "click", "keys", "scroll", "wallpaper", "check-shortcut", "check-find")][string]$Do = "open",
  [string]$Path = "",            # for -Do wallpaper: a picture file to use; without it, the next built-in picture
  [string]$Name = "",
  [string]$Text = "",
  [int]$X = -1,
  [int]$Y = -1,
  [ValidateSet("left", "right", "double")][string]$Button = "left",
  [string]$Keys = "",
  [ValidateSet("up", "down")][string]$Direction = "down",
  [int]$Amount = 3,
  [int]$Times = 1               # for -Do keys: press the key this many times (volume steps)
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
  # Falcon's own window is Edge in app mode with its profile in ~\.falcon (window, preview-window).
  $id = [FalconWin]::PidOf($h)
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if (-not $p -or $p.ProcessName -ne "msedge") { return $false }
  try {
    $line = [string](Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction Stop).CommandLine
    if ($line -like "*\.falcon\*window*") { return $true }
  } catch { }
  return ([FalconWin]::TitleOf($h) -match '^Falcon( Workshop)?$')
}
function Assert-SafeTarget($win, [string]$app) {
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
    if ($X -ge 0 -and $Y -ge 0) { $p = To-Screen $X $Y; [void][FalconWin]::SetCursorPos($p[0], $p[1]) }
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
    $win = $null
    if ($Name) { $win = Find-Window $Name; if (-not $win) { Fail "$Name has no open window." }; Bring-Front $win; Start-Sleep -Milliseconds 300 }
    Assert-SafeTarget $win $Name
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
      $win = Find-Window $Name
      if (-not $win) { Fail "$Name has no open window. Open it first." }
      Bring-Front $win
      Start-Sleep -Milliseconds 300
    }
    Assert-SafeTarget $win $Name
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
    $win = Find-Window $Name
    if (-not $win) { Fail "$Name has no open window. Open it first." }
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
    $already = Find-Window $Name
    if ($already) { Bring-Front $already; Say @{ ok = $true; app = $already.app; title = $already.title; alreadyOpen = $true } }
    $all = @(Installed)
    $app = Find-App $Name $all
    if (-not $app) {
      $close = @(Similar-Apps $Name $all)
      Fail ("No app called $Name is installed." + $(if ($close.Count) { " Similar: " + ($close -join ", ") + "." } else { "" }))
    }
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
