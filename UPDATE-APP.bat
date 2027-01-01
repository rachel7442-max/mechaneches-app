@echo off
setlocal
title Update the Mechaneches app
cd /d "%~dp0"

net session >nul 2>&1
if errorlevel 1 (
  echo Asking Windows for administrator permission...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo  This installs the new version of the app that is in this folder.
echo  The app will be unavailable for about a minute. Your data is kept
echo  (a backup is also made automatically when the app starts again).
echo.
pause

echo Stopping the app...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action stop

if exist ".git\" (
  where git >nul 2>nul
  if not errorlevel 1 (
    echo Getting the latest version from GitHub...
    rem INSTALL-AUTOSTART gives the folder to the Administrators group, so tell git it is ours.
    git -c safe.directory=* pull
    if errorlevel 1 (
      echo.
      echo  Could not get the new version from GitHub - nothing was changed.
      echo  Check the internet connection and try again.
      powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action start
      pause
      exit /b 1
    )
  )
)

if exist "node_modules\" if not exist "node_modules\.bin\vite.cmd" (
  echo The installed parts were copied from another computer - reinstalling them for Windows...
  rmdir /s /q "node_modules"
)
echo Installing...
call npm ci
if errorlevel 1 (
  echo Trying the install again in another way...
  call npm install
)
if errorlevel 1 (
  echo Install failed - see above. Check the internet connection and run UPDATE-APP again.
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action start
  pause
  exit /b 1
)
echo Building...
call npm run build
if errorlevel 1 (
  echo Build failed - see above.
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action start
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action status
if errorlevel 1 (
  echo.
  echo  Update done. Automatic start is not installed, so start the app with START-APP.bat
) else (
  echo Starting the app again...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action start
)
echo.
pause
