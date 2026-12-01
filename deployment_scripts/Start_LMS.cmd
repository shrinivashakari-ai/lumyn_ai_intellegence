@echo off
setlocal EnableDelayedExpansion

REM ============================================================
REM  Lutron LMS Start Launcher
REM  Double-click this file to start the application
REM ============================================================

set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%"

REM Nginx service control requires Administrator. Elevate once, before PowerShell starts.
net session >nul 2>&1
if not "%ERRORLEVEL%"=="0" (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs -WorkingDirectory '%~dp0'"
    exit /b 0
)

REM Clean up any rogue 0-byte file in System32 that shadows PowerShell cmdlets
if exist "%SystemRoot%\System32\Get-CimInstance" del /f /q "%SystemRoot%\System32\Get-CimInstance" >nul 2>&1

if not exist "scripts\LMS_start.ps1" (
    echo.
    echo [ERROR] LMS_start.ps1 not found in: %SCRIPT_DIR%\scripts
    echo.
    pause
    exit /b 1
)

title Lutron LMS Startup
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Normal -File "%~dp0scripts\LMS_start.ps1"
set "PS_EXIT=%ERRORLEVEL%"
if not "%PS_EXIT%"=="0" (
    echo.
    echo [ERROR] Startup finished with error code %PS_EXIT%.
    pause
)
exit /b %PS_EXIT%
