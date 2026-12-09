@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-brightdata-token.ps1"
if errorlevel 1 echo Failed to save the token. Please check the message above.
pause
