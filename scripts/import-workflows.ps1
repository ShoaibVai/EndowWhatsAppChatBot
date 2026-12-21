# ============================================================================
#  Import and publish the Endow workflows.
#  Fresh install by default. Use -Force to retire existing EG · workflows first.
#
#  Run: pwsh ./scripts/import-workflows.ps1
#       pwsh ./scripts/import-workflows.ps1 -Force
# ============================================================================
[CmdletBinding()]
param([switch]$Force)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$compose = @('-f', 'docker-compose.yml', '-f', 'docker-compose.local.yml')
if (Test-Path '.env') { $compose = @('--env-file', '.env') + $compose }

function Psql([string]$sql) {
    docker compose @compose exec -T postgres psql -U edubot -d n8n -t -A -F '|' -c $sql
}
function N8n([string[]]$args) {
    docker compose @compose exec -T n8n n8n @args
}

$existing = @(Psql "select id, name from workflow_entity where name like 'EG · %';" | Where-Object { $_ -match '\|' })
if ($existing.Count -gt 0 -and -not $Force) {
    Write-Host "EG workflows already exist. Re-run with -Force to retire them and import fresh copies."
    Write-Host "Existing:"
    $existing | ForEach-Object { Write-Host "  $_" }
    exit 1
}

if ($Force -and $existing.Count -gt 0) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    Write-Host "Retiring $($existing.Count) existing EG workflows..."
    foreach ($row in $existing) {
        $id, $name = $row -split '\|', 2
        N8n @('unpublish:workflow', "--id=$id") | Out-Null
        Psql "update workflow_entity set name = '$name (old $stamp)' where id = '$id';" | Out-Null
    }
    Write-Host "Restarting n8n to free webhook paths..."
    docker compose @compose restart n8n | Out-Null
    Start-Sleep -Seconds 10
}

Write-Host "Importing workflow JSON..."
$files = Get-ChildItem 'n8n/workflows/eg-*.json' | Sort-Object Name
foreach ($f in $files) {
    N8n @('import:workflow', "--input=/workflows/$($f.Name)") | Out-Null
    Write-Host "  $($f.Name)"
}

$rows = @(Psql "select id, name from workflow_entity where name like 'EG · %';" | Where-Object { $_ -match '\|' })
$byName = @{}
foreach ($row in $rows) {
    $id, $name = $row -split '\|', 2
    $byName[$name] = $id
}

$runtime = @(
    'EG · 01 Inbound', 'EG · 02 Orchestrator', 'EG · 03 Extract',
    'EG · 04 Eligibility', 'EG · 05 Assign', 'EG · 06 Reply',
    'EG · 07 Sweeper', 'EG · 08 Ops', 'EG · 09 Admin'
)

foreach ($name in $runtime) {
    if (-not $byName.ContainsKey($name)) { throw "Missing imported workflow: $name" }
    N8n @('publish:workflow', "--id=$($byName[$name])") | Out-Null
    Write-Host "  published $name"
}

$opsId = $byName['EG · 08 Ops']
$sql = @"
update workflow_entity
set settings = (coalesce(settings, '{}'::json)::jsonb || '{"errorWorkflow":"$opsId"}'::jsonb)::json
where name like 'EG · %'
  and name not like '%Setup%'
  and name not like '%Ops%'
  and active = true;
"@
$sql | docker compose @compose exec -T postgres psql -U edubot -d n8n | Out-Null
Write-Host "  error workflow -> EG · 08 Ops ($opsId)"

Write-Host "Restarting n8n so webhooks register..."
docker compose @compose restart n8n | Out-Null
Start-Sleep -Seconds 10

Write-Host ""
Write-Host "Runtime workflows are published."
Write-Host "Next: run setup once with  pwsh ./scripts/run-setup.ps1"
