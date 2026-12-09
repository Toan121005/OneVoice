@echo off
chcp 65001 >nul
title OneVoice Studio Launcher

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

echo ==================================================
echo   Starting OneVoice Bible Cinema Studio...
echo ==================================================

echo [1/3] Starting Backend API (Port 8000)...
start "OneVoice Backend (8000)" cmd /k "cd /d "%ROOT_DIR%\1-python" && .\.venv\Scripts\uvicorn.exe main:app --host 127.0.0.1 --port 8000"

echo [2/3] Starting Frontend Studio (Port 5173)...
start "OneVoice Frontend (5173)" cmd /k "cd /d "%ROOT_DIR%\2-frontend" && npm run dev"

echo [3/3] Waiting for servers to initialize...
timeout /t 4 /nobreak >nul

echo Opening http://localhost:5173 in your browser...
start "" "http://localhost:5173"

echo.
echo OneVoice Studio is running!
echo (Keep the Backend and Frontend windows open while working.)
timeout /t 3 /nobreak >nul
