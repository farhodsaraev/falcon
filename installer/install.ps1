# Adapted from Nod deployment/n8n/install.ps1 (Apache-2.0); changed: release lookup only (Falcon's falcon-vX.Y.Z tag, release-win32.json, one zip checked by size and SHA-256), main.zip fallback until the first release, -Channel dev, -Version, -Force; the & { } scope and the administrator and Windows build checks, with -AllowAdmin, build 17763 (not Windows 11) and no x64-only limit; the free-space check follows Nod desktop/runtime/assets.mjs (1.5 GB, Falcon's own wording).
# Falcon installer for Windows. No administrator rights needed.
#
# One line, pasted into PowerShell:
#   irm https://raw.githubusercontent.com/farhodsaraev/falcon/main/installer/install.ps1 | iex
# Or from a downloaded copy of the package:
#   powershell -ExecutionPolicy Bypass -File install.ps1
# With options (a pinned version, or the newest files from main):
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/farhodsaraev/falcon/main/installer/install.ps1))) -Version 0.4.1
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/farhodsaraev/falcon/main/installer/install.ps1))) -Channel dev
#
# It copies Falcon to this user's app folder, makes sure Node.js is present,
# puts a Falcon icon on the Desktop and in the Start menu, and opens Falcon's window.
# The window itself then asks for the AI key and finishes the setup.
# By default it installs the newest published release, after checking its size and SHA-256 fingerprint.
#
# A new version never replaces a working one blindly: it is unpacked into app.new first, the running Falcon
# is asked to close, app becomes app.previous, app.new becomes app, and the new Falcon must answer before
# app.previous is removed. If he does not answer, the previous Falcon is put back.
# Everything shown is also written to %TEMP%\falcon-install.log.
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Falcon"),
  [string]$ZipUrl = "",          # where falcon.zip is hosted (skips the release lookup and its checks)
  [ValidateSet("stable", "dev")]
  [string]$Channel = "stable",   # dev: the newest files from main, untested
  [string]$Version = "",         # a pinned release, e.g. 0.4.1, instead of the newest
  [switch]$Force,                # allow installing an older release over a newer one
  [switch]$NoShortcuts,
  [switch]$NoLaunch,
  [switch]$AllowAdmin            # allow an administrator window (the automatic install test runs as one)
)
# Everything below runs in its own scope, so "irm | iex" leaves the owner's PowerShell window as it was.
& {
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$MainZipUrl = "https://github.com/farhodsaraev/falcon/archive/refs/heads/main.zip"
$Releases = "https://github.com/farhodsaraev/falcon/releases"
$MarkerName = ".falcon-installation"
function Say([string]$text) { Write-Host "  $text" }

# A failure the owner can read: one plain sentence, shown as it is.
function Stop-Plain([string]$text) {
  throw (New-Object System.Management.Automation.ErrorRecord ((New-Object System.Exception $text), "FalconPlain", "NotSpecified", $null))
}

# ---- Preflight: checks before anything is changed ----
function Test-Elevated {
  try { return ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
  catch { return $false }
}
function Get-WindowsBuild {
  try { return [int](Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion" -ErrorAction Stop).CurrentBuildNumber }
  catch { return [Environment]::OSVersion.Version.Build }
}
# Free bytes on the drive that holds $path (which need not exist yet); $null when it cannot be told (a network path).
function Get-FreeBytes([string]$path) {
  try {
    $root = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($path))
    if (-not $root -or $root.StartsWith("\\")) { return $null }
    return [long](New-Object System.IO.DriveInfo $root).AvailableFreeSpace
  } catch { return $null }
}
function Test-EdgeInstalled {
  foreach ($base in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA)) {
    if ($base -and (Test-Path -LiteralPath (Join-Path $base "Microsoft\Edge\Application\msedge.exe"))) { return $true }
  }
  return $false
}
# Any answer at all, even an error page, means the site can be reached.
function Test-SiteAnswers([string]$url) {
  try { Invoke-WebRequest -Uri $url -Method Head -UseBasicParsing -TimeoutSec 15 | Out-Null; return $true }
  catch { return [bool]$_.Exception.Response }
}
# Decides from the facts alone (no lookups here), so it can be checked with made-up facts.
# Returns the reasons to stop (plain sentences) and the warnings.
function Get-PreflightProblems {
  param([bool]$Elevated, [bool]$AllowAdmin, [int]$Build, $FreeBytes, [bool]$HasEdge,
        [bool]$NeedGithub, [bool]$GithubAnswers, [bool]$NeedNodejs, [bool]$NodejsAnswers)
  $stop = @()
  $warn = @()
  if ($Elevated -and -not $AllowAdmin) {
    $stop += "This PowerShell window runs as administrator, and Falcon installs for you alone. Open a normal PowerShell window (not 'Run as administrator') and run the command again."
  }
  if ($Build -gt 0 -and $Build -lt 17763) {
    $stop += "Falcon needs Windows 10 version 1809 or newer, and this PC has an older Windows (build $Build). Please update Windows first."
  }
  if ($null -ne $FreeBytes -and [long]$FreeBytes -lt 1610612736) {
    $stop += "Falcon needs 1.5 GB of free disk space, and this PC has $([math]::Round([long]$FreeBytes / 1GB, 1)) GB free. Please free some space and run the command again."
  }
  if ($NeedGithub -and -not $GithubAnswers) {
    $stop += "github.com, where Falcon is downloaded from, does not answer. Please check the internet connection and run the command again."
  } elseif (-not $GithubAnswers) {
    $warn += "github.com does not answer, so Falcon cannot look for updates until it does."
  }
  if ($NeedNodejs -and -not $NodejsAnswers) {
    $stop += "nodejs.org, where Falcon gets Node.js from, does not answer. Please check the internet connection and run the command again."
  }
  if (-not $HasEdge) {
    $warn += "Microsoft Edge was not found. Falcon opens his window in Edge; until Edge is installed (microsoft.com/edge) he opens in the default browser."
  }
  return [pscustomobject]@{ Stop = @($stop); Warn = @($warn) }
}

# ---- Falcon's folder: which app folders are his ----
# missing, marked (has the marker), old (an install from before the marker), empty, or foreign (someone else's).
function Get-FalconFolderKind([string]$dir) {
  if (-not (Test-Path -LiteralPath $dir)) { return "missing" }
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { return "foreign" }
  if (Test-Path -LiteralPath (Join-Path $dir $MarkerName) -PathType Leaf) { return "marked" }
  if ((Test-Path -LiteralPath (Join-Path $dir "src\app\launch.js") -PathType Leaf) -and
      (Test-Path -LiteralPath (Join-Path $dir "falcon-agent\install-falcon.mjs") -PathType Leaf)) { return "old" }
  if (-not (Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue | Select-Object -First 1)) { return "empty" }
  return "foreign"
}
function Set-FalconMarker([string]$dir) {
  [IO.File]::WriteAllText((Join-Path $dir $MarkerName), "Falcon is installed in this folder. Falcon's installer and uninstaller replace or remove only folders that hold this file.`r`n", (New-Object System.Text.UTF8Encoding $false))
}
# Removes a folder only when it is Falcon's (marked or an old install) or empty. $true when it is gone.
function Remove-FalconFolder([string]$dir, [int]$tries = 5) {
  if ((Get-FalconFolderKind $dir) -eq "foreign") { return $false }
  for ($i = 1; $i -le $tries; $i++) {
    if (-not (Test-Path -LiteralPath $dir)) { return $true }
    try { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction Stop } catch { }
    if (-not (Test-Path -LiteralPath $dir)) { return $true }
    if ($i -lt $tries) { Start-Sleep -Seconds 1 }
  }
  return $false
}
# Antivirus or an open Explorer window can hold a folder for a moment: try again, 1 s apart.
function Rename-WithRetry([string]$from, [string]$newName, [int]$tries = 10) {
  for ($i = 1; $i -le $tries; $i++) {
    try { Rename-Item -LiteralPath $from -NewName $newName -ErrorAction Stop; return $true }
    catch { if ($i -lt $tries) { Start-Sleep -Seconds 1 } }
  }
  return $false
}

# ---- Talking to a running Falcon on this PC (never through a proxy) ----
function Read-WindowInfo([string]$windowFile) {
  try {
    $info = [IO.File]::ReadAllText($windowFile) | ConvertFrom-Json
    $port = [int]$info.port
    if ($port -lt 1 -or $port -gt 65535) { return $null }
    return [pscustomobject]@{ Port = $port; Token = "$($info.token)" }
  } catch { return $null }
}
function Invoke-FalconLocal([int]$port, [string]$method, [string]$path, [string]$token = "", [int]$timeoutSec = 3) {
  try {
    $request = [Net.HttpWebRequest]::Create("http://127.0.0.1:$port$path")
    $request.Method = $method
    $request.Proxy = $null
    $request.Timeout = $timeoutSec * 1000
    $request.ReadWriteTimeout = $timeoutSec * 1000
    if ($token) { $request.Headers.Add("X-Falcon-Token", $token) }
    if ($method -eq "POST") {
      $body = [Text.Encoding]::UTF8.GetBytes("{}")
      $request.ContentType = "application/json"
      $request.ContentLength = $body.Length
      $stream = $request.GetRequestStream()
      try { $stream.Write($body, 0, $body.Length) } finally { $stream.Close() }
    }
    try { $response = $request.GetResponse() }
    catch {
      # An error page (such as 401) still answers; PowerShell wraps the WebException that carries it.
      $problem = $_.Exception
      while ($problem -and -not ($problem -is [Net.WebException])) { $problem = $problem.InnerException }
      if (-not $problem -or -not $problem.Response) { return $null }
      $response = $problem.Response
    }
    try {
      $reader = New-Object IO.StreamReader($response.GetResponseStream())
      return [pscustomobject]@{ Status = [int]$response.StatusCode; Body = $reader.ReadToEnd() }
    } finally { $response.Close() }
  } catch { return $null }
}
# Falcon answers when he has written his address (after $since) and his page, with 'F A L C O N' on it,
# loads from it. The same check as answers() in src/app/watchdog.mjs. Tries at least once.
function Test-FalconAnswers([string]$windowFile, [datetime]$since, [int]$waitSeconds) {
  $until = (Get-Date).AddSeconds($waitSeconds)
  do {
    try {
      if ((Test-Path -LiteralPath $windowFile) -and (Get-Item -LiteralPath $windowFile).LastWriteTimeUtc -ge $since.ToUniversalTime().AddSeconds(-1)) {
        $info = Read-WindowInfo $windowFile
        if ($info) {
          $page = Invoke-FalconLocal $info.Port "GET" "/"
          if ($page -and $page.Status -eq 200 -and $page.Body.Contains("F A L C O N")) { return $true }
        }
      }
    } catch { }
    if ((Get-Date) -lt $until) { Start-Sleep -Seconds 1 }
  } while ((Get-Date) -lt $until)
  return $false
}
# Asks the Falcon at the address in window.json to close by himself (he waits while busy, up to 15 s).
# Only a page that says 'F A L C O N' gets the token. $true when he agreed.
function Send-FalconQuit([string]$windowFile, [int]$timeoutSec = 20) {
  $info = Read-WindowInfo $windowFile
  if (-not $info) { return $false }
  $page = Invoke-FalconLocal $info.Port "GET" "/"
  if (-not $page -or $page.Status -ne 200 -or -not $page.Body.Contains("F A L C O N")) { return $false }
  $answer = Invoke-FalconLocal $info.Port "POST" "/api/quit" $info.Token $timeoutSec
  return [bool]($answer -and $answer.Status -eq 200)
}
# Falcon's own processes: started from his folder (window server, icon by the clock) or his window profile.
function Get-FalconProcesses([string]$appDir) {
  @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessId -ne $PID -and $_.CommandLine -and (
      $_.CommandLine.IndexOf($appDir, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
      $_.CommandLine.IndexOf("\.falcon\window", [StringComparison]::OrdinalIgnoreCase) -ge 0) })
}
# A gentle quit first; force only after 20 s. The icon by the clock is always stopped.
function Stop-Falcon([string]$appDir, [string]$windowFile) {
  $running = Get-FalconProcesses $appDir
  if (-not $running) { return $false }
  Say "Closing the running Falcon..."
  $until = (Get-Date).AddSeconds(20)
  if (Send-FalconQuit $windowFile) {
    while ((Get-Date) -lt $until -and (Get-FalconProcesses $appDir | Where-Object { $_.CommandLine -notlike "*tray.ps1*" })) { Start-Sleep -Seconds 1 }
  }
  Get-FalconProcesses $appDir | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
  return $true
}

# The newest release's tag, from where GitHub's "latest release" link points (no GitHub API).
# $null when the repository has no release yet. Throws when the link points anywhere unexpected.
function Get-LatestReleaseTag {
  try {
    $redirect = Invoke-WebRequest -Uri "$Releases/latest/download/release-win32.json" -MaximumRedirection 0 -UseBasicParsing -ErrorAction SilentlyContinue
  } catch {
    $redirect = $_.Exception.Response
  }
  if (-not $redirect) { return $null }                  # no answer at all: treated like no release
  $status = [int]$redirect.StatusCode
  if ($status -eq 404) { return $null }
  # Windows PowerShell 5.1 gives a web response whose Headers['Location'] is a string; PowerShell 7
  # throws with an HttpResponseMessage whose Headers.Location is a Uri (or, with no throw, a string array).
  $location = if ($PSVersionTable.PSEdition -eq 'Core' -and $redirect -is [System.Net.Http.HttpResponseMessage]) { $redirect.Headers.Location } else { $redirect.Headers['Location'] }
  $locations = @($location | Where-Object { $_ })
  if ($status -ne 302 -or $locations.Count -ne 1) {
    if ($status -lt 300 -or $status -ge 400) { return $null }   # no redirect: no release to point at
    Stop-Plain "The latest Falcon release is invalid, so nothing was installed."
  }
  $targetUrl = [Uri]"$($locations[0])"
  if (-not $targetUrl.IsAbsoluteUri) { Stop-Plain "The latest Falcon release is invalid, so nothing was installed." }
  $match = [regex]::Match($targetUrl.AbsolutePath, '^/farhodsaraev/falcon/releases/download/(falcon-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))/release-win32\.json$')
  if ($targetUrl.Scheme -ne 'https' -or $targetUrl.Host -ne 'github.com' -or $targetUrl.Port -ne 443 -or $targetUrl.UserInfo -or $targetUrl.Query -or $targetUrl.Fragment -or -not $match.Success -or $match.Groups[1].Value.Length -gt 70) {
    Stop-Plain "The latest Falcon release is invalid, so nothing was installed."
  }
  return $match.Groups[1].Value
}

# Reads and checks every field of a release's release-win32.json. Throws on any problem.
function Get-ReleaseManifest([string]$tag) {
  $version = $tag.Substring(8)
  $response = Invoke-WebRequest -Uri "$Releases/download/$tag/release-win32.json" -UseBasicParsing
  if ($response.RawContentStream.Length -gt 2097152) { Stop-Plain "The Falcon release file is too large, so nothing was installed." }
  $manifest = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json
  $zipInfo = $manifest.zip
  $size = if ($zipInfo) { $zipInfo.size } else { $null }
  if (-not ($manifest.version -is [string]) -or $manifest.version -cne $version -or
      -not ($manifest.commit -is [string]) -or $manifest.commit -cnotmatch '^[a-f0-9]{40}$' -or
      -not ($manifest.engine -is [string]) -or $manifest.engine -cnotmatch '^\d{4}\.\d{1,2}\.\d{1,3}(-[\w.]{1,20})?$' -or
      -not ($manifest.notes -is [string]) -or $manifest.notes.Length -gt 4000 -or
      -not $zipInfo -or -not ($zipInfo.name -is [string]) -or $zipInfo.name -cne "falcon-$version.zip" -or
      -not ($zipInfo.sha256 -is [string]) -or $zipInfo.sha256 -cnotmatch '^[a-f0-9]{64}$' -or
      -not ($size -is [int] -or $size -is [long]) -or [long]$size -lt 1 -or [long]$size -gt 209715200) {
    Stop-Plain "The Falcon release file is invalid, so nothing was installed."
  }
  return $manifest
}

# Copies only what Falcon needs at run time from a package folder or a copy of the repository into $to.
function Copy-Falcon([string]$from, [string]$to) {
  New-Item -ItemType Directory -Force (Join-Path $to "src") | Out-Null
  Copy-Item (Join-Path $from "src\app") (Join-Path $to "src\app") -Recurse -Force
  Copy-Item (Join-Path $from "ui") $to -Recurse -Force
  Copy-Item (Join-Path $from "falcon-agent") $to -Recurse -Force
  # His automatic tests: the workshop runs them before any change of his is switched in.
  $tests = Join-Path $from "test"
  if (Test-Path $tests) { Copy-Item $tests $to -Recurse -Force }
  $icon = @("falcon.ico", "installer\falcon.ico") | ForEach-Object { Join-Path $from $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($icon) { Copy-Item $icon (Join-Path $to "falcon.ico") -Force }
  # The licence of OpenClaw, the engine Falcon runs on, travels with every copy.
  $notice = Join-Path $from "NOTICE"
  if (Test-Path $notice) { Copy-Item $notice (Join-Path $to "NOTICE") -Force }
  # The full Apache-2.0 licence text that NOTICE refers to (for code adapted from Nod) travels with it too.
  $licences = Join-Path $from "LICENSES"
  if (Test-Path $licences) { Copy-Item $licences $to -Recurse -Force }
  # The uninstaller and the icon among the hidden icons
  New-Item -ItemType Directory -Force (Join-Path $to "installer") | Out-Null
  foreach ($file in "uninstall.ps1", "tray.ps1") {
    $source = Join-Path $from "installer\$file"
    if (Test-Path $source) { Copy-Item $source (Join-Path $to "installer\$file") -Force }
  }
  # The package's own description travels with it: it says which version this is and which engine
  # version it was tested with, which Falcon's Update button goes by.
  $described = Join-Path $from "package.json"
  if (Test-Path $described) { Copy-Item $described (Join-Path $to "package.json") -Force }
  else { '{ "name": "falcon", "version": "0.4.0", "private": true, "type": "module" }' | Set-Content (Join-Path $to "package.json") -Encoding ascii }
  # Sample files so the "things to try" work on a fresh PC
  $samples = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "Falcon Samples"
  if ((Test-Path (Join-Path $from "demo")) -and -not (Test-Path $samples) -and -not $NoShortcuts) {
    New-Item -ItemType Directory -Force $samples | Out-Null
    Get-ChildItem (Join-Path $from "demo") -File | Where-Object { $_.Name -notlike '~$*' } | Copy-Item -Destination $samples
  }
}
function Find-Package([string]$dir) {
  if (-not $dir) { return $null }
  foreach ($candidate in @($dir, (Split-Path $dir -Parent))) {
    if ($candidate -and (Test-Path (Join-Path $candidate "src\app\launch.js"))) { return $candidate }
  }
  return $null
}
function Find-Node {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine")
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $cmd) { return $null }
  $major = [int]((& $cmd.Source -v) -replace '^v(\d+)\..*', '$1')
  if ($major -ge 24) { return $cmd.Source }
  return $null
}

$log = Join-Path $env:TEMP "falcon-install.log"
$transcribing = $false
try { Start-Transcript -Path $log -Force | Out-Null; $transcribing = $true } catch { }
$app = Join-Path $InstallDir "app"
$appNew = Join-Path $InstallDir "app.new"
$appPrevious = Join-Path $InstallDir "app.previous"
$appFailed = Join-Path $InstallDir "app.failed"
$windowFile = Join-Path $env:USERPROFILE ".falcon\window.json"
$conhost = Join-Path $env:SystemRoot "System32\conhost.exe"
$powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$launch = Join-Path $app "src\app\launch.js"
$tray = Join-Path $app "installer\tray.ps1"
$zip = $null
$unpacked = $null
$nodeZip = $null
$stage = "checking this PC"
$failed = $false
$details = ""

Write-Host ""
Write-Host "  F A L C O N"
Write-Host ""
try {
  # ---- 0. Preflight ----
  $local = Find-Package $PSScriptRoot
  $node = Find-Node
  $facts = @{
    Elevated = (Test-Elevated); AllowAdmin = [bool]$AllowAdmin; Build = (Get-WindowsBuild)
    FreeBytes = (Get-FreeBytes $InstallDir); HasEdge = (Test-EdgeInstalled)
    NeedGithub = (-not $local); GithubAnswers = (Test-SiteAnswers "https://github.com")
    NeedNodejs = (-not $node); NodejsAnswers = (Test-SiteAnswers "https://nodejs.org/dist/index.json")
  }
  Say ("Windows build $($facts.Build)" + $(if ($null -ne $facts.FreeBytes) { ", $([math]::Round($facts.FreeBytes / 1GB, 1)) GB free" } else { "" }) + $(if ($facts.Elevated) { ", administrator window" } else { "" }) + ".")
  $preflight = Get-PreflightProblems @facts
  foreach ($line in $preflight.Warn) { Say "Note: $line" }
  if ($preflight.Stop.Count) { Stop-Plain $preflight.Stop[0] }

  # ---- 1. Falcon's files, unpacked into app.new: nothing of an installed Falcon is touched yet ----
  $stage = "downloading Falcon"
  $release = $null
  $tag = $null
  if (-not $local) {
    # Where Falcon comes from: a pinned release (checked), the newest release (checked), or main.zip.
    if (-not $ZipUrl -and $Channel -ne "dev") {
      if ($Version) {
        if ($Version -cnotmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { Stop-Plain "The version $Version is not a Falcon version (like 0.4.1)." }
        $tag = "falcon-v$Version"
      } else {
        $tag = Get-LatestReleaseTag
      }
      if ($tag) { $release = Get-ReleaseManifest $tag }
      else { Say "Warning: no published Falcon release was found, so the newest files from main are installed instead." }
    }
    $FalconZipUrl = if ($ZipUrl) { $ZipUrl } elseif ($release) { "$Releases/download/$tag/$($release.zip.name)" } else { $MainZipUrl }
    # Never replace a newer Falcon with an older release, unless asked to (-Force).
    $installedPackage = Join-Path $app "package.json"
    if ($release -and -not $Force -and (Test-Path -LiteralPath $installedPackage -PathType Leaf)) {
      $installedVersion = ""
      try { $installedVersion = "$((Get-Content -LiteralPath $installedPackage -Raw | ConvertFrom-Json).version)" } catch { }
      if ($installedVersion -cmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$' -and [version]$installedVersion -gt [version]$release.version) {
        Stop-Plain "Falcon $installedVersion is newer than the release $($release.version), so he was kept. Add -Force to install the older one."
      }
    }
    if ($release) { Say "Downloading Falcon $($release.version)..." } else { Say "Downloading Falcon..." }
    $zip = Join-Path $env:TEMP ("falcon-package-" + [guid]::NewGuid().ToString().Substring(0, 8) + ".zip")
    $unpacked = Join-Path $env:TEMP ("falcon-package-" + [guid]::NewGuid().ToString().Substring(0, 8))
    Invoke-WebRequest -UseBasicParsing $FalconZipUrl -OutFile $zip
    if ($release) {
      if ((Get-Item -LiteralPath $zip).Length -ne [long]$release.zip.size -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $release.zip.sha256) {
        Stop-Plain "The Falcon download is incomplete or changed (it did not match its checksum), so nothing was installed. Run this command again."
      }
    }
    Expand-Archive $zip -DestinationPath $unpacked -Force
    $found = Get-ChildItem $unpacked -Recurse -Filter launch.js | Where-Object { $_.FullName -like "*\src\app\launch.js" } | Select-Object -First 1
    if (-not $found) { Stop-Plain "The downloaded Falcon package is incomplete, so nothing was installed. Run this command again." }
    $local = Split-Path (Split-Path (Split-Path $found.FullName -Parent) -Parent) -Parent
  }

  $stage = "preparing the new Falcon"
  New-Item -ItemType Directory -Force $InstallDir | Out-Null
  # Never replace or remove a folder that is not Falcon's (a mistyped -InstallDir, another program's app folder).
  $kind = Get-FalconFolderKind $app
  if ($kind -eq "foreign") { Stop-Plain "The folder $app holds something that is not Falcon, so nothing was changed. Run the installer with another -InstallDir." }
  foreach ($spare in $appNew, $appPrevious, $appFailed) {
    if ((Test-Path -LiteralPath $spare) -and -not (Remove-FalconFolder $spare)) {
      Stop-Plain "The folder $spare is in the way and could not be removed, so nothing was changed. Close any window showing it and run the command again."
    }
  }
  New-Item -ItemType Directory -Force $appNew | Out-Null
  Set-FalconMarker $appNew
  Say "Copying Falcon..."
  Copy-Falcon $local $appNew
  # Which release this is (version, source commit, checksum), for later checks.
  if ($release) { [IO.File]::WriteAllText((Join-Path $appNew "release-win32.json"), ($release | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding $false)) }
  if (-not (Test-Path (Join-Path $appNew "src\app\launch.js"))) { Stop-Plain "The Falcon package is incomplete, so nothing was installed. Run this command again." }

  # ---- 2. Node.js (official build, checksum verified, per-user), before the old Falcon is closed ----
  if (-not $node) {
    $stage = "installing Node.js"
    Say "Installing Node.js..."
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
    $nodeVersion = ((Invoke-RestMethod "https://nodejs.org/dist/index.json") | Where-Object { $_.lts } | Select-Object -First 1).version
    $name = "node-$nodeVersion-win-$arch"
    $nodeZip = Join-Path $env:TEMP "$name.zip"
    Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$nodeVersion/$name.zip" -OutFile $nodeZip
    $sums = (Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$nodeVersion/SHASUMS256.txt").Content
    $want = ((($sums -split "`n") | Where-Object { $_ -match "$name\.zip" }) -split '\s+')[0]
    if ($want -ne (Get-FileHash $nodeZip -Algorithm SHA256).Hash.ToLower()) { Stop-Plain "The Node.js download did not match its checksum, so nothing was installed. Run this command again." }
    $programs = Join-Path $env:LOCALAPPDATA "Programs"
    New-Item -ItemType Directory -Force $programs | Out-Null
    $dest = Join-Path $programs "nodejs"
    if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
    Expand-Archive $nodeZip -DestinationPath $programs -Force
    # Windows sometimes holds a fresh folder for a moment (antivirus scan); retry the rename briefly
    foreach ($try in 1..10) {
      try { Rename-Item (Join-Path $programs $name) "nodejs" -ErrorAction Stop; break }
      catch { if ($try -eq 10) { throw }; Start-Sleep -Seconds 2 }
    }
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ($userPath -notlike "*$dest*") { [Environment]::SetEnvironmentVariable("Path", ($userPath.TrimEnd(';') + ";$dest"), "User") }
    $node = Join-Path $dest "node.exe"
    # Remember that Falcon installed Node.js, so his uninstaller removes it again (and only then).
    Set-Content (Join-Path $InstallDir "node-installed-by-falcon.txt") $dest -Encoding ascii
  }

  # ---- 3. The swap: close the old Falcon gently, app -> app.previous, app.new -> app ----
  $stage = "replacing the old Falcon"
  $hadPrevious = $false
  $wasRunning = $false
  $startFalcon = { Start-Process $conhost -ArgumentList "--headless `"$node`" `"$launch`"" -WorkingDirectory $app }
  if ($kind -ne "missing") {
    if ($kind -eq "old") { Set-FalconMarker $app }   # an install from before the marker is Falcon's too
    $wasRunning = Stop-Falcon $app $windowFile
    if (-not (Rename-WithRetry $app "app.previous")) {
      if ($wasRunning -and -not $NoLaunch) { & $startFalcon }
      Stop-Plain "Windows kept Falcon's folder in use (often an open Explorer window or an antivirus scan), so the old Falcon was kept. Close any window showing $app and run the command again."
    }
    $hadPrevious = $true
  }
  if (-not (Rename-WithRetry $appNew "app")) {
    if ($hadPrevious -and (Rename-WithRetry $appPrevious "app")) {
      if ($wasRunning -and -not $NoLaunch) { & $startFalcon }
      Stop-Plain "Windows kept the new Falcon's folder in use (often an antivirus scan), so the old Falcon was kept. Run the command again in a minute."
    }
    Stop-Plain "Windows kept the new Falcon's folder in use (often an antivirus scan). Run the command again in a minute."
  }

  # ---- 4. Start him and check that he answers; put the previous Falcon back if he does not ----
  if (-not $NoLaunch) {
    $stage = "starting the new Falcon"
    Say "Opening Falcon..."
    $since = Get-Date
    & $startFalcon
    if (-not (Test-FalconAnswers $windowFile $since 90)) {
      if (-not $hadPrevious) { Stop-Plain "Falcon was installed but did not start on this PC." }
      Say "The new Falcon did not start, so the previous one is being put back..."
      Get-FalconProcesses $app | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
      Start-Sleep -Seconds 2
      if (-not (Rename-WithRetry $app "app.failed") -or -not (Rename-WithRetry $appPrevious "app")) {
        Stop-Plain "The new Falcon did not start, and Windows kept his folder in use, so the previous Falcon could not be put back yet. Restart the PC and run the command again."
      }
      Remove-FalconFolder $appFailed | Out-Null
      $since = Get-Date
      & $startFalcon
      if (Test-Path -LiteralPath $tray) { Start-Process $conhost -ArgumentList "--headless `"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$tray`" -Node `"$node`" -Launch `"$launch`"" -WorkingDirectory $app }
      $back = Test-FalconAnswers $windowFile $since 60
      Stop-Plain ("The new Falcon did not start on this PC, so the previous Falcon was put back" + $(if ($back) { " and works as before." } else { "." }))
    }
  }
  # He works: the previous copy is no longer needed (if Windows still holds it, the next install removes it).
  if ($hadPrevious) { Remove-FalconFolder $appPrevious | Out-Null }

  # ---- 5. Icons: Desktop and Start menu. conhost --headless keeps the black console window away ----
  $stage = "adding Falcon's icons"
  if (-not $NoShortcuts) {
    Say "Adding the Falcon icon..."
    $shell = New-Object -ComObject WScript.Shell
    $places = @([Environment]::GetFolderPath("Desktop"), (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"))
    foreach ($place in $places) {
      $link = $shell.CreateShortcut((Join-Path $place "Falcon.lnk"))
      $link.TargetPath = $conhost
      $link.Arguments = "--headless `"$node`" `"$launch`""
      $link.WorkingDirectory = $app
      $link.IconLocation = (Join-Path $app "falcon.ico")
      $link.Description = "Falcon, your private assistant"
      $link.Save()
    }
  }

  # ---- 6. Falcon in Settings > Apps, and his icon among the hidden icons ----
  $falconVersion = "0.2.0"
  try { $falconVersion = (Get-Content (Join-Path $app "package.json") -Raw | ConvertFrom-Json).version } catch { }
  $uninstaller = Join-Path $app "installer\uninstall.ps1"
  if (Test-Path $uninstaller) {
    $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Falcon"
    New-Item -Path $key -Force | Out-Null
    $sizeKb = [int]((Get-ChildItem $app -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1KB)
    $values = @{
      DisplayName = "Falcon"; DisplayVersion = $falconVersion; Publisher = "Falcon"
      DisplayIcon = (Join-Path $app "falcon.ico"); InstallLocation = $InstallDir
      InstallDate = (Get-Date -Format "yyyyMMdd"); URLInfoAbout = "https://farhodsaraev.github.io/falcon/"
      UninstallString = "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$uninstaller`""
      QuietUninstallString = "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$uninstaller`" -Quiet -KeepData -NoMessage"
    }
    foreach ($valueName in $values.Keys) { Set-ItemProperty -Path $key -Name $valueName -Value $values[$valueName] }
    foreach ($valueName in "NoModify", "NoRepair") { Set-ItemProperty -Path $key -Name $valueName -Value 1 -Type DWord }
    Set-ItemProperty -Path $key -Name EstimatedSize -Value $sizeKb -Type DWord
  }
  $trayArgs = "--headless `"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$tray`" -Node `"$node`" -Launch `"$launch`""
  if ((Test-Path $tray) -and -not $NoShortcuts) {
    # The icon among the hidden icons appears at every sign-in, like other apps that live there.
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath("Startup")) "Falcon.lnk"))
    $link.TargetPath = $conhost
    $link.Arguments = $trayArgs
    $link.WorkingDirectory = $app
    $link.IconLocation = (Join-Path $app "falcon.ico")
    $link.Description = "Falcon among the hidden icons"
    $link.Save()
  }
  if (-not $NoLaunch -and (Test-Path $tray)) { Start-Process $conhost -ArgumentList $trayArgs -WorkingDirectory $app }

  Say "Done."
  Say "To remove Falcon later: Settings > Apps > Falcon > Uninstall."
} catch {
  $failed = $true
  $plain = if ($_.FullyQualifiedErrorId -like "FalconPlain*") { $_.Exception.Message } else { "Falcon could not be installed: something went wrong while $stage." }
  $details = "Failed while $stage.`r`n" + ($_ | Out-String) + "`r`n" + $_.ScriptStackTrace
  Write-Host ""
  Write-Host "  $plain" -ForegroundColor Yellow
  Write-Host "  What happened is written in $log"
  Write-Host "  Please send that file to the person who set Falcon up."
} finally {
  # Temporary files go, whatever happened. A staged copy that never went into place goes too.
  foreach ($temp in $zip, $nodeZip) { if ($temp -and (Test-Path -LiteralPath $temp)) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue } }
  if ($unpacked -and (Test-Path -LiteralPath $unpacked)) { Remove-Item -LiteralPath $unpacked -Recurse -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $appNew) { Remove-FalconFolder $appNew 2 | Out-Null }
  Write-Host ""
  if ($transcribing) { try { Stop-Transcript | Out-Null } catch { } }
  # The technical details go only into the log, for the person who set Falcon up.
  if ($details) { try { [IO.File]::AppendAllText($log, "`r`nDetails:`r`n$details`r`n", (New-Object System.Text.UTF8Encoding $false)) } catch { } }
}
# Run as a file (powershell -File install.ps1), a failure ends with exit code 1. Pasted into a window
# ("irm | iex"), nothing is exited, so the owner's window stays open.
if ($failed -and $PSCommandPath) { exit 1 }
}
