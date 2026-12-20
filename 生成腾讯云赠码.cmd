@echo off
setlocal
chcp 65001 >nul
node "%~dp0server-tcb\scripts\issue-mobile.mjs" --interactive
set "result=%errorlevel%"
pause
exit /b %result%
