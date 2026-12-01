@echo off
REM Lucerna ohne Installation starten (zum Ausprobieren nach "npm install")
cd /d "%~dp0"
if not exist node_modules (
  echo Bitte zuerst Windows-Programm-bauen.bat ausfuehren oder "npm install" aufrufen.
  pause
  exit /b 1
)
call npm start
