# ============================================================================
#  Send a WAHA-shaped test message to the local stack.
#
#  Run:
#    pwsh ./scripts/simulate-inbound.ps1 -Text "My name is Rahim, GPA 4.5/5, IELTS 6.5, bachelor March 2027"
#    pwsh ./scripts/simulate-inbound.ps1 -Text "Yes, correct" -DirectOrchestrator
#    pwsh ./scripts/simulate-inbound.ps1 -Spam
#    pwsh ./scripts/simulate-inbound.ps1 -Takeover
# ============================================================================
[CmdletBinding()]
param(
    [string]$ChatId = '8801700000000@c.us',
    [string]$Text = 'My name is Rahim, GPA 4.5/5, IELTS 6.5, bachelor March 2027',
    [string]$WaId = '',
    [switch]$DirectOrchestrator,
    [switch]$Spam,
    [switch]$Takeover
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$envMap = @{}
Get-Content '.env' | Where-Object { $_ -match '^\s*[A-Za-z0-9_]+\s*=' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    $envMap[$k.Trim()] = $v.Trim()
}
$secret = $envMap['WEBHOOK_SHARED_SECRET']
if (-not $secret) { throw 'WEBHOOK_SHARED_SECRET is empty.' }
if (-not $WaId) { $WaId = 'test-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
if ($Spam) { $Text = 'Earn money fast with crypto, click here https://scam.example' }

$ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

if ($Takeover) {
    $payload = @{
        event = 'message.any'
        payload = @{
            id = $WaId
            from = $ChatId
            to = $ChatId
            fromMe = $true
            source = 'app'
            body = $Text
            timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        }
    } | ConvertTo-Json -Depth 6
    $uri = 'http://localhost:5678/webhook/eg-inbound'
    Write-Host "POST $uri  (human takeover)"
} elseif ($DirectOrchestrator) {
    $payload = @{
        kind = 'user'
        chatId = $ChatId
        text = $Text
        waId = $WaId
        ts = $ts
    } | ConvertTo-Json -Depth 4
    $uri = 'http://localhost:5678/webhook/eg-orchestrator'
    Write-Host "POST $uri  (direct orchestrator)"
} else {
    $payload = @{
        event = 'message'
        payload = @{
            id = $WaId
            from = $ChatId
            fromMe = $false
            body = $Text
            timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        }
    } | ConvertTo-Json -Depth 6
    $uri = 'http://localhost:5678/webhook/eg-inbound'
    Write-Host "POST $uri  (WAHA inbound)"
}

try {
    $r = Invoke-WebRequest -Uri $uri -Method Post -Headers @{ 'X-EG-Token' = $secret } `
        -ContentType 'application/json' -Body $payload -TimeoutSec 180
    Write-Host "HTTP $($r.StatusCode)"
    if ($r.Content) { Write-Host $r.Content }
} catch {
    Write-Host "HTTP $($_.Exception.Response.StatusCode.value__)"
    if ($_.ErrorDetails) { Write-Host $_.ErrorDetails.Message } else { Write-Host $_.Exception.Message }
}
