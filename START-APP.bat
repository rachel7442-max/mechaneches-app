@echo off
setlocal
title Mechaneches Meeting Scheduling System
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed on this computer.
  echo  Please install the LTS version from https://nodejs.org and then try again.
  echo.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo.
  echo  Node.js on this computer is too old. Please install the current LTS version from https://nodejs.org
  echo.
  pause
  exit /b 1
)

rem If the app is already running (for example started automatically), just open the browser.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 http://localhost:3000/api/auth/status | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  echo The app is already running. Opening it in the browser...
  start "" "http://localhost:3000"
  timeout /t 3 >nul
  exit /b 0
)

rem The installed parts must come from THIS computer: a node_modules folder copied from a Mac does not work on Windows.
if exist "node_modules\" if not exist "node_modules\.bin\vite.cmd" (
  echo The installed parts were copied from another computer - reinstalling them for Windows...
  rmdir /s /q "node_modules"
)
if not exist "node_modules\" (
  echo First run: installing the app. This needs internet once and takes a few minutes...
  call npm install
  if errorlevel 1 ( echo Install failed. & pause & exit /b 1 )
)
rem Parts added in a later version (e.g. the Supabase connector "pg"): install them if missing.
if not exist "node_modules\pg\" (
  echo Installing a new part the app needs. This needs internet...
  call npm install
  if errorlevel 1 ( echo Install failed. & pause & exit /b 1 )
)
node scripts\needs-build.js
if errorlevel 1 (
  echo Building the app...
  call npm run build
  if errorlevel 1 ( echo Build failed. & pause & exit /b 1 )
)

echo.
echo  Starting the app... KEEP THIS WINDOW OPEN while the app is in use.
echo  Closing this window stops the app.
echo.
start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://localhost:3000'"
node server\index.js
pause
