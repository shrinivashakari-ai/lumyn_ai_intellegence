# ============================================================
#  Lutron LMS - Start Script (PowerShell)
# ============================================================

param(
    [switch]$Silent,
    [switch]$EnableAutoStart,
    [switch]$HealthCheckOnly
)

Import-Module CimCmdlets -ErrorAction SilentlyContinue

. (Join-Path $PSScriptRoot "LmsConsole.ps1")
Initialize-LmsConsole -Subtitle "Launching Application" -Silent:$Silent

# Double-click start must control the Nginx service. Logon -Silent stays non-admin
# so LutronAutoStart can open the browser without a UAC prompt.
if (-not $Silent -and -not $HealthCheckOnly) {
    $lmsStartIsAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $lmsStartIsAdmin) {
        if ($env:__ELEVATED__ -eq "1") {
            Write-Host "[ERROR] Administrator privileges are required to start LMS." -ForegroundColor Red
            Write-Host "Run Start_LMS.cmd, or start this script from an elevated PowerShell window." -ForegroundColor Red
            exit 1
        }
        $lmsStartScript = $PSCommandPath
        if (-not $lmsStartScript) { $lmsStartScript = Join-Path $PSScriptRoot "LMS_start.ps1" }
        $lmsStartScript = (Resolve-Path -LiteralPath $lmsStartScript).Path
        $lmsStartArgs = @("-ExecutionPolicy", "Bypass", "-NoProfile", "-File", "`"$lmsStartScript`"")
        if ($EnableAutoStart) { $lmsStartArgs += "-EnableAutoStart" }
        $env:__ELEVATED__ = "1"
        try {
            $lmsStartElevated = Start-Process -FilePath (Get-Command powershell.exe).Source -ArgumentList $lmsStartArgs -Verb RunAs -Wait -PassThru -WindowStyle Normal -ErrorAction Stop
            exit $lmsStartElevated.ExitCode
        } catch {
            Write-Host "[ERROR] Failed to elevate: $($_.Exception.Message)" -ForegroundColor Red
            exit 1
        } finally {
            Remove-Item Env:\__ELEVATED__ -ErrorAction SilentlyContinue
        }
    }
}

$ErrorActionPreference = "Continue"

$pm2LibForStart = Join-Path $PSScriptRoot "LMS_pm2.ps1"
if (Test-Path $pm2LibForStart) {
    . $pm2LibForStart
}
$runtimeLib = Join-Path $PSScriptRoot "LMS_runtime.ps1"
if (Test-Path $runtimeLib) {
    . $runtimeLib
}
$runtimeLib = Join-Path $PSScriptRoot "LMS_runtime.ps1"
if (Test-Path $runtimeLib) {
    . $runtimeLib
}

# ============================================================
#  Simplified Script Path Detection Function
# ============================================================
function Get-ScriptPath {
    param([string]$ScriptName)
    
    # Method 1: Try standard PowerShell variables (fastest, most reliable)
    if ($PSCommandPath -and (Test-Path $PSCommandPath)) {
        return (Resolve-Path $PSCommandPath).Path
    }
    if ($MyInvocation.PSCommandPath -and (Test-Path $MyInvocation.PSCommandPath)) {
        return (Resolve-Path $MyInvocation.PSCommandPath).Path
    }
    if ($MyInvocation.MyCommand.Path -and (Test-Path $MyInvocation.MyCommand.Path)) {
        return (Resolve-Path $MyInvocation.MyCommand.Path).Path
    }
    if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot $ScriptName))) {
        return (Resolve-Path (Join-Path $PSScriptRoot $ScriptName)).Path
    }
    
    # Method 2: Search for script file starting from current directory
    # Walk up the directory tree looking for "deployment_scripts" folder
    $currentDir = Get-Location
    $searchDir = $currentDir
    
    # Search up to 5 levels up
    for ($i = 0; $i -lt 5; $i++) {
        $testPath = Join-Path $searchDir $ScriptName
        if (Test-Path $testPath) {
            return (Resolve-Path $testPath).Path
        }
        
        # Check if we're in or near a "deployment_scripts" folder
        $deploymentScriptsPath = Join-Path $searchDir "deployment_scripts\$ScriptName"
        if (Test-Path $deploymentScriptsPath) {
            return (Resolve-Path $deploymentScriptsPath).Path
        }
        
        # Check parent directory for "deployment_scripts"
        $parentDeploymentScripts = Join-Path (Split-Path $searchDir -Parent) "deployment_scripts\$ScriptName"
        if (Test-Path $parentDeploymentScripts) {
            return (Resolve-Path $parentDeploymentScripts).Path
        }
        
        $searchDir = Split-Path $searchDir -Parent
        if (-not $searchDir -or $searchDir -eq (Split-Path $searchDir -Parent)) {
            break
        }
    }
    
    # Method 3: Search all drives for "lutron\deployment_scripts\ScriptName" (last resort)
    $drives = Get-PSDrive -PSProvider FileSystem | Select-Object -ExpandProperty Root
    foreach ($drive in $drives) {
        $searchPath = Join-Path $drive "lutron\deployment_scripts\$ScriptName"
        if (Test-Path $searchPath) {
            return (Resolve-Path $searchPath).Path
        }
    }
    
    return $null
}

# ============================================================
#  Hosting Configuration Loader
# ============================================================
function Get-HostingConfig {
    param(
        [string]$RootDir
    )

    # Default configuration keeps behavior predictable
    $config = [PSCustomObject]@{
        IsIpConfigEnabled     = $false
        ConfiguredIp          = "127.0.0.1"
        BackendHostForUvicorn = "0.0.0.0"
        FrontendApiBaseUrl    = "http://127.0.0.1:8000"
    }

    try {
        if (-not $RootDir) {
            return $config
        }

        $inputJsonPath = Join-Path $RootDir "deployment_scripts\input.json"
        if (-not (Test-Path $inputJsonPath)) {
            Write-Host "[INFO] input.json not found at: $inputJsonPath. Using default hosting settings." -ForegroundColor Yellow
            return $config
        }

        $inputContent = Get-Content $inputJsonPath -Raw
        if ([string]::IsNullOrWhiteSpace($inputContent)) {
            Write-Host "[WARNING] input.json is empty. Using default hosting settings." -ForegroundColor Yellow
            return $config
        }

        $inputConfig = $inputContent | ConvertFrom-Json

        if ($null -ne $inputConfig.hosting) {
            $hosting = $inputConfig.hosting

            if ($null -ne $hosting.ip_configuration) {
                $config.IsIpConfigEnabled = [bool]$hosting.ip_configuration
            }

            if ($hosting.PSObject.Properties.Name -contains "ip") {
                if (-not [string]::IsNullOrWhiteSpace($hosting.ip)) {
                    $config.ConfiguredIp = $hosting.ip
                }
            }
        }

        # Derive effective hosts/URLs based on flags
        if (-not $config.IsIpConfigEnabled) {
            # Local-only mode
            $config.BackendHostForUvicorn = "127.0.0.1"
            $config.FrontendApiBaseUrl    = "http://127.0.0.1:8000"
        } else {
            # LAN-accessible mode: backend on all interfaces, frontend uses configured IP
            $config.BackendHostForUvicorn = "0.0.0.0"
            $config.FrontendApiBaseUrl    = "http://{0}:8000" -f $config.ConfiguredIp
        }

        $mode = if ($config.IsIpConfigEnabled) { "LanAccessible" } else { "LocalOnly" }
        Write-Host "[INFO] Hosting mode: $mode" -ForegroundColor Yellow
        Write-Host "[INFO] Backend host: $($config.BackendHostForUvicorn)" -ForegroundColor Yellow
        Write-Host "[INFO] Frontend API URL: $($config.FrontendApiBaseUrl)" -ForegroundColor Yellow
    } catch {
        Write-Host "[WARNING] Failed to read hosting configuration from input.json: $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "[WARNING] Using default hosting settings." -ForegroundColor Yellow
    }

    return $config
}

function Test-LmsStandaloneMode {
    # Serve on :3000 + Uvicorn on :8000 when the rollback marker exists OR nginx.exe is not installed.
    # Can run before Initialize-LmsPm2Context, which Test-LmsNginxRollbackActive needs for the root dir.
    if (-not $script:LmsRootDir) {
        $script:LmsRootDir = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
    }
    if (Get-Command Test-LmsNginxRollbackActive -ErrorAction SilentlyContinue) {
        return [bool](Test-LmsNginxRollbackActive)
    }
    return (Test-Path -LiteralPath (Join-Path $script:LmsRootDir "deploy\nginx\disabled"))
}

function Get-LmsManualStartCommandLines {
    param(
        [string]$BackendPath,
        [string]$FrontendPath,
        [string]$BackendHost
    )

    $repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
    $lines = @(
        ('  cd "' + $BackendPath + '"'),
        '  .\.venv\Scripts\python.exe -m pip install -r requirements.txt'
    )
    if (Test-LmsStandaloneMode) {
        if (-not $BackendHost) { $BackendHost = "127.0.0.1" }
        $lines += @(
            ('  .\.venv\Scripts\python.exe -m uvicorn app.main:app --host ' + $BackendHost + ' --port 8000 --no-server-header'),
            ('  cd "' + $FrontendPath + '"'),
            '  npm ci',
            '  npm run build',
            '  npm run serve'
        )
    } else {
        $lines += @(
            '  .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 18000 --no-server-header',
            ('  nginx.exe -p "' + (Join-Path $repoRoot "deploy\nginx") + '" -c nginx.conf')
        )
    }
    return $lines
}

function Write-LmsManualStartCommands {
    param(
        [string]$BackendPath,
        [string]$FrontendPath,
        [string]$BackendHost
    )

    Write-Host ""
    Write-Host "Working manual commands (source of truth):" -ForegroundColor Yellow
    foreach ($line in (Get-LmsManualStartCommandLines -BackendPath $BackendPath -FrontendPath $FrontendPath -BackendHost $BackendHost)) {
        Write-Host $line -ForegroundColor Cyan
    }
    Write-Host ""
}

function Get-LmsHttpStatusCode {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [int]$TimeoutSec = 5
    )
    try {
        $response = Invoke-WebRequest -Uri $Uri -TimeoutSec $TimeoutSec -UseBasicParsing -MaximumRedirection 0 -ErrorAction Stop
        return [int]$response.StatusCode
    } catch {
        $webResp = $_.Exception.Response
        if ($null -eq $webResp) {
            return $null
        }
        try {
            return [int]$webResp.StatusCode
        } catch {
            return $null
        }
    }
}

function Test-LmsBackendHttpReady {
    param([int]$Port = 8000)

    # Probe IPv4 loopback. uvicorn --host 127.0.0.1 does not listen on ::1, so
    # http://localhost:8000 can fail while Get-NetTCPConnection shows :8000 Listen.
    # GET /users → 401 is the live API (docs may be 404 when ENABLE_API_DOCS=false).
    # GET /docs → 200 (docs on) or 404 (docs off). PowerShell treats 4xx as errors;
    # both are still "process responded".
    $base = "http://127.0.0.1:$Port"
    $probes = @(
        @{ Uri = "$base/users"; Ok = @(200, 401) },
        @{ Uri = "$base/docs"; Ok = @(200, 404) }
    )
    foreach ($p in $probes) {
        $code = Get-LmsHttpStatusCode -Uri $p.Uri
        if ($null -ne $code -and ($p.Ok -contains $code)) {
            return @{ Ready = $true; Uri = $p.Uri; StatusCode = $code }
        }
    }
    return @{ Ready = $false; Uri = $null; StatusCode = $null }
}

function Get-LmsFrontendBrowserUrl {
    return "http://127.0.0.1:3000/"
}

function Get-LmsBrowserLaunchStampPath {
    return (Join-Path $env:TEMP "LutronLMS-browser.stamp")
}

function Get-LmsBootStamp {
    try {
        return [string](CimCmdlets\Get-CimInstance Win32_OperatingSystem).LastBootUpTime
    } catch {
        return "unknown"
    }
}

function Test-LmsFrontendHttpReady {
    $uris = @("http://127.0.0.1:3000/", "http://127.0.0.1:3000")
    foreach ($uri in $uris) {
        try {
            $response = Invoke-WebRequest -Uri $uri -TimeoutSec 3 -UseBasicParsing -MaximumRedirection 0 -ErrorAction Stop
            if ($response.StatusCode -eq 200 -or $response.StatusCode -eq 307 -or $response.StatusCode -eq 308) {
                return $true
            }
        } catch {
            $webResp = $_.Exception.Response
            if ($null -ne $webResp) {
                try {
                    $code = [int]$webResp.StatusCode
                    if ($code -eq 200 -or $code -eq 307 -or $code -eq 308) { return $true }
                } catch { }
            }
        }
    }
    return $false
}

function Get-LmsListenerProcessNames {
    param([int]$Port)
    $names = @()
    foreach ($conn in @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) {
        try { $names += (Get-Process -Id $conn.OwningProcess -ErrorAction Stop).ProcessName } catch { }
    }
    return @($names | Select-Object -Unique)
}

function Test-LmsRuntimeHealthySingleInstance {
    # Used by -Silent before cleanup. True only when one healthy stack is already serving.
    $rollback = Test-LmsStandaloneMode
    if (-not (Test-LmsFrontendHttpReady)) { return $false }
    $uiOwners = Get-LmsListenerProcessNames -Port 3000
    $apiOwners = Get-LmsListenerProcessNames -Port 8000
    $upstreamOwners = Get-LmsListenerProcessNames -Port 18000
    if ($uiOwners.Count -ne 1 -or $apiOwners.Count -ne 1) { return $false }
    if ($rollback) {
        if ($upstreamOwners.Count -gt 0) { return $false }
        if ($uiOwners -contains "nginx" -or $apiOwners -contains "nginx") { return $false }
    } else {
        if ($uiOwners -notcontains "nginx" -or $apiOwners -notcontains "nginx") { return $false }
        if ($upstreamOwners.Count -lt 1) { return $false }
    }
    return (Test-LmsBackendHealthy)
}

function Test-LmsBackendHealthy {
    $health = Test-LmsBackendHttpReady
    if (-not $health.Ready) { return $false }
    try {
        $pmHealth = (Invoke-WebRequest -Uri "http://127.0.0.1:8000/health" -UseBasicParsing -TimeoutSec 3).Content
        return ($pmHealth -match '"status"\s*:\s*"(?:healthy|ok)"')
    } catch {
        return $false
    }
}

function Wait-LmsApplicationReady {
    param(
        [int]$TimeoutSec = 120,
        [int]$RetrySec = 2
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    $backendReady = $false
    $frontendReady = $false
    while ((Get-Date) -lt $deadline) {
        if (-not $backendReady) {
            $backendReady = [bool](Test-LmsBackendHealthy)
            if ($backendReady) {
                Write-Host "[SUCCESS] Backend is healthy on 127.0.0.1:8000" -ForegroundColor Green
            }
        }
        if (-not $frontendReady) {
            $frontendReady = [bool](Test-LmsFrontendHttpReady)
            if ($frontendReady) {
                Write-Host "[SUCCESS] Frontend is responding on 127.0.0.1:3000" -ForegroundColor Green
            }
        }
        if ($backendReady -and $frontendReady) {
            return $true
        }
        Start-Sleep -Seconds $RetrySec
    }
    return $false
}

function Open-LmsFrontendInDefaultBrowser {
    $frontendUrlForBrowser = Get-LmsFrontendBrowserUrl
    $mutexName = "Local\LutronLMS-OpenBrowser"
    $createdNew = $false
    $mutex = $null
    $ownsMutex = $false
    try {
        $mutex = New-Object System.Threading.Mutex($false, $mutexName, [ref]$createdNew)
        try {
            $ownsMutex = $mutex.WaitOne([TimeSpan]::FromSeconds(10))
        } catch [System.Threading.AbandonedMutexException] {
            $ownsMutex = $true
        }
    } catch { }
    # A holder stuck for 10s is a leftover window, not a concurrent launch. Only the logon run defers to it.
    if (-not $ownsMutex -and $Silent) {
        Write-Host "[INFO] Browser launch already in progress; skipping duplicate." -ForegroundColor Yellow
        if ($mutex) { try { $mutex.Dispose() } catch { } }
        return
    }

    try {
        $stampPath = Get-LmsBrowserLaunchStampPath
        $bootStamp = Get-LmsBootStamp
        # Once-per-boot dedupe applies only to the hidden logon run; a manual Start always opens the browser.
        if ($Silent -and (Test-Path -LiteralPath $stampPath)) {
            $stampBody = Get-Content -LiteralPath $stampPath -Raw -ErrorAction SilentlyContinue
            if ($stampBody -and $stampBody.Trim() -eq $bootStamp) {
                Write-Host "[INFO] Browser already opened this session; skipping duplicate." -ForegroundColor Yellow
                return
            }
        }

        Start-Process -FilePath $frontendUrlForBrowser -ErrorAction Stop
        Set-Content -LiteralPath $stampPath -Value $bootStamp -Encoding ASCII -ErrorAction SilentlyContinue
        Write-Host "[SUCCESS] Opened default browser to: $frontendUrlForBrowser" -ForegroundColor Green
    } catch {
        Write-Host "[WARNING] Failed to auto-open browser. URL: $frontendUrlForBrowser Error: $($_.Exception.Message)" -ForegroundColor Yellow
    } finally {
        if ($mutex -and $ownsMutex) {
            try { $mutex.ReleaseMutex() | Out-Null } catch { }
        }
        if ($mutex) {
            try { $mutex.Dispose() } catch { }
        }
    }
}

if ($HealthCheckOnly) {
    Set-LmsConsolePhase -Percent 85 -Status "Checking application health..."
    Write-Host "Checking backend HTTP readiness on 127.0.0.1:8000 ..." -ForegroundColor Yellow
    $health = Test-LmsBackendHttpReady
    if ($health.Ready) {
        Write-Host ("[SUCCESS] Backend is responding at {0} (HTTP {1})" -f $health.Uri, $health.StatusCode) -ForegroundColor Green
        exit 0
    }
    Write-Host "[ERROR] Backend health check failed. Not ready on 127.0.0.1:8000" -ForegroundColor Red
    exit 1
}

# If -EnableAutoStart flag is set, only configure auto-start and exit
if ($EnableAutoStart) {
    Set-LmsConsolePhase -Percent 80 -Status "Configuring application startup..."
    Write-Host "========================================" -ForegroundColor Cyan
    Write-Host "  CONFIGURING AUTO-START" -ForegroundColor Cyan
    Write-Host "========================================" -ForegroundColor Cyan
    Write-Host ""
    
    # Get script path using optimized function
    $scriptPath = Get-ScriptPath -ScriptName "LMS_start.ps1"
    
    if (-not $scriptPath -or -not (Test-Path $scriptPath)) {
        Write-Host "[ERROR] Cannot determine script path for auto-start configuration." -ForegroundColor Red
        Write-Host "[ERROR] Attempted to find: LMS_start.ps1" -ForegroundColor Red
        Write-Host "[ERROR] Current location: $(Get-Location)" -ForegroundColor Red
        Write-Host "[ERROR] PSCommandPath: $PSCommandPath" -ForegroundColor Red
        Write-Host "[ERROR] MyInvocation.PSCommandPath: $($MyInvocation.PSCommandPath)" -ForegroundColor Red
        Write-Host "[ERROR] MyInvocation.MyCommand.Path: $($MyInvocation.MyCommand.Path)" -ForegroundColor Red
        Write-Host "[ERROR] PSScriptRoot: $PSScriptRoot" -ForegroundColor Red
        exit 1
    }
    
    Write-Host "[INFO] Script path: $scriptPath" -ForegroundColor Yellow
    Write-Host "[INFO] Current user: $env:USERNAME" -ForegroundColor Yellow
    Write-Host "[INFO] Creating scheduled task..." -ForegroundColor Yellow
    
    try {
        if (Get-Command Register-LutronAutoStartTask -ErrorAction SilentlyContinue) {
            Register-LutronAutoStartTask -StartScriptPath $scriptPath
        } else {
            throw "Register-LutronAutoStartTask is not available (LMS_pm2.ps1 not loaded)"
        }

        $verifyTask = Get-ScheduledTask -TaskName "LutronAutoStart" -ErrorAction SilentlyContinue
        if ($verifyTask) {
            Write-Host "[SUCCESS] Auto-start enabled! Servers will start on boot." -ForegroundColor Green
            Write-Host "[INFO] Task name: LutronAutoStart" -ForegroundColor Green
            Write-Host "[INFO] Task will run: At logon" -ForegroundColor Green
            Write-Host ""
            Start-Sleep -Seconds 3
            exit 0
        } else {
            throw "Task was created but could not be verified"
        }
    } catch {
        Write-Host "[ERROR] Failed to create scheduled task." -ForegroundColor Red
        Write-Host "[ERROR] Error message: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host "[ERROR] Error type: $($_.Exception.GetType().FullName)" -ForegroundColor Red
        if ($_.Exception.InnerException) {
            Write-Host "[ERROR] Inner exception: $($_.Exception.InnerException.Message)" -ForegroundColor Red
        }
        Write-Host "[ERROR] Stack trace:" -ForegroundColor Red
        Write-Host $_.ScriptStackTrace -ForegroundColor Red
        Write-Host ""
        if (-not $Silent) {
            Write-Host "Press any key to close this window..." -ForegroundColor Yellow
            $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        }
        exit 1
    }
}

# Logon / -Silent: if a single healthy LMS is already up, reuse it.
# Stale or duplicate LMS runtimes fall through to cleanup + fresh start.
if ($Silent -and (Test-LmsRuntimeHealthySingleInstance)) {
    Open-LmsFrontendInDefaultBrowser
    exit 0
}

# Set window title
$Host.UI.RawUI.WindowTitle = "Lutron Application Launcher"

Set-LmsConsolePhase -Percent 5 -Status "Running preflight checks..."


# Early path detection for enhanced process stopping
$scriptPathForStop = Get-ScriptPath -ScriptName "LMS_start.ps1"
$tempScriptDir = $null
$tempRootDir = $null

if ($scriptPathForStop -and (Test-Path $scriptPathForStop)) {
    $tempScriptDir = Split-Path -Parent $scriptPathForStop
    if ($tempScriptDir -like "*\scripts") {
        $tempScriptDir = Split-Path -Parent $tempScriptDir
    }
} elseif ($PSScriptRoot) {
    $tempScriptDir = $PSScriptRoot
    if ($tempScriptDir -like "*\scripts") {
        $tempScriptDir = Split-Path -Parent $tempScriptDir
    }
} else {
    $tempScriptDir = Get-Location
}

if ($tempScriptDir) {
    $tempRootDir = Split-Path -Parent $tempScriptDir
    $tempBackendPath = Join-Path $tempRootDir "backend"
    if (-not (Test-Path $tempBackendPath)) {
        $tempBackendPath = Join-Path $tempRootDir "lutron_backend"
    }
    $tempFrontendPath = Join-Path $tempRootDir "frontend"
    if (-not (Test-Path $tempFrontendPath)) {
        $tempFrontendPath = Join-Path $tempRootDir "lutron_frontend"
    }
    if (Test-Path $tempBackendPath) {
        $tempBackendPath = (Resolve-Path $tempBackendPath).Path
    }
    if (Test-Path $tempFrontendPath) {
        $tempFrontendPath = (Resolve-Path $tempFrontendPath).Path
    }
}

# Function to get process command line (requires WMI)
function Get-ProcessCommandLine {
    param([int]$ProcessId)
    try {
        $process = Get-WmiObject Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
        if ($process) {
            return $process.CommandLine
        }
    } catch {
        # WMI might not be available or process might have exited
    }
    return $null
}

# Kill process and entire process tree (same logic as LMS_stop.ps1)
function Stop-ProcessTree {
    param([int]$ProcessId)
    # PID 0 (Idle, owns TIME_WAIT rows) and 4 (System) are never LMS processes.
    if ($ProcessId -le 4) { return }
    try {
        $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
        if (-not $proc) { return }
        $null = cmd /c "taskkill /PID $ProcessId /F /T 2>nul"
        if ($LASTEXITCODE -eq 0) {
            Write-Host "[INFO] Stopped process tree (PID: $ProcessId)" -ForegroundColor Yellow
        } elseif (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) {
            # taskkill 128: already exited with a parent tree killed earlier in this pass.
        } else {
            Write-Host "[WARNING] Could not stop process tree PID $ProcessId (taskkill exit $LASTEXITCODE)" -ForegroundColor Yellow
        }
    } catch {
        Write-Host "[WARNING] Could not stop process tree PID ${ProcessId}: $_" -ForegroundColor Yellow
    }
}

# Check if LMS is already running and stop it (backend first, process-tree kill, second-pass)
Write-Host "Checking if LMS is already running..." -ForegroundColor Yellow

# Remove leftover NSSM Windows service -- otherwise it starts a second backend on reboot
$pm2LibEarly = Join-Path $PSScriptRoot "LMS_pm2.ps1"
if (Test-Path $pm2LibEarly) {
    . $pm2LibEarly
    try {
        Remove-LmsLegacyNssmBackendService
    } catch {
        Write-Host "[WARNING] Could not remove leftover LutronLMSBackend: $_" -ForegroundColor Yellow
    }
    if ($tempRootDir) {
        try {
            Initialize-LmsPm2Context -RootDir $tempRootDir -BackendDir $tempBackendPath -FrontendDir $tempFrontendPath
            Stop-LmsNginx
        } catch {
            Write-Host "[WARNING] Nginx pre-stop skipped: $_" -ForegroundColor Yellow
        }
    }
} else {
    $svcName = "LutronLMSBackend"
    $svc = Get-Service -Name $svcName -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -ne "Stopped") {
        Write-Host "[INFO] Windows service '$svcName' is $($svc.Status) -- stopping before console start..." -ForegroundColor Yellow
        try {
            Stop-Service -Name $svcName -Force -ErrorAction Stop
            $svc.WaitForStatus("Stopped", (New-TimeSpan -Seconds 30))
            Write-Host "[SUCCESS] Service '$svcName' stopped" -ForegroundColor Green
        } catch {
            Write-Host "[WARNING] Could not stop '$svcName': $_" -ForegroundColor Yellow
        }
    }
}

$backendProcessIds = @()
try {
    $backendConnections = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
    if ($backendConnections) {
        $backendConnections | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object {
            if ($backendProcessIds -notcontains $_) { $backendProcessIds += $_ }
        }
    }
} catch { }

if ($tempBackendPath -and (Test-Path $tempBackendPath)) {
    try {
        Get-Process -Name "python*" -ErrorAction SilentlyContinue | ForEach-Object {
            try {
                $cmdLine = Get-ProcessCommandLine -ProcessId $_.Id
                if ($cmdLine) {
                    if (($cmdLine -like "*$tempBackendPath*") -and
                        ($cmdLine -like "*uvicorn*" -or $cmdLine -like "*app.main:app*")) {
                        if ($backendProcessIds -notcontains $_.Id) { $backendProcessIds += $_.Id }
                    }
                }
            } catch { }
        }
    } catch { }
}

foreach ($processId in $backendProcessIds) {
    if (Get-Process -Id $processId -ErrorAction SilentlyContinue) { Stop-ProcessTree -ProcessId $processId }
}
if ($backendProcessIds.Count -gt 0) { Start-Sleep -Seconds 1 }

$stillBackend = @()
try {
    $stillBackend = @(Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique)
    foreach ($processId in $stillBackend) {
        if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
            Write-Host "[INFO] Second-pass: stopping process on port 8000 (PID: $processId)" -ForegroundColor Yellow
            Stop-ProcessTree -ProcessId $processId
        }
    }
} catch { }

# Uvicorn upstream when Nginx owns :8000 (nginx mode only)
$upstreamIds = @()
if (-not (Test-LmsStandaloneMode)) {
    try {
        $upstreamConnections = Get-NetTCPConnection -LocalPort 18000 -State Listen -ErrorAction SilentlyContinue
        if ($upstreamConnections) {
            $upstreamConnections | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object {
                if ($upstreamIds -notcontains $_) { $upstreamIds += $_ }
            }
        }
    } catch { }
}
foreach ($processId in $upstreamIds) {
    if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
        Write-Host "[INFO] Stopping process on port 18000 (PID: $processId)" -ForegroundColor Yellow
        Stop-ProcessTree -ProcessId $processId
    }
}

# Residual runtime children (energy_logger / listener / loadcontroller)
$residualIds = @()
# Only this install's backend: generic markers (uvicorn, \backend\, energy_logger) matched other Python apps.
$backendMarkers = @()
if ($tempBackendPath) { $backendMarkers += "*$tempBackendPath*" }
try {
    CimCmdlets\Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^python(w)?(\.exe)?$' } |
        ForEach-Object {
            $cmd = [string]$_.CommandLine
            $exe = [string]$_.ExecutablePath
            $hit = $false
            foreach ($m in $backendMarkers) {
                if ($cmd -and ($cmd -like $m)) { $hit = $true; break }
            }
            if (-not $hit -and $tempBackendPath -and $exe -and ($exe -like "$tempBackendPath*")) { $hit = $true }
            if ($hit -and $residualIds -notcontains $_.ProcessId) { $residualIds += $_.ProcessId }
        }
} catch { }
foreach ($processId in $residualIds) {
    if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
        Write-Host "[INFO] Stopping residual backend PID: $processId" -ForegroundColor Yellow
        Stop-ProcessTree -ProcessId $processId
    }
}
if ($residualIds.Count -gt 0) { Start-Sleep -Seconds 1 }

$frontendProcessIds = @()
try {
    $frontendConnections = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
    if ($frontendConnections) {
        $frontendConnections | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object {
            if ($frontendProcessIds -notcontains $_) { $frontendProcessIds += $_ }
        }
    }
} catch { }

if ($tempFrontendPath -and (Test-Path $tempFrontendPath)) {
    try {
        Get-Process -Name "node" -ErrorAction SilentlyContinue | ForEach-Object {
            try {
                $cmdLine = Get-ProcessCommandLine -ProcessId $_.Id
                if ($cmdLine) {
                    if ($cmdLine -like "*$tempFrontendPath*") {
                        if ($frontendProcessIds -notcontains $_.Id) { $frontendProcessIds += $_.Id }
                    }
                }
            } catch { }
        }
    } catch { }
}

foreach ($processId in $frontendProcessIds) {
    if (Get-Process -Id $processId -ErrorAction SilentlyContinue) { Stop-ProcessTree -ProcessId $processId }
}
if ($frontendProcessIds.Count -gt 0) { Start-Sleep -Seconds 1 }

$stillFrontend = @()
try {
    $stillFrontend = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique)
    foreach ($processId in $stillFrontend) {
        if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
            Write-Host "[INFO] Second-pass: stopping process on port 3000 (PID: $processId)" -ForegroundColor Yellow
            Stop-ProcessTree -ProcessId $processId
        }
    }
} catch { }

Write-Host ""

# Get current date for log files
$logDate = Get-Date -Format "yyyy-MM-dd"

# Auto-detect paths based on script location using optimized function
$scriptPathForDir = Get-ScriptPath -ScriptName "LMS_start.ps1"

if ($scriptPathForDir -and (Test-Path $scriptPathForDir)) {
    $ScriptDir = Split-Path -Parent $scriptPathForDir
    # If script is in a "scripts" subfolder, use parent directory for RootDir
    if ($ScriptDir -like "*\scripts") {
        $ScriptDir = Split-Path -Parent $ScriptDir
    }
} elseif ($PSScriptRoot) {
    $ScriptDir = $PSScriptRoot
    # If script is in a "scripts" subfolder, use parent directory for RootDir
    if ($ScriptDir -like "*\scripts") {
        $ScriptDir = Split-Path -Parent $ScriptDir
    }
} else {
    $ScriptDir = Get-Location
}

$RootDir = Split-Path -Parent $ScriptDir

# Load hosting configuration (backend host + frontend API URL)
$hostingConfig = Get-HostingConfig -RootDir $RootDir
$ipConfigurationEnabled = $hostingConfig.IsIpConfigEnabled
$configuredIp = $hostingConfig.ConfiguredIp
$backendHostForUvicorn = $hostingConfig.BackendHostForUvicorn
$frontendApiBaseUrl = $hostingConfig.FrontendApiBaseUrl

# Try new folder names first, then fallback to old names
$BackendPath = Join-Path $RootDir "backend"
if (-not (Test-Path $BackendPath)) {
    $BackendPath = Join-Path $RootDir "lutron_backend"
}

$FrontendPath = Join-Path $RootDir "frontend"
if (-not (Test-Path $FrontendPath)) {
    $FrontendPath = Join-Path $RootDir "lutron_frontend"
}

# Verify paths exist
if (-not (Test-Path $BackendPath)) {
    Write-Host "[ERROR] Could not locate backend folder." -ForegroundColor Red
    Write-Host "Expected locations:" -ForegroundColor Red
    Write-Host "  - $RootDir\backend" -ForegroundColor Red
    Write-Host "  - $RootDir\lutron_backend" -ForegroundColor Red
    Write-Host ""
    Write-Host "Current script location: $ScriptDir" -ForegroundColor Red
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}

if (-not (Test-Path $FrontendPath)) {
    Write-Host "[ERROR] Could not locate frontend folder." -ForegroundColor Red
    Write-Host "Expected locations:" -ForegroundColor Red
    Write-Host "  - $RootDir\frontend" -ForegroundColor Red
    Write-Host "  - $RootDir\lutron_frontend" -ForegroundColor Red
    Write-Host ""
    Write-Host "Current script location: $ScriptDir" -ForegroundColor Red
    Write-Host "Backend path detected: $BackendPath" -ForegroundColor Red
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}

Write-Host "Backend: $BackendPath" -ForegroundColor Cyan
Write-Host "Frontend: $FrontendPath" -ForegroundColor Cyan
Write-Host ""

# Function to configure auto-start (defined early so it can be called later)
function Configure-AutoStart {
    Write-Host "========================================" -ForegroundColor Cyan
    Write-Host "  AUTO-START ON BOOT" -ForegroundColor Cyan
    Write-Host "========================================" -ForegroundColor Cyan
    Write-Host ""
    
    $taskName = "LutronAutoStart"
    $taskExists = $false
    
    try {
        $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
        if ($task) {
            $taskExists = $true
        }
    } catch {
        # Task doesn't exist
    }
    
    if ($taskExists) {
        Write-Host "[INFO] Auto-start is already enabled." -ForegroundColor Yellow
        Write-Host ""
        return
    }
    
    Write-Host "Auto-start is not currently enabled." -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Do you want to enable auto-start on boot?" -ForegroundColor Yellow
    Write-Host "  - Servers will automatically start when you log in" -ForegroundColor Yellow
    Write-Host "  - Requires administrator privileges" -ForegroundColor Yellow
    Write-Host ""
    $enableAutostart = Read-Host "Enable auto-start on boot? (Y/N) [Default: N]"
    
    if ([string]::IsNullOrWhiteSpace($enableAutostart)) {
        $enableAutostart = "N"
    }
    
    if ($enableAutostart -ne "Y" -and $enableAutostart -ne "y") {
        Write-Host "[INFO] Auto-start not enabled. You can enable it later by running this script again." -ForegroundColor Yellow
        Write-Host ""
        return
    }
    
    # User wants to enable auto-start
    Write-Host "[INFO] Attempting to create auto-start task..." -ForegroundColor Yellow
    
    # Check for administrator privileges
    $currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        Write-Host "[INFO] Administrator privileges required. Requesting elevation..." -ForegroundColor Yellow
        Write-Host ""
        
        # Prevent infinite loops - check if we were just elevated
        if ($env:__ELEVATED__ -eq "1") {
            Write-Host "[ERROR] Already attempted elevation. Cannot elevate again." -ForegroundColor Red
            Write-Host "[ERROR] Please run this script as Administrator manually to enable auto-start." -ForegroundColor Red
            Write-Host ""
            return
        }
        
        # Get script path using optimized function
        $scriptPath = Get-ScriptPath -ScriptName "LMS_start.ps1"
        
        if ($scriptPath -and (Test-Path $scriptPath)) {
            # Resolve full path
            try {
                $scriptPath = (Resolve-Path $scriptPath).Path
            } catch {
                Write-Host "[ERROR] Cannot resolve script path: $_" -ForegroundColor Red
                Write-Host "[ERROR] Auto-start configuration skipped." -ForegroundColor Red
                Write-Host ""
                return
            }
            
            # Set environment variable to prevent loops
            $env:__ELEVATED__ = "1"
            
            try {
                # Re-launch script with admin privileges and auto-enable flag
                # Use full path to PowerShell executable
                $powershellExe = (Get-Command powershell.exe).Source
                $argList = @("-ExecutionPolicy", "Bypass", "-NoProfile", "-File", "`"$scriptPath`"", "-Silent", "-EnableAutoStart")
                $process = Start-Process -FilePath $powershellExe -ArgumentList $argList -Verb RunAs -Wait -PassThru -WindowStyle Normal -ErrorAction Stop
                
                # Clear the flag
                Remove-Item Env:\__ELEVATED__ -ErrorAction SilentlyContinue
                
                if ($process.ExitCode -eq 0) {
                    Write-Host "[SUCCESS] Auto-start enabled! Servers will start on boot." -ForegroundColor Green
                    Write-Host ""
                } else {
                    Write-Host "[ERROR] Failed to enable auto-start. Exit code: $($process.ExitCode)" -ForegroundColor Red
                    Write-Host "[ERROR] Please check the elevated window for error details." -ForegroundColor Red
                    Write-Host ""
                }
            } catch {
                Remove-Item Env:\__ELEVATED__ -ErrorAction SilentlyContinue
                Write-Host "[ERROR] Failed to elevate: $_" -ForegroundColor Red
                Write-Host "[ERROR] Please run this script as Administrator manually to enable auto-start." -ForegroundColor Red
                Write-Host ""
            }
        } else {
            Write-Host "[ERROR] Cannot determine script path for auto-start configuration." -ForegroundColor Red
            Write-Host "[ERROR] Auto-start configuration skipped." -ForegroundColor Red
            Write-Host ""
        }
        return
    }
    
    # Get script path using optimized function
    $scriptPath = Get-ScriptPath -ScriptName "LMS_start.ps1"
    
    if (-not $scriptPath -or -not (Test-Path $scriptPath)) {
        Write-Host "[ERROR] Cannot determine script path for auto-start configuration." -ForegroundColor Red
        Write-Host "[ERROR] Auto-start configuration skipped." -ForegroundColor Red
        return
    }
    
    try {
        if (Get-Command Register-LutronAutoStartTask -ErrorAction SilentlyContinue) {
            Register-LutronAutoStartTask -StartScriptPath $scriptPath
        } else {
            throw "Register-LutronAutoStartTask is not available (LMS_pm2.ps1 not loaded)"
        }
        Write-Host "[SUCCESS] Auto-start enabled! Servers will start on boot." -ForegroundColor Green
        Write-Host ""
    } catch {
        Write-Host "[ERROR] Failed to create scheduled task. Please check Task Scheduler manually." -ForegroundColor Red
        Write-Host "[ERROR] Error: $_" -ForegroundColor Red
        Write-Host ""
    }
    
    Write-Host "Auto-start configuration complete." -ForegroundColor Yellow
}

# Require lutron_backend\.venv (never fall back to system Python)
$VenvPython = Join-Path $BackendPath ".venv\Scripts\python.exe"

if (-not (Test-Path $VenvPython)) {
    Write-Host "[ERROR] Virtual environment not found at:" -ForegroundColor Red
    Write-Host "  $VenvPython" -ForegroundColor Red
    Write-Host ""
    Write-Host "Recreate it with:" -ForegroundColor Yellow
    Write-Host ('  cd "' + $BackendPath + '"') -ForegroundColor Cyan
    Write-Host '  python -m venv .venv' -ForegroundColor Cyan
    Write-Host '  .\.venv\Scripts\python.exe -m pip install -r requirements.txt' -ForegroundColor Cyan
    Write-Host ""
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}

Write-Host "[INFO] Using virtual environment Python: $VenvPython" -ForegroundColor Yellow

Write-Host "[INFO] Preflight: verifying backend dependencies..." -ForegroundColor Yellow
& $VenvPython -c 'import uvicorn, httpx, psutil'
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Backend dependencies missing (uvicorn, httpx, or psutil)." -ForegroundColor Red
    Write-Host "[ERROR] Run:" -ForegroundColor Red
    Write-Host ('  cd "' + $BackendPath + '"') -ForegroundColor Cyan
    Write-Host '  .\.venv\Scripts\python.exe -m pip install -r requirements.txt' -ForegroundColor Cyan
    Write-Host ""
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}
Write-Host "[OK] Backend dependencies verified" -ForegroundColor Green

Write-Host ""

# Verify required folders exist
if (-not (Test-Path $BackendPath)) {
    Write-Host "[ERROR] Backend folder not found at: $BackendPath" -ForegroundColor Red
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}

if (-not (Test-Path $FrontendPath)) {
    Write-Host "[ERROR] Frontend folder not found at: $FrontendPath" -ForegroundColor Red
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}

# Create logs directory if not exists
$backendLogDir = Join-Path $BackendPath "logs"
$frontendLogDir = Join-Path $FrontendPath "logs"

if (-not (Test-Path $backendLogDir)) {
    New-Item -ItemType Directory -Path $backendLogDir -Force | Out-Null
}

if (-not (Test-Path $frontendLogDir)) {
    New-Item -ItemType Directory -Path $frontendLogDir -Force | Out-Null
}

# Delete log files older than 7 days
Write-Host "Cleaning up old log files (keeping last 7 days)..." -ForegroundColor Yellow
$cutoffDate = (Get-Date).AddDays(-7)

Get-ChildItem -Path $backendLogDir -Filter "*.log" -ErrorAction SilentlyContinue | Where-Object {
    $_.LastWriteTime -lt $cutoffDate
} | Remove-Item -Force -ErrorAction SilentlyContinue

Get-ChildItem -Path $frontendLogDir -Filter "*.log" -ErrorAction SilentlyContinue | Where-Object {
    $_.LastWriteTime -lt $cutoffDate
} | Remove-Item -Force -ErrorAction SilentlyContinue

Write-Host ""

# LMS-007: ensure product UI origins and the configured LAN UI origin are allowed.
$backendEnvFile = Join-Path $BackendPath "environment.env"
$backendEnv = $null
if (-not (Test-Path -LiteralPath $backendEnvFile -PathType Leaf)) {
    Write-Host "[ERROR] Backend environment.env is missing: $backendEnvFile" -ForegroundColor Red
    Write-Host "[ERROR] Run Install_LMS.cmd to create the backend runtime configuration before starting LMS." -ForegroundColor Red
    exit 1
}

$backendEnv = Get-Content -LiteralPath $backendEnvFile -Raw
$missingBackendSettings = [System.Collections.Generic.List[string]]::new()
foreach ($requiredSetting in @("DATABASE_HOST_URL", "JWT_SECRET", "SMTP_FERNET_KEY", "MONITORING_INGEST_TOKEN")) {
    $settingPattern = "(?m)^\s*{0}\s*=\s*(.*?)\s*$" -f [regex]::Escape($requiredSetting)
    $settingMatch = [regex]::Match($backendEnv, $settingPattern)
    $settingValue = if ($settingMatch.Success) { $settingMatch.Groups[1].Value.Trim().Trim('"').Trim("'") } else { "" }
    if ([string]::IsNullOrWhiteSpace($settingValue) -or $settingValue -match "CHANGE_ME") {
        [void]$missingBackendSettings.Add($requiredSetting)
    }
}
if ($missingBackendSettings.Count -gt 0) {
    Write-Host ("[ERROR] Backend environment.env has missing or unconfigured settings: {0}" -f ($missingBackendSettings -join ", ")) -ForegroundColor Red
    Write-Host "[ERROR] Complete the backend environment setup with Install_LMS.cmd before starting LMS." -ForegroundColor Red
    exit 1
}

if ($backendEnv) {
    $corsValue = $null
    if ($backendEnv -match '(?m)^\s*CORS_ALLOWED_ORIGINS\s*=\s*"?([^"\r\n]*)"?\s*$') {
        $corsValue = $matches[1].Trim()
    }
    $corsOrigins = [System.Collections.Generic.List[string]]::new()
    foreach ($origin in ($corsValue -split ',')) {
        $origin = $origin.Trim().Trim('"').Trim("'")
        if ([string]::IsNullOrWhiteSpace($origin)) { continue }
        if ($origin -eq '*') {
            Write-Host "[ERROR] CORS_ALLOWED_ORIGINS must not contain a wildcard origin." -ForegroundColor Red
            exit 1
        }
        if ($corsOrigins -notcontains $origin) {
            [void]$corsOrigins.Add($origin)
        }
    }
    foreach ($origin in @(
        'http://lumyn:3000',
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://[::1]:3000'
    )) {
        if ($corsOrigins -notcontains $origin) {
            [void]$corsOrigins.Add($origin)
        }
    }
    if ($ipConfigurationEnabled -and -not [string]::IsNullOrWhiteSpace($configuredIp)) {
        $corsIp = $configuredIp.Trim()
        $corsHost = if ($corsIp.Contains(":")) { "[$corsIp]" } else { $corsIp }
        $lanOrigin = "http://${corsHost}:3000"
        if ($corsOrigins -notcontains $lanOrigin) {
            [void]$corsOrigins.Add($lanOrigin)
        }
    }

    $corsLine = $corsOrigins -join ','
    $corsSetting = "CORS_ALLOWED_ORIGINS=`"$corsLine`""
    if ($backendEnv -match '(?m)^\s*CORS_ALLOWED_ORIGINS\s*=') {
        $updatedBackendEnv = $backendEnv -replace '(?m)^\s*CORS_ALLOWED_ORIGINS\s*=.*', $corsSetting
    } else {
        $updatedBackendEnv = $backendEnv
        if (-not $updatedBackendEnv.EndsWith("`n") -and -not $updatedBackendEnv.EndsWith("`r`n")) {
            $updatedBackendEnv += "`r`n"
        }
        $updatedBackendEnv += "$corsSetting`r`n"
    }
    if ($updatedBackendEnv -cne $backendEnv) {
        $backendEnv = $updatedBackendEnv
        $utf8NoBom = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::WriteAllText($backendEnvFile, $backendEnv, $utf8NoBom)
        Write-Host "[INFO] Wrote CORS_ALLOWED_ORIGINS=$corsLine" -ForegroundColor Yellow
    } else {
        Write-Host "[INFO] CORS_ALLOWED_ORIGINS already set; leaving existing value" -ForegroundColor Yellow
    }
}

# LMS-008: production installs disable API docs. Do not overwrite an explicit value.
if ($backendEnv) {
    $hasDocsFlag = $backendEnv -match '(?m)^\s*ENABLE_API_DOCS\s*='
    if (-not $hasDocsFlag) {
        if (-not $backendEnv.EndsWith("`n") -and -not $backendEnv.EndsWith("`r`n")) {
            $backendEnv += "`r`n"
        }
        $backendEnv += "ENABLE_API_DOCS=false`r`n"
        $utf8NoBom = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::WriteAllText($backendEnvFile, $backendEnv, $utf8NoBom)
        Write-Host "[INFO] Wrote ENABLE_API_DOCS=false" -ForegroundColor Yellow
    } else {
        Write-Host "[INFO] ENABLE_API_DOCS already set; leaving existing value" -ForegroundColor Yellow
    }
}

# SEC: uvicorn sits behind local Nginx (127.0.0.1:18000), so the login limiter must
# trust the loopback proxy to see real client IPs. Do not overwrite an explicit value.
if ($backendEnv) {
    if ($backendEnv -notmatch '(?m)^\s*TRUSTED_PROXIES\s*=') {
        if (-not $backendEnv.EndsWith("`n") -and -not $backendEnv.EndsWith("`r`n")) {
            $backendEnv += "`r`n"
        }
        $backendEnv += "TRUSTED_PROXIES=127.0.0.1`r`n"
        $utf8NoBom = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::WriteAllText($backendEnvFile, $backendEnv, $utf8NoBom)
        Write-Host "[INFO] Wrote TRUSTED_PROXIES=127.0.0.1" -ForegroundColor Yellow
    } else {
        Write-Host "[INFO] TRUSTED_PROXIES already set; leaving existing value" -ForegroundColor Yellow
    }
}

# STEP 1: Backend and frontend are started together by PM2 after the
# production frontend build exists (STEP 2). Do not launch a second uvicorn.
Set-LmsConsolePhase -Percent 30 -Status "Preparing the frontend..."
Write-Host "[INFO] Skipping direct uvicorn launch. PM2 owns lutron-backend." -ForegroundColor Yellow
Write-Host ""

# STEP 2: Prepare Frontend assets, then start both apps via PM2
Set-LmsConsolePhase -Percent 38 -Status "Preparing the frontend..."

# Ensure frontend .env has correct REACT_APP_API_URL based on hosting configuration
# (Vite bakes the configured REACT_APP_* values into the JS during the production build.)
$frontendEnvPath = Join-Path $FrontendPath ".env"
if (Test-Path $frontendEnvPath) {
    try {
        $envLines = Get-Content $frontendEnvPath

        $foundApiLine = $false
        $newLines = @()

        foreach ($line in $envLines) {
            if ($line -match "^\s*REACT_APP_API_URL\s*=") {
                $newLines += "REACT_APP_API_URL=$frontendApiBaseUrl"
                $foundApiLine = $true
            } else {
                $newLines += $line
            }
        }

        if (-not $foundApiLine) {
            $newLines += "REACT_APP_API_URL=$frontendApiBaseUrl"
        }

        Set-Content -Path $frontendEnvPath -Value $newLines -Encoding UTF8
        Write-Host "[INFO] Updated frontend .env REACT_APP_API_URL to $frontendApiBaseUrl" -ForegroundColor Yellow
    } catch {
        Write-Host "[WARNING] Failed to update frontend .env: $($_.Exception.Message)" -ForegroundColor Yellow
    }
} else {
    try {
        Set-Content -Path $frontendEnvPath -Value "REACT_APP_API_URL=$frontendApiBaseUrl" -Encoding UTF8
        Write-Host "[INFO] Created frontend .env with REACT_APP_API_URL=$frontendApiBaseUrl" -ForegroundColor Yellow
    } catch {
        Write-Host "[WARNING] Frontend .env not found and could not be created at: $frontendEnvPath" -ForegroundColor Yellow
    }
}

# Production static serve (low Node RAM) instead of npm start (webpack-dev-server).
$frontendBuildIndex = Join-Path $FrontendPath "build\index.html"
$frontendApiStamp = Join-Path $FrontendPath "build\.lms-api-url"
$frontendPackageJson = Join-Path $FrontendPath "package.json"
$frontendPackageLock = Join-Path $FrontendPath "package-lock.json"
$frontendDependencyStamp = Join-Path $FrontendPath "node_modules\.lms-dependency-state"
$viteModulePath = Join-Path $FrontendPath "node_modules\vite"
$needFrontendBuild = $false
$needNpmInstall = $false

if ((Test-Path $frontendPackageJson) -and (Test-Path $frontendPackageLock)) {
    try {
        $expectedDependencyState = @(
            (Get-FileHash -LiteralPath $frontendPackageJson -Algorithm SHA256).Hash
            (Get-FileHash -LiteralPath $frontendPackageLock -Algorithm SHA256).Hash
        ) -join "`n"
        $installedDependencyState = if (Test-Path $frontendDependencyStamp) {
            Get-Content -LiteralPath $frontendDependencyStamp -Raw
        } else {
            $null
        }
        if ($installedDependencyState -ne $expectedDependencyState) {
            $needNpmInstall = $true
            $needFrontendBuild = $true
            Write-Host "[INFO] Frontend dependencies do not match package.json/package-lock.json - will run npm ci and rebuild" -ForegroundColor Yellow
        }
    } catch {
        Write-Host "[ERROR] Could not verify frontend dependency state: $($_.Exception.Message)" -ForegroundColor Red
        exit 1
    }
}

if (-not (Test-Path $viteModulePath)) {
    $needNpmInstall = $true
    $needFrontendBuild = $true
    Write-Host "[INFO] node_modules\vite missing - will run npm ci and npm run build" -ForegroundColor Yellow
}

if (-not (Test-Path $frontendBuildIndex)) {
    $needFrontendBuild = $true
    Write-Host "[INFO] No production build found - will run npm run build" -ForegroundColor Yellow
} elseif (-not $needFrontendBuild) {
    $previousApiUrl = $null
    if (Test-Path $frontendApiStamp) {
        $previousApiUrl = (Get-Content $frontendApiStamp -Raw -ErrorAction SilentlyContinue).Trim()
    }
    if ($previousApiUrl -ne $frontendApiBaseUrl) {
        $needFrontendBuild = $true
        Write-Host "[INFO] API URL changed ($previousApiUrl -> $frontendApiBaseUrl) - rebuilding frontend" -ForegroundColor Yellow
    }
    if (-not $needFrontendBuild) {
        try {
            $buildTime = (Get-Item $frontendBuildIndex).LastWriteTimeUtc
            $srcRoot = Join-Path $FrontendPath "src"
            $newerSrc = $null
            if (Test-Path $srcRoot) {
                $newerSrc = Get-ChildItem -Path $srcRoot -Recurse -File -ErrorAction SilentlyContinue |
                    Where-Object { $_.LastWriteTimeUtc -gt $buildTime } |
                    Select-Object -First 1
            }
            $pkgJson = Join-Path $FrontendPath "package.json"
            if (-not $newerSrc -and (Test-Path $pkgJson) -and ((Get-Item $pkgJson).LastWriteTimeUtc -gt $buildTime)) {
                $newerSrc = Get-Item $pkgJson
                $needNpmInstall = $true
            }
            $pkgLock = Join-Path $FrontendPath "package-lock.json"
            if (-not $newerSrc -and (Test-Path $pkgLock) -and ((Get-Item $pkgLock).LastWriteTimeUtc -gt $buildTime)) {
                $newerSrc = Get-Item $pkgLock
                $needNpmInstall = $true
            }
            if ($newerSrc) {
                $needFrontendBuild = $true
                Write-Host "[INFO] Frontend source newer than build ($($newerSrc.Name)) - rebuilding" -ForegroundColor Yellow
            }
        } catch {
            Write-Host "[WARNING] Could not compare source vs build timestamps; keeping existing build." -ForegroundColor Yellow
        }
    }
}

if ($needNpmInstall -or $needFrontendBuild) {
    $frontendNodeSupported = $false
    try {
        $frontendNodeVersion = node --version 2>$null
        if ($LASTEXITCODE -eq 0 -and $frontendNodeVersion -match '^v(\d+)\.(\d+)\.\d+') {
            $frontendNodeMajor = [int]$Matches[1]
            $frontendNodeMinor = [int]$Matches[2]
            $frontendNodeSupported = ($frontendNodeMajor -eq 20 -and $frontendNodeMinor -ge 19) -or
                ($frontendNodeMajor -eq 22 -and $frontendNodeMinor -ge 13) -or
                ($frontendNodeMajor -ge 24)
        }
    } catch {
        $frontendNodeSupported = $false
    }

    if (-not $frontendNodeSupported) {
        Write-Host "[ERROR] Frontend build requires Node.js 20.19+, 22.13+, or 24+. Run the LMS installer to install Node.js 22.23.3." -ForegroundColor Red
        exit 1
    }
}

$frontendLogFile = Join-Path $frontendLogDir "frontend-$logDate.log"
$frontendErrorLogFile = Join-Path $frontendLogDir "frontend-error-$logDate.log"
Write-Host "Logs: frontend-$logDate.log" -ForegroundColor Cyan

if ($needNpmInstall) {
    Write-Host "Running npm ci..." -ForegroundColor Yellow
    $npmInstallCmd = "cd /d `"$FrontendPath`" && npm ci > `"$frontendLogFile`" 2> `"$frontendErrorLogFile`""
    $npmInstallProcess = Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", $npmInstallCmd) -Wait -PassThru -WindowStyle Hidden
    if ($null -eq $npmInstallProcess -or $npmInstallProcess.ExitCode -ne 0 -or -not (Test-Path $viteModulePath)) {
        Write-Host "[ERROR] npm ci failed. Check logs:" -ForegroundColor Red
        Write-Host "  - $frontendLogFile" -ForegroundColor Red
        Write-Host "  - $frontendErrorLogFile" -ForegroundColor Red
        Write-LmsManualStartCommands -BackendPath $BackendPath -FrontendPath $FrontendPath -BackendHost $backendHostForUvicorn
        if (-not $Silent) {
            Write-Host "Press any key to exit..."
            $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        }
        exit 1
    }
    try {
        $packageJsonHash = (Get-FileHash -LiteralPath $frontendPackageJson -Algorithm SHA256).Hash
        $packageLockHash = (Get-FileHash -LiteralPath $frontendPackageLock -Algorithm SHA256).Hash
        Set-Content -LiteralPath $frontendDependencyStamp -Value "$packageJsonHash`n$packageLockHash" -NoNewline
    } catch {
        Write-Host "[ERROR] Could not record installed frontend dependency state: $($_.Exception.Message)" -ForegroundColor Red
        exit 1
    }
    Write-Host "[OK] npm ci completed" -ForegroundColor Green
}

if ($needFrontendBuild) {
    Write-Host "Building production frontend..." -ForegroundColor Yellow
    Write-Host "[INFO] NODE_OPTIONS=--max-old-space-size=1536 for build" -ForegroundColor Yellow
    $buildCmd = "cd /d `"$FrontendPath`" && set NODE_OPTIONS=--max-old-space-size=1536&& set REACT_APP_API_URL=$frontendApiBaseUrl&& npm run build > `"$frontendLogFile`" 2> `"$frontendErrorLogFile`""
    $buildProcess = Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", $buildCmd) -Wait -PassThru -WindowStyle Hidden
    if ($null -eq $buildProcess -or $buildProcess.ExitCode -ne 0 -or -not (Test-Path $frontendBuildIndex)) {
        Write-Host "[ERROR] Frontend production build failed. Check logs:" -ForegroundColor Red
        Write-Host "  - $frontendLogFile" -ForegroundColor Red
        Write-Host "  - $frontendErrorLogFile" -ForegroundColor Red
        Write-LmsManualStartCommands -BackendPath $BackendPath -FrontendPath $FrontendPath -BackendHost $backendHostForUvicorn
        if (-not $Silent) {
            Write-Host "Press any key to exit..."
            $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        }
        exit 1
    }
    try {
        Set-Content -Path $frontendApiStamp -Value $frontendApiBaseUrl -Encoding UTF8 -Force
    } catch { }
    Write-Host "[SUCCESS] Frontend production build completed" -ForegroundColor Green
} else {
    Write-Host "[INFO] Using existing frontend build (skip rebuild)" -ForegroundColor Yellow
}

# SEC (F-11): bind the UI CSP to the configured API origin before serving the SPA.
try {
    $serveTemplate = Join-Path $FrontendPath "public\serve.json"
    $serveTarget = Join-Path $FrontendPath "build\serve.json"
    if (-not (Test-Path $serveTemplate -PathType Leaf)) {
        throw "Frontend CSP template not found: $serveTemplate"
    }
    if (-not (Test-Path (Split-Path $serveTarget -Parent) -PathType Container)) {
        throw "Frontend build directory not found: $(Split-Path $serveTarget -Parent)"
    }

    $apiUri = $null
    if (
        -not [Uri]::TryCreate($frontendApiBaseUrl, [UriKind]::Absolute, [ref]$apiUri) -or
        $apiUri.Scheme -notin @("http", "https") -or
        $apiUri.UserInfo -or
        $apiUri.AbsolutePath -notin @("", "/") -or
        $apiUri.Query -or
        $apiUri.Fragment
    ) {
        throw "Configured frontend API URL is not a valid HTTP(S) origin: $frontendApiBaseUrl"
    }

    $apiHttp = $apiUri.GetLeftPart([UriPartial]::Authority)
    $wsScheme = if ($apiUri.Scheme -eq "https") { "wss" } else { "ws" }
    $apiWs = "{0}://{1}" -f $wsScheme, $apiUri.Authority
    $serveText = Get-Content $serveTemplate -Raw -Encoding UTF8
    $serveText = $serveText.Replace("http://127.0.0.1:8000", $apiHttp)
    $serveText = $serveText.Replace("ws://127.0.0.1:8000", $apiWs)
    $serveConfig = $serveText | ConvertFrom-Json
    $cspHeader = @(
        $serveConfig.headers |
            ForEach-Object { $_.headers } |
            Where-Object { $_.key -eq "Content-Security-Policy" } |
            Select-Object -First 1
    )
    if ($cspHeader.Count -ne 1 -or $cspHeader[0].value -match "__LMS_API_(HTTP|WS)__") {
        throw "Frontend CSP is missing or contains an unresolved API origin."
    }

    $directives = @{}
    foreach ($directive in $cspHeader[0].value -split ";") {
        $parts = @($directive.Trim() -split "\s+")
        if ($parts.Count -gt 1) {
            $directives[$parts[0]] = $parts[1..($parts.Count - 1)]
        }
    }
    if (
        $apiHttp -notin $directives["connect-src"] -or
        $apiWs -notin $directives["connect-src"] -or
        $apiHttp -notin $directives["img-src"]
    ) {
        throw "Frontend CSP does not allow the configured API origin $apiHttp."
    }

    [System.IO.File]::WriteAllText(
        $serveTarget,
        $serveText,
        (New-Object System.Text.UTF8Encoding($false))
    )
    Write-Host "[OK] UI CSP bound to API origin $apiHttp" -ForegroundColor Green
} catch {
    Write-Host "[ERROR] Could not safely configure build\serve.json CSP: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $frontendBuildIndex)) {
    Write-Host "[ERROR] Cannot start frontend: build\index.html is missing." -ForegroundColor Red
    Write-LmsManualStartCommands -BackendPath $BackendPath -FrontendPath $FrontendPath -BackendHost $backendHostForUvicorn
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}

if (Test-LmsStandaloneMode) {
    Write-Host "Starting Uvicorn on :8000 and the frontend on :3000 (PM2)..." -ForegroundColor Yellow
} else {
    Write-Host "Starting Uvicorn on 127.0.0.1:18000 and Nginx on :3000/:8000..." -ForegroundColor Yellow
}
Set-LmsConsolePhase -Percent 52 -Status "Starting application services..."

$pm2Lib = Join-Path $PSScriptRoot "LMS_pm2.ps1"
if (-not (Test-Path $pm2Lib)) {
    $pm2Lib = Join-Path (Split-Path $scriptPathForDir -Parent) "LMS_pm2.ps1"
}
if (-not (Test-Path $pm2Lib)) {
    Write-Host "[ERROR] LMS_pm2.ps1 not found. Re-run Install_LMS.cmd." -ForegroundColor Red
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}
. $pm2Lib
try {
    Initialize-LmsPm2Context -RootDir $RootDir -BackendDir $BackendPath -FrontendDir $FrontendPath
    Start-LmsPm2Apps
    Save-LmsPm2Dump
} catch {
    $pm2ErrorDetails = $_ | Out-String
    Write-LmsTechnicalLog -Object $pm2ErrorDetails
    if (-not $Silent) {
        $recoveryCommands = @('Working manual commands (source of truth):') +
            @(Get-LmsManualStartCommandLines -BackendPath $BackendPath -FrontendPath $FrontendPath -BackendHost $backendHostForUvicorn)
        Show-LmsFailurePrompt -Message "PM2 could not start." -RecoveryCommands $recoveryCommands
    }
    exit 1
}

$backendLogFile = Join-Path $backendLogDir "pm2-backend-out.log"
$backendErrorLogFile = Join-Path $backendLogDir "pm2-backend-error.log"
$frontendUrlForBrowser = Get-LmsFrontendBrowserUrl

if (-not (Wait-LmsApplicationReady)) {
    Write-Host "[ERROR] Application health check failed. Backend or frontend is not ready." -ForegroundColor Red
    Write-Host "  - Backend logs: $backendLogFile" -ForegroundColor Red
    Write-Host "  - Backend error logs: $backendErrorLogFile" -ForegroundColor Red
    Write-LmsManualStartCommands -BackendPath $BackendPath -FrontendPath $FrontendPath -BackendHost $backendHostForUvicorn
    if (-not $Silent) {
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    }
    exit 1
}

Open-LmsFrontendInDefaultBrowser

Write-Host ""

Complete-LmsConsole -Message "Launch Complete" -Detail ("Dashboard:`n{0}" -f $frontendUrlForBrowser)

if (-not $Silent) {
    Write-Host ""
    Write-Host "Press any key to close this window..." -ForegroundColor Cyan
    try {
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    } catch {
        Start-Sleep -Seconds 5
    }
}
exit 0
