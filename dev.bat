@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 20 or newer from https://nodejs.org and run this file again.
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies, this can take a minute...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo npm install failed. Check your internet connection and try again.
    exit /b 1
  )
)

if not exist ".env" (
  if exist ".env.example" (
    echo No .env file found. Copying .env.example to .env ...
    copy /Y ".env.example" ".env" >nul
    echo Edit .env and set MONGODB_URI before using a real database.
  )
)

echo Starting Pulseboard: API on http://localhost:4000 and web client on http://localhost:5173
echo Open http://localhost:5173 in your browser. Press Ctrl+C to stop both servers.
call npm run dev
endlocal
