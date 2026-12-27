@echo off
cd /d "%~dp0"
call setup.cmd
if errorlevel 1 goto failed
".venv\Scripts\python.exe" -m qa.check
if errorlevel 1 goto failed
start "" "artifacts\DeskFlow-QA.html"
pause
exit /b 0
:failed
echo Check the errors above.
pause
exit /b 1
