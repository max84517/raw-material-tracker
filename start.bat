@echo off
setlocal
title Raw Material Tracker
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 22.13 or newer from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo Installing packages, this only happens the first time...
  call npm install
  if errorlevel 1 (
    echo Package installation failed.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo Building the web page...
  call npm run build
  if errorlevel 1 (
    echo Build failed.
    pause
    exit /b 1
  )
)

set OPEN_BROWSER=1
set AUTO_EXIT=1
node --disable-warning=ExperimentalWarning server/index.js
pause
