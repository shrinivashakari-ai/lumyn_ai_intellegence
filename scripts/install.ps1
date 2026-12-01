[CmdletBinding()]
param(
    [string]$WheelhousePath = 'offline\python_wheels',
    [string]$NpmCachePath = 'offline\npm_cache'
)

$ErrorActionPreference = 'Stop'
$offlineInstaller = Join-Path $PSScriptRoot 'install_offline.ps1'
try {
    & $offlineInstaller -WheelhousePath $WheelhousePath -NpmCachePath $NpmCachePath
    if ($LASTEXITCODE -ne 0) { throw 'Offline installer returned a failure exit code.' }
} catch {
    Write-Error ("Install failed: {0}" -f $_.Exception.Message)
    exit 1
}
