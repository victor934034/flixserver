@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0local-downloads\start.ps1" %*
if errorlevel 1 (
  if /i not "%~1"=="-NoBrowser" pause
  exit /b 1
)
exit /b 0
