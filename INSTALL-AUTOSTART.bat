@echo off
setlocal
title Install Mechaneches app - automatic start
cd /d "%~dp0"

rem ---- Needs administrator rights: ask for them automatically ----
net session >nul 2>&1
if errorlevel 1 (
  echo Asking Windows for administrator permission...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo  This will make the Mechaneches app start automatically whenever this
echo  computer starts (also after Windows updates), restart it if it stops,
echo  and allow office computers on the school network to reach it (port 3000).
echo.
echo  IMPORTANT: close any START-APP window that is running the app first.
echo.
pause

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Please install the LTS version from https://nodejs.org first.
  pause
  exit /b 1
)

rem The installed parts must come from THIS computer: a node_modules folder copied from a Mac does not work on Windows.
if exist "node_modules\" if not exist "node_modules\.bin\vite.cmd" (
  echo The installed parts were copied from another computer - reinstalling them for Windows...
  rmdir /s /q "node_modules"
)
if not exist "node_modules\" (
  echo Installing the app. This needs internet once and takes a few minutes...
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

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action install
if errorlevel 1 (
  echo.
  echo Something went wrong - see the message above.
  pause
  exit /b 1
)

echo.
echo  Done. Next: on each office computer, run MAKE-OFFICE-SHORTCUT.bat
echo  to put a shortcut to the app on its desktop.
echo.
pause
