# Captures the main screen to ~\.openclaw\media\screen\screen-<yyyyMMdd-HHmmss-fff>.jpg and prints one line of JSON.
# That folder is inside the engine's own media folder, the only place the engine sends files from (Telegram too).
# Pictures of the screen are private and short-lived: each run deletes the previous picture and any
# older than 10 minutes.
$ErrorActionPreference = "Stop"
try {
  $dir = Join-Path ([Environment]::GetFolderPath("UserProfile")) ".openclaw\media\screen"
  [void](New-Item -ItemType Directory -Force -Path $dir)
  $old = @(Get-ChildItem -LiteralPath $dir -Filter "screen-*.jpg" -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
  $cutoff = (Get-Date).AddMinutes(-10)
  for ($i = 0; $i -lt $old.Count; $i++) {
    if ($i -eq 0 -or $old[$i].LastWriteTime -lt $cutoff) { Remove-Item -LiteralPath $old[$i].FullName -Force -ErrorAction SilentlyContinue }
  }
  # The picture older versions kept beside this script.
  Remove-Item -LiteralPath (Join-Path $PSScriptRoot "screen.jpg") -Force -ErrorAction SilentlyContinue
  $now = Get-Date
  $out = Join-Path $dir ("screen-" + $now.ToString("yyyyMMdd-HHmmss-fff") + ".jpg")
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  Add-Type -Namespace FalconNs -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
  [FalconNs.Dpi]::SetProcessDPIAware() | Out-Null
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  # Scale down to at most 1600 px wide: enough to read, quicker to look at
  $scale = [Math]::Min(1.0, 1600 / $b.Width)
  $w = [int]($b.Width * $scale); $h = [int]($b.Height * $scale)
  $small = New-Object System.Drawing.Bitmap $bmp, $w, $h
  $small.Save($out, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $g.Dispose(); $bmp.Dispose(); $small.Dispose()
  $result = @{ ok = $true; path = $out; width = $w; height = $h; capturedAt = $now.ToString("yyyy-MM-ddTHH:mm:ss.fffzzz") }
  # Best effort: if the box with the cursor is a password box, say so (passwordFocused), so nothing is
  # typed into it. UI Automation (the Windows interface that reads controls) is loaded only for this.
  try {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($focused -and $focused.Current.IsPassword) { $result.passwordFocused = $true }
  } catch { }
  $result | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
