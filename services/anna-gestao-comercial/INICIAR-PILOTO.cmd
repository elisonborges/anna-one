@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 goto python
py -3 -c "import sys; assert sys.version_info >= (3,11)" >nul 2>nul
if errorlevel 1 goto python
py -3 server.py
goto end
:python
python -c "import sys; assert sys.version_info >= (3,11)" >nul 2>nul
if errorlevel 1 goto missing
python server.py
goto end
:missing
echo Este piloto requer Python 3.11 ou superior ja instalado. Nenhum download automatico.
:end
pause
