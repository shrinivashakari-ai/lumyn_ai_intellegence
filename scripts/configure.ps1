[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backend = Join-Path $root 'backend'
$venvPython = Join-Path $backend '.venv\Scripts\python.exe'
$python = if (Test-Path $venvPython) { $venvPython } else {
    (Get-Command python -ErrorAction Stop).Source
}

try {
    Push-Location $backend
    try {
        & $python -c "from pathlib import Path; from app.runtime_env import generate_env; generate_env(Path('environment.env'), Path('environment.env.template'))"
        if ($LASTEXITCODE -ne 0) {
            throw 'Lumyn could not create or validate the environment file.'
        }
    } finally {
        Pop-Location
    }

    $environmentFile = Join-Path $backend 'environment.env'
    if (-not (Test-Path $environmentFile)) {
        throw 'backend/environment.env was not created.'
    }
    Write-Host 'Environment file is present and was not overwritten.'
    Write-Warning 'Set DATABASE_HOST_URL and INTELLIGENCE_DATABASE_URL to loopback PostgreSQL URLs in environment.env.'
    Write-Warning 'INTELLIGENCE_DATABASE_URL must use the provisioned lumyn_intelligence_ro account; secrets are never printed by this script.'
} catch {
    Write-Error ("Configuration failed: {0}" -f $_.Exception.Message)
    exit 1
}
