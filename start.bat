@echo off
title AI Crypto Hub
color 0A

echo ============================================================
echo   AI CRYPTO HUB - Launcher
echo ============================================================
echo.

:: Kill anything already holding port 8080 or 5173 (prevents "port in use" errors)
echo Clearing old processes...
for /f "tokens=5" %%a in ('netstat -ano 2^>nul ^| findstr ":8080 " ^| findstr "LISTENING"') do (
    taskkill /PID %%a /F >nul 2>&1
)
for /f "tokens=5" %%a in ('netstat -ano 2^>nul ^| findstr ":5173 " ^| findstr "LISTENING"') do (
    taskkill /PID %%a /F >nul 2>&1
)
timeout /t 1 /nobreak >nul

:: Copy .env if missing
if not exist "backend\.env" (
    if exist ".env.example" (
        copy ".env.example" "backend\.env"
        echo [WARN] Copied .env.example to backend\.env - fill in your API keys!
    )
)

:: Start backend
echo [1/2] Starting Backend...
start "AI Crypto - Backend" cmd /k "cd /d "%~dp0backend" && python main.py"

:: Wait for backend to be ready
timeout /t 4 /nobreak >nul

:: Start frontend
echo [2/2] Starting Frontend...
start "AI Crypto - Frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev"

:: Wait then open browser
timeout /t 4 /nobreak >nul
start "" "http://localhost:5173"

echo.
echo ============================================================
echo   Dashboard : http://localhost:5173
echo   Exchange  : http://localhost:5173/trade
echo   API Docs  : http://localhost:8080/docs
echo.
echo   Keep both server windows open while using the app.
echo   Close them to stop the servers.
echo ============================================================
echo.
pause
