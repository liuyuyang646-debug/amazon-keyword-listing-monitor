@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-sellersprite-key.ps1"
if errorlevel 1 echo Failed to save the SellerSprite key. Please check the message above.
pause
