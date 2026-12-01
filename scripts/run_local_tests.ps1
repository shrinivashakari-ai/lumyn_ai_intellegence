[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$python = Join-Path $backend '.venv\Scripts\python.exe'

try {
    if (-not (Test-Path $python)) { throw 'Offline backend environment is missing; run scripts/install_offline.ps1.' }
    if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
        throw 'Offline frontend dependencies are missing; run scripts/install_offline.ps1.'
    }

    Push-Location $backend
    try {
        & $python -m compileall -q app tests
        if ($LASTEXITCODE -ne 0) { throw 'Backend compilation failed.' }
        & $python -m pytest -q
        if ($LASTEXITCODE -ne 0) { throw 'Backend tests failed.' }
    } finally {
        Pop-Location
    }

    Push-Location $frontend
    try {
        npm test -- --runInBand
        if ($LASTEXITCODE -ne 0) { throw 'Frontend tests failed.' }
        npx --no-install eslint src/shared/IntelligencePage.jsx src/shared/intelligenceApi.js src/shared/IntelligencePage.test.jsx src/shared/intelligenceApi.test.js src/shared/localApiUrl.js src/shared/localApiUrl.test.js src/variants/basic/BaseUrl.jsx src/variants/advanced/BaseUrl.jsx src/variants/customized/BaseUrl.jsx src/BaseUrl.jsx
        if ($LASTEXITCODE -ne 0) { throw 'Changed-file frontend lint failed.' }
        npm run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend production build failed.' }
    } finally {
        Pop-Location
    }

    Write-Host 'PASS: offline backend and frontend validation completed.'
} catch {
    Write-Error ("Local tests failed: {0}" -f $_.Exception.Message)
    exit 1
}
