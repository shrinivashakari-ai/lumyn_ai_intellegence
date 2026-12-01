@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$source = Get-Content -Raw -LiteralPath '%~f0'; $marker = [Environment]::NewLine + '#--- POWERSHELL PAYLOAD ---' + [Environment]::NewLine; $start = $source.IndexOf($marker); if ($start -lt 0) { exit 2 }; $payload = $source.Substring($start + $marker.Length); $scriptPath = Join-Path $env:TEMP ('lumyn-chat-' + [guid]::NewGuid().ToString('N') + '.ps1'); Set-Content -LiteralPath $scriptPath -Value $payload -Encoding UTF8; $exitCode = 0; try { & $scriptPath } catch { Write-Host ('Terminal chat failed: ' + $_.Exception.Message) -ForegroundColor Red; $exitCode = 1 } finally { Remove-Item -LiteralPath $scriptPath -Force -ErrorAction SilentlyContinue }; exit $exitCode"
set "EXITCODE=%ERRORLEVEL%"
endlocal & exit /b %EXITCODE%
goto :eof
#--- POWERSHELL PAYLOAD ---

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$api = 'http://127.0.0.1:8000'
$chatTimeoutSeconds = 150

Write-Host ''
Write-Host 'Lumyn Intelligence terminal debug chat' -ForegroundColor Cyan
Write-Host 'Uses the authenticated local API, authorized database scope, and configured local model.'
Write-Host 'Each question is sent independently; this terminal chat is not persisted and sends no conversation ID.'
Write-Host 'Type /exit to quit.'
Write-Host ''

try {
    $health = Invoke-RestMethod -Uri "$api/health" -TimeoutSec 5
} catch {
    throw 'The local backend is not responding at http://127.0.0.1:8000. Start Lumyn and try again.'
}

$username = Read-Host 'Lumyn username'
$securePassword = Read-Host 'Lumyn password' -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
}

try {
    $loginBody = @{ username = $username; password = $password } | ConvertTo-Json -Compress
    Invoke-RestMethod -Uri "$api/auth/login" -Method Post `
        -ContentType 'application/json' -Body $loginBody -SessionVariable session `
        -TimeoutSec 15 | Out-Null
} catch {
    $detail = $_.ErrorDetails.Message
    if ($detail) {
        throw "Login failed: $detail"
    }
    throw 'Login failed. Check the username and password.'
} finally {
    $password = $null
    $loginBody = $null
    $securePassword.Dispose()
}

Write-Host ''
Write-Host 'Login succeeded.' -ForegroundColor Green
try {
    $provider = Invoke-RestMethod -Uri "$api/intelligence/provider" `
        -WebSession $session -TimeoutSec 15
    Write-Host ("Local model: {0} ({1})" -f $provider.status, $provider.model)
    if ($provider.message) {
        Write-Host $provider.message
    }
} catch {
    Write-Host 'Could not read local model status; chat requests will still be attempted.' -ForegroundColor Yellow
    Write-Host $_.ErrorDetails.Message
}

Write-Host ''
while ($true) {
    $question = Read-Host 'You'
    if ($question -eq '/exit') {
        break
    }
    if ([string]::IsNullOrWhiteSpace($question)) {
        continue
    }

    try {
        $body = @{ question = $question } | ConvertTo-Json -Compress
        Write-Host ("Waiting up to {0} seconds for the Intelligence response..." -f $chatTimeoutSeconds) -ForegroundColor DarkGray
        $result = Invoke-RestMethod -Uri "$api/intelligence/chat" -Method Post `
            -WebSession $session -Headers @{ Origin = $api } `
            -ContentType 'application/json' -Body $body -TimeoutSec $chatTimeoutSeconds

        Write-Host ''
        Write-Host ("Assistant [{0}]: {1}" -f $result.intent, $result.answer) -ForegroundColor Green
        if ($result.model -and $result.model.explanation) {
            Write-Host ("Local model explanation [{0}]: {1}" -f $result.model.status, $result.model.explanation) -ForegroundColor Cyan
        } elseif ($result.intent -in @('greeting', 'conversation', 'unsupported', 'occupancy', 'combined_analytics')) {
            Write-Host 'Local model: not used for this deterministic response.' -ForegroundColor Yellow
        } else {
            Write-Host 'Local model explanation unavailable; the evidence-based answer is unchanged.' -ForegroundColor Yellow
        }
        Write-Host 'Full API response:'
        $result | ConvertTo-Json -Depth 20
        Write-Host ''
    } catch {
        $detail = $_.ErrorDetails.Message
        if ($detail) {
            Write-Host ("Chat request failed: {0}" -f $detail) -ForegroundColor Red
        } else {
            Write-Host ("Chat request failed: {0}" -f $_.Exception.Message) -ForegroundColor Red
        }
    }
}

Write-Host 'Terminal chat closed.'
