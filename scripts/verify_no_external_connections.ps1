[CmdletBinding()]
param(
    [ValidateRange(1, 300)]
    [int]$DurationSeconds = 15,
    [ValidateRange(1, 10)]
    [int]$PollIntervalSeconds = 1
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$rootPattern = [regex]::Escape($root)
$loopback = @('127.0.0.1', '::1')
$findings = [System.Collections.Generic.List[string]]::new()
$processIds = [System.Collections.Generic.HashSet[int]]::new()
$programPaths = [System.Collections.Generic.HashSet[string]]::new(
    [System.StringComparer]::OrdinalIgnoreCase
)

function Test-PrivateOrLocalAddress([string]$Address) {
    $parsed = [System.Net.IPAddress]::Parse($Address)
    if ($parsed.IsIPv4MappedToIPv6) { $parsed = $parsed.MapToIPv4() }
    if ([System.Net.IPAddress]::IsLoopback($parsed) -or $parsed.IsIPv6LinkLocal) { return $true }
    $bytes = $parsed.GetAddressBytes()
    if ($parsed.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork) {
        return (
            $bytes[0] -eq 10 -or
            ($bytes[0] -eq 172 -and $bytes[1] -ge 16 -and $bytes[1] -le 31) -or
            ($bytes[0] -eq 192 -and $bytes[1] -eq 168) -or
            ($bytes[0] -eq 169 -and $bytes[1] -eq 254)
        )
    }
    return (($bytes[0] -band 0xFE) -eq 0xFC)
}

try {
    $processes = Get-CimInstance Win32_Process -ErrorAction Stop
    foreach ($process in $processes) {
        $isLumynProcess = $process.CommandLine -and $process.CommandLine -match $rootPattern
        $isOllama = $process.Name -ieq 'ollama.exe'
        $isPostgres = $process.Name -ieq 'postgres.exe'
        if ($isLumynProcess -or $isOllama -or $isPostgres) {
            [void]$processIds.Add([int]$process.ProcessId)
            if ($process.ExecutablePath -and (Test-Path $process.ExecutablePath -PathType Leaf)) {
                [void]$programPaths.Add((Resolve-Path $process.ExecutablePath).Path)
            } else {
                $findings.Add("Executable path could not be verified for monitored PID $($process.ProcessId)")
            }
        }
    }
    if ($processIds.Count -eq 0) {
        throw 'No Lumyn, local Ollama, or local PostgreSQL processes were found to inspect.'
    }
    if ($programPaths.Count -eq 0) {
        throw 'No monitored executable paths were available for firewall verification.'
    }

    $rules = @(Get-NetFirewallRule -PolicyStore ActiveStore -Group 'Lumyn Local-Only Runtime' -ErrorAction SilentlyContinue)
    foreach ($programPath in $programPaths) {
        $inboundBlocked = $false
        $internetBlocked = $false
        foreach ($rule in $rules) {
            if ($rule.Enabled -ne 'True' -or $rule.Action -ne 'Block') { continue }
            $applicationFilter = Get-NetFirewallApplicationFilter `
                -AssociatedNetFirewallRule $rule `
                -ErrorAction SilentlyContinue
            if ($applicationFilter.Program -ne $programPath) { continue }
            if ($rule.Direction -eq 'Inbound') {
                $inboundBlocked = $true
            }
            if ($rule.Direction -eq 'Outbound') {
                $addressFilter = Get-NetFirewallAddressFilter `
                    -AssociatedNetFirewallRule $rule `
                    -ErrorAction SilentlyContinue
                if ($addressFilter.RemoteAddress -contains 'Internet') {
                    $internetBlocked = $true
                }
            }
        }
        if (-not $inboundBlocked) {
            $findings.Add("No enabled inbound-block firewall rule covers $programPath")
        }
        if (-not $internetBlocked) {
            $findings.Add("No enabled outbound Internet-block firewall rule covers $programPath")
        }
    }

    $deadline = (Get-Date).AddSeconds($DurationSeconds)
    do {
        $connections = Get-NetTCPConnection -ErrorAction Stop |
            Where-Object { $processIds.Contains([int]$_.OwningProcess) }
        foreach ($connection in $connections) {
            if ($connection.State -eq 'Listen' -and $connection.LocalAddress -notin $loopback) {
                $findings.Add(
                    "PID $($connection.OwningProcess) listens on non-loopback $($connection.LocalAddress):$($connection.LocalPort)"
                )
            }
            if ($connection.State -eq 'Established' -and
                -not (Test-PrivateOrLocalAddress $connection.RemoteAddress)) {
                $findings.Add(
                    "PID $($connection.OwningProcess) has an established connection to public address $($connection.RemoteAddress)"
                )
            }
        }
        if ((Get-Date) -lt $deadline) { Start-Sleep -Seconds $PollIntervalSeconds }
    } while ((Get-Date) -lt $deadline)

    if ($findings.Count -gt 0) {
        $findings | Sort-Object -Unique | ForEach-Object { Write-Error $_ }
        Write-Error 'FAIL: external TCP activity or a non-loopback listener was observed.'
        exit 1
    }

    Write-Host "PASS: firewall rules cover monitored executables; no public TCP connections or non-loopback listeners were observed for $DurationSeconds seconds."
    Write-Warning 'This check does not prove absence of DNS/UDP traffic, brief connections between polls, or earlier data transmission. Validate with packet capture and a controlled disconnected-network test.'
} catch {
    Write-Error ("Network verification could not complete: {0}" -f $_.Exception.Message)
    exit 2
}
