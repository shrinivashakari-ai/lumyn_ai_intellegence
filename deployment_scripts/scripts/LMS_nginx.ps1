# Lutron LMS Nginx edge.
# Dotted from LMS_pm2.ps1. Does not start anything when imported.
# Rollback file deploy/nginx/disabled restores serve on :3000 and Uvicorn on :8000.

$script:LmsNginxServiceName = "LutronLMSNginx"
$script:LmsNginxWatchTaskName = "LutronLMSNginxWatch"

function Test-LmsNginxRollbackActive {
    if (-not $script:LmsRootDir) { return $false }
    if (Test-Path -LiteralPath (Join-Path $script:LmsRootDir "deploy\nginx\disabled")) {
        return $true
    }
    # If nginx.exe is not installed or available on this system, automatically use standard PM2 mode
    $nginx = Get-LmsNginxExecutable
    if (-not $nginx) {
        return $true
    }
    return $false
}

function Get-LmsNginxPrefix {
    if (-not $script:LmsRootDir) {
        throw "Initialize-LmsPm2Context must be called first."
    }
    return (Join-Path $script:LmsRootDir "deploy\nginx")
}

function ConvertTo-LmsNginxPath {
    param([Parameter(Mandatory = $true)][string]$Path)
    $full = [System.IO.Path]::GetFullPath($Path)
    $full = $full.TrimEnd('\', '/')
    return ($full -replace '\\', '/')
}

function ConvertTo-LmsNginxQuotedPath {
    param([Parameter(Mandatory = $true)][string]$Path)
    $normalized = ConvertTo-LmsNginxPath -Path $Path
    $escaped = $normalized -replace '"', '\"'
    return '"' + $escaped + '"'
}

function Get-LmsNginxExecutable {
    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($env:LMS_NGINX_EXE)) {
        [void]$candidates.Add($env:LMS_NGINX_EXE)
    }
    if ($script:LmsRootDir) {
        [void]$candidates.Add((Join-Path $script:LmsRootDir "deploy\nginx\nginx.exe"))
    }
    [void]$candidates.Add("C:\nginx\nginx.exe")
    $cmd = Get-Command nginx.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { [void]$candidates.Add($cmd.Source) }
    foreach ($path in $candidates) {
        if ($path -and (Test-Path -LiteralPath $path)) {
            return (Resolve-Path -LiteralPath $path).Path
        }
    }
    return $null
}

function Test-LmsIsAdmin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-LmsNginxModeMarkerPath {
    return (Join-Path (Get-LmsNginxPrefix) "enabled")
}

function Enable-LmsNginxModeMarker {
    $prefix = Get-LmsNginxPrefix
    if (-not (Test-Path -LiteralPath $prefix)) {
        New-Item -ItemType Directory -Path $prefix -Force | Out-Null
    }
    $disabled = Join-Path $prefix "disabled"
    if (Test-Path -LiteralPath $disabled) { return }
    Set-Content -LiteralPath (Get-LmsNginxModeMarkerPath) -Value "nginx" -Encoding ascii -Force
}

function Disable-LmsNginxModeMarker {
    $marker = Get-LmsNginxModeMarkerPath
    if (Test-Path -LiteralPath $marker) {
        Remove-Item -LiteralPath $marker -Force
    }
}

function Add-LmsCspHost {
    param(
        [System.Collections.Generic.List[string]]$Hosts,
        [string]$Name
    )
    if ([string]::IsNullOrWhiteSpace($Name)) { return }
    $name = $Name.Trim()
    if ($name.StartsWith("[") -and $name.EndsWith("]")) {
        $name = $name.Substring(1, $name.Length - 2)
    }
    if ($name -notmatch '^[A-Za-z0-9._:-]+$') { return }
    if ($name.Contains(":")) {
        try {
            $address = [System.Net.IPAddress]::Parse($name)
            if ($address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetworkV6) { return }
            $name = $address.ToString()
        } catch [System.FormatException] {
            return
        }
    }
    if ($Hosts -notcontains $name) { [void]$Hosts.Add($name) }
}

function Get-LmsUiStyleNonce {
    $candidates = @()
    if ($script:LmsFrontendDir) {
        $candidates += (Join-Path $script:LmsFrontendDir "build\index.html")
        $candidates += (Join-Path $script:LmsFrontendDir "public\index.html")
    }
    foreach ($path in $candidates) {
        if (-not (Test-Path -LiteralPath $path)) { continue }
        $html = Get-Content -LiteralPath $path -Raw -Encoding UTF8
        $match = [regex]::Match($html, 'name="csp-nonce"\s+content="([^"]+)"')
        if ($match.Success -and $match.Groups[1].Value) {
            return $match.Groups[1].Value
        }
    }
    return $null
}

function Get-LmsUiCspHosts {
    $hosts = New-Object System.Collections.Generic.List[string]
    foreach ($name in @("lumyn", "127.0.0.1", "localhost", "::1")) {
        Add-LmsCspHost -Hosts $hosts -Name $name
    }
    if ($script:LmsRootDir) {
        $hosting = Get-LmsHostingForPm2 -RootDir $script:LmsRootDir
        if ($hosting.IsIpConfigEnabled) {
            Add-LmsCspHost -Hosts $hosts -Name $hosting.ConfiguredIp
        }
    }
    if ($script:LmsBackendDir) {
        $envFile = Join-Path $script:LmsBackendDir "environment.env"
        if (Test-Path -LiteralPath $envFile) {
            foreach ($line in (Get-Content -LiteralPath $envFile -Encoding UTF8)) {
                if ($line -notmatch '^\s*CORS_ALLOWED_ORIGINS\s*=') { continue }
                $raw = ($line -split '=', 2)[1]
                foreach ($origin in ($raw -split ',')) {
                    $origin = $origin.Trim().Trim('"').Trim("'")
                    if ([string]::IsNullOrWhiteSpace($origin)) { continue }
                    try {
                        Add-LmsCspHost -Hosts $hosts -Name ([Uri]$origin).Host
                    } catch { }
                }
            }
        }
    }
    return $hosts
}

function New-LmsUiContentSecurityPolicy {
    $nonce = Get-LmsUiStyleNonce
    if ($nonce) {
        $styleDirective = "style-src 'self' 'nonce-$nonce'"
    } else {
        $styleDirective = "style-src 'self' 'unsafe-inline'"
    }
    $hosts = Get-LmsUiCspHosts
    $img = New-Object System.Collections.Generic.List[string]
    $connect = New-Object System.Collections.Generic.List[string]
    [void]$img.Add("'self'")
    [void]$img.Add("data:")
    [void]$img.Add("blob:")
    [void]$connect.Add("'self'")
    foreach ($name in $hosts) {
        $hostSource = if ($name.Contains(":")) { "[$name]" } else { $name }
        [void]$img.Add("http://${hostSource}:8000")
        [void]$connect.Add("http://${hostSource}:8000")
        [void]$connect.Add("ws://${hostSource}:8000")
    }
    $imgValue = ($img -join ' ')
    $connectValue = ($connect -join ' ')
    return "default-src 'self'; script-src 'self'; $styleDirective; style-src-attr 'unsafe-inline'; img-src $imgValue; font-src 'self' data:; connect-src $connectValue; frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'"
}

function Add-LmsNginxServerTokensDirective {
    param([Parameter(Mandatory = $true)][string]$Config)
    if ($Config -match '(?im)^[ \t]*server_tokens[ \t]+off[ \t]*;') { return $Config }
    $pattern = '(?im)^([ \t]*)server[ \t]*\{'
    if ($Config -notmatch $pattern) {
        throw "Generated Nginx server config has no server block for server_tokens."
    }
    return [regex]::Replace($Config, $pattern, {
        param($match)
        $match.Value + [Environment]::NewLine + $match.Groups[1].Value + "    server_tokens off;"
    })
}

function Add-LmsNginxProxyHideServerDirective {
    param([Parameter(Mandatory = $true)][string]$Config)
    if ($Config -match '(?im)^[ \t]*proxy_hide_header[ \t]+Server[ \t]*;') { return $Config }
    $pattern = '(?im)^([ \t]*)proxy_pass[ \t]+[^;]+;'
    if ($Config -notmatch $pattern) {
        throw "Generated Nginx API config has no proxy_pass directive for proxy_hide_header."
    }
    return [regex]::Replace($Config, $pattern, {
        param($match)
        $match.Value + [Environment]::NewLine + $match.Groups[1].Value + "proxy_hide_header Server;"
    })
}

function Write-LmsNginxSiteFiles {
    $prefix = Get-LmsNginxPrefix
    $confDir = Join-Path $prefix "conf.d"
    $template = Join-Path $confDir "paths.conf.template"
    $headerTemplate = Join-Path $confDir "ui-security-headers.conf.template"
    if (-not (Test-Path -LiteralPath $template)) {
        throw "Nginx path template missing: $template"
    }
    if (-not (Test-Path -LiteralPath $headerTemplate)) {
        throw "Nginx CSP template missing: $headerTemplate"
    }
    if (-not $script:LmsFrontendDir -or -not $script:LmsBackendDir) {
        throw "Frontend and backend directories are not initialized."
    }

    foreach ($rel in @(
        "logs",
        "temp\client_body",
        "temp\proxy",
        "temp\fastcgi",
        "temp\uwsgi",
        "temp\scgi"
    )) {
        $dir = Join-Path $prefix $rel
        if (-not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
    }
    $uiLogDir = Join-Path $script:LmsFrontendDir "logs"
    $apiLogDir = Join-Path $script:LmsBackendDir "logs"
    if (-not (Test-Path -LiteralPath $uiLogDir)) { New-Item -ItemType Directory -Path $uiLogDir -Force | Out-Null }
    if (-not (Test-Path -LiteralPath $apiLogDir)) { New-Item -ItemType Directory -Path $apiLogDir -Force | Out-Null }

    $build = ConvertTo-LmsNginxQuotedPath -Path (Join-Path $script:LmsFrontendDir "build")
    $uiAccess = ConvertTo-LmsNginxQuotedPath -Path (Join-Path $uiLogDir "nginx-access.log")
    $uiError = ConvertTo-LmsNginxQuotedPath -Path (Join-Path $uiLogDir "nginx-error.log")
    $apiAccess = ConvertTo-LmsNginxQuotedPath -Path (Join-Path $apiLogDir "nginx-access.log")
    $apiError = ConvertTo-LmsNginxQuotedPath -Path (Join-Path $apiLogDir "nginx-error.log")

    $text = Get-Content -LiteralPath $template -Raw -Encoding UTF8
    $ui, $api = $text -split '# --- api ---', 2
    $ui = ($ui -split '# --- ui ---', 2)[-1]
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $uiOut = $ui.Replace('__LMS_FRONTEND_BUILD__', $build).Replace('__LMS_UI_ACCESS__', $uiAccess).Replace('__LMS_UI_ERROR__', $uiError).Trim()
    $apiOut = $api.Replace('__LMS_API_ACCESS__', $apiAccess).Replace('__LMS_API_ERROR__', $apiError).Trim()
    $uiOut = Add-LmsNginxServerTokensDirective -Config $uiOut
    $apiOut = Add-LmsNginxServerTokensDirective -Config $apiOut
    $apiOut = Add-LmsNginxProxyHideServerDirective -Config $apiOut
    [System.IO.File]::WriteAllText((Join-Path $confDir "paths.ui.conf"), $uiOut + "`n", $utf8)
    [System.IO.File]::WriteAllText((Join-Path $confDir "paths.api.conf"), $apiOut + "`n", $utf8)

    $csp = New-LmsUiContentSecurityPolicy
    $headers = Get-Content -LiteralPath $headerTemplate -Raw -Encoding UTF8
    $headers = $headers.Replace('__LMS_UI_CSP__', $csp)
    [System.IO.File]::WriteAllText((Join-Path $confDir "ui-security-headers.conf"), $headers.Trim() + "`n", $utf8)
}

function Invoke-LmsNginxTest {
    $nginx = Get-LmsNginxExecutable
    if (-not $nginx) {
        throw "nginx.exe was not found. Set LMS_NGINX_EXE or copy nginx.exe to deploy\nginx\nginx.exe. The installer does not download Nginx."
    }
    Write-LmsNginxSiteFiles
    $prefix = Get-LmsNginxPrefix
    $result = Invoke-LmsNativeQuiet -File $nginx -ArgumentList @("-p", $prefix, "-c", "nginx.conf", "-t")
    if ($result.ExitCode -ne 0) {
        throw "nginx -t failed:`n$($result.Output)"
    }
    $output = $result.Output
    Write-Host "[OK] nginx -t passed" -ForegroundColor Green
    return $output
}

function Install-LmsNginxService {
    $nginx = Get-LmsNginxExecutable
    if (-not $nginx) {
        throw "nginx.exe was not found. Set LMS_NGINX_EXE or copy nginx.exe to deploy\nginx\nginx.exe."
    }
    $prefix = Get-LmsNginxPrefix
    $nssm = Get-LmsNssmExecutable
    if ($nssm) {
        $watch = Get-ScheduledTask -TaskName $script:LmsNginxWatchTaskName -ErrorAction SilentlyContinue
        if ($watch) {
            Unregister-ScheduledTask -TaskName $script:LmsNginxWatchTaskName -Confirm:$false -ErrorAction SilentlyContinue
        }
        if (-not (Test-LmsIsAdmin)) {
            Write-Host "[WARNING] Not Administrator. Nginx will run as a process until $($script:LmsNginxServiceName) is installed from an elevated shell." -ForegroundColor Yellow
            return "process"
        }
        $existing = Get-Service -Name $script:LmsNginxServiceName -ErrorAction SilentlyContinue
        if (-not $existing) {
            $installed = Invoke-LmsNativeQuiet -File $nssm -ArgumentList @("install", $script:LmsNginxServiceName, $nginx)
            if ($installed.ExitCode -ne 0) { throw "nssm install $($script:LmsNginxServiceName) failed (exit $($installed.ExitCode)): $($installed.Output)" }
        }
        & $nssm set $script:LmsNginxServiceName Application $nginx | Out-Null
        & $nssm set $script:LmsNginxServiceName AppDirectory $prefix | Out-Null
        & $nssm set $script:LmsNginxServiceName AppParameters "-p `"$prefix`" -c nginx.conf" | Out-Null
        & $nssm set $script:LmsNginxServiceName AppExit Default Restart | Out-Null
        & $nssm set $script:LmsNginxServiceName AppRestartDelay 5000 | Out-Null
        & $nssm set $script:LmsNginxServiceName AppThrottle 10000 | Out-Null
        & $nssm set $script:LmsNginxServiceName AppStopMethodSkip 0 | Out-Null
        & $nssm set $script:LmsNginxServiceName AppStopMethodConsole 8000 | Out-Null
        & $nssm set $script:LmsNginxServiceName Start SERVICE_AUTO_START | Out-Null
        & $nssm set $script:LmsNginxServiceName DisplayName "Lutron LMS Nginx" | Out-Null
        & $nssm set $script:LmsNginxServiceName Description "LMS reverse proxy. UI :3000, API :8000, upstream 127.0.0.1:18000." | Out-Null
        & $nssm set $script:LmsNginxServiceName AppStdout (Join-Path $prefix "logs\nssm-stdout.log") | Out-Null
        & $nssm set $script:LmsNginxServiceName AppStderr (Join-Path $prefix "logs\nssm-stderr.log") | Out-Null
        & $nssm set $script:LmsNginxServiceName AppRotateFiles 1 | Out-Null
        Write-Host "[OK] Windows service $($script:LmsNginxServiceName) installed (automatic, restart on crash)." -ForegroundColor Green
        return "nssm"
    }

    if (-not (Test-LmsIsAdmin)) {
        Write-Host "[WARNING] NSSM was not found and this shell is not Administrator. Nginx will be started in the foreground session only." -ForegroundColor Yellow
        return "process"
    }
    $watchScript = Join-Path $prefix "watch-nginx.ps1"
    $arg = "-NoProfile -ExecutionPolicy Bypass -File `"$watchScript`""
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $arg -WorkingDirectory $prefix
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $trigger.Delay = "PT20S"
    $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -Hidden
    Register-ScheduledTask -TaskName $script:LmsNginxWatchTaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Write-Host "[OK] Scheduled task $($script:LmsNginxWatchTaskName) installed (NSSM was not found)." -ForegroundColor Green
    return "task"
}

function Get-LmsNginxProcessIds {
    # LMS nginx = launched from the LMS nginx.exe, or holding the LMS ports. Other nginx installs are left alone.
    $ids = New-Object System.Collections.Generic.List[int]
    $nginx = Get-LmsNginxExecutable
    if ($nginx) {
        foreach ($p in @(CimCmdlets\Get-CimInstance Win32_Process -Filter "Name = 'nginx.exe'" -ErrorAction SilentlyContinue)) {
            if ($p.ExecutablePath -and ($p.ExecutablePath -ieq $nginx)) { [void]$ids.Add([int]$p.ProcessId) }
        }
    }
    foreach ($conn in @(Get-NetTCPConnection -LocalPort 3000,8000 -State Listen -ErrorAction SilentlyContinue)) {
        $ownerId = [int]$conn.OwningProcess
        if ($ids.Contains($ownerId)) { continue }
        try {
            if ((Get-Process -Id $ownerId -ErrorAction Stop).ProcessName -eq "nginx") { [void]$ids.Add($ownerId) }
        } catch { }
    }
    return $ids.ToArray()
}

function Test-LmsNginxProcessPresent {
    return (@(Get-LmsNginxProcessIds).Count -gt 0)
}

function Remove-LmsNginxStalePid {
    param([Parameter(Mandatory = $true)][string]$Prefix)
    $pidFile = Join-Path $Prefix "logs\nginx.pid"
    if (Test-Path -LiteralPath $pidFile) {
        Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    }
}

function Write-LmsNginxAlreadyStopped {
    $message = "Nginx was already stopped; continuing."
    if ((Get-Command Write-Log -ErrorAction SilentlyContinue) -and $Script:LogFile) {
        Write-Log $message "INFO"
    }
    Write-Host "[INFO] $message" -ForegroundColor Yellow
}

function Invoke-LmsNativeQuiet {
    # Native stderr is a terminating error when the installer sets ErrorActionPreference Stop.
    param(
        [Parameter(Mandatory = $true)][string]$File,
        [Parameter(Mandatory = $true)][string[]]$ArgumentList
    )
    $previous = $ErrorActionPreference
    $previousNative = $null
    $restoreNative = $false
    if (Test-Path -Path "variable:PSNativeCommandUseErrorActionPreference") {
        $previousNative = $PSNativeCommandUseErrorActionPreference
        $restoreNative = $true
        $PSNativeCommandUseErrorActionPreference = $false
    }
    $ErrorActionPreference = "Continue"
    try {
        $lines = @(& $File @ArgumentList 2>&1 | ForEach-Object { "$_" })
        return [PSCustomObject]@{
            ExitCode = $LASTEXITCODE
            Output   = ($lines -join "`n")
        }
    } finally {
        $ErrorActionPreference = $previous
        if ($restoreNative) {
            $PSNativeCommandUseErrorActionPreference = $previousNative
        }
    }
}

function Test-LmsNginxQuitAlreadyStopped {
    param([string]$Output)
    $lines = @($Output -split "`r?`n" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($lines.Count -eq 0) { return $false }
    foreach ($line in $lines) {
        if ($line -notmatch 'OpenEvent\("Global\\ngx_quit_\d+"\) failed \(2:') {
            return $false
        }
    }
    return $true
}

function Stop-LmsNginx {
    if (-not $script:LmsRootDir) { return }
    $prefix = Get-LmsNginxPrefix
    $nginx = Get-LmsNginxExecutable
    $nssm = Get-LmsNssmExecutable
    $service = Get-Service -Name $script:LmsNginxServiceName -ErrorAction SilentlyContinue
    $wasRunning = (Test-LmsNginxProcessPresent) -or ($service -and $service.Status -ne "Stopped")
    if ($service -and $service.Status -ne "Stopped") {
        if ($nssm) {
            $stop = Invoke-LmsNativeQuiet -File $nssm -ArgumentList @("stop", $script:LmsNginxServiceName)
            if ($stop.ExitCode -ne 0 -and (Test-LmsNginxProcessPresent)) {
                throw "nssm stop $($script:LmsNginxServiceName) failed (exit $($stop.ExitCode)): $($stop.Output)"
            }
        } else {
            try {
                Stop-Service -Name $script:LmsNginxServiceName -Force -ErrorAction Stop
            } catch {
                if (Test-LmsNginxProcessPresent) { throw }
            }
        }
    }
    $task = Get-ScheduledTask -TaskName $script:LmsNginxWatchTaskName -ErrorAction SilentlyContinue
    if ($task) {
        Stop-ScheduledTask -TaskName $script:LmsNginxWatchTaskName -ErrorAction SilentlyContinue
    }
    if (-not (Test-LmsNginxProcessPresent)) {
        Remove-LmsNginxStalePid -Prefix $prefix
        if (-not $wasRunning) {
            Write-LmsNginxAlreadyStopped
        }
    } elseif ($nginx -and (Test-Path -LiteralPath (Join-Path $prefix "nginx.conf"))) {
        $quit = Invoke-LmsNativeQuiet -File $nginx -ArgumentList @("-p", $prefix, "-c", "nginx.conf", "-s", "quit")
        if ($quit.ExitCode -ne 0) {
            if (Test-LmsNginxQuitAlreadyStopped -Output $quit.Output) {
                Remove-LmsNginxStalePid -Prefix $prefix
                Write-LmsNginxAlreadyStopped
            } else {
                throw "nginx -s quit failed (exit $($quit.ExitCode)): $($quit.Output)"
            }
        }
    }
    $deadline = (Get-Date).AddSeconds(12)
    do {
        $busy = @(Get-NetTCPConnection -LocalPort 3000,8000 -State Listen -ErrorAction SilentlyContinue |
            Where-Object {
                try { (Get-Process -Id $_.OwningProcess -ErrorAction Stop).ProcessName -eq "nginx" } catch { $false }
            })
        if ($busy.Count -eq 0) { break }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    foreach ($nginxId in @(Get-LmsNginxProcessIds)) {
        Stop-Process -Id $nginxId -Force -ErrorAction SilentlyContinue
    }
}

function Test-LmsNginxProcessHealthy {
    $owners = @()
    foreach ($conn in @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)) {
        try { $owners += (Get-Process -Id $conn.OwningProcess -ErrorAction Stop).ProcessName } catch { }
    }
    if ($owners -notcontains "nginx") { return $false }
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:3000/nginx-health" -UseBasicParsing -TimeoutSec 3
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Start-LmsNginx {
    if (Test-LmsNginxRollbackActive) {
        Stop-LmsNginx
        return
    }
    Enable-LmsNginxModeMarker
    $nginx = Get-LmsNginxExecutable
    if (-not $nginx) {
        throw "nginx.exe was not found. Set LMS_NGINX_EXE or copy nginx.exe to deploy\nginx\nginx.exe. The installer does not download Nginx."
    }
    $null = Invoke-LmsNginxTest
    if (Test-LmsNginxProcessHealthy) {
        $prefix = Get-LmsNginxPrefix
        $reload = Invoke-LmsNativeQuiet -File $nginx -ArgumentList @("-p", $prefix, "-c", "nginx.conf", "-s", "reload")
        if ($reload.ExitCode -ne 0) { throw "nginx reload failed (exit $($reload.ExitCode)): $($reload.Output)" }
        Write-Host "[OK] Nginx reloaded on :3000 and :8000" -ForegroundColor Green
        return
    }
    $mode = Install-LmsNginxService
    if ($mode -eq "nssm") {
        $nssm = Get-LmsNssmExecutable
        $null = Invoke-LmsNativeQuiet -File $nssm -ArgumentList @("start", $script:LmsNginxServiceName)
    } elseif ($mode -eq "task") {
        Start-ScheduledTask -TaskName $script:LmsNginxWatchTaskName
    } else {
        $prefix = Get-LmsNginxPrefix
        Start-Process -FilePath $nginx -ArgumentList @("-p", $prefix, "-c", "nginx.conf") -WorkingDirectory $prefix -WindowStyle Hidden
    }
    $deadline = (Get-Date).AddSeconds(20)
    $up = $false
    do {
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:3000/nginx-health" -UseBasicParsing -TimeoutSec 3
            if ($resp.StatusCode -eq 200) { $up = $true; break }
        } catch { }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    if (-not $up) {
        throw "Nginx did not answer http://127.0.0.1:3000/nginx-health"
    }
    Write-Host "[OK] Nginx is serving :3000 and :8000" -ForegroundColor Green
}

function Uninstall-LmsNginxService {
    if (-not $script:LmsRootDir) {
        throw "Initialize-LmsPm2Context must be called first."
    }
    Stop-LmsNginx
    $nssm = Get-LmsNssmExecutable
    $service = Get-Service -Name $script:LmsNginxServiceName -ErrorAction SilentlyContinue
    if ($nssm -and $service) {
        $removed = Invoke-LmsNativeQuiet -File $nssm -ArgumentList @("remove", $script:LmsNginxServiceName, "confirm")
        if ($removed.ExitCode -ne 0) {
            throw "nssm remove $($script:LmsNginxServiceName) failed (exit $($removed.ExitCode)): $($removed.Output)"
        }
        Write-Host "[OK] Removed service $($script:LmsNginxServiceName)" -ForegroundColor Green
    }
    $task = Get-ScheduledTask -TaskName $script:LmsNginxWatchTaskName -ErrorAction SilentlyContinue
    if ($task) {
        Unregister-ScheduledTask -TaskName $script:LmsNginxWatchTaskName -Confirm:$false
        Write-Host "[OK] Removed scheduled task $($script:LmsNginxWatchTaskName)" -ForegroundColor Green
    }
    Disable-LmsNginxModeMarker
}

function Disable-LmsNginxEdge {
    # Rollback switch. Next Start-LmsPm2Apps uses serve on :3000 and Uvicorn on :8000.
    if (-not $script:LmsRootDir) {
        throw "Initialize-LmsPm2Context must be called first."
    }
    $prefix = Get-LmsNginxPrefix
    if (-not (Test-Path -LiteralPath $prefix)) {
        New-Item -ItemType Directory -Path $prefix -Force | Out-Null
    }
    Set-Content -LiteralPath (Join-Path $prefix "disabled") -Value "legacy" -Encoding ascii -Force
    Uninstall-LmsNginxService
    Write-Host "[OK] Nginx edge disabled. Restart LMS to restore serve :3000 and Uvicorn :8000." -ForegroundColor Green
}

function Wait-LmsUpstreamReady {
    param([int]$TimeoutSec = 90)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    do {
        try {
            $code = $null
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:18000/health" -UseBasicParsing -TimeoutSec 3
            $code = [int]$resp.StatusCode
            if ($code -ge 200 -and $code -lt 500) { return $true }
        } catch {
            $webResp = $_.Exception.Response
            if ($webResp) {
                try {
                    $code = [int]$webResp.StatusCode
                    if ($code -ge 200 -and $code -lt 500) { return $true }
                } catch { }
            }
        }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    return $false
}
