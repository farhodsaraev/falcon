# Adapted from Nod src/server/local-files.ts, src/server/keep-out.ts and src/providers/agent-browser/downloads.ts (Apache-2.0); changed: privateName() and secretNames rewritten in PowerShell as Get-KeepOutReason, the twin of keepout.mjs, with Falcon's own folders, the engine's folder, browser profiles and the Windows hidden and system marks added and AppData no longer refused as a whole; downloadName() turned into Get-SafeName, which cleans a name instead of refusing it; the %PDF- check widened into Get-TrueTypeReason.
#
# Falcon's keep-out rule for files, for the files skill's PowerShell scripts. Same rules as keepout.mjs:
#   Get-KeepOutReason -Path <path> [-Extra <folders>]   -> "" when Falcon may use it, else a plain sentence
#   Get-SafeName -Name <name>                          -> a plain file name, safe to save under
#   Get-TrueTypeReason -Path <file>                    -> "" when the first bytes match the name, else a sentence
# Loaded with: Import-Module (Join-Path $PSScriptRoot "keepout.psm1") -DisableNameChecking

$script:SecretNames = @(
  '(?i)\.(pem|p12|pfx|ppk|kdbx|kdb|keychain|keychain-db|ovpn|gpg|asc|tfstate|1pux|1pif|env)$',
  '(?i)^\.env(\..*)?$',
  '(?i)^id_(rsa|dsa|ecdsa|ed25519)',
  '(?i)^wallet\.dat$',
  '(?i)^ntuser\.dat',
  '(?i)credentials.*\.csv$',
  '(?i)^service-account.*\.json$',
  '(?i)^bitwarden_export',
  '(?i)^(\.npmrc|\.netrc|_netrc|\.pgpass|\.git-credentials)$'
)
$script:SystemNames = @('desktop.ini', 'thumbs.db', '$recycle.bin', 'system volume information', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys')
$script:Why = @{
  falcon  = "That is inside Falcon's own folder, which he keeps out of."
  engine  = "That is inside the engine's folder, which holds Falcon's settings and keys, so he keeps out of it."
  browser = "That is inside a web browser's private data (saved passwords and sign-ins), so Falcon keeps out of it."
  secret  = "That file holds passwords or keys, so I left it alone."
  hidden  = "That is a hidden or system file, so I left it alone."
  owner   = "The owner keeps Falcon out of that folder."
}
$script:RealCache = @{}

function Resolve-KeepOutPath([string]$Path, [int]$Depth = 0) {
  # The real place a path points to, through junctions and links. A missing tail is kept as written.
  $full = [IO.Path]::GetFullPath($Path)
  if ($Depth -gt 16) { return $full }
  $root = [IO.Path]::GetPathRoot($full)
  $parts = $full.Substring($root.Length).Split([char[]]@('\', '/'), [StringSplitOptions]::RemoveEmptyEntries)
  $current = $root
  foreach ($part in $parts) {
    $next = Join-Path $current $part
    $key = $next.ToLowerInvariant()
    if ($script:RealCache.ContainsKey($key)) { $current = $script:RealCache[$key]; continue }
    $resolved = $next
    try {
      if ([IO.File]::GetAttributes($next) -band [IO.FileAttributes]::ReparsePoint) {
        $target = @((Get-Item -LiteralPath $next -Force -ErrorAction Stop).Target) | Where-Object { $_ } | Select-Object -First 1
        if ($target) {
          $target = ([string]$target) -replace '^\\\\\?\\|^\\\?\?\\', ''
          if (-not [IO.Path]::IsPathRooted($target)) { $target = Join-Path $current $target }
          $resolved = Resolve-KeepOutPath $target ($Depth + 1)
        }
      }
    } catch { }
    $script:RealCache[$key] = $resolved
    $current = $resolved
  }
  return $current
}

function Test-Inside([string]$Root, [string]$Target) {
  $r = $Root.TrimEnd('\', '/').ToLowerInvariant()
  $t = $Target.TrimEnd('\', '/').ToLowerInvariant()
  return ($t -eq $r -or $t.StartsWith($r + '\'))
}

function Get-NameReason([string]$Name) {
  if (-not $Name) { return "" }
  foreach ($pattern in $script:SecretNames) { if ($Name -match $pattern) { return $script:Why.secret } }
  if ($Name.StartsWith('.') -or $script:SystemNames -contains $Name.ToLowerInvariant()) { return $script:Why.hidden }
  return ""
}

function Get-KeepOutRoots([string]$HomeDir) {
  $local = Join-Path $HomeDir "AppData\Local"
  $roaming = Join-Path $HomeDir "AppData\Roaming"
  $list = @(
    @{ dir = (Join-Path $HomeDir ".falcon\engine"); why = $script:Why.engine },
    @{ dir = (Join-Path $HomeDir ".openclaw"); why = $script:Why.engine },
    @{ dir = (Join-Path $HomeDir ".falcon"); why = $script:Why.falcon }
  )
  foreach ($b in @("Google\Chrome\User Data", "Google\Chrome Beta\User Data", "Chromium\User Data", "Microsoft\Edge\User Data", "BraveSoftware\Brave-Browser\User Data")) {
    $list += @{ dir = (Join-Path $local $b); why = $script:Why.browser }
  }
  foreach ($b in @("Mozilla\Firefox\Profiles", "Opera Software")) { $list += @{ dir = (Join-Path $roaming $b); why = $script:Why.browser } }
  return $list
}

function Get-FolderReason([string]$Target, [string]$HomeDir, [string[]]$Extra) {
  foreach ($r in (Get-KeepOutRoots $HomeDir)) { if (Test-Inside $r.dir $Target) { return $r.why } }
  foreach ($dir in $Extra) { if ($dir -and (Test-Inside $dir $Target)) { return $script:Why.owner } }
  return ""
}

function Get-PartReason([string]$Target) {
  $root = [IO.Path]::GetPathRoot($Target)
  foreach ($part in $Target.Substring($root.Length).Split([char[]]@('\', '/'), [StringSplitOptions]::RemoveEmptyEntries)) {
    $why = Get-NameReason $part
    if ($why) { return $why }
  }
  return ""
}

function Get-KeepOutReason {
  # "" when Falcon may read, find or send this file or folder; otherwise the reason, in plain words.
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Path, [string[]]$Extra = @(), [string]$HomeDir = $env:USERPROFILE)
  if (-not $Path) { return "Say which file, with its full path." }
  try { $written = [IO.Path]::GetFullPath($Path) } catch { return "That is not a path to a file." }
  $real = Resolve-KeepOutPath $written
  $homes = @([IO.Path]::GetFullPath($HomeDir), (Resolve-KeepOutPath $HomeDir)) | Select-Object -Unique
  $extras = @($Extra | Where-Object { $_ } | ForEach-Object { [IO.Path]::GetFullPath($_); Resolve-KeepOutPath $_ } | Select-Object -Unique)
  # The folders first, for every spelling of the path and of the home folder (a short name such as RUNNER~1
  # and its long form), so the reason names the folder, not only a hidden name in it.
  $targets = @($written, $real) | Select-Object -Unique
  foreach ($target in $targets) {
    foreach ($h in $homes) {
      $why = Get-FolderReason $target $h $extras
      if ($why) { return $why }
    }
  }
  foreach ($target in $targets) {
    $why = Get-PartReason $target
    if ($why) { return $why }
  }
  # Best effort: the Windows hidden or system mark on the file or folder itself.
  try {
    $attributes = [IO.File]::GetAttributes($real)
    if ($attributes -band ([IO.FileAttributes]::Hidden -bor [IO.FileAttributes]::System)) { return $script:Why.hidden }
  } catch { }
  return ""
}

function Get-SafeName {
  # A plain file name: no folders, no control or direction characters, nothing Windows refuses, at most
  # 200 bytes with the extension kept. Never empty.
  param([AllowEmptyString()][string]$Name)
  $clean = ([string]$Name).Normalize([Text.NormalizationForm]::FormC)
  $clean = $clean -replace '[\u0000-\u001f\u007f-\u009f]', ' '
  $clean = $clean -replace '[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]', ''
  $clean = $clean -replace '[/\\:*?"<>|]', ' '
  $clean = (($clean -replace '\s+', ' ') -replace ' \.', '.').Trim()
  $clean = $clean -replace '^[.\s]+', '' -replace '[.\s]+$', ''
  if (-not $clean) { $clean = "file" }
  if ($clean -match '(?i)^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$') { $clean = "_" + $clean }
  $utf8 = [Text.Encoding]::UTF8
  if ($utf8.GetByteCount($clean) -gt 200) {
    $dot = $clean.LastIndexOf('.')
    $ext = $(if ($dot -gt 0 -and $clean.Length - $dot -le 16) { $clean.Substring($dot) } else { "" })
    $stem = ""
    $chars = $clean.Substring(0, $clean.Length - $ext.Length)
    $i = 0
    while ($i -lt $chars.Length) {
      $step = $(if ([char]::IsHighSurrogate($chars[$i]) -and $i + 1 -lt $chars.Length) { 2 } else { 1 })
      $piece = $chars.Substring($i, $step)
      if ($utf8.GetByteCount($stem + $piece + $ext) -gt 200) { break }
      $stem += $piece
      $i += $step
    }
    $clean = $stem.TrimEnd() + $ext
  }
  return $clean
}

function Get-TrueTypeReason {
  # "" when the file's first bytes match its name; a .pdf starts with %PDF-, an Office file is a zip, and a
  # Windows program (MZ with a PE header) never wears a document's name.
  param([Parameter(Mandatory = $true)][string]$Path)
  $notWhat = "This file is not what its name says, so I left it alone."
  try {
    $stream = [IO.File]::OpenRead($Path)
    try { $head = New-Object byte[] 1024; $read = $stream.Read($head, 0, 1024) } finally { $stream.Close() }
  } catch { return "" }
  $kind = [IO.Path]::GetExtension($Path).TrimStart('.').ToLowerInvariant()
  $program = $false
  if ($read -ge 0x40 -and $head[0] -eq 0x4D -and $head[1] -eq 0x5A) {
    $pe = [BitConverter]::ToInt32($head, 0x3C)
    $program = ($pe -ge 0 -and $pe + 4 -le $read -and $head[$pe] -eq 0x50 -and $head[$pe + 1] -eq 0x45 -and $head[$pe + 2] -eq 0 -and $head[$pe + 3] -eq 0)
  }
  $programKinds = @('exe', 'dll', 'com', 'scr', 'sys', 'cpl', 'ocx', 'drv', 'efi', 'mui', 'node', 'pyd', 'ax')
  if ($program -and $programKinds -notcontains $kind) { return $notWhat }
  if ($kind -eq 'pdf' -and -not ($read -ge 5 -and [Text.Encoding]::ASCII.GetString($head, 0, 5) -eq '%PDF-')) { return $notWhat }
  $zipKinds = @('docx', 'docm', 'dotx', 'xlsx', 'xlsm', 'xltx', 'pptx', 'pptm', 'potx', 'odt', 'ods', 'odp', 'epub')
  if ($zipKinds -contains $kind -and -not ($read -ge 4 -and $head[0] -eq 0x50 -and $head[1] -eq 0x4B -and $head[2] -eq 3 -and $head[3] -eq 4)) { return $notWhat }
  return ""
}

Export-ModuleMember -Function Get-KeepOutReason, Get-SafeName, Get-TrueTypeReason, Resolve-KeepOutPath
