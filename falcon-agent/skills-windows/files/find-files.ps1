# Finds files by words in the name through the Windows search index (fast).
# Prints one line of JSON, newest files first. Files Falcon keeps out of (secret names, hidden or system
# files, Falcon's and the engine's folders, browser profiles: see keepout.psm1) are left out without a word.
param(
  [string]$Query = "",
  [string]$Ext = "",
  [string]$Folders = "",       # semicolon-separated; default: Desktop, Documents, Downloads
  [string]$Known = "",         # instead of -Folders: pictures, desktop, documents, downloads, music or videos,
                               # wherever Windows really keeps them (often inside OneDrive). Leave -Query empty to list the folder.
  [int]$Max = 8
)
$ErrorActionPreference = "Stop"
try { Import-Module (Join-Path $PSScriptRoot "keepout.psm1") -DisableNameChecking -ErrorAction Stop } catch {
  @{ ok = $false; error = "Falcon's safety check for files is missing, so I did not search." } | ConvertTo-Json -Compress
  exit 1
}
if ($Known) {
  $special = @{ pictures = "MyPictures"; desktop = "Desktop"; documents = "MyDocuments"; music = "MyMusic"; videos = "MyVideos" }
  $Folders = (@($Known -split '[,; ]+' | Where-Object { $_ } | ForEach-Object {
    $k = $_.ToLower()
    if ($k -eq "downloads") { Join-Path $env:USERPROFILE "Downloads" } elseif ($special.ContainsKey($k)) { [Environment]::GetFolderPath($special[$k]) }
  }) | Where-Object { $_ }) -join ';'
  if (-not $Query -and $Max -eq 8) { $Max = 40 }
}
function Esc([string]$s) { $s.Replace("'", "''").Replace("%", "").Replace("[", "").Replace("]", "") }
try {
  if (-not $Folders) {
    $Folders = (@('Desktop', 'MyDocuments') | ForEach-Object { [Environment]::GetFolderPath($_) }) -join ';'
    $Folders += ';' + (Join-Path $env:USERPROFILE 'Downloads')
  }
  $where = @()
  foreach ($word in ($Query -split '\s+' | Where-Object { $_ })) { $where += "System.FileName LIKE '%$(Esc $word)%'" }
  if ($Ext) {
    $exts = $Ext -split '[,; ]+' | Where-Object { $_ } | ForEach-Object { "System.FileExtension = '.$(Esc $_.TrimStart('.'))'" }
    $where += "(" + ($exts -join " OR ") + ")"
  }
  $scopes = $Folders -split ';' | Where-Object { $_ } | ForEach-Object { "SCOPE='file:$(Esc ($_ -replace '\\','/'))'" }
  $where += "(" + ($scopes -join " OR ") + ")"
  # Ask for more than needed, as files Falcon keeps out of are dropped afterwards.
  $sql = "SELECT TOP $($Max * 3) System.ItemPathDisplay, System.DateModified, System.Size FROM SYSTEMINDEX WHERE " +
         ($where -join " AND ") + " ORDER BY System.DateModified DESC"
  $files = @()
  try {
    $c = New-Object -ComObject ADODB.Connection
    $c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
    $rs = $c.Execute($sql)
    while (-not $rs.EOF) {
      $files += @{
        path     = [string]$rs.Fields.Item(0).Value
        modified = ([datetime]$rs.Fields.Item(1).Value).ToLocalTime().ToString("yyyy-MM-dd HH:mm")
        sizeKb   = [int][Math]::Ceiling([double]$rs.Fields.Item(2).Value / 1kb)   # a small file is 1 KB, never 0 ("empty")
      }
      $rs.MoveNext()
    }
    $c.Close()
    $files = @($files | Where-Object { -not (Get-KeepOutReason -Path $_.path) } | Select-Object -First $Max)
  } catch { $files = @() }   # Windows Search is switched off on some PCs: the folder search below covers it
  $source = "index"
  if ($files.Count -eq 0) {
    # The index can lag behind new files or be switched off: look in the folders directly.
    $source = "folders"
    $words = @($Query -split '\s+' | Where-Object { $_ })
    $extList = @($Ext -split '[,; ]+' | Where-Object { $_ } | ForEach-Object { '.' + $_.TrimStart('.').ToLower() })
    $hits = foreach ($folder in ($Folders -split ';' | Where-Object { $_ -and (Test-Path $_) })) {
      # -Filter is applied by Windows itself, which is far quicker than checking every file here
      $filter = if ($words.Count -gt 0) { "*" + ($words[0] -replace '[\[\]\*\?]', '') + "*" } else { "*" }
      Get-ChildItem -LiteralPath $folder -Recurse -Depth 6 -File -Filter $filter -ErrorAction SilentlyContinue |
        Where-Object {
          $name = $_.Name
          $_.FullName -notmatch '\\(node_modules|\.git|AppData)\\' -and $name -notlike '~$*' -and
          ($extList.Count -eq 0 -or $extList -contains $_.Extension.ToLower()) -and
          -not ($words | Where-Object { $name -notlike "*$_*" }) -and
          -not (Get-KeepOutReason -Path $_.FullName)
        }
    }
    $files = @($hits | Sort-Object LastWriteTime -Descending | Select-Object -First $Max | ForEach-Object {
      @{ path = $_.FullName; modified = $_.LastWriteTime.ToString("yyyy-MM-dd HH:mm"); sizeKb = [int][Math]::Ceiling($_.Length / 1kb) }
    })
  }
  @{ ok = $true; source = $source; files = @($files) } | ConvertTo-Json -Compress -Depth 4
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
