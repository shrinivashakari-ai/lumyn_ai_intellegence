[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$environmentFile = Join-Path $root 'backend\environment.env'
$ollamaEndpoint = 'http://127.0.0.1:11434/api/tags'
$requiredModel = 'hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M'

try {
    if (-not (Test-Path $environmentFile -PathType Leaf)) {
        throw 'backend/environment.env is missing; configure the local database URLs first.'
    }
    if (-not (Select-String -LiteralPath $environmentFile -Pattern '^INTELLIGENCE_DATABASE_URL=postgresql\+psycopg2://lumyn_intelligence_ro:[^@]+@(127\.0\.0\.1|localhost):\d+/' -Quiet)) {
        throw 'INTELLIGENCE_DATABASE_URL must use the local lumyn_intelligence_ro PostgreSQL account.'
    }

    try {
        $models = Invoke-RestMethod -Uri $ollamaEndpoint -TimeoutSec 3
    } catch {
        throw 'Local Ollama is unavailable at 127.0.0.1:11434; no remote model fallback is configured.'
    }
    $modelNames = @($models.models | ForEach-Object { $_.name; $_.model } | Where-Object { $_ })
    if ($requiredModel -notin $modelNames) {
        throw "Required local model is missing: $requiredModel. Import it from administrator-provided local media; this script never downloads models."
    }

    & (Join-Path $PSScriptRoot 'start.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Local Lumyn startup returned a failure exit code.' }
} catch {
    Write-Error ("Local start failed: {0}" -f $_.Exception.Message)
    exit 1
}
