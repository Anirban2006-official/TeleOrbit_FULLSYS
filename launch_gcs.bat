@echo off
setlocal
cd /d "%~dp0"
title TEAM BIHONGO - DeTerrA 2027 Ground Control Station

echo ====================================================================
echo   TEAM BIHONGO - DETERRA 2027 GROUND CONTROL STATION (V13)
echo   BIHONGO V13 React UI + FastAPI backend
echo   Local address: http://127.0.0.1:8080
echo ====================================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python was not found. Install Python 3.10+ and enable PATH.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js/npm was not found. Install Node.js 18+ and reopen this window.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo [Setup] Creating Python virtual environment...
  python -m venv .venv
  if errorlevel 1 goto :failed
)

if not exist ".venv\bihongo-deps-installed" (
  echo [Setup] Installing Python backend packages...
  call .venv\Scripts\python.exe -m pip install --upgrade pip
  if errorlevel 1 goto :failed
  call .venv\Scripts\python.exe -m pip install -r backend\requirements.txt
  if errorlevel 1 goto :failed
  type nul > ".venv\bihongo-deps-installed"
)

REM Verify the upload/form dependency even when the environment was created earlier.
REM This also repairs existing installations that predate python-multipart in requirements.
.venv\Scripts\python.exe -c "import multipart" >nul 2>nul
if errorlevel 1 (
  echo [Setup] Installing missing multipart upload dependency...
  call .venv\Scripts\python.exe -m pip install -r backend\requirements.txt
  if errorlevel 1 goto :failed
)

REM Ensure the workbook exporter is installed when upgrading an older V11 folder.
.venv\Scripts\python.exe -c "import openpyxl" >nul 2>nul
if errorlevel 1 (
  echo [Setup] Installing missing Excel workbook dependency...
  call .venv\Scripts\python.exe -m pip install -r backend\requirements.txt
  if errorlevel 1 goto :failed
)

if not exist "frontend\node_modules" (
  echo [Setup] Installing frontend packages. This requires internet on first run...
  pushd frontend
  call npm install --no-audit --no-fund
  if errorlevel 1 (popd & goto :failed)
  popd
)

echo [Build] Building the React frontend...
pushd frontend
call npm run build
if errorlevel 1 (popd & goto :failed)
popd

echo.
echo [Run] Opening the Ground Control Station...
start "" http://127.0.0.1:8080
call .venv\Scripts\python.exe backend\main.py
pause
exit /b 0

:failed
echo.
echo [ERROR] Setup/build failed. Read the error above, check Python/Node installation, and try again.
pause
exit /b 1
