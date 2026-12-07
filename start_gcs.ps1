$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw 'Python 3.10+ is required and must be on PATH.' }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Node.js 18+ (npm) is required and must be on PATH.' }

if (-not (Test-Path '.venv\Scripts\python.exe')) {
    python -m venv .venv
}
if (-not (Test-Path '.venv\bihongo-deps-installed')) {
    & .venv\Scripts\python.exe -m pip install --upgrade pip
    & .venv\Scripts\python.exe -m pip install -r backend\requirements.txt
    New-Item -ItemType File '.venv\bihongo-deps-installed' | Out-Null
}
if (-not (Test-Path 'frontend\node_modules')) {
    Push-Location frontend
    npm install --no-audit --no-fund
    Pop-Location
}
Push-Location frontend
npm run build
Pop-Location
Start-Process 'http://127.0.0.1:8080'
& .venv\Scripts\python.exe backend\main.py
