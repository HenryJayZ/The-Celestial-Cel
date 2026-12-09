@echo off
setlocal
title The Celestial Cel - Launcher
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is required to launch The Celestial Cel.
  echo Download LTS from https://nodejs.org/ and run this launcher again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies for first launch...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo Launching The Celestial Cel on http://localhost:3000 ...
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"
call npm run dev -- --port 3000 --host 127.0.0.1
endlocal
