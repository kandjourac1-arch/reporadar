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
echo  REPORADAR - Starting Frontend (http://127.0.0.1:5173)
echo ==================================================

REM Prevent starting duplicate instances on port 5173
netstat -ano 2>nul | findstr /R /C:":5173 .*LISTENING" >nul
if not errorlevel 1 (
    echo [INFO] Port 5173 is already in use. Frontend may already be running.
    echo        http://127.0.0.1:5173
    echo        http://localhost:5173
    pause
    exit /b 0
)

REM Check Node.js and npm availability
where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js was not found in PATH.
    echo         Download the official LTS installer from https://nodejs.org/
    pause
    exit /b 1
)

:check_npm
where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm was not found in PATH.
    echo         Reinstall Node.js LTS from https://nodejs.org/
    pause
    exit /b 1
)

set "NEED_INSTALL=0"
if not exist "node_modules\vite\bin\vite.js" set "NEED_INSTALL=1"
if not exist "node_modules\react\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\tailwindcss\package.json" set "NEED_INSTALL=1"
if "%NEED_INSTALL%"=="1" (
    echo [INFO] Installing frontend dependencies with npm install...
    call npm.cmd install
    if errorlevel 1 (
        echo [ERROR] npm install failed. Check Internet connection and retry.
        pause
        exit /b 1
    )
)

echo [INFO] Frontend URL: http://127.0.0.1:5173
echo [INFO] Also reachable at: http://localhost:5173
echo [INFO] Ensure start-backend.bat is running so /api calls succeed.
echo [INFO] Press Ctrl+C to stop.
echo.
call npm.cmd run dev -- --host 127.0.0.1 --port 5173
if errorlevel 1 (
    echo.
    echo [ERROR] Frontend dev server exited with an error.
    pause
    exit /b 1
)
