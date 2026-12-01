@echo off
setlocal
title Lucerna - Windows-Programm bauen
cd /d "%~dp0"

echo.
echo  ==============================================
echo   Lucerna - Windows-Programm bauen
echo  ==============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js ist nicht installiert.
  echo  Bitte die LTS-Version von https://nodejs.org installieren
  echo  und dieses Skript danach erneut starten.
  echo.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node --version') do echo  Node.js gefunden: %%v

echo %CD% | find /i "OneDrive" >nul
if not errorlevel 1 (
  echo.
  echo  HINWEIS: Der Ordner liegt im OneDrive. Das kann den Build stoeren.
  echo  Besser den Ordner z.B. nach C:\Lucerna-Build verschieben.
  echo.
)

echo.
echo  [1/3] LibRaw fuer die RAW-Entwicklung einrichten ...
if exist "vendor\libraw\win\dcraw_emu.exe" (
  echo  LibRaw ist bereits vorhanden.
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "tools\get-libraw.ps1"
  if not exist "vendor\libraw\win\dcraw_emu.exe" (
    echo.
    echo  LibRaw konnte nicht automatisch geladen werden.
    echo  Bitte von https://www.libraw.org/download das Paket
    echo  "LibRaw-...-Win64.zip" laden, entpacken und aus dem Ordner "bin"
    echo  die Datei dcraw_emu.exe sowie alle .dll-Dateien nach
    echo     %CD%\vendor\libraw\win
    echo  kopieren. Danach dieses Skript erneut starten.
    echo.
    echo  Lucerna wird trotzdem gebaut - RAW-Dateien zeigt es dann nur als Vorschau,
    echo  bis LibRaw in den Einstellungen ausgewaehlt wird.
    echo.
    pause
  )
)

echo.
echo  [2/3] Pakete installieren (npm install) ...
call npm install
if errorlevel 1 (
  echo.
  echo  npm install ist fehlgeschlagen. Internetverbindung pruefen und erneut versuchen.
  pause
  exit /b 1
)

echo.
echo  [3/3] Setup bauen ...
call npm run dist:win
if errorlevel 1 (
  echo.
  echo  Der Build ist fehlgeschlagen. Die Meldungen oben zeigen den Grund.
  pause
  exit /b 1
)

echo.
echo  Fertig! Das Setup liegt im Ordner "dist".
start "" "%CD%\dist"
pause
