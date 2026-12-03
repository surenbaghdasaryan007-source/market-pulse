@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed or is not in PATH.
  echo Install Node.js 20 or newer and try again.
  pause
  exit /b 1
)
echo Market Pulse: http://localhost:3000
echo Keep this window open while using the screener.
start "" "http://localhost:3000"
node server.js
echo.
echo The server has stopped.
pause
