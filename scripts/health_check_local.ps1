[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
try {
    & (Join-Path $PSScriptRoot 'health-check.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Local health checks reported a failure.' }
} catch {
    Write-Error ("Local health check failed: {0}" -f $_.Exception.Message)
    exit 1
}
