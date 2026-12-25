@echo off
title School System - keep this window open
cd /d "%~dp0"
set "NODE=runtime\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" -v >nul 2>&1 || (
  echo Node.js was not found. Extract the whole zip file first, or install Node.js 24 from nodejs.org.
  pause
  exit /b 1
)
set "SCHOOL_DATA=%~dp0data"
"%NODE%" --disable-warning=ExperimentalWarning "app\server\server.js"
echo.
echo The system has stopped.
pause
