@echo off
cd /d "%~dp0"
where py >nul 2>nul && (py server.py --phone) || (python server.py --phone)
pause
