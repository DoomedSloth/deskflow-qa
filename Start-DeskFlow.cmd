@echo off
cd /d "%~dp0"
call setup.cmd
if errorlevel 1 goto failed
".venv\Scripts\python.exe" start.py --open
if errorlevel 1 goto failed
exit /b 0
:failed
echo Check the errors above.
pause
exit /b 1
