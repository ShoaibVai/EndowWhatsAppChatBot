# ============================================================================
#  Update n8n on the local Docker stack and/or the VPS.
#
#  What it does, in order:
#    1. Dumps the n8n Postgres database and archives the n8n data volume.
#    2. Copies .env into the backup folder (it holds N8N_ENCRYPTION_KEY).
#    3. Pulls the pinned n8n image for the main process and the worker.
#    4. Starts the main process first (runs migrations), then the worker.
#    5. Waits for /healthz and prints the running image tags.
#
#  The backup is mandatory: n8n migrations are forward-only. Changing the
#  image tag back to an older version does not undo them.
#
#  Usage:
#    pwsh -File scripts/update-n8n.ps1                 # local + VPS
#    pwsh -File scripts/update-n8n.ps1 -SkipVps        # local only
#    pwsh -File scripts/update-n8n.ps1 -SkipLocal      # VPS only (prompts for SSH password)
#    pwsh -File scripts/update-n8n.ps1 -SkipLocal -SshPassword '<password>'
#
#  SSH uses your key when one is authorised on the VPS. Otherwise it prompts
#  once via SSH_ASKPASS, the same way scripts/tunnel-portal.ps1 does.
# ============================================================================
[CmdletBinding()]
param(
  [string]$TargetVersion = '3.4.1',
  [string]$VpsHost       = '203.0.113.10',
  [string]$VpsUser       = 'developer',
  [string]$VpsDir        = '/srv/endow-assistant',
  [string]$SshPassword,
  [switch]$SkipLocal,
  [switch]$SkipVps
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$stamp     = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path (Get-Location) "backups/n8n-update-$stamp"
$localCompose = @('--env-file', '.env', '-f', 'docker-compose.yml', '-f', 'docker-compose.local.yml')

function Assert-Files {
  foreach ($f in @('.env', 'docker-compose.yml', 'docker-compose.local.yml', 'docker-compose.vps.yml')) {
    if (-not (Test-Path $f)) { throw "Missing $f. Run this from the repo root." }
  }
}

function Invoke-Docker([string[]]$dockerArgs) {
  & docker @dockerArgs
  if ($LASTEXITCODE -ne 0) { throw "docker $($dockerArgs -join ' ') failed (exit $LASTEXITCODE)" }
}

function Wait-N8nHealth([string[]]$compose, [int]$Attempts = 40) {
  for ($i = 1; $i -le $Attempts; $i++) {
    Start-Sleep -Seconds 3
    $out = & docker compose @compose exec -T n8n wget -qO- http://127.0.0.1:5678/healthz 2>$null
    if ($LASTEXITCODE -eq 0 -and "$out" -match 'ok') {
      Write-Host "  healthz: $out"
      return
    }
    Write-Host "  waiting for n8n health ($i/$Attempts)..."
  }
  throw 'n8n did not become healthy. Check: docker compose logs n8n'
}

function Show-Images([string[]]$compose) {
  Write-Host ''
  Invoke-Docker (@('compose') + $compose + @('images', 'n8n', 'n8n-worker'))
  Invoke-Docker (@('compose') + $compose + @('ps', 'n8n', 'n8n-worker'))
}

# ---------------------------------------------------------------------------
#  Local
# ---------------------------------------------------------------------------
function Update-Local {
  Write-Host ''
  Write-Host '== Local Docker stack =='
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

  $postgresId = (& docker compose @localCompose ps -q postgres 2>$null)
  if ($postgresId) {
    Write-Host '  backing up Postgres...'
    $dump = Join-Path $backupDir 'n8n.sql.gz'
    # gzip inside the container, then copy the binary file out. This avoids
    # Windows text-encoding changes corrupting the dump.
    & docker compose @localCompose exec -T postgres sh -c 'pg_dump -U edubot -d n8n | gzip > /tmp/n8n.sql.gz'
    if ($LASTEXITCODE -ne 0) { throw 'Local pg_dump failed' }
    & docker compose @localCompose cp postgres:/tmp/n8n.sql.gz $dump
    if ($LASTEXITCODE -ne 0) { throw 'Local pg_dump copy failed' }
    & docker compose @localCompose exec -T postgres rm -f /tmp/n8n.sql.gz | Out-Null
  } else {
    Write-Warning 'Postgres is not running; no local database dump taken.'
  }

  $n8nVol = (& docker volume ls -q --filter 'label=com.docker.compose.project=edubot' --filter 'label=com.docker.compose.volume=n8n_data' 2>$null)
  if ($n8nVol) {
    Write-Host "  archiving n8n volume ($n8nVol)..."
    & docker run --rm -v "${n8nVol}:/s:ro" -v "$($backupDir):/b" alpine tar czf /b/n8n-data.tgz -C /s .
    if ($LASTEXITCODE -ne 0) { throw 'Local n8n volume archive failed' }
  } else {
    Write-Warning 'n8n_data volume not found; no volume archive taken.'
  }

  Copy-Item '.env' (Join-Path $backupDir 'env.backup') -Force
  Write-Host "  backup: $backupDir"

  Write-Host '  stopping worker and main process...'
  Invoke-Docker (@('compose') + $localCompose + @('stop', 'n8n-worker', 'n8n'))

  Write-Host "  pulling n8n $TargetVersion..."
  Invoke-Docker (@('compose') + $localCompose + @('pull', 'n8n', 'n8n-worker'))

  Write-Host '  starting main process (migrations run here)...'
  Invoke-Docker (@('compose') + $localCompose + @('up', '-d', 'n8n'))
  Wait-N8nHealth $localCompose

  Write-Host '  starting worker...'
  Invoke-Docker (@('compose') + $localCompose + @('up', '-d', 'n8n-worker'))
  Show-Images $localCompose
}

# ---------------------------------------------------------------------------
#  VPS
# ---------------------------------------------------------------------------
function Update-Vps {
  Write-Host ''
  Write-Host "== VPS $VpsUser@${VpsHost}:$VpsDir =="

  $sshBase = @('-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15', "$VpsUser@$VpsHost")
  $keyAuth = $false
  & ssh @sshBase -o BatchMode=yes -o PreferredAuthentications=publickey 'true' 2>$null
  if ($LASTEXITCODE -eq 0) { $keyAuth = $true }

  $askpass = $null
  if (-not $keyAuth) {
    $plain = $SshPassword
    if (-not $plain) {
      $sec = Read-Host "SSH password for $VpsUser@$VpsHost" -AsSecureString
      if (-not $sec) { throw 'No password supplied and no SSH key is authorised.' }
      $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
                 [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    }
    $askpass = Join-Path $env:TEMP ("eg-askpass-{0}.cmd" -f ([guid]::NewGuid().ToString('N')))
    " @echo off`r`necho $plain" | Set-Content -Path $askpass -Encoding ASCII
    $env:SSH_ASKPASS = $askpass
    $env:SSH_ASKPASS_REQUIRE = 'force'
    $env:DISPLAY = 'localhost:0'
    $plain = $null
  }

  $remoteBackup = "backups/n8n-update-$stamp"
  try {
    # 1. Backup remote files, database and n8n volume before replacing anything.
    $remoteBackupScript = @"
set -e
cd '$VpsDir'
mkdir -p '$remoteBackup'
cp -a docker-compose.yml docker-compose.vps.yml .env '$remoteBackup'/
docker exec edubot-postgres-1 pg_dump -U edubot -d n8n | gzip > '$remoteBackup/n8n.sql.gz'
docker run --rm -v edubot_n8n_data:/s:ro -v "`$PWD/${remoteBackup}:/b" alpine tar czf /b/n8n-data.tgz -C /s .
ls -lh '$remoteBackup'
"@
    Write-Host '  backing up VPS database, volume and compose files...'
    & ssh @sshBase $remoteBackupScript
    if ($LASTEXITCODE -ne 0) { throw "VPS backup failed (exit $LASTEXITCODE)" }

    # 2. Copy the updated compose files.
    Write-Host '  copying compose files...'
    & scp @('-o', 'StrictHostKeyChecking=accept-new', 'docker-compose.yml', 'docker-compose.vps.yml', "$($VpsUser)@$($VpsHost):$VpsDir/")
    if ($LASTEXITCODE -ne 0) { throw "scp failed (exit $LASTEXITCODE)" }

    # 3. Stop both, start main (migrations), wait, then start worker.
    $remoteUpdate = @"
set -e
cd '$VpsDir'
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env stop n8n-worker n8n
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env pull n8n n8n-worker
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env up -d n8n
for i in `$(seq 1 40); do
  sleep 3
  if docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env exec -T n8n wget -qO- http://127.0.0.1:5678/healthz | grep -q ok; then
    echo "healthz: ok"
    break
  fi
  echo "waiting for n8n health (`$i/40)..."
  if [ "`$i" = "40" ]; then echo "n8n did not become healthy"; exit 1; fi
done
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env up -d n8n-worker
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env images n8n n8n-worker
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env ps n8n n8n-worker
"@
    Write-Host '  pulling and restarting VPS n8n...'
    & ssh @sshBase $remoteUpdate
    if ($LASTEXITCODE -ne 0) { throw "VPS update failed (exit $LASTEXITCODE)" }

    Write-Host ''
    Write-Host "VPS backup: $VpsDir/$remoteBackup"
    Write-Host 'Rollback (only if the update fails):'
    Write-Host "  ssh $VpsUser@$VpsHost"
    Write-Host "  cd $VpsDir"
    Write-Host "  docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env stop n8n-worker n8n"
    Write-Host "  gunzip -c $remoteBackup/n8n.sql.gz | docker exec -i edubot-postgres-1 psql -U edubot -d n8n"
    Write-Host "  cp $remoteBackup/docker-compose.yml $remoteBackup/docker-compose.vps.yml ."
    Write-Host "  docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env up -d n8n n8n-worker"
  } finally {
    if ($askpass -and (Test-Path $askpass)) { Remove-Item $askpass -Force }
  }
}

Assert-Files

if (-not $SkipLocal) { Update-Local }
if (-not $SkipVps)   { Update-Vps }

Write-Host ''
Write-Host "Done. Backups: $backupDir (local)" -ForegroundColor Green
Write-Host 'Keep N8N_ENCRYPTION_KEY with the database dump. A database backup without it cannot decrypt credentials.'
