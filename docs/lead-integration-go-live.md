# Lead integration go-live — PC tunnel → portal.example.com

Runbook for switching the WhatsApp bot's lead forwarding from the developer PC
(Cloudflare quick tunnel) to the production portal. Two systems, one ordering
rule: **deploy and verify the portal first, cut the bot over second, remove the
tunnel last.**

| System | Where | Notes |
|---|---|---|
| Bot | `203.0.113.10` → `https://n8n.example.com` | `/srv/endow-assistant`, compose project `edubot` |
| Portal (production) | `https://portal.example.com` | `/var/www/portal.example.com/Endow-Education/endow-portal`, user `deploy` |
| Portal (developer PC) | `http://127.0.0.1:8000` | interim target, **retired by this runbook** |

Contract reference: `docs/lead-forwarding.md` (bot repo).
Portal release reference: `WHATSAPP_LEAD_INTEGRATION_DEPLOYMENT.md` (portal repo).
Standard deploy procedure: `VPS_SAFE_PULL_DEPLOYMENT.md` (portal repo).

---

## 0. State at the time of writing (2026-11-29)

- The bot forwards leads to the developer PC through a **Cloudflare quick
  tunnel** (`EG_LEAD_API_URL=https://<random>.trycloudflare.com/...`). That host
  changes on every tunnel restart and dies when the PC sleeps.
- `https://portal.example.com/api/integrations/whatsapp/leads` returns
  **`404`** — the integration is not deployed to production yet.
- Two leads exist only in the developer's local portal (`LC-000001`,
  `LC-000002`). Production has none. §5 re-sends them.
- Production `main` was `814ed3b`; the feature branch/commit your devops pull
  must be ahead of it and contain the portal release files listed in
  `WHATSAPP_LEAD_INTEGRATION_DEPLOYMENT.md` §1.

**Security:** the key used by the dev copy was shared in plain text during debugging. **Generate a fresh production key** — do not reuse it.

---

## 1. Portal deploy (devops, on the VPS as `deploy`)

Follow `VPS_SAFE_PULL_DEPLOYMENT.md` §2–§5 unchanged. The only substitutions are
the real path and the migration step:

```bash
APP_DIR=/var/www/portal.example.com/Endow-Education
cd "$APP_DIR/endow-portal"

# 1.1 pre-check: the key must be non-empty BEFORE you pull
php artisan tinker --execute='
$k = (string) config("services.whatsapp_ai.integration_key");
echo $k === "" ? "KEY EMPTY - set WHATSAPP_AI_INTEGRATION_KEY first\n"
               : "key present, length ".strlen($k)."\n";'
```

If empty: add `WHATSAPP_AI_INTEGRATION_KEY=<new random 64 hex>` to
`endow-portal/.env`, then `php artisan config:clear`.

```bash
# 1.2 the WhatsApp lead source must exist and be active
php artisan tinker --execute='
$s = \App\Models\LeadSource::whereRaw("LOWER(name) = ?", ["whatsapp"])->first();
echo $s ? "WhatsApp source id=".$s->id." active=".var_export($s->is_active,true).PHP_EOL
        : "WhatsApp source MISSING - create it in Lead Setup".PHP_EOL;'

# 1.3 branch codes for the bot side (do not assume BD exists)
php artisan tinker --execute='
foreach (\App\Models\Branch::orderBy("id")->get(["id","code","name","is_default"]) as $b) {
    echo $b->id." ".$b->code." ".$b->name.($b->is_default ? " (default)" : "").PHP_EOL; }'
```

Record three values for §4: **key**, **WhatsApp source id**, **branch codes**.

Then the standard deploy (backups → maintenance mode → pull → composer → npm
build → migrate → caches → up):

```bash
cd "$APP_DIR/endow-portal"
PREVIOUS_COMMIT=$(git rev-parse HEAD)
echo "$PREVIOUS_COMMIT" | sudo tee /var/backups/endow-education/previous-commit-wa-integration.txt

php artisan down --retry=60 --refresh=5
git pull --ff-only origin main
composer install --no-dev --prefer-dist --no-interaction --optimize-autoloader
npm ci && npm run build

php artisan migrate --force        # adds leads.external_reference (nullable, indexed)

php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache
php artisan event:cache
php artisan up

# permissions + workers
sudo chown -R deploy:www-data storage bootstrap/cache
sudo chmod -R ug+rwX storage bootstrap/cache
php artisan queue:restart
sudo systemctl reload php8.3-fpm      # confirmed unit on this host: php8.3-fpm.service
```

> `npm run build` is required: `public/build` is generated on the server.

### 1.4 Verify the release (do not skip)

```bash
# column
php artisan tinker --execute='
echo \Illuminate\Support\Facades\Schema::hasColumn("leads","external_reference")
    ? "external_reference present\n" : "MIGRATION MISSING\n";'

# authenticated health — expect {"ok":true,...}
KEY=$(php artisan tinker --execute='echo config("services.whatsapp_ai.integration_key");' | tail -n1)
curl -s -H "Authorization: Bearer $KEY" -H "Accept: application/json" \
     https://portal.example.com/api/integrations/whatsapp/leads

# unauthenticated — expect 401 {"message":"Invalid integration credentials."}
curl -s -o /dev/null -w '%{http_code}\n' \
     https://portal.example.com/api/integrations/whatsapp/leads
```

Then the create/replay/merge/UTF-8 check from
`WHATSAPP_LEAD_INTEGRATION_DEPLOYMENT.md` §5.3 against
`https://portal.example.com` — expect `201` → `200 duplicate` → `200
updated:true` → one row, notes containing a real `·`, no `Â·`. Delete the test
lead afterwards.

**Stop here if anything fails.** The bot keeps writing to the PC tunnel in the
meantime; nothing is lost.

---

## 2. Values the bot needs

| Bot env | Production value | Why |
|---|---|---|
| `EG_LEAD_API_URL` | `https://portal.example.com/api/integrations/whatsapp/leads` | full endpoint, not the host |
| `EG_LEAD_API_TOKEN` | the **new** `WHATSAPP_AI_INTEGRATION_KEY` | must be byte-identical |
| `EG_LEAD_SOURCE_ID` | **empty** | see warning below |
| `EG_LEAD_SOURCE_SLUG` | `whatsapp` | receiver resolves the source by name |
| `EG_LEAD_BRANCH_REF` | the code from §1.3 (`BD`, `KR`, …) | resolved against `branches.code` |
| `EG_LEAD_SYNC_ENABLED` | `true` | master switch |
| `EG_LEAD_SYNC_ON` | `final` | forwards only when the intake completes |
| `EG_LEAD_SYNC_MAX_ATTEMPTS` / `_TIMEOUT_MS` | `4` / `15000` | unchanged |
| `EG_LEAD_INCLUDE_META` / `_STRICT_ENUMS` | `true` / `false` | unchanged |

> ⚠️ **Never copy `EG_LEAD_SOURCE_ID=5` from the dev setup** (it is set there
> because the local `lead_sources` table has no slug column and id 5 happens to
> be `WhatsApp`). Production ids differ; a stale id would attribute every lead
> to the wrong source or be dropped. Leave it empty — the controller falls back
> to the active `WhatsApp` row by name.

---

## 3. Cut the bot over (VPS, `developer@203.0.113.10`)

Do this only after §1.4 passes. New leads that arrive during the change are
queued in `eg_lead_sync` and retried, so no conversation is lost.

```bash
cd /srv/endow-assistant
cp -a .env .env.bak-$(date +%Y%m%d-%H%M%S)

sed -i 's|^EG_LEAD_API_URL=.*|EG_LEAD_API_URL=https://portal.example.com/api/integrations/whatsapp/leads|' .env
sed -i 's|^EG_LEAD_API_TOKEN=.*|EG_LEAD_API_TOKEN=<NEW PRODUCTION KEY>|' .env
sed -i 's|^EG_LEAD_SOURCE_ID=.*|EG_LEAD_SOURCE_ID=|' .env
sed -i 's|^EG_LEAD_BRANCH_REF=.*|EG_LEAD_BRANCH_REF=<CODE FROM 1.3>|' .env
sed -i 's|^EG_LEAD_SYNC_ENABLED=.*|EG_LEAD_SYNC_ENABLED=true|' .env
sed -i 's|^EG_LEAD_SYNC_ON=.*|EG_LEAD_SYNC_ON=final|' .env

# env is read at boot
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env up -d n8n
sleep 20
docker exec edubot-n8n-1 node -e "console.log({
  url: process.env.EG_LEAD_API_URL,
  source_id: JSON.stringify(process.env.EG_LEAD_SOURCE_ID),
  branch: process.env.EG_LEAD_BRANCH_REF,
  enabled: process.env.EG_LEAD_SYNC_ENABLED,
  dry_run: process.env.EG_DRY_RUN })"
```

Keep the old values in `.env.bak-*` for §6 rollback.

### 3.1 Smoke test from the bot host

```bash
SECRET=$(grep '^WEBHOOK_SHARED_SECRET=' .env | cut -d= -f2-)
curl -sS -X POST http://127.0.0.1:5678/webhook/eg-lead-sync \
  -H "X-EG-Token: $SECRET" -H 'Content-Type: application/json' \
  -d '{"student":{"student_id":"8801700007777","full_name":"Cutover Test","phone":"+8801700007777","target_program":"BACHELOR","target_intake":"2027-03","programme_field":"Computer Science","email":"cutover@example.com"},"conversation":{"conversation_id":"8801700007777@c.us","language":"en"},"eligibility":{"category":"ELIGIBLE"}}'
```

Expect `"status":"sent","http_status":201` and a real `remote_lead_id`. A second
identical POST must return `"status":"duplicate"`. Confirm the row in the
production portal (`LC-…`, `source_id` = WhatsApp, notes readable), then delete
that test lead.

### 3.2 Retire the PC tunnel

Only after §3.1 passes:

```powershell
# on the developer PC
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
```

Remove any shortcut/startup entry that relaunches
`scripts/tunnel-portal.ps1`, and leave `EG_LEAD_API_URL` pointing at production.
`scripts/tunnel-portal.ps1` remains in the repo for future local testing but is
no longer part of the live path.

---

## 4. Backfill the two leads that only exist locally

They were written to the developer's portal through the tunnel, so production
has never seen them. The sender is idempotent, so replaying is safe.

```bash
docker exec -i edubot-postgres-1 psql -U edubot -d n8n <<'SQL'
-- eg_lead_sync is an n8n Data Table; its physical name is stable on this host.
update "data_table_user_fLKj0O0JIGXwEVKK"
   set status = 'failed',
       error = 'backfill to production',
       attempt = 0,
       next_retry_ms = (extract(epoch from now()) * 1000)::bigint + 60000
 where reference in ('EG-CD828F4932551001B2321', 'EG-B8ED9AEC4E1CC12B1F0E4');
SQL
```

The slow lane (`EG · 10`, every 5 minutes, one due row per run) replays them
within ~10 minutes. Verify both become `status = 'sent'` and appear in the
production portal. To force it immediately, POST the same body to
`/webhook/eg-lead-sync`; the deterministic `reference` makes it a no-op if the
row already landed.

> If more leads accumulated on the PC between §0 and this cutover, list them
> first: `select reference, student_id, status from "data_table_user_fLKj0O0JIGXwEVKK" order by created_at;`
> and add any `status='sent'` rows whose `remote_lead_id` belongs to the local
> portal to the `where` clause above.

---

## 5. Post-cutover checks

| Check | Command / place | Expected |
|---|---|---|
| Endpoint reachable from the bot container | `docker exec edubot-n8n-1 wget -qO- --header="Authorization: Bearer $KEY" https://portal.example.com/api/integrations/whatsapp/leads` | `ok:true` |
| No row stuck `failed` | `select status, count(*) from "data_table_user_fLKj0O0JIGXwEVKK" group by status;` | only `sent` / `duplicate` |
| New conversation forwards | dry-run intake, then check `eg_lead_sync` | `sent`, 201 |
| Portal shows the lead | `/leads` in the portal | source WhatsApp, notes with `·` and Bangla intact |
| Tunnel gone | `ps aux | grep cloudflared` on the PC | nothing |
| Nothing points at 127.0.0.1 | `grep -E '^EG_LEAD_API_URL=' /srv/endow-assistant/.env` | production URL |

---

## 6. Rollback

| Failure | Action |
|---|---|
| Bot cannot reach production / 401 loop | restore `.env.bak-*`, `up -d n8n`. Rows stay `auth_failed`/`failed` and replay after the fix. |
| Portal deploy is bad | `WHATSAPP_LEAD_INTEGRATION_DEPLOYMENT.md` §7: `git reset --hard` to the recorded commit, `optimize:clear`, caches, `up`. The `external_reference` column is additive — leave it. |
| Wrong source attribution on production leads | clear `EG_LEAD_SOURCE_ID` (must be empty) and replay the affected rows; fix `source_id` in the portal. |
| Need to test against the PC again | run `scripts/tunnel-portal.ps1`, then set `EG_LEAD_API_URL` to its new host (`-RestartTunnel` if one is running). |

A code rollback on the portal does **not** require dropping the column. Dropping
it (`migrate:rollback --step=1`) loses the external references, so retries can
no longer be distinguished from new enquiries.

---

## 7. Gotchas

- **Production ids are not dev ids.** Source `5`, branch `1` and the key are all
  local values. Only the codes/names transfer.
- **The route 404s until the pull, migration and cache rebuild.** If the bot is
  switched early, every row lands `failed` with `endpoint_missing`; harmless but
  noisy, and replayable.
- **Do not import the built workflow JSON without an `id`.** That created a
  duplicate `EG · 02` on 2026-11-29. Use `node tools/deploy-workflows.mjs` on the
  bot host, or check `select name, count(*) from workflow_entity group by name
  having count(*) > 1;` after any import.
- **n8n is pinned to `3.4.1`.** Do not float `latest` without re-running
  `npm test` and `npm run verify` in the bot repo.
- **The portal's `current_status` / `qualification_status` allow-lists differ
  from the bot's enums.** The receiver clamps unknown values; that is expected,
  not an error.
- **`eg_lead_sync` is a Data Table**, so its physical Postgres name
  (`data_table_user_fLKj0O0JIGXwEVKK`) is instance-specific but stable on this
  host. Prefer the n8n UI for one-off edits.

---

## 8. One-page order of operations

1. Portal: set the new key → verify source + branch codes.
2. Portal: backup → maintenance → pull → composer → npm build → migrate → caches → up.
3. Portal: verify column, health (`ok:true`), 401, 201/200/merge/UTF-8.
4. Bot: update the six env values → recreate n8n → confirm inside the container.
5. Bot: smoke test lead → `sent`/201 → confirm it in the portal → delete it.
6. Bot: backfill the two local leads → both `sent`.
7. PC: stop cloudflared; remove its startup entry.
8. Post-checks (§5) → announce go-live.
