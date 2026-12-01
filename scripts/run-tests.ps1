[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
try {
    & (Join-Path $PSScriptRoot 'run_local_tests.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Local test runner returned a failure exit code.' }
} catch {
    Write-Error ("Test run failed: {0}" -f $_.Exception.Message)
    exit 1
}
