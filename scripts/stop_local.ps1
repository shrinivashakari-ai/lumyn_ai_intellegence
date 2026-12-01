[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
try {
    & (Join-Path $PSScriptRoot 'stop.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Local stop script returned a failure exit code.' }
} catch {
    Write-Error ("Local stop failed: {0}" -f $_.Exception.Message)
    exit 1
}
