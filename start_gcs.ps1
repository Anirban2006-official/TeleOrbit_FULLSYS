$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Write-Host "====================================================================" -ForegroundColor DarkYellow
Write-Host "  TEAM BIHONGO (RUET CANSAT TEAM) — DeTerrA 2027 Ground Station" -ForegroundColor White
Write-Host "  Strict RS-08 Passive RX-Only Mode | http://127.0.0.1:8080" -ForegroundColor Green
Write-Host "====================================================================" -ForegroundColor DarkYellow
Start-Process "http://127.0.0.1:8080"
python backend\main.py
