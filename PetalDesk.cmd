@echo off
setlocal
where node.exe >nul 2>&1
if errorlevel 1 (
    echo PetalDesk requires Node.js 22 or later.
    pause
    exit /b 1
)
powershell.exe -NoProfile -STA -File "%~dp0Start-PetalDesk.ps1" %*
if errorlevel 1 pause
