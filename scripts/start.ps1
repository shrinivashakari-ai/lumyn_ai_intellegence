[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backend = Join-Path $root 'backend'
$frontendBuild = Join-Path $root 'frontend\build'
$python = Join-Path $backend '.venv\Scripts\python.exe'
$environmentFile = Join-Path $backend 'environment.env'
$pidFile = Join-Path $backend '.lumyn_server.pid'
$logDirectory = Join-Path $backend 'logs'

function Assert-PortAvailable([int]$Port) {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    try {
        $listener.Start()
    } catch {
        throw "Port $Port is already in use or unavailable."
    } finally {
        $listener.Stop()
    }
}

try {
    if (-not (Test-Path $python)) { throw 'Run scripts/install.ps1 before starting Lumyn.' }
    if (-not (Test-Path $environmentFile)) { throw 'Run scripts/configure.ps1 and set the local database URL first.' }
    if (-not (Test-Path (Join-Path $frontendBuild 'index.html'))) {
        throw 'Production frontend assets are missing. Run npm run build in frontend first.'
    }
    if (Test-Path $pidFile) {
        $storedPid = [int](Get-Content -Raw $pidFile)
        $running = Get-CimInstance Win32_Process -Filter "ProcessId=$storedPid" -ErrorAction SilentlyContinue
        if ($running -and $running.CommandLine -match 'start_server\.py') {
            throw "Lumyn is already running with PID $storedPid."
        }
        Remove-Item -LiteralPath $pidFile -Force
    }

    Assert-PortAvailable 3000
    Assert-PortAvailable 8000
    New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
    $previousFrontendBind = $env:LMS_FRONTEND_BIND
    try {
        $env:LMS_FRONTEND_BIND = '127.0.0.1'
        $process = Start-Process -FilePath $python `
            -ArgumentList @('start_server.py', '--service', '--no-browser', '--host', '127.0.0.1') `
            -WorkingDirectory $backend `
            -RedirectStandardOutput (Join-Path $logDirectory 'lumyn-server.out.log') `
            -RedirectStandardError (Join-Path $logDirectory 'lumyn-server.err.log') `
            -PassThru
    } finally {
        $env:LMS_FRONTEND_BIND = $previousFrontendBind
    }
    Set-Content -LiteralPath $pidFile -Value $process.Id -NoNewline

    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Seconds 1
        $current = Get-Process -Id $process.Id -ErrorAction SilentlyContinue
        if (-not $current) { break }
        try {
            $null = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health' -TimeoutSec 2
            $null = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/' -TimeoutSec 2
            $ready = $true
            break
        } catch {
            continue
        }
    }
    if (-not $ready) {
        $current = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)" -ErrorAction SilentlyContinue
        if ($current -and $current.CommandLine -match 'start_server\.py') {
            Stop-Process -Id $process.Id -ErrorAction SilentlyContinue
        }
        throw 'Lumyn did not become healthy. Inspect backend/logs/lumyn-server.err.log.'
    }

    Write-Host "PASS: Lumyn backend and frontend responded. PID $($process.Id)"
    Write-Host 'Run scripts/health-check.ps1 to verify PostgreSQL and optional Ollama.'
} catch {
    Write-Error ("Start failed: {0}" -f $_.Exception.Message)
    exit 1
}
