# ============================================================================
#  Run EG · 00 Setup once through the main n8n process.
#  The Data Table module is disabled in `n8n execute` CLI mode, so setup uses
#  the secret webhook instead.
#
#  Run: pwsh ./scripts/run-setup.ps1
# ============================================================================
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$compose = @('-f', 'docker-compose.yml', '-f', 'docker-compose.local.yml')
if (Test-Path '.env') { $compose = @('--env-file', '.env') + $compose }

$envMap = @{}
Get-Content '.env' | Where-Object { $_ -match '^\s*[A-Za-z0-9_]+\s*=' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    $envMap[$k.Trim()] = $v.Trim()
}
$secret = $envMap['WEBHOOK_SHARED_SECRET']
if (-not $secret) { throw 'WEBHOOK_SHARED_SECRET is empty.' }

$row = (docker compose @compose exec -T postgres psql -U edubot -d n8n -t -A -F '|' `
    -c "select id, name from workflow_entity where name = 'EG · 00 Setup';" | Where-Object { $_ -match '\|' }).Trim()
if (-not $row) { throw 'EG · 00 Setup not found. Import workflows first.' }
$id = ($row -split '\|', 2)[0]

Write-Host "Publishing setup $id and restarting n8n..."
docker compose @compose exec -T n8n n8n publish:workflow --id=$id | Out-Null
docker compose @compose restart n8n | Out-Null
Start-Sleep -Seconds 10

Write-Host "Calling /webhook/eg-setup..."
try {
    $r = Invoke-WebRequest -Uri 'http://localhost:5678/webhook/eg-setup' -Method Post `
        -Headers @{ 'X-EG-Token' = $secret } -ContentType 'application/json' -Body '{}' -TimeoutSec 240
    Write-Host "HTTP $($r.StatusCode)"
    Write-Host $r.Content
} finally {
    Write-Host "Unpublishing setup..."
    docker compose @compose exec -T n8n n8n unpublish:workflow --id=$id | Out-Null
    docker compose @compose restart n8n | Out-Null
}

Write-Host "Setup complete. Verify the row counts in docs/operations.md."
