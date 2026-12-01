[CmdletBinding()]
param(
    [string]$WheelhousePath = 'offline\python_wheels',
    [string]$NpmCachePath = 'offline\npm_cache'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$wheelhouse = if ([System.IO.Path]::IsPathRooted($WheelhousePath)) {
    [System.IO.Path]::GetFullPath($WheelhousePath)
} else {
    [System.IO.Path]::GetFullPath((Join-Path $root $WheelhousePath))
}
$npmCache = if ([System.IO.Path]::IsPathRooted($NpmCachePath)) {
    [System.IO.Path]::GetFullPath($NpmCachePath)
} else {
    [System.IO.Path]::GetFullPath((Join-Path $root $NpmCachePath))
}

try {
    if (-not (Test-Path $wheelhouse -PathType Container)) {
        throw "Offline Python wheelhouse not found: $wheelhouse"
    }
    if (-not (Get-ChildItem -LiteralPath $wheelhouse -Filter *.whl -File)) {
        throw 'Offline Python wheelhouse contains no wheel files.'
    }
    if (-not (Test-Path $npmCache -PathType Container)) {
        throw "Offline npm cache not found: $npmCache"
    }

    $pythonCommand = Get-Command python -ErrorAction Stop
    $venv = Join-Path $backend '.venv'
    $venvPython = Join-Path $venv 'Scripts\python.exe'
    if (-not (Test-Path $venvPython)) {
        & $pythonCommand.Source -m venv $venv
        if ($LASTEXITCODE -ne 0) { throw 'Python virtual environment creation failed.' }
    }

    Push-Location $backend
    try {
        & $venvPython -m pip install --no-index --find-links $wheelhouse -r requirements.txt
        if ($LASTEXITCODE -ne 0) { throw 'Offline Python dependency installation failed.' }
    } finally {
        Pop-Location
    }

    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw 'npm is not installed locally; install a compatible Node.js runtime from administrator-provided offline media.'
    }
    Push-Location $frontend
    try {
        npm ci --offline --cache $npmCache
        if ($LASTEXITCODE -ne 0) { throw 'Offline npm dependency installation failed; no network fallback was attempted.' }
    } finally {
        Pop-Location
    }

    Write-Host 'PASS: offline dependencies installed from the supplied local wheelhouse and npm cache.'
} catch {
    Write-Error ("Offline installation failed: {0}" -f $_.Exception.Message)
    exit 1
}
