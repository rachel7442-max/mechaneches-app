@echo off
setlocal
title Make a desktop shortcut to the Mechaneches app

echo.
echo  This puts a "Mechaneches Meetings" shortcut on this computer's desktop.
echo.
echo  Type the name of the SERVER computer (the one running the app),
echo  or just press Enter if THIS computer is the server.
echo  (You can also type its number address, for example 192.168.1.20)
echo.
set "SERVER="
set /p "SERVER=Server name: "
if "%SERVER%"=="" set "SERVER=%COMPUTERNAME%"
set "SERVER=%SERVER:http://=%"
set "SERVER=%SERVER::3000=%"
set "SERVER=%SERVER:/=%"
set "SERVER=%SERVER: =%"

set "URL=http://%SERVER%:3000/"

for /f "usebackq delims=" %%d in (`powershell -NoProfile -Command "[Environment]::GetFolderPath('Desktop')"`) do set "DESKTOP=%%d"
if not defined DESKTOP set "DESKTOP=%USERPROFILE%\Desktop"

(
  echo [InternetShortcut]
  echo URL=%URL%
) > "%DESKTOP%\Mechaneches Meetings.url"

echo.
echo  Shortcut created on the desktop: "Mechaneches Meetings" - %URL%
echo.
echo  Checking that the app can be reached...
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 '%URL%api/auth/status' | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo.
  echo  WARNING: the app could not be reached at %URL%
  echo  - Check that the server computer is on and the app is installed there.
  echo  - Check the server name. If the name does not work, run this again and
  echo    type the server's number address instead ^(shown when the app was installed^).
) else (
  echo  OK - the app answered. Double-click the shortcut to open it.
)
echo.
pause
