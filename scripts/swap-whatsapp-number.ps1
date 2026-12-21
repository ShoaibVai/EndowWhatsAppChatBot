# ============================================================================
#  Swap the WhatsApp number / account the bot runs on.
#
#  The bot has no number of its own. The number lives only as the WAHA session
#  named `default`, so changing it means re-linking that session. n8n, the
#  workflows, the CRM sync and the duty-hours schedule do not change.
#
#  What this script does, in order:
#    1. Reads the live session: number, display name, status.
#    2. (apply) Backs up the WAHA session volume and the n8n database.
#    3. (apply) Logs out and deletes session `default`, releasing the number.
#    4. (apply) Recreates and starts it so WAHA shows a QR code.
#    5. (apply) Waits for the scan, then prints the new number once WORKING.
#
#  Without -Apply it only reads the current session and prints the plan. It
#  never touches the live session unless you pass -Apply, so it is safe to run
#  at any time.
#
#  Usage:
#    pwsh -File scripts/swap-whatsapp-number.ps1                  # preflight only
#    pwsh -File scripts/swap-whatsapp-number.ps1 -Apply           # do the swap
#    pwsh -File scripts/swap-whatsapp-number.ps1 -Apply -WaitMinutes 20
#
#  After -Apply, open https://waha.example.com/dashboard, log in with
#  WAHA_DASHBOARD_USERNAME / WAHA_DASHBOARD_PASSWORD from the server's .env,
#  and scan the QR shown for session `default` with the new phone.
#
#  SSH uses your key when one is authorised on the VPS. Otherwise it prompts
#  once via SSH_ASKPASS, the same way scripts/update-n8n.ps1 does.
#
#  Runbook: docs/number-swap.md
# ============================================================================
[CmdletBinding()]
param(
  [switch]$Apply,
  [switch]$SkipBackup,
  [int]$WaitMinutes = 15,
  [string]$VpsHost    = '203.0.113.10',
  [string]$VpsUser    = 'deploy',
  [string]$VpsDir     = '/srv/endow-assistant',
  [string]$SshPassword
)

$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------------------
#  Remote payload. Runs on the server; $1 is the mode (preflight|apply).
#  Kept as a single quoted here-string so nothing is interpolated locally;
#  the app directory and wait time are passed as arguments/env.
# ---------------------------------------------------------------------------
$bash = @'
set -u
MODE="${1:-preflight}"
APP="${EG_APP_DIR:?}"
WAIT="${EG_WAIT_SECONDS:-900}"

cd "$APP" || { echo "FATAL: cannot cd to $APP"; exit 2; }
K=$(grep -E '^WAHA_API_KEY=' .env 2>/dev/null | cut -d= -f2-)
[ -n "${K:-}" ] || { echo "FATAL: WAHA_API_KEY missing from $APP/.env"; exit 2; }

PORT=$(docker port edubot-waha-1 3000/tcp 2>/dev/null | head -1 | sed 's/.*://')
[ -n "${PORT:-}" ] || PORT=3010
API="http://127.0.0.1:$PORT/api"

get()  { curl -s -m 20 -H "X-Api-Key: $K" "$API$1"; }
post() {
  if [ -n "${2:-}" ]; then
    curl -s -m 20 -X POST -H "X-Api-Key: $K" -H 'Content-Type: application/json' -d "$2" "$API$1"
  else
    curl -s -m 20 -X POST -H "X-Api-Key: $K" -H 'Content-Type: application/json' "$API$1"
  fi
}
del() { curl -s -m 20 -X DELETE -H "X-Api-Key: $K" "$API$1"; }

json_field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" | head -1; }
status_of()  { get /sessions/default | json_field status; }
number_of()  { get /sessions/default | json_field 'id' | sed 's/@c\.us$//'; }

echo "PORT=$PORT"

if [ "$MODE" = "preflight" ]; then
  echo "SESSIONS=$(get /sessions | tr -d '\n')"
  echo "BACKUPS=$(ls -1d backups/number-swap-* 2>/dev/null | tail -5 | tr '\n' ' ')"
  echo "WORKFLOWS=$(docker exec edubot-postgres-1 psql -U edubot -d n8n -t -A -c \
    'select count(*) from workflow_entity where "activeVersionId" is not null;' 2>/dev/null | tr -d ' ')"
  exit 0
fi

# ---------------------------------------------------------------------------
#  Apply
# ---------------------------------------------------------------------------
CUR=$(number_of)
CURNAME=$(get /sessions/default | json_field pushName)
echo "current number: ${CUR:-<none>} (${CURNAME:-unknown})"

if [ "${SKIP_BACKUP:-0}" != "1" ]; then
  stamp=$(date +%Y%m%d-%H%M%S)
  b="backups/number-swap-$stamp"
  mkdir -p "$b"
  echo "step 1/5  backing up session volume and database -> $b"
  docker run --rm -v edubot_waha_sessions:/s:ro -v "$APP/$b:/b" alpine tar czf /b/waha-sessions.tgz -C /s . \
    || { echo "FATAL: session volume backup failed; aborting before logout"; exit 3; }
  docker exec edubot-postgres-1 pg_dump -U edubot -d n8n | gzip > "$b/n8n.sql.gz" \
    || { echo "FATAL: database backup failed; aborting before logout"; exit 3; }
  {
    echo "backup=$b"
    echo "taken=$(date -Is)"
    echo "previous number=${CUR:-none} (${CURNAME:-unknown})"
  } > "$b/README.txt"
  [ -s "$b/waha-sessions.tgz" ] || { echo "FATAL: session archive is empty; aborting"; exit 3; }
  echo "          $b : $(du -h "$b/waha-sessions.tgz" | cut -f1) sessions, $(du -h "$b/n8n.sql.gz" | cut -f1) database"
else
  echo "step 1/5  backup skipped (-SkipBackup)"
fi

echo "step 2/5  logging out session default (releases ${CUR:-the current number})"
post /sessions/default/logout >/dev/null 2>&1 || true
sleep 2

echo "step 3/5  deleting session default"
del /sessions/default >/dev/null 2>&1 || true
sleep 2
echo "          status now: $(status_of || echo 'absent')"

echo "step 4/5  recreating session default"
post /sessions '{"name":"default"}' >/dev/null
sleep 3
post /sessions/default/start >/dev/null 2>&1 || true
sleep 3

echo "step 5/5  waiting up to ${WAIT}s for the new phone to scan"
echo "          OPEN THIS NOW: https://waha.example.com/dashboard"
echo "          session: default   (QR refreshes about every 20s)"
elapsed=0
last=""
while [ "$elapsed" -lt "$WAIT" ]; do
  s=$(status_of || echo unknown)
  if [ "$s" != "$last" ]; then echo "          [${elapsed}s] status: $s"; last="$s"; fi
  if [ "$s" = "WORKING" ]; then
    NEW=$(number_of)
    NEWNAME=$(get /sessions/default | json_field pushName)
    echo "RESULT=WORKING"
    echo "NEW_NUMBER=${NEW:-unknown}"
    echo "NEW_NAME=${NEWNAME:-unknown}"
    exit 0
  fi
  sleep 5
  elapsed=$((elapsed + 5))
done
echo "RESULT=TIMEOUT"
echo "The session is still not WORKING. Scan again from the dashboard, or rerun"
echo "this script; the QR is shown as long as the session exists."
exit 4
'@

# ---------------------------------------------------------------------------
#  SSH plumbing
# ---------------------------------------------------------------------------
$sshTarget = "$VpsUser@$VpsHost"
$sshOpts   = @('-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15')

& ssh @sshOpts -o BatchMode=yes -o PreferredAuthentications=publickey $sshTarget 'true' 2>$null
$keyAuth = ($LASTEXITCODE -eq 0)

if (-not $keyAuth) {
  $plain = $SshPassword
  if (-not $plain) {
    $sec = Read-Host "SSH password for $sshTarget" -AsSecureString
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
  $sshOpts += @('-o', 'PreferredAuthentications=password')
}

function Send-Request {
  param([string]$Payload, [string]$Mode)
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Payload))
  $skip = if ($SkipBackup) { '1' } else { '0' }
  $remote = "echo $b64 | base64 -d > /tmp/eg-swap.sh && " +
            "EG_APP_DIR='$VpsDir' EG_WAIT_SECONDS=$($WaitMinutes * 60) SKIP_BACKUP=$skip " +
            "bash /tmp/eg-swap.sh '$Mode'; rc=`$?; rm -f /tmp/eg-swap.sh; exit `$rc"
  # Let the remote output stream to the console; return only the exit code.
  & ssh @sshOpts $sshTarget $remote | Out-Host
  return $LASTEXITCODE
}

# ---------------------------------------------------------------------------
#  Preflight
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host "== WAHA session on $sshTarget =="

# The payload travels base64-encoded so no quoting survives the SSH hop.
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($bash))
$remotePre = "echo $b64 | base64 -d > /tmp/eg-swap.sh && EG_APP_DIR='$VpsDir' bash /tmp/eg-swap.sh preflight; rc=`$?; rm -f /tmp/eg-swap.sh; exit `$rc"
$out = & ssh @sshOpts $sshTarget $remotePre 2>&1
$rc  = $LASTEXITCODE
$lines = @($out)

$sessionsRaw = ($lines | Where-Object { $_ -like 'SESSIONS=*' }) -join ''
$backupsRaw  = ($lines | Where-Object { $_ -like 'BACKUPS=*' }) -join ''
$wfRaw       = ($lines | Where-Object { $_ -like 'WORKFLOWS=*' }) -join ''

if ($rc -ne 0 -or -not $sessionsRaw) {
  Write-Host '  could not read the session from the server:' -ForegroundColor Red
  $lines | ForEach-Object { Write-Host "    $_" }
  throw 'Preflight failed.'
}

$sessions = @(($sessionsRaw -replace '^SESSIONS=', '') | ConvertFrom-Json)
$active   = @($sessions | Where-Object { $_.name -eq 'default' })

if (-not $active) {
  Write-Host '  no session named "default" exists (the bot will create/hold one on start)' -ForegroundColor Yellow
} else {
  $s = $active[0]
  $num = ($s.me.id -replace '@c\.us$', '')
  Write-Host ("  session   : {0}" -f $s.name)
  Write-Host ("  number    : {0}" -f $num)
  Write-Host ("  name      : {0}" -f $s.me.pushName)
  Write-Host ("  status    : {0}" -f $s.status) -ForegroundColor ($(if ($s.status -eq 'WORKING') { 'Green' } else { 'Yellow' }))
}
$wfCount = (($wfRaw -replace '^WORKFLOWS=', '') -replace '\s', '')
Write-Host ("  workflows : {0} active in n8n (unchanged by a number swap)" -f $(if ($wfCount) { $wfCount } else { '?' }))
$bk = (($backupsRaw -replace '^BACKUPS=', '') -replace '\s+$', '')
Write-Host ("  backups   : {0}" -f $(if ($bk) { $bk } else { 'none yet' }))

if (-not $Apply) {
  Write-Host ''
  Write-Host '  This was a read-only preflight. To perform the swap, run:' -ForegroundColor Cyan
  Write-Host '    pwsh -File scripts/swap-whatsapp-number.ps1 -Apply'
  Write-Host ''
  Write-Host '  It will: back up the session volume + database, log out and delete'
  Write-Host '  the default session, recreate it, then wait for you to scan the QR'
  Write-Host '  with the new phone at https://waha.example.com/dashboard.'
  Write-Host ''
  Write-Host '  Full runbook: docs/number-swap.md'
  exit 0
}

# ---------------------------------------------------------------------------
#  Apply
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== Swapping the WhatsApp number ==' -ForegroundColor Yellow
Write-Host '  Keep the new phone ready. The QR appears after step 4.' -ForegroundColor Yellow
Write-Host ''

$rc2 = Send-Request -Payload $bash -Mode 'apply'

if ($rc2 -eq 0) {
  Write-Host ''
  Write-Host '  The new number is linked and the session is WORKING.' -ForegroundColor Green
  Write-Host '  Next: send a WhatsApp message from another phone to the new number.'
  Write-Host '  The bot should answer within a few seconds. Watch it with:'
  Write-Host "    ssh $sshTarget `"cd $VpsDir && docker exec edubot-postgres-1 psql -U edubot -d n8n -c \"select * from data_table_user_xO2TWoUL9hcALvS2 order by created_ms desc limit 10;\"`""
  exit 0
}

Write-Host ''
Write-Host "  Swap did not complete cleanly (exit $rc2)." -ForegroundColor Red
Write-Host '  The session can be scanned again from https://waha.example.com/dashboard,'
Write-Host '  or the previous state restored from the newest backups/number-swap-* folder.'
Write-Host '  See docs/number-swap.md, section "If something goes wrong".'
exit $rc2
