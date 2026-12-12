@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if exist ".\node.exe" (
  ".\node.exe" server\index.mjs --open
) else (
  node.exe server\index.mjs --open
)
if errorlevel 1 pause
