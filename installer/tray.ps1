# Falcon's icon among the hidden icons, next to the clock (Windows).
# Click it to open Falcon; right-click for Open and Quit. Closing Falcon's window leaves the icon here.
# Started at sign-in by the installer's Startup entry, and by Falcon's window whenever it opens.
# It also keeps the PC awake while plugged in, when the owner switched that on and Telegram or the morning
# briefing is set up, and during long runs (see Update-Awake).
# Adapted from Nod desktop/main/system-awake.mjs (Apache-2.0); changed: only the PowerCreateRequest,
# PowerSetRequest and PowerClearRequest declarations, under Falcon's names, inside this script's own
# Add-Type block (no separate hidden PowerShell process); Falcon's own hold rules and status file.
param(
  [string]$Node = "",
  [string]$Launch = "",
  [string]$HotkeyLog = ""        # for checks only: write a line here when the shortcut is pressed, and do nothing else
)
# Only one icon, however often this is started.
$created = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\FalconTrayIcon", [ref]$created)
if (-not $created) { exit 0 }

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace FalconTray -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr hWnd, int nCmdShow);
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct PowerReason { public uint Version; public uint Flags; public string Text; }
[DllImport("kernel32.dll", SetLastError = true)] public static extern System.IntPtr PowerCreateRequest(ref PowerReason reason);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool PowerSetRequest(System.IntPtr request, int type);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool PowerClearRequest(System.IntPtr request, int type);
'@
# The shortcut that calls Falcon from anywhere: Ctrl+Alt+Space. Windows delivers it to a small unseen window.
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class FalconHotkey : NativeWindow, IDisposable {
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint vk);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hWnd, int id);
  public event EventHandler Pressed;
  public bool Registered;
  // modifiers: Alt 1, Ctrl 2, Shift 4; 0x4000 stops it repeating while held
  public FalconHotkey(uint modifiers, uint key) {
    CreateHandle(new CreateParams());
    Registered = RegisterHotKey(Handle, 1, modifiers | 0x4000, key);
  }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x0312 && Pressed != null) Pressed(this, EventArgs.Empty);
    base.WndProc(ref m);
  }
  public void Dispose() { if (Registered) UnregisterHotKey(Handle, 1); DestroyHandle(); }
}
'@

$app = if ($Launch) { Split-Path (Split-Path (Split-Path $Launch -Parent) -Parent) -Parent } else { Split-Path $PSScriptRoot -Parent }
if (-not $Launch) { $Launch = Join-Path $app "src\app\launch.js" }
if (-not $Node) {
  $Node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
  if (-not $Node) { $Node = Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe" }
}

function Get-FalconWindow {
  $ids = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*\.falcon\window*" } | ForEach-Object { $_.ProcessId })
  if (-not $ids) { return $null }
  return Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
}

function Open-Falcon {
  $existing = Get-FalconWindow
  if ($existing) {
    [FalconTray.Win]::ShowWindowAsync($existing.MainWindowHandle, 9) | Out-Null   # restore if minimised
    [FalconTray.Win]::SetForegroundWindow($existing.MainWindowHandle) | Out-Null
    return
  }
  Start-Process (Join-Path $env:SystemRoot "System32\conhost.exe") -ArgumentList "--headless `"$Node`" `"$Launch`"" -WorkingDirectory $app
}

# Called by the shortcut. Brings Falcon forward (starting him if need be) and, when his window is already
# up, asks it to start listening. The window's address and its private token are in a file only this user
# can read, written by Falcon when he starts.
function Summon-Falcon {
  $wasOpen = [bool](Get-FalconWindow)
  Open-Falcon
  if (-not $wasOpen) { return }
  try {
    $info = Get-Content (Join-Path $env:USERPROFILE ".falcon\window.json") -Raw -ErrorAction Stop | ConvertFrom-Json
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($info.port)/api/summon" -Headers @{ "X-Falcon-Token" = $info.token } `
      -ContentType "application/json" -Body "{}" -TimeoutSec 3 | Out-Null
  } catch { }   # the window is in front either way
}

function Quit-Falcon {
  # Closes Falcon's window and his window server. The engine keeps running, so Telegram and the
  # morning briefing still work; the icon comes back the next time Falcon is opened or at sign-in.
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -like "*$Launch*" -or $_.CommandLine -like "*\.falcon\window*")
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  $script:icon.Visible = $false
  [System.Windows.Forms.Application]::Exit()
}

# ---- Keeping the PC awake ----
# A small settings file of Falcon's, or $null when it is missing or unreadable.
function Read-FalconJson([string]$file) {
  try { return ([System.IO.File]::ReadAllText($file) | ConvertFrom-Json) } catch { return $null }
}
# Whether Windows should be kept from sleeping, from the facts alone (checks give a made-up folder and time).
# Only on mains power. During a long run (busy.json says until when, in ms since 1970), always. Otherwise
# only when the owner's switch is on (awake.json {"on": true}) and Telegram is linked or the briefing is on.
function Get-AwakeWanted([string]$falconDir, [double]$nowMs, [bool]$onMains) {
  if (-not $onMains) { return $false }
  $busy = Read-FalconJson (Join-Path $falconDir "busy.json")
  try { if ($busy -and $null -ne $busy.until -and [double]$busy.until -gt $nowMs) { return $true } } catch { }
  $switch = Read-FalconJson (Join-Path $falconDir "awake.json")
  if (-not ($switch -and $switch.on -is [bool] -and $switch.on)) { return $false }
  $telegram = Read-FalconJson (Join-Path $falconDir "telegram.json")
  $linked = [bool]($telegram -and "$($telegram.chat)".Trim())
  # Written by Falcon's server when it knows; with no such file, Telegram alone decides.
  $briefing = Read-FalconJson (Join-Path $falconDir "briefing-on.json")
  $briefingOn = [bool](($briefing -is [bool] -and $briefing) -or ($briefing -and $briefing.on -is [bool] -and $briefing.on))
  return ($linked -or $briefingOn)
}
$awakeRequest = [IntPtr]::Zero
$awakeHeld = $false
# Holds or releases Windows' power request, and writes what happened to awake-state.json, so the window
# can say "Falcon cannot keep this PC awake" when Windows refuses (holding, ok, at in ms since 1970).
function Update-Awake {
  $falconDir = Join-Path $env:USERPROFILE ".falcon"
  $nowMs = [double][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $ok = $true
  try {
    $onMains = [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus -eq [System.Windows.Forms.PowerLineStatus]::Online
    $want = Get-AwakeWanted $falconDir $nowMs $onMains
    if ($want -and -not $script:awakeHeld) {
      if ($script:awakeRequest -eq [IntPtr]::Zero) {
        $reason = New-Object FalconTray.Win+PowerReason
        $reason.Version = 0   # POWER_REQUEST_CONTEXT_VERSION
        $reason.Flags = 1     # POWER_REQUEST_CONTEXT_SIMPLE_STRING
        $reason.Text = "Falcon keeps this PC awake for Telegram, the morning briefing or a running task"
        $handle = [FalconTray.Win]::PowerCreateRequest([ref]$reason)
        if ($handle -eq [IntPtr]::Zero -or $handle -eq [IntPtr]::new(-1)) { $ok = $false } else { $script:awakeRequest = $handle }
      }
      if ($ok) { $ok = [FalconTray.Win]::PowerSetRequest($script:awakeRequest, 1); $script:awakeHeld = $ok }   # 1: PowerRequestSystemRequired
    } elseif (-not $want -and $script:awakeHeld) {
      $ok = [FalconTray.Win]::PowerClearRequest($script:awakeRequest, 1)
      if ($ok) { $script:awakeHeld = $false }
    }
  } catch { $ok = $false }
  try {
    if (Test-Path -LiteralPath $falconDir) {
      $state = '{"holding":' + "$([bool]$script:awakeHeld)".ToLower() + ',"ok":' + "$([bool]$ok)".ToLower() + ',"at":' + [long]$nowMs + '}'
      [System.IO.File]::WriteAllText((Join-Path $falconDir "awake-state.json"), $state)
    }
  } catch { }
}

# The icon: Falcon's orb, drawn small and sharp for the notification area.
$picture = @((Join-Path $app "ui\falcon.png"), (Join-Path $app "falcon.png")) | Where-Object { Test-Path $_ } | Select-Object -First 1
$icon = New-Object System.Windows.Forms.NotifyIcon
try {
  # Read through memory, not from the file, so the picture is never held open: the installer must be able
  # to move Falcon's folder while this icon runs.
  $stream = New-Object System.IO.MemoryStream (, [System.IO.File]::ReadAllBytes($picture))
  $source = [System.Drawing.Image]::FromStream($stream)
  $small = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($small)
  $g.InterpolationMode = "HighQualityBicubic"
  $g.DrawImage($source, 0, 0, 32, 32)
  $g.Dispose()
  $source.Dispose()
  $stream.Dispose()
  $icon.Icon = [System.Drawing.Icon]::FromHandle($small.GetHicon())
} catch {
  $icon.Icon = [System.Drawing.SystemIcons]::Application
}
$icon.Text = "Falcon"

# Another program may already hold a shortcut (seen: Ctrl+Alt+Space was taken on the first PC tried), so
# take the first of these that is free, and tell the window which one it is.
$hotkey = $null
$shortcutName = ""
$shortcutFile = Join-Path $env:USERPROFILE ".falcon\shortcut.txt"
try {
  foreach ($choice in @(@(3, 0x20, "Ctrl+Alt+Space"), @(3, 0x46, "Ctrl+Alt+F"), @(6, 0x20, "Ctrl+Shift+Space"), @(5, 0x46, "Alt+Shift+F"))) {
    $try = New-Object FalconHotkey ([uint32]$choice[0]), ([uint32]$choice[1])
    if ($try.Registered) { $hotkey = $try; $shortcutName = $choice[2]; break }
    $try.Dispose()
  }
  if (-not $HotkeyLog) {
    New-Item -ItemType Directory -Force (Split-Path $shortcutFile) | Out-Null
    Set-Content -Path $shortcutFile -Value $shortcutName -Encoding ascii
  }
  if ($hotkey) {
    $icon.Text = "Falcon ($shortcutName)"
    $hotkey.add_Pressed({
      if ($HotkeyLog) { Add-Content -Path $HotkeyLog -Value "pressed" -Encoding ascii }
      else { Summon-Falcon }
    })
  }
} catch { }   # another program holds the shortcut: Falcon works without it
if ($HotkeyLog) { Add-Content -Path $HotkeyLog -Value ("registered=" + $shortcutName) -Encoding ascii }

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add("Open Falcon")
$open.Font = New-Object System.Drawing.Font($open.Font, [System.Drawing.FontStyle]::Bold)
$open.add_Click({ Open-Falcon })
[void]$menu.Items.Add("-")
$quit = $menu.Items.Add("Quit Falcon")
$quit.add_Click({ Quit-Falcon })
$icon.ContextMenuStrip = $menu
$icon.add_MouseClick({ param($s, $e) if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Open-Falcon } })
$icon.Visible = $true

# Once a minute: keep the PC awake, or let it sleep again. Not in the shortcut check (-HotkeyLog).
$awakeTimer = $null
if (-not $HotkeyLog) {
  Update-Awake
  $awakeTimer = New-Object System.Windows.Forms.Timer
  $awakeTimer.Interval = 60000
  $awakeTimer.add_Tick({ Update-Awake })
  $awakeTimer.Start()
}

$context = New-Object System.Windows.Forms.ApplicationContext
[System.Windows.Forms.Application]::Run($context)
if ($awakeTimer) {
  $awakeTimer.Stop()
  if ($awakeHeld) { try { [void][FalconTray.Win]::PowerClearRequest($awakeRequest, 1) } catch { } }
  $awakeHeld = $false
  try { [System.IO.File]::WriteAllText((Join-Path $env:USERPROFILE ".falcon\awake-state.json"), '{"holding":false,"ok":true,"at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}') } catch { }
}
if ($hotkey) { $hotkey.Dispose() }
$icon.Dispose()
$mutex.ReleaseMutex()
