@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Zainstaluj Node.js LTS: https://nodejs.org/ & pause & exit /b 1)
if not exist node_modules (
  echo Instalowanie zaleznosci...
  call npm install
  if errorlevel 1 (echo Instalacja nie powiodla sie.& pause & exit /b 1)
)
call npm run dist:win
if errorlevel 1 (echo Budowanie EXE nie powiodlo sie.& pause & exit /b 1)
echo Gotowe. Instalator i wersja portable sa w folderze release.
pause
