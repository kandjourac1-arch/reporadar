@echo off
setlocal EnableExtensions
title REPORADAR Launcher

cd /d "%~dp0"
if errorlevel 1 (
    echo [ERROR] Impossible d'ouvrir le dossier REPORADAR.
    pause
    exit /b 1
)

echo ==================================================
echo  REPORADAR - Lancement de l'application
echo ==================================================
echo.
echo Ce premier lancement peut installer les dependances.
echo Ne fermez pas les deux fenetres REPORADAR ouvertes.
echo.

REM Start the backend only when port 8000 is not already in use.
netstat -ano 2>nul | findstr /R /C:":8000 .*LISTENING" >nul
if errorlevel 1 (
    echo [INFO] Demarrage du backend...
    start "REPORADAR Backend" "%ComSpec%" /k call "%~dp0start-backend.bat"
) else (
    echo [INFO] Backend deja actif sur le port 8000.
)

REM Start the frontend only when port 5173 is not already in use.
netstat -ano 2>nul | findstr /R /C:":5173 .*LISTENING" >nul
if errorlevel 1 (
    echo [INFO] Demarrage de l'interface web...
    start "REPORADAR Frontend" "%ComSpec%" /k call "%~dp0start-frontend.bat"
) else (
    echo [INFO] Interface deja active sur le port 5173.
)

echo [INFO] Ouverture du navigateur quand l'interface sera prete...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$deadline=(Get-Date).AddSeconds(60); do { try { $r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5173' -TimeoutSec 2; if ($r.StatusCode -ge 200) { Start-Process 'http://127.0.0.1:5173'; exit 0 } } catch {}; Start-Sleep -Seconds 2 } while ((Get-Date) -lt $deadline); Write-Host '[WARN] Le navigateur n''a pas ete ouvert automatiquement. Ouvrez http://127.0.0.1:5173' -ForegroundColor Yellow; exit 1"

echo.
echo REPORADAR est disponible sur http://127.0.0.1:5173
echo Vous pouvez fermer cette fenetre; laissez les deux fenetres REPORADAR ouvertes.
pause
