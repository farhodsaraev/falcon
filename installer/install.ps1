# Adapted from Nod deployment/n8n/install.ps1 (Apache-2.0); changed: release lookup only (Falcon's falcon-vX.Y.Z tag, release-win32.json, one zip checked by size and SHA-256), main.zip fallback until the first release, -Channel dev, -Version, -Force.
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
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Falcon"),
  [string]$ZipUrl = "",          # where falcon.zip is hosted (skips the release lookup and its checks)
  [ValidateSet("stable", "dev")]
  [string]$Channel = "stable",   # dev: the newest files from main, untested
  [string]$Version = "",         # a pinned release, e.g. 0.4.1, instead of the newest
  [switch]$Force,                # allow installing an older release over a newer one
  [switch]$NoShortcuts,
  [switch]$NoLaunch
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$MainZipUrl = "https://github.com/farhodsaraev/falcon/archive/refs/heads/main.zip"
$Releases = "https://github.com/farhodsaraev/falcon/releases"
function Say([string]$text) { Write-Host "  $text" }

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
    throw "The latest Falcon release is invalid."
  }
  $targetUrl = [Uri]"$($locations[0])"
  if (-not $targetUrl.IsAbsoluteUri) { throw "The latest Falcon release is invalid." }
  $match = [regex]::Match($targetUrl.AbsolutePath, '^/farhodsaraev/falcon/releases/download/(falcon-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))/release-win32\.json$')
  if ($targetUrl.Scheme -ne 'https' -or $targetUrl.Host -ne 'github.com' -or $targetUrl.Port -ne 443 -or $targetUrl.UserInfo -or $targetUrl.Query -or $targetUrl.Fragment -or -not $match.Success -or $match.Groups[1].Value.Length -gt 70) {
    throw "The latest Falcon release is invalid."
  }
  return $match.Groups[1].Value
}

# Reads and checks every field of a release's release-win32.json. Throws on any problem.
function Get-ReleaseManifest([string]$tag) {
  $version = $tag.Substring(8)
  $response = Invoke-WebRequest -Uri "$Releases/download/$tag/release-win32.json" -UseBasicParsing
  if ($response.RawContentStream.Length -gt 2097152) { throw "The Falcon release file is too large." }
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
    throw "The Falcon release file is invalid, so nothing was installed."
  }
  return $manifest
}

Write-Host ""
Write-Host "  F A L C O N"
Write-Host ""

# ---- 1. Falcon's files ----
$app = Join-Path $InstallDir "app"
# Copies only what Falcon needs at run time from a package folder or a copy of the repository.
function Copy-Falcon([string]$from) {
  New-Item -ItemType Directory -Force (Join-Path $app "src") | Out-Null
  Copy-Item (Join-Path $from "src\app") (Join-Path $app "src\app") -Recurse -Force
  Copy-Item (Join-Path $from "ui") $app -Recurse -Force
  Copy-Item (Join-Path $from "falcon-agent") $app -Recurse -Force
  # His automatic tests: the workshop runs them before any change of his is switched in.
  $tests = Join-Path $from "test"
  if (Test-Path $tests) { Copy-Item $tests $app -Recurse -Force }
  $icon = @("falcon.ico", "installer\falcon.ico") | ForEach-Object { Join-Path $from $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($icon) { Copy-Item $icon (Join-Path $app "falcon.ico") -Force }
  # The licence of OpenClaw, the engine Falcon runs on, travels with every copy.
  $notice = Join-Path $from "NOTICE"
  if (Test-Path $notice) { Copy-Item $notice (Join-Path $app "NOTICE") -Force }
  # The uninstaller and the icon among the hidden icons
  New-Item -ItemType Directory -Force (Join-Path $app "installer") | Out-Null
  foreach ($file in "uninstall.ps1", "tray.ps1") {
    $source = Join-Path $from "installer\$file"
    if (Test-Path $source) { Copy-Item $source (Join-Path $app "installer\$file") -Force }
  }
  # The package's own description travels with it: it says which version this is and which engine
  # version it was tested with, which Falcon's Update button goes by.
  $described = Join-Path $from "package.json"
  if (Test-Path $described) { Copy-Item $described (Join-Path $app "package.json") -Force }
  else { '{ "name": "falcon", "version": "0.4.0", "private": true, "type": "module" }' | Set-Content (Join-Path $app "package.json") -Encoding ascii }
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

$local = Find-Package $PSScriptRoot
# Download and check before anything of an installed Falcon is touched, so a failed download keeps him.
$release = $null
$tag = $null
$unpacked = $null
if (-not $local) {
  # Where Falcon comes from: a pinned release (checked), the newest release (checked), or main.zip.
  if (-not $ZipUrl -and $Channel -ne "dev") {
    if ($Version) {
      if ($Version -cnotmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw "The version $Version is not a Falcon version (like 0.4.1)." }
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
      throw "Falcon $installedVersion is newer than the release $($release.version), so he was kept. Add -Force to install the older one."
    }
  }
  if ($release) { Say "Downloading Falcon $($release.version)..." } else { Say "Downloading Falcon..." }
  $zip = Join-Path $env:TEMP ("falcon-package-" + [guid]::NewGuid().ToString().Substring(0, 8) + ".zip")
  $unpacked = Join-Path $env:TEMP ("falcon-package-" + [guid]::NewGuid().ToString().Substring(0, 8))
  Invoke-WebRequest -UseBasicParsing $FalconZipUrl -OutFile $zip
  if ($release) {
    if ((Get-Item -LiteralPath $zip).Length -ne [long]$release.zip.size -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $release.zip.sha256) {
      Remove-Item $zip -Force
      throw "The Falcon download is incomplete or changed (it did not match its checksum), so nothing was installed. Run this command again."
    }
  }
  Expand-Archive $zip -DestinationPath $unpacked -Force
  Remove-Item $zip -Force
  $found = Get-ChildItem $unpacked -Recurse -Filter launch.js | Where-Object { $_.FullName -like "*\src\app\launch.js" } | Select-Object -First 1
  if (-not $found) { Remove-Item $unpacked -Recurse -Force; throw "The downloaded Falcon package is incomplete." }
  $local = Split-Path (Split-Path (Split-Path $found.FullName -Parent) -Parent) -Parent
}
# A running Falcon keeps his folder in use, even after his window is closed. Close him before
# replacing his files (only Falcon's own processes: those started from his folder or his window profile).
$running = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.CommandLine -and ($_.CommandLine -like "*$app*" -or $_.CommandLine -like "*\.falcon\window*") }
if ($running) {
  Say "Closing the running Falcon..."
  $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
if (Test-Path $app) { Remove-Item $app -Recurse -Force }
New-Item -ItemType Directory -Force $app | Out-Null
Say "Copying Falcon..."
Copy-Falcon $local
# Which release this is (version, source commit, checksum), for later checks.
if ($release) { [IO.File]::WriteAllText((Join-Path $app "release-win32.json"), ($release | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding $false)) }
if ($unpacked) { Remove-Item $unpacked -Recurse -Force }
if (-not (Test-Path (Join-Path $app "src\app\launch.js"))) { throw "The Falcon package is incomplete." }

# ---- 2. Node.js (official build, checksum verified, per-user) ----
function Find-Node {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine")
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $cmd) { return $null }
  $major = [int]((& $cmd.Source -v) -replace '^v(\d+)\..*', '$1')
  if ($major -ge 24) { return $cmd.Source }
  return $null
}
$node = Find-Node
if (-not $node) {
  Say "Installing Node.js..."
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
  $version = ((Invoke-RestMethod "https://nodejs.org/dist/index.json") | Where-Object { $_.lts } | Select-Object -First 1).version
  $name = "node-$version-win-$arch"
  $zip = Join-Path $env:TEMP "$name.zip"
  Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$version/$name.zip" -OutFile $zip
  $sums = (Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$version/SHASUMS256.txt").Content
  $want = ((($sums -split "`n") | Where-Object { $_ -match "$name\.zip" }) -split '\s+')[0]
  if ($want -ne (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()) { Remove-Item $zip -Force; throw "The Node.js download did not match its checksum." }
  $programs = Join-Path $env:LOCALAPPDATA "Programs"
  New-Item -ItemType Directory -Force $programs | Out-Null
  $dest = Join-Path $programs "nodejs"
  if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
  Expand-Archive $zip -DestinationPath $programs -Force
  # Windows sometimes holds a fresh folder for a moment (antivirus scan); retry the rename briefly
  foreach ($try in 1..10) {
    try { Rename-Item (Join-Path $programs $name) "nodejs" -ErrorAction Stop; break }
    catch { if ($try -eq 10) { throw }; Start-Sleep -Seconds 2 }
  }
  Remove-Item $zip -Force
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if ($userPath -notlike "*$dest*") { [Environment]::SetEnvironmentVariable("Path", ($userPath.TrimEnd(';') + ";$dest"), "User") }
  $node = Join-Path $dest "node.exe"
  # Remember that Falcon installed Node.js, so his uninstaller removes it again (and only then).
  Set-Content (Join-Path $InstallDir "node-installed-by-falcon.txt") $dest -Encoding ascii
}

# ---- 3. Icons: Desktop and Start menu. conhost --headless keeps the black console window away ----
$launch = Join-Path $app "src\app\launch.js"
if (-not $NoShortcuts) {
  Say "Adding the Falcon icon..."
  $shell = New-Object -ComObject WScript.Shell
  $places = @([Environment]::GetFolderPath("Desktop"), (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"))
  foreach ($place in $places) {
    $link = $shell.CreateShortcut((Join-Path $place "Falcon.lnk"))
    $link.TargetPath = Join-Path $env:SystemRoot "System32\conhost.exe"
    $link.Arguments = "--headless `"$node`" `"$launch`""
    $link.WorkingDirectory = $app
    $link.IconLocation = (Join-Path $app "falcon.ico")
    $link.Description = "Falcon, your private assistant"
    $link.Save()
  }
}

# ---- 4. Falcon in Settings > Apps, and his icon among the hidden icons ----
$version = "0.2.0"
try { $version = (Get-Content (Join-Path $app "package.json") -Raw | ConvertFrom-Json).version } catch { }
$powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$uninstaller = Join-Path $app "installer\uninstall.ps1"
if (Test-Path $uninstaller) {
  $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Falcon"
  New-Item -Path $key -Force | Out-Null
  $sizeKb = [int]((Get-ChildItem $app -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1KB)
  $values = @{
    DisplayName = "Falcon"; DisplayVersion = $version; Publisher = "Falcon"
    DisplayIcon = (Join-Path $app "falcon.ico"); InstallLocation = $InstallDir
    InstallDate = (Get-Date -Format "yyyyMMdd"); URLInfoAbout = "https://farhodsaraev.github.io/falcon/"
    UninstallString = "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$uninstaller`""
    QuietUninstallString = "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$uninstaller`" -Quiet -KeepData -NoMessage"
  }
  foreach ($name in $values.Keys) { Set-ItemProperty -Path $key -Name $name -Value $values[$name] }
  foreach ($name in "NoModify", "NoRepair") { Set-ItemProperty -Path $key -Name $name -Value 1 -Type DWord }
  Set-ItemProperty -Path $key -Name EstimatedSize -Value $sizeKb -Type DWord
}
$tray = Join-Path $app "installer\tray.ps1"
$trayArgs = "--headless `"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$tray`" -Node `"$node`" -Launch `"$launch`""
if ((Test-Path $tray) -and -not $NoShortcuts) {
  # The icon among the hidden icons appears at every sign-in, like other apps that live there.
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath("Startup")) "Falcon.lnk"))
  $link.TargetPath = Join-Path $env:SystemRoot "System32\conhost.exe"
  $link.Arguments = $trayArgs
  $link.WorkingDirectory = $app
  $link.IconLocation = (Join-Path $app "falcon.ico")
  $link.Description = "Falcon among the hidden icons"
  $link.Save()
}

# ---- 5. Open Falcon ----
Say "Done."
if (-not $NoLaunch) {
  Say "Opening Falcon..."
  Start-Process (Join-Path $env:SystemRoot "System32\conhost.exe") -ArgumentList "--headless `"$node`" `"$launch`"" -WorkingDirectory $app
  if (Test-Path $tray) { Start-Process (Join-Path $env:SystemRoot "System32\conhost.exe") -ArgumentList $trayArgs -WorkingDirectory $app }
}
Say "To remove Falcon later: Settings > Apps > Falcon > Uninstall."
Write-Host ""
