@echo off
setlocal EnableExtensions
title Remove Spoolink
set "APP=%LOCALAPPDATA%\CentauriAnywhere"
echo.
echo   This removes the Spoolink bridge from this computer.
choice /c YN /n /m "  Also delete your saved printers, projects and history? [Y/N] "
set "KEEP=1"
if not errorlevel 2 set "KEEP=0"
curl.exe -s -m 3 -X POST http://localhost:8787/setup/quit >nul 2>&1
timeout /t 2 /nobreak >nul
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Spoolink.vbs" >nul 2>&1
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Spoolink setup.url" >nul 2>&1
del "%USERPROFILE%\Desktop\Spoolink setup.url" >nul 2>&1
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Centauri Anywhere.vbs" >nul 2>&1
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Centauri Anywhere setup.url" >nul 2>&1
del "%USERPROFILE%\Desktop\Centauri Anywhere setup.url" >nul 2>&1
cd /d "%TEMP%"
for %%D in (bridge node orca) do if exist "%APP%\%%D" rmdir /s /q "%APP%\%%D"
del "%APP%\start-bridge.vbs" "%APP%\bridge.log" >nul 2>&1
if "%KEEP%"=="0" if exist "%APP%\data" rmdir /s /q "%APP%\data"
echo.
if "%KEEP%"=="1" echo   Removed. Your saved data is still in %APP%\data
if "%KEEP%"=="0" echo   Removed.
echo   Tailscale itself is left alone. To stop sharing port 8787, run:
echo   tailscale funnel reset
echo.
pause
(goto) 2>nul & del "%APP%\Uninstall.cmd" >nul 2>&1 & rmdir "%APP%" >nul 2>&1
