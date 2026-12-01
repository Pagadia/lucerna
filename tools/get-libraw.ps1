# Lucerna – LibRaw (RAW-Entwickler) für Windows herunterladen
# Lädt das offizielle Windows-Paket von libraw.org und legt dcraw_emu.exe + DLLs
# nach vendor\libraw\win. Wird vom Build-Skript automatisch aufgerufen.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root   = Split-Path -Parent $PSScriptRoot
$target = Join-Path $root 'vendor\libraw\win'
New-Item -ItemType Directory -Force -Path $target | Out-Null
if (Test-Path (Join-Path $target 'dcraw_emu.exe')) { Write-Host '  LibRaw ist bereits vorhanden.'; exit 0 }

$versions = @('0.22.3', '0.22.2', '0.22.1', '0.22.0')
$tmp = Join-Path $env:TEMP ('lucerna-libraw-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$ok = $false
foreach ($v in $versions) {
  $url = "https://www.libraw.org/data/LibRaw-$v-Win64.zip"
  $zip = Join-Path $tmp "LibRaw-$v-Win64.zip"
  try {
    Write-Host "  Lade LibRaw $v ..."
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    $exe = Get-ChildItem -Path $tmp -Recurse -Filter 'dcraw_emu.exe' | Select-Object -First 1
    if (-not $exe) { throw 'dcraw_emu.exe nicht im Paket gefunden' }
    Copy-Item $exe.FullName $target -Force
    Get-ChildItem -Path $exe.DirectoryName -Filter '*.dll' | ForEach-Object { Copy-Item $_.FullName $target -Force }
    $pkg = Get-ChildItem -Path $tmp -Directory | Where-Object { $_.Name -like 'LibRaw*' } | Select-Object -First 1
    if ($pkg) {
      foreach ($lic in @('COPYRIGHT', 'LICENSE.LGPL', 'LICENSE.CDDL', 'README.md')) {
        $p = Join-Path $pkg.FullName $lic
        if (Test-Path $p) { Copy-Item $p $target -Force }
      }
    }
    Set-Content -Path (Join-Path $target 'VERSION.txt') -Value "LibRaw $v (libraw.org)"
    Write-Host "  LibRaw $v eingerichtet."
    $ok = $true
    break
  } catch {
    Write-Host "  LibRaw $v nicht verfuegbar: $($_.Exception.Message)"
  }
}
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
if (-not $ok) { exit 2 }
