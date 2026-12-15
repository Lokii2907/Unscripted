# MarundhuMitra launcher: backend (FastAPI :8000) + frontend (Vite :5173)
# Usage:  powershell -ExecutionPolicy Bypass -File .\start.ps1
# Uses `python -m ...` only (Windows Device Guard blocks pip.exe/uvicorn.exe wrappers).
param([switch]$Lan)   # -Lan : listen on the local network (other devices on your Wi-Fi)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = "C:\mm\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    Write-Host "Creating venv at C:\mm\.venv ..."
    New-Item -ItemType Directory -Force C:\mm | Out-Null
    python -m venv C:\mm\.venv
    & $py -m pip install fastapi "uvicorn[standard]" python-multipart python-dotenv google-genai elevenlabs adaption pillow httpx
}

# free the ports if a previous run is still alive
foreach ($port in 8000, 5173) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}

$logs = Join-Path $root "backend\.cache"
New-Item -ItemType Directory -Force $logs | Out-Null

Start-Process -FilePath $py -WorkingDirectory $root -WindowStyle Hidden `
    -ArgumentList "-m", "uvicorn", "backend.main:app", "--host", $(if ($Lan) { "0.0.0.0" } else { "127.0.0.1" }), "--port", "8000" `
    -RedirectStandardOutput (Join-Path $logs "backend.out.log") -RedirectStandardError (Join-Path $logs "backend.err.log")

$fe = Join-Path $root "frontend"
if (-not (Test-Path (Join-Path $fe "node_modules"))) { Push-Location $fe; npm.cmd install --no-audit --no-fund; Pop-Location }
if ($Lan) { $env:MM_LAN = "1" }
Start-Process -FilePath "node" -WorkingDirectory $fe -WindowStyle Hidden `
    -ArgumentList "node_modules\vite\bin\vite.js", "--host", $(if ($Lan) { "0.0.0.0" } else { "127.0.0.1" }), "--port", "5173", "--strictPort" `
    -RedirectStandardOutput (Join-Path $logs "frontend.out.log") -RedirectStandardError (Join-Path $logs "frontend.err.log")

Write-Host "Backend : http://127.0.0.1:8000  (docs: /docs, health: /health)"
Write-Host "Frontend: http://127.0.0.1:5173"

if ($Lan) {
    $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -match '^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1).IPAddress
    Write-Host "On your network: http://${ip}:5173"
}
