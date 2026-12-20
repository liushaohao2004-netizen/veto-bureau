@echo off
setlocal
chcp 65001 >nul
node "%~dp0scripts\gen-codes.mjs" --interactive --cf
set "result=%errorlevel%"
pause
exit /b %result%
