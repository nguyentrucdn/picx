# Decode an image (e.g. HEIC) with Windows Imaging Component and write a JPEG.
# Exit 2 when Windows has no decoder for the file (HEIF/HEVC extensions missing).
param([Parameter(Mandatory = $true)][string]$Src, [Parameter(Mandatory = $true)][string]$Dest)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$in = [System.IO.File]::OpenRead($Src)
try {
  $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create(
    $in,
    [System.Windows.Media.Imaging.BitmapCreateOptions]::None,
    [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
  $encoder = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder
  $encoder.QualityLevel = 92
  $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($decoder.Frames[0]))
  $out = [System.IO.File]::Create($Dest)
  try { $encoder.Save($out) } finally { $out.Close() }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 2
} finally {
  $in.Close()
}
