@echo off
title TEAM BIHONGO - DeTerrA 2027 Ground Control Station
cd /d "%~dp0"
echo ====================================================================
echo   TEAM BIHONGO (RUET CANSAT TEAM)
echo   DeTerrA 2027 Ground Control Station (CanSat World Contest - UNAM)
echo   Mode: STRICT RS-08 PASSIVE RX-ONLY (0 TX Bytes Guaranteed)
echo ====================================================================
echo.

if not exist "frontend\dist\index.html" (
    echo [Setup] Building frontend production bundle for first-time launch...
    pushd frontend
    call npm install
    call npm run build
    popd
    echo.
)

echo Starting Ground Station Server on http://127.0.0.1:8080 ...
start "" http://127.0.0.1:8080
python backend\main.py
pause
