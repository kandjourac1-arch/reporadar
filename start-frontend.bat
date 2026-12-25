@echo off
setlocal
title REPORADAR Frontend (Vite)

cd /d "%~dp0frontend"
if errorlevel 1 (
    echo [ERROR] Could not enter frontend directory: %~dp0frontend
    pause
    exit /b 1
)

echo ==================================================
echo  REPORADAR - Starting Frontend (http://localhost:5173)
echo ==================================================

REM Prevent starting duplicate instances on port 5173
netstat -ano 2>nul | findstr /R /C:":5173 .*LISTENING" >nul
if not errorlevel 1 (
    echo [INFO] Port 5173 is already in use. Frontend may already be running:
    echo        http://localhost:5173
    pause
    exit /b 0
)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js was not found in PATH.
    echo         Download the official LTS installer from https://nodejs.org/
    pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm was not found in PATH.
    echo         Reinstall Node.js LTS from https://nodejs.org/
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [INFO] Installing frontend dependencies (npm install)...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed. Check Internet connection and retry.
        pause
        exit /b 1
    )
)

echo [INFO] Frontend URL: http://localhost:5173
echo [INFO] Ensure start-backend.bat is running so /api calls succeed.
echo [INFO] Press Ctrl+C to stop.
echo.
call npm run dev -- --host localhost --port 5173
if errorlevel 1 (
    echo.
    echo [ERROR] Frontend dev server exited with an error.
    pause
    exit /b 1
)
