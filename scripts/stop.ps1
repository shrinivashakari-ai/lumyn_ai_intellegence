[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backend = Join-Path $root 'backend'
$python = Join-Path $backend '.venv\Scripts\python.exe'
$pidFile = Join-Path $backend '.lumyn_server.pid'

try {
    if (-not (Test-Path $pidFile)) {
        Write-Host 'Lumyn PID file not found; no script-managed process is recorded.'
        exit 0
    }
    $rawPid = (Get-Content -Raw $pidFile).Trim()
    $serverPid = 0
    if (-not [int]::TryParse($rawPid, [ref]$serverPid) -or $serverPid -le 0) {
        throw 'The Lumyn PID file is invalid; inspect it before stopping any process.'
    }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$serverPid" -ErrorAction SilentlyContinue
    if (-not $process) {
        Remove-Item -LiteralPath $pidFile -Force
        Write-Host 'Recorded Lumyn process is already stopped.'
        exit 0
    }

    $expectedPython = (Resolve-Path $python -ErrorAction Stop).Path
    if (
        $process.ExecutablePath -ne $expectedPython -or
        $process.CommandLine -notmatch 'start_server\.py'
    ) {
        throw 'PID does not identify this installation Lumyn server; refusing to stop it.'
    }

    $signalScript = "import ctypes,sys; k=ctypes.windll.kernel32; h=k.CreateEventW(None,True,False,'Local\\LutronLMS_Stop'); sys.exit(1) if not h or not k.SetEvent(h) else k.CloseHandle(h)"
    & $python -c $signalScript
    if ($LASTEXITCODE -ne 0) {
        throw 'Could not signal Lumyn for a graceful shutdown.'
    }
    $processHandle = Get-Process -Id $serverPid -ErrorAction SilentlyContinue
    if ($processHandle) { $processHandle.WaitForExit(15000) }

    $stillRunning = Get-CimInstance Win32_Process -Filter "ProcessId=$serverPid" -ErrorAction SilentlyContinue
    if ($stillRunning) {
        if ($stillRunning.ExecutablePath -ne $expectedPython -or $stillRunning.CommandLine -notmatch 'start_server\.py') {
            throw 'The recorded PID changed identity during shutdown; refusing to terminate it.'
        }
        Stop-Process -Id $serverPid
        Write-Warning 'Lumyn did not stop gracefully; the verified server process was terminated.'
    }
    Remove-Item -LiteralPath $pidFile -Force
    Write-Host 'Lumyn stopped.'
} catch {
    Write-Error ("Stop failed: {0}" -f $_.Exception.Message)
    exit 1
}
