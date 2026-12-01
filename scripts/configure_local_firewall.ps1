[CmdletBinding()]
param(
    [switch]$Apply,
    [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$ruleGroup = 'Lumyn Local-Only Runtime'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

try {
    if ($Apply -and $Remove) { throw 'Choose either -Apply or -Remove, not both.' }
    if (-not $Apply -and -not $Remove) {
        Write-Host 'No firewall changes made. Use -Apply to block inbound access and outbound Internet TCP/UDP for discovered app executables, or -Remove to undo this rule group.'
        exit 0
    }

    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run this command from an elevated PowerShell session.'
    }

    if ($Remove) {
        Get-NetFirewallRule -Group $ruleGroup -ErrorAction SilentlyContinue |
            Remove-NetFirewallRule
        Write-Host "PASS: removed firewall rules in group '$ruleGroup'."
        exit 0
    }

    $programs = [System.Collections.Generic.HashSet[string]]::new(
        [System.StringComparer]::OrdinalIgnoreCase
    )
    $lumynPython = Join-Path $root 'backend\.venv\Scripts\python.exe'
    if (-not (Test-Path $lumynPython -PathType Leaf)) {
        throw 'Backend virtual environment Python is missing; install offline dependencies first.'
    }
    [void]$programs.Add((Resolve-Path $lumynPython).Path)

    foreach ($commandName in @('node', 'ollama')) {
        $command = Get-Command $commandName -ErrorAction SilentlyContinue
        if ($command -and $command.Source -and (Test-Path $command.Source -PathType Leaf)) {
            [void]$programs.Add((Resolve-Path $command.Source).Path)
        }
    }

    $postgresProcesses = Get-CimInstance Win32_Process -Filter "Name='postgres.exe'" -ErrorAction SilentlyContinue
    foreach ($postgresProcess in $postgresProcesses) {
        if ($postgresProcess.ExecutablePath -and (Test-Path $postgresProcess.ExecutablePath -PathType Leaf)) {
            [void]$programs.Add((Resolve-Path $postgresProcess.ExecutablePath).Path)
        }
    }

    $postgresServices = Get-CimInstance Win32_Service -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like 'postgresql*' -and $_.PathName }
    foreach ($service in $postgresServices) {
        $match = [regex]::Match(
            $service.PathName,
            '(?i)(?:"(?<quoted>[^"]*\\postgres\.exe)"|(?<unquoted>[^"]*?\\postgres\.exe))'
        )
        $postgresPath = if ($match.Groups['quoted'].Success) {
            $match.Groups['quoted'].Value
        } else {
            $match.Groups['unquoted'].Value
        }
        if ($postgresPath -and (Test-Path $postgresPath -PathType Leaf)) {
            [void]$programs.Add((Resolve-Path $postgresPath).Path)
        }
    }

    Get-NetFirewallRule -Group $ruleGroup -ErrorAction SilentlyContinue |
        Remove-NetFirewallRule
    foreach ($program in $programs) {
        $name = [System.IO.Path]::GetFileNameWithoutExtension($program)
        New-NetFirewallRule `
            -DisplayName "Lumyn Local-Only $name Inbound Block" `
            -Group $ruleGroup `
            -Direction Inbound `
            -Action Block `
            -Program $program `
            -Profile Any `
            -Enabled True | Out-Null
        New-NetFirewallRule `
            -DisplayName "Lumyn Local-Only $name Internet Egress Block" `
            -Group $ruleGroup `
            -Direction Outbound `
            -Action Block `
            -Program $program `
            -RemoteAddress Internet `
            -Profile Any `
            -Enabled True | Out-Null
    }

    Write-Host "PASS: firewall rules applied to $($programs.Count) executable(s)."
    Write-Warning 'Review the affected executable paths before relying on these rules. Node.js and Ollama may be shared by other applications.'
    Write-Warning 'PostgreSQL must separately be configured to listen only on loopback; firewall rules do not prove DNS/UDP inactivity.'
} catch {
    Write-Error ("Firewall configuration failed: {0}" -f $_.Exception.Message)
    exit 1
}
