@echo off
chcp 65001 >nul
title OneVoice Studio Launcher

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

echo ========================================================
echo   Starting OneVoice Bible Cinema Studio...
echo ========================================================

echo [1/3] Starting Backend AI Server (Port 8000)...
start "OneVoice Backend (8000)" /D "%ROOT_DIR%\1-python" cmd /k ".\.venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000"

echo [2/3] Starting Frontend Studio (Port 5173)...
start "OneVoice Frontend (5173)" /D "%ROOT_DIR%\2-frontend" cmd /k "npm run dev"

echo [3/3] Waiting for AI Backend (PyTorch/CUDA) to finish loading (10-25s)...
powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/health' -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop; if ($r.StatusCode -eq 200) { Write-Host 'Backend is ONLINE!'; break } } catch {} Start-Sleep -Seconds 1 }"

echo Opening http://localhost:5173 ...
start "" "http://localhost:5173"

echo.
echo OneVoice Studio is ready!
timeout /t 2 /nobreak >nul
