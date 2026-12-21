# ============================================================================
#  Publish the local Endow portal (php artisan serve on 127.0.0.1:8000) through
#  a Cloudflare quick tunnel, then point the VPS n8n at it and restart n8n.
#
#  Runs cloudflared as a detached process, so it keeps running after this
#  script (and the shell that started it) exits.
#
#  Usage:
#    pwsh -File scripts/tunnel-portal.ps1
#    pwsh -File scripts/tunnel-portal.ps1 -PortalUrl http://127.0.0.1:8000
#    pwsh -File scripts/tunnel-portal.ps1 -NoVpsUpdate     # tunnel only
#
#  SSH: uses your key when one is authorised on the VPS. Otherwise it prompts
#  for the password once and feeds it through SSH_ASKPASS.
# ============================================================================
[CmdletBinding()]
param(
  [string]$PortalUrl = 'http://127.0.0.1:8000',
  [string]$VpsHost   = '203.0.113.10',
  [string]$VpsUser   = 'deploy',
  [string]$VpsDir    = '/srv/endow-assistant',
  [switch]$NoVpsUpdate,
  [int]$WaitSeconds  = 60,
  # Optional: SSH password for unattended runs. Prefer an authorised SSH key.
  [string]$SshPassword,
  # Replace a cloudflared process that is already publishing this portal.
  [switch]$RestartTunnel
)

$ErrorActionPreference = 'Stop'

function Find-Cloudflared {
  $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  foreach ($p in @(
      'C:\Program Files (x86)\cloudflared\cloudflared.exe',
      'C:\Program Files\cloudflared\cloudflared.exe')) {
    if (Test-Path $p) { return $p }
  }
  throw 'cloudflared not found. Install it: winget install Cloudflare.cloudflared'
}

$cf     = Find-Cloudflared
$logDir = Join-Path $env:TEMP 'eg-portal-tunnel'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$outLog = Join-Path $logDir 'cloudflared.out.log'
$errLog = Join-Path $logDir 'cloudflared.err.log'

$running = Get-Process cloudflared -ErrorAction SilentlyContinue
if ($running -and -not $RestartTunnel) {
  throw "cloudflared already running (pid $($running.Id -join ', ')). Re-run with -RestartTunnel to replace it."
}
if ($running) { $running | Stop-Process -Force; Start-Sleep -Seconds 2 }

Remove-Item $outLog, $errLog -ErrorAction SilentlyContinue

# --- 1. start the tunnel detached -------------------------------------------
$proc = Start-Process -FilePath $cf `
  -ArgumentList @('tunnel', '--url', $PortalUrl, '--no-autoupdate') `
  -RedirectStandardOutput $outLog -RedirectStandardError $errLog `
  -WindowStyle Hidden -PassThru

Write-Host "cloudflared started (pid $($proc.Id)) -> $PortalUrl"

# --- 2. wait for the public hostname ----------------------------------------
$host_ = $null
$deadline = (Get-Date).AddSeconds($WaitSeconds)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 750
  if ($proc.HasExited) { throw "cloudflared exited early; see $errLog" }
  $text = (Get-Content $errLog -Raw -ErrorAction SilentlyContinue) + "`n" + (Get-Content $outLog -Raw -ErrorAction SilentlyContinue)
  $m = [regex]::Match([string]$text, 'https://[a-z0-9-]+\.trycloudflare\.com')
  if ($m.Success) { $host_ = $m.Value; break }
}
if (-not $host_) { throw "No trycloudflare URL after $WaitSeconds s; see $errLog" }

Write-Host "Tunnel URL: $host_"

# --- 3. health check through the tunnel -------------------------------------
if (-not (Test-Path (Join-Path $PSScriptRoot '..\.env'))) {
  Write-Warning 'Cannot locate .env; skipping authenticated health probe.'
} else {
  $key = (Get-Content (Join-Path $PSScriptRoot '..\.env') |
          Where-Object { $_ -match '^EG_LEAD_API_TOKEN=' } |
          Select-Object -First 1) -replace '^EG_LEAD_API_TOKEN=', ''
  if ($key) {
    try {
      $r = Invoke-RestMethod -Uri "$host_/api/integrations/whatsapp/leads" -TimeoutSec 30 `
            -Headers @{ Authorization = "Bearer $key"; Accept = 'application/json' }
      Write-Host "Health via tunnel: ok=$($r.ok)"
    } catch {
      Write-Warning "Health probe failed through the tunnel: $($_.Exception.Message)"
    }
  }
}

if ($NoVpsUpdate) {
  Write-Host "VPS not updated. Set EG_LEAD_API_URL=$host_/api/integrations/whatsapp/leads manually."
  return
}

# --- 4. push the URL to the VPS and recreate n8n ----------------------------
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

try {
  $remote = @"
cd $VpsDir || exit 1
sed -i "s|^EG_LEAD_API_URL=.*|EG_LEAD_API_URL=$host_/api/integrations/whatsapp/leads|" .env
grep -E '^EG_LEAD_(SYNC_ENABLED|API_URL|SOURCE_ID)=' .env
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env up -d n8n
"@
  & ssh @sshBase $remote
  if ($LASTEXITCODE -ne 0) { throw "Remote update failed (exit $LASTEXITCODE)" }
} finally {
  if ($askpass -and (Test-Path $askpass)) { Remove-Item $askpass -Force }
}

Write-Host ""
Write-Host "Done. n8n forwards leads to: $host_/api/integrations/whatsapp/leads"
Write-Host "Keep this PC awake; the tunnel lives in pid $($proc.Id)."
