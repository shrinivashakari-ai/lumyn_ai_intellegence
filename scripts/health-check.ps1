[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backend = Join-Path $root 'backend'
$python = Join-Path $backend '.venv\Scripts\python.exe'
$failed = $false

try {
    if (-not (Test-Path $python)) { throw 'Backend virtual environment not found; run scripts/install.ps1.' }
    if (-not (Test-Path (Join-Path $backend 'environment.env'))) {
        throw 'backend/environment.env not found; run scripts/configure.ps1.'
    }

    Push-Location $backend
    try {
        $databaseCheck = @'
import sys
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy import text
try:
    from app.database.session import engine
    with engine.connect() as connection:
        connection.exec_driver_sql("SELECT 1")
    from app.intelligence.database import get_intelligence_db
    database = get_intelligence_db()
    read_only_session = next(database)
    try:
        read_only_session.execute(text("SELECT 1"))
    finally:
        database.close()
except (SQLAlchemyError, RuntimeError, ValueError, TypeError, OSError) as error:
    print("Local PostgreSQL or read-only AI account: FAIL (" + type(error).__name__ + ")")
    sys.exit(1)
print("Local PostgreSQL and read-only AI account: PASS")
'@
        $databaseCheck | & $python -
        if ($LASTEXITCODE -ne 0) { $failed = $true }
    } finally {
        Pop-Location
    }

    try {
        $backendHealth = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health' -TimeoutSec 5
        if ($backendHealth.status -ne 'healthy') { throw 'Unexpected backend health response.' }
        Write-Host 'Backend /health: PASS'
        try {
            $null = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/intelligence/overview' -TimeoutSec 5
            throw 'Intelligence endpoint did not require authentication.'
        } catch {
            if ($_.Exception.Response.StatusCode.value__ -ne 401) { throw }
            Write-Host 'Intelligence route registration and authentication: PASS'
        }
    } catch {
        Write-Host 'Backend /health: FAIL'
        $failed = $true
    }

    try {
        $frontend = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/' -TimeoutSec 5
        if ($frontend.StatusCode -lt 200 -or $frontend.StatusCode -ge 300) {
            throw 'Unexpected frontend response.'
        }
        Write-Host 'Frontend HTTP: PASS'
    } catch {
        Write-Host 'Frontend HTTP: FAIL'
        $failed = $true
    }

    Push-Location $backend
    try {
        $providerCheck = @'
import asyncio
import os
from dotenv import load_dotenv
os.environ["INTELLIGENCE_OLLAMA_OUTPUT_TOKENS"] = "32"
os.environ["INTELLIGENCE_OLLAMA_NUM_GPU"] = "0"
load_dotenv("environment.env")
from app.intelligence.provider import explain_evidence
try:
    status = asyncio.run(explain_evidence(
        "Reply briefly.",
        "Local CPU inference smoke test.",
        [{"source": "local health check"}],
    ))
except (RuntimeError, ValueError) as error:
    print("Local CPU inference: BLOCKED (" + type(error).__name__ + ")")
else:
    print("Local CPU inference: " + status["status"])
    if status["status"] != "ready":
        raise SystemExit(1)
'@
        $providerCheck | & $python -
        if ($LASTEXITCODE -ne 0) {
            Write-Host 'Local Ollama model load or CPU inference: FAIL'
            $failed = $true
        }
    } finally {
        Pop-Location
    }

    if ($failed) {
        Write-Error 'One or more required health checks failed.'
        exit 1
    }
    Write-Host 'PASS: required database, backend, and frontend health checks completed.'
} catch {
    Write-Error ("Health check failed: {0}" -f $_.Exception.Message)
    exit 1
}
