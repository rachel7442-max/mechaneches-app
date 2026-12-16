@echo off
setlocal
title Remove Mechaneches app automatic start
cd /d "%~dp0"

net session >nul 2>&1
if errorlevel 1 (
  echo Asking Windows for administrator permission...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo  This stops the Mechaneches app, removes its automatic start and closes
echo  firewall port 3000. Your data is NOT deleted.
echo.
pause

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\autostart.ps1" -Action uninstall
echo.
pause
