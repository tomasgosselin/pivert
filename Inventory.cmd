@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if exist ".\node.exe" (
  ".\node.exe" scripts\releve.mjs
) else (
  node.exe scripts\releve.mjs
)
pause
