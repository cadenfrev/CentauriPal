@echo off
setlocal EnableExtensions
title Spoolink setup
cd /d "%~dp0"

rem ------------------------------------------------------------------
rem  Spoolink home bridge installer for Windows 10 and 11.
rem  No admin rights, no PowerShell. Everything goes into
rem  %LOCALAPPDATA%\CentauriAnywhere and starts by itself when you sign in.
rem ------------------------------------------------------------------

set "NODE_VERSION=22.24.0"
set "ORCA_URL=https://github.com/SoftFever/OrcaSlicer/releases/download/v2.3.1/OrcaSlicer_Windows_V2.3.1_portable.zip"
set "PORT=8787"
set "APP=%LOCALAPPDATA%\CentauriAnywhere"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "MENU=%APPDATA%\Microsoft\Windows\Start Menu\Programs"

echo.
echo   ==============================================
echo     Spoolink - home computer setup
echo   ==============================================
echo.
echo   This sets up the small helper program that lets your phone
echo   reach your printers. It takes a few minutes.
echo.

where curl.exe >nul 2>&1 || goto :no_curl
where tar.exe >nul 2>&1 || goto :no_tar

rem --- Find the bridge files (zip layout or repo layout) -------------
set "SRC="
if exist "%~dp0bridge\src\server.js" set "SRC=%~dp0bridge"
if not defined SRC if exist "%~dp0..\src\server.js" set "SRC=%~dp0.."
if not defined SRC goto :no_src

rem --- Stop an older copy that is already running ---------------------
curl.exe -s -m 3 -X POST http://localhost:%PORT%/setup/quit >nul 2>&1
timeout /t 2 /nobreak >nul
:old_running
curl.exe -s -m 2 http://localhost:%PORT%/api/health >nul 2>&1 || goto :old_stopped
echo   An older bridge is still running in another window.
echo   Close that window (or press Ctrl+C in it), then come back here.
pause
goto :old_running
:old_stopped

echo   [1/6] Copying files...
if not exist "%APP%" mkdir "%APP%"
robocopy "%SRC%" "%APP%\bridge" /E /NFL /NDL /NJH /NJS /NP /XD node_modules data dev test windows .git >nul
if errorlevel 8 goto :copy_failed
copy /y "%~dp0start-bridge.vbs" "%APP%\start-bridge.vbs" >nul || goto :copy_failed
copy /y "%~dp0Uninstall.cmd" "%APP%\Uninstall.cmd" >nul

rem --- Keep printers, projects and settings from an older setup -------
if exist "%APP%\data\printers.json" goto :data_done
set "OLD="
if exist "%SRC%\data\printers.json" set "OLD=%SRC%\data"
if exist "%APP%\bridge\data\printers.json" set "OLD=%APP%\bridge\data"
if defined OLD goto :data_copy
echo.
echo   Did you run the bridge before from another folder? If so, paste
echo   that folder here to keep your printers and projects.
echo   Otherwise just press Enter.
set "ASK="
set /p "ASK=  Old bridge folder: "
if not defined ASK goto :data_done
set "ASK=%ASK:"=%"
if exist "%ASK%\data\printers.json" set "OLD=%ASK%\data"
if exist "%ASK%\printers.json" set "OLD=%ASK%"
if not defined OLD echo   No saved printers found there, starting fresh.
if not defined OLD goto :data_done
:data_copy
echo   Keeping your saved printers and projects from "%OLD%"
robocopy "%OLD%" "%APP%\data" /E /NFL /NDL /NJH /NJS /NP >nul
:data_done
if not exist "%APP%\data" mkdir "%APP%\data"

rem --- Node.js (private copy, does not touch any other install) -------
echo   [2/6] Getting Node.js %NODE_VERSION%...
set "ARCH=x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "ARCH=arm64"
if /i "%PROCESSOR_ARCHITEW6432%"=="ARM64" set "ARCH=arm64"
set "NODE_DIR=node-v%NODE_VERSION%-win-%ARCH%"
if exist "%APP%\node\node.exe" (
  "%APP%\node\node.exe" -v | findstr /c:"v%NODE_VERSION%" >nul && goto :node_done
)
if exist "%APP%\node" rmdir /s /q "%APP%\node"
curl.exe -L --fail --progress-bar -o "%TEMP%\ca-node.zip" "https://nodejs.org/dist/v%NODE_VERSION%/%NODE_DIR%.zip" || goto :download_failed
tar.exe -xf "%TEMP%\ca-node.zip" -C "%APP%" || goto :download_failed
move "%APP%\%NODE_DIR%" "%APP%\node" >nul || goto :download_failed
del "%TEMP%\ca-node.zip" >nul 2>&1
:node_done

echo   [3/6] Installing the bridge (about a minute)...
set "PATH=%APP%\node;%PATH%"
set "ONNXRUNTIME_NODE_INSTALL=skip"
pushd "%APP%\bridge"
call "%APP%\node\npm.cmd" install --omit=dev --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  popd
  goto :npm_failed
)
popd

rem --- OrcaSlicer for slicing in the app (optional) -------------------
echo   [4/6] Slicer
if exist "%APP%\orca\orca-slicer.exe" (
  echo         OrcaSlicer is already installed.
  goto :orca_done
)
echo         Downloading OrcaSlicer so the app can slice (124 MB)...
curl.exe -L --fail --progress-bar -o "%TEMP%\ca-orca.zip" "%ORCA_URL%" || goto :orca_failed
if not exist "%APP%\orca" mkdir "%APP%\orca"
tar.exe -xf "%TEMP%\ca-orca.zip" -C "%APP%\orca" || goto :orca_failed
del "%TEMP%\ca-orca.zip" >nul 2>&1
goto :orca_done
:orca_failed
echo         The slicer download did not finish. Everything else still works.
echo         Press "Install slicer" on the setup page to try again.
:orca_done

rem --- Start with Windows ---------------------------------------------
echo   [5/6] Making it start when you sign in...
rem Shortcuts from before the app was called Spoolink.
del "%STARTUP%\Centauri Anywhere.vbs" >nul 2>&1
del "%MENU%\Centauri Anywhere setup.url" >nul 2>&1
del "%USERPROFILE%\Desktop\Centauri Anywhere setup.url" >nul 2>&1
copy /y "%~dp0autostart.vbs" "%STARTUP%\Spoolink.vbs" >nul
> "%MENU%\Spoolink setup.url" (
  echo [InternetShortcut]
  echo URL=http://localhost:%PORT%/setup
)
if exist "%USERPROFILE%\Desktop" copy /y "%MENU%\Spoolink setup.url" "%USERPROFILE%\Desktop\" >nul

rem --- Tailscale Funnel so the phone works away from home ------------
echo   [6/6] Away-from-home access
set "TS="
if exist "%ProgramFiles%\Tailscale\tailscale.exe" set "TS=%ProgramFiles%\Tailscale\tailscale.exe"
if not defined TS for %%T in (tailscale.exe) do if not "%%~$PATH:T"=="" set "TS=%%~$PATH:T"
if defined TS goto :ts_found
echo         Tailscale is not installed on this computer. Without it the app
echo         still works on your home Wi-Fi. To use it anywhere, install
echo         Tailscale here. Nothing goes on your phone.
choice /c YN /n /m "        Open the Tailscale download page? [Y/N] "
if errorlevel 2 goto :ts_done
start "" "https://tailscale.com/download/windows"
echo         After Tailscale is installed and signed in, Away from home
echo         turns on by itself within 10 minutes (or press "Turn on").
goto :ts_done
:ts_found
echo         Tailscale is installed. Away from home turns on by itself.
echo         If the setup page shows "Allow in Tailscale", press it once.
:ts_done

rem --- Start it now ---------------------------------------------------
echo.
echo   Starting Spoolink...
wscript.exe //nologo "%APP%\start-bridge.vbs"
set /a TRIES=0
:wait
timeout /t 1 /nobreak >nul
curl.exe -s -m 2 http://localhost:%PORT%/api/health >nul 2>&1 && goto :started
set /a TRIES+=1
if %TRIES% lss 40 goto :wait
echo.
echo   The bridge did not start. The log is at:
echo   %APP%\bridge.log
start "" notepad.exe "%APP%\bridge.log"
goto :fail_end

:started
start "" "http://localhost:%PORT%/setup"
echo.
echo   ==============================================
echo     Done! A page opened in your browser.
echo     Scan its QR code with your phone's camera,
echo     or type the 6-digit code in the app.
echo   ==============================================
echo.
echo   If Windows asks whether Node.js may use the network, tick
echo   "Private networks" and choose Allow.
echo.
echo   You can open the setup page again from the desktop shortcut
echo   "Spoolink setup".
echo.
pause
exit /b 0

:no_curl
echo   This installer needs Windows 10 (version 1803) or newer.
goto :fail_end
:no_tar
echo   This installer needs Windows 10 (version 1803) or newer.
goto :fail_end
:no_src
echo   The bridge files are missing. Unzip the whole download first,
echo   then double-click this file inside the unzipped folder.
goto :fail_end
:copy_failed
echo   Could not copy files to %APP%.
goto :fail_end
:download_failed
echo   Could not download Node.js. Check the internet connection and try again.
goto :fail_end
:npm_failed
echo   Installing the bridge failed. Check the internet connection and try again.
goto :fail_end

:fail_end
echo.
pause
exit /b 1
