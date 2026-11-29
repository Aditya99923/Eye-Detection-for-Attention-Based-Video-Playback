@echo off
title Attention Proctoring Launcher
set "ROOT=%~dp0"

echo Starting Python ML Engine (Port 8000)...
start "ML Engine - FastAPI" /D "%ROOT%backend-ml" cmd /c "call venv\Scripts\activate.bat && uvicorn main:app --reload --port 8000 & exit 0"

timeout /t 2 /nobreak >nul

echo Starting Node.js Relay Server (Port 5000)...
start "Backend - Node.js" /D "%ROOT%backend-node" cmd /c "node server.js & exit 0"

timeout /t 2 /nobreak >nul

echo Starting React Frontend (Port 5173)...
start "Frontend - Vite" /D "%ROOT%frontend" cmd /c "call npm run dev & exit 0"

echo Waiting for servers to initialize...
timeout /t 5 /nobreak >nul

start "" "http://localhost:5173/"
echo All services launched.