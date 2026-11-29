#!/usr/bin/env pwsh
# start.ps1 — start the OfferSecure dev environment on Windows.
# Usage:  .\start.ps1
#
# Runs the FastAPI backend on http://localhost:8000 and the Vite frontend on
# http://localhost:5173.  The Vite dev server proxies all API calls to :8000
# so there are NO CORS issues and the HttpOnly refresh cookie works correctly.
#
# Press Ctrl+C to stop both processes.

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "  OfferSecure · Dev Server" -ForegroundColor Cyan
Write-Host "  API  → http://localhost:8000" -ForegroundColor Green
Write-Host "  Web  → http://localhost:5173" -ForegroundColor Green
Write-Host ""

$root = $PSScriptRoot

# Start backend
$api = Start-Process -FilePath "uvicorn" `
  -ArgumentList "app.main:app", "--app-dir", "backend", "--reload", "--host", "127.0.0.1", "--port", "8000" `
  -WorkingDirectory $root `
  -PassThru `
  -NoNewWindow

# Wait a moment so the backend can bind before Vite starts
Start-Sleep -Seconds 2

# Start frontend
$web = Start-Process -FilePath "npm" `
  -ArgumentList "--prefix", "frontend", "run", "dev" `
  -WorkingDirectory $root `
  -PassThru `
  -NoNewWindow

Write-Host "  Both servers are running. Press Ctrl+C to stop." -ForegroundColor Yellow
Write-Host ""

try {
  Wait-Process -Id $api.Id, $web.Id
} finally {
  Write-Host "`n  Shutting down..." -ForegroundColor Red
  if (!$api.HasExited)  { $api.Kill()  }
  if (!$web.HasExited)  { $web.Kill()  }
}
