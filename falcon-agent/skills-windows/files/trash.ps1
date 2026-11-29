# Deletes a file or folder by moving it to the Recycle Bin, so the owner can bring it back. Prints one
# line of JSON. The only way Falcon deletes anything:
#   powershell -NoProfile -ExecutionPolicy Bypass -File trash.ps1 -Path "C:\Users\me\Desktop\old notes.txt"
#   powershell -NoProfile -ExecutionPolicy Bypass -File trash.ps1 -Path "E:\photo.jpg" -Confirmed
#   powershell -NoProfile -ExecutionPolicy Bypass -File trash.ps1 -Path "<full path>" -Check   (deletes nothing)
# Programs and their parts (exe, dll, ps1, lnk and the rest below) are never deleted, nor anything in
# Windows, Program Files or Falcon's own folders. On a network or removable drive Windows has no Recycle
# Bin, so the file would be gone for good: it is deleted only after the owner agrees (-Confirmed).
# Adapted from Nod src/server/local-files.ts (Apache-2.0); changed: the list of Windows program types
# reused in PowerShell for a delete-to-Recycle-Bin script, with Falcon's protected folders and drive check.
param(
  [string]$Path = "",
  [switch]$Confirmed,      # the owner agreed to delete for good on a network or removable drive
  [switch]$Check           # say what would happen, delete nothing
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Say($object) { Write-Output ($object | ConvertTo-Json -Compress -Depth 4); exit 0 }
function Fail([string]$message, $extra = @{}) {
  $reply = @{ ok = $false; error = $message }
  foreach ($k in $extra.Keys) { $reply[$k] = $extra[$k] }
  Write-Output ($reply | ConvertTo-Json -Compress); exit 1
}

# Program types Windows can run or open as a program (the same list Nod keeps out of reach).
$programTypes = '(?i)\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|msc|msix|msixbundle|appx|appxbundle|appinstaller|application|lnk|pif|scr|cpl|hta|reg|dll|xll|inf|sct|url|appref-ms|jar|chm|scf|iso|img|vhd|vhdx|library-ms|searchconnector-ms|settingcontent-ms)$'

$Path = $Path.Trim().Trim('"')
if (-not $Path) { Fail "Say which file to delete, with its full path." }
if (-not [IO.Path]::IsPathRooted($Path)) { Fail "Give the full path of the file to delete." }
if (-not (Test-Path -LiteralPath $Path)) { Fail "There is no file or folder at $Path." }
$item = Get-Item -LiteralPath $Path -Force
$full = $item.FullName.TrimEnd('\')
$isFolder = $item.PSIsContainer

function Inside([string]$child, [string]$parent) {
  if (-not $parent) { return $false }
  $p = $parent.TrimEnd('\')
  return ($child -ieq $p -or $child.StartsWith($p + '\', [StringComparison]::OrdinalIgnoreCase))
}

# Folders that are never touched, nor anything inside them.
$home_ = [Environment]::GetFolderPath("UserProfile")
$kept = @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432, $env:ProgramData,
  (Join-Path $home_ ".falcon"), (Join-Path $home_ ".openclaw"), (Join-Path $env:LOCALAPPDATA "Falcon"),
  (Join-Path $env:LOCALAPPDATA "openclaw"), (Join-Path $env:LOCALAPPDATA "Programs"), (Join-Path $env:LOCALAPPDATA "Microsoft"),
  (Join-Path $env:APPDATA "Microsoft")) | Where-Object { $_ }
foreach ($k in $kept) {
  if (Inside $full $k) { Fail "That is inside $k, which I never delete from. Please do it yourself if you are sure." }
  if ($isFolder -and (Inside $k $full)) { Fail "That folder holds $k, which I never delete, so I did not delete it." }
}
# A link inside a folder may point into one of them: judge where it really leads too.
if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { Fail "That is a link to another place, so I did not delete it. Please do it yourself if you are sure." }

# Whole drives, the user's own folder and his main folders themselves (what is inside them is fine).
$whole = @($home_) + @("Desktop", "MyDocuments", "MyPictures", "MyMusic", "MyVideos", "Favorites" | ForEach-Object { [Environment]::GetFolderPath($_) }) +
  @((Join-Path $home_ "Downloads"), (Join-Path $home_ "OneDrive"), $env:OneDrive, $env:APPDATA, $env:LOCALAPPDATA)
if ($full -match '^[A-Za-z]:$' -or $full -match '^\\\\[^\\]+\\[^\\]+$' -or @($whole | Where-Object { $_ -and $full -ieq $_.TrimEnd('\') }).Count) {
  Fail "That is a whole drive or one of your main folders, so I did not delete it."
}

# Programs, or a folder holding programs.
if (-not $isFolder -and $item.Name -match $programTypes) {
  Fail "$($item.Name) is a program or part of one ($($item.Extension)), so I did not delete it. Please do it yourself if you are sure."
}
if ($isFolder) {
  $program = Get-ChildItem -LiteralPath $full -Recurse -Force -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $programTypes } | Select-Object -First 1
  if ($program) { Fail "That folder holds a program or part of one ($($program.Name)), so I did not delete it. Please do it yourself if you are sure." }
}

# Network and removable drives have no Recycle Bin: a deleted file there is gone for good.
$kind = "Fixed"
if ($full.StartsWith('\\')) { $kind = "Network" }
else {
  try { $kind = [string]([IO.DriveInfo]::new([IO.Path]::GetPathRoot($full)).DriveType) } catch { $kind = "Unknown" }
}
$forGood = $kind -in @("Network", "Removable", "Unknown", "NoRootDirectory", "CDRom")
if ($kind -eq "CDRom") { Fail "That is on a disc, which cannot be changed." }
if ($forGood -and -not $Confirmed) {
  $where = $(if ($kind -eq "Network") { "a network drive" } elseif ($kind -eq "Removable") { "a removable drive (such as a USB stick or memory card)" } else { "a drive I cannot identify" })
  Fail ("$($item.Name) is on $where, where there is no Recycle Bin: once deleted it cannot be brought back. " +
    "Please ask the owner to confirm, then run again with -Confirmed.") @{ needsConfirmation = $true; drive = $kind }
}

$result = @{ ok = $true; path = $full; kind = $(if ($isFolder) { "folder" } else { "file" }); recycleBin = (-not $forGood); drive = $kind }
if ($Check) { $result.check = $true; $result.deleted = $false; Say $result }

Add-Type -AssemblyName Microsoft.VisualBasic
$ui = [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs
$bin = [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
try {
  if ($isFolder) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($full, $ui, $bin) }
  else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($full, $ui, $bin) }
} catch {
  Fail "Windows did not delete it: $($_.Exception.Message) It may be open in another app."
}
if (Test-Path -LiteralPath $full) { Fail "Windows did not delete it. It may be open in another app." }
$result.deleted = $true
if (-not $forGood) { $result.note = "It is in the Recycle Bin and can be restored from there." }
else { $result.note = "Deleted for good: that drive has no Recycle Bin." }
Say $result
