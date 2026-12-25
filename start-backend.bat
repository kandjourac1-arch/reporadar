@echo off
setlocal EnableDelayedExpansion
title REPORADAR Backend (FastAPI)

cd /d "%~dp0backend"
if errorlevel 1 (
    echo [ERROR] Could not enter backend directory: %~dp0backend
    pause
    exit /b 1
)

echo ==================================================
echo  REPORADAR - Starting Backend (http://127.0.0.1:8000)
echo ==================================================

REM Prevent starting duplicate instances on port 8000
netstat -ano 2>nul | findstr /R /C:":8000 .*LISTENING" >nul
if not errorlevel 1 (
    echo [INFO] Port 8000 is already in use. Backend may already be running:
    echo        API:  http://127.0.0.1:8000
    echo        Docs: http://127.0.0.1:8000/docs
    pause
    exit /b 0
)

REM Reuse virtual environment if already present
if exist ".venv\Scripts\python.exe" (
    set "VENV_PY=.venv\Scripts\python.exe"
    goto :check_deps
)

REM Locate a real Python 3.11+ interpreter (ignoring the 0-byte Microsoft Store stub)
set "PYTHON_EXE="
where py >nul 2>&1
if not errorlevel 1 (
    py -3 -c "import sys; assert sys.version_info >= (3, 11)" >nul 2>&1
    if not errorlevel 1 set "PYTHON_EXE=py -3"
)

if not defined PYTHON_EXE (
    for %%P in (
        "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
        "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
        "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
        "C:\Python313\python.exe"
        "C:\Python312\python.exe"
        "C:\Python311\python.exe"
    ) do (
        if not defined PYTHON_EXE if exist %%P (
            %%P -c "import sys; assert sys.version_info >= (3, 11)" >nul 2>&1
            if not errorlevel 1 set "PYTHON_EXE=%%~P"
        )
    )
)

if not defined PYTHON_EXE (
    where python >nul 2>&1
    if not errorlevel 1 (
        python -c "import sys; assert sys.version_info >= (3, 11)" >nul 2>&1
        if not errorlevel 1 set "PYTHON_EXE=python"
    )
)

if not defined PYTHON_EXE (
    echo [ERROR] Python 3.11+ was not found.
    echo         Install from https://www.python.org/downloads/ and check "Add python.exe to PATH".
    pause
    exit /b 1
)

echo [INFO] Creating virtual environment using: %PYTHON_EXE%
if "%PYTHON_EXE%"=="py -3" (
    py -3 -m venv .venv
) else (
    "%PYTHON_EXE%" -m venv .venv
)
if errorlevel 1 (
    echo [ERROR] Failed to create Python virtual environment (.venv).
    pause
    exit /b 1
)
set "VENV_PY=.venv\Scripts\python.exe"

:check_deps
call ".venv\Scripts\activate.bat"
if errorlevel 1 (
    echo [ERROR] Failed to activate virtual environment.
    pause
    exit /b 1
)

"%VENV_PY%" -c "import fastapi, uvicorn, pydantic, pydantic_settings, httpx, dotenv" >nul 2>&1
if errorlevel 1 (
    echo [INFO] Installing backend dependencies from requirements.txt...
    "%VENV_PY%" -m pip install --upgrade pip
    "%VENV_PY%" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed. Check Internet connection and retry.
        pause
        exit /b 1
    )
)

if not exist ".env" if exist "..\.env.example" (
    echo [INFO] Creating backend\.env from .env.example...
    copy /Y "..\.env.example" ".env" >nul
)

echo [INFO] Backend URL:  http://127.0.0.1:8000
echo [INFO] Swagger Docs: http://127.0.0.1:8000/docs
echo [INFO] Press Ctrl+C to stop.
echo.
"%VENV_PY%" -m uvicorn app.main:app --host 127.0.0.1 --port 8000
if errorlevel 1 (
    echo.
    echo [ERROR] Backend exited with an error.
    pause
    exit /b 1
)
