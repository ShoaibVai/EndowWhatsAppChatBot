# VPS deployment — 203.0.113.10

Live instance of the Endow admissions assistant. Complements the generic
quick-start in `README.md` with the specifics of this host.

## Host

| Item | Value |
|---|---|
| Host | `203.0.113.10` (`endow-vps-01`), Ubuntu 24.04.5 LTS |
| IPv6 | `2001:db8::10` |
| App dir | `/srv/endow-assistant` |
| Compose project | `edubot` (name kept on purpose — volumes are `edubot_*`) |
| TLS | **host nginx** + certbot — the bundled Caddy container is disabled |
| Resources | 4 vCPU, 15 GB RAM, 109 GB free |

## Ports

| Service | Bind | Public |
|---|---|---|
| n8n | `127.0.0.1:5678` | `https://n8n.example.com` |
| WAHA | `127.0.0.1:3010` → container `3000` | `https://waha.example.com` |
| Postgres | internal network only | — |

Port `3000` on the host is already used by an unrelated Next.js app, hence
WAHA on `3010`. Caddy is not started (profile `production-only`).

## Lead forwarding target

Since 2026-11-29 the bot forwards leads to the **Endow Connect portal running on
a developer PC**, not to a host on this VPS. The PC portal is
`php artisan serve` on `http://127.0.0.1:8000`, published through a Cloudflare
quick tunnel:

```powershell
# on the PC, inside the portal checkout
cloudflared tunnel --url http://127.0.0.1:8000
```

VPS `.env` values in force:

| Key | Value |
|---|---|
| `EG_LEAD_SYNC_ENABLED` | `true` |
| `EG_LEAD_API_URL` | `https://<quick-tunnel-host>/api/integrations/whatsapp/leads` |
| `EG_LEAD_API_TOKEN` | the portal's `WHATSAPP_AI_INTEGRATION_KEY` |
| `EG_LEAD_SOURCE_ID` | `5` (`WhatsApp` in the portal's `lead_sources`) |
| `EG_LEAD_SOURCE_SLUG` | `whatsapp` |

Portal side: `WHATSAPP_AI_INTEGRATION_KEY` **must be non-empty** — an empty value
makes the middleware 401 every lead. `lead_sources` has no slug column; the
receiver matches `source_id` first and falls back to an active `WhatsApp` row.

**Quick-tunnel URLs rotate on every restart.** Use the launcher instead of
running `cloudflared` by hand — it detaches, scrapes the new hostname, rewrites
the VPS `.env` and recreates n8n:

```powershell
pwsh -File scripts/tunnel-portal.ps1            # prompts for the VPS password
pwsh -File scripts/tunnel-portal.ps1 -RestartTunnel
```

It refuses to start a second tunnel unless `-RestartTunnel` is passed, and uses
an authorised SSH key when one exists (otherwise it asks once via
`SSH_ASKPASS`).

Manual fallback when the URL changes:

```bash
cd /srv/endow-assistant
sed -i "s|^EG_LEAD_API_URL=.*|EG_LEAD_API_URL=https://NEW-HOST/api/integrations/whatsapp/leads|" .env
docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env up -d n8n
```

While the tunnel is down, forwards fail and land in `eg_lead_sync` as `failed`
with `next_retry_ms` set; they resume when the same URL is reachable again or on
manual replay (`docs/lead-forwarding.md` §9). Conversations are unaffected.

Verified end-to-end on 2026-11-29: test lead → `201`, portal `leads` id 1,
`source_id=5`, `eg_lead_sync.status=sent`; replay of the same body →
`duplicate`, still one lead.

> This tunnel wiring is **interim**. The production cutover — pulling the portal
> release on the VPS and repointing `EG_LEAD_API_URL` at
> `https://portal.example.com` — is documented in
> `docs/lead-integration-go-live.md`.

## Files

- `docker-compose.yml` — unchanged upstream stack
- `docker-compose.vps.yml` — this host: Caddy off, loopback ports, n8n `3.4.1`
  pin, lead-forwarding env passthrough
- `.env` — production secrets, mode `600`, **not** in git
- nginx: `/etc/nginx/sites-available/{n8n,waha}.example.com` (symlinked in
  `sites-enabled`)

## Queue mode and the Postgres mirror

The base compose file runs n8n in **queue mode**:

- `redis` is the Bull queue broker (internal network only).
- `n8n` serves the editor and webhooks.
- `n8n-worker` executes jobs with `--concurrency=10`; scale with
  `eg up -d --scale n8n-worker=3`.
- Both processes share `x-n8n-environment`, so the encryption key, database and
  every `EG_*` variable stay identical. `N8N_RUNNERS_ENABLED=true`.

The VPS override pins both services to the same n8n image. Do not pin only one.

`db/migrations/001_initial_schema.sql` is a normalized, read-only mirror of the
Data Tables (`edubot` schema) for reporting and migration. Regenerate it after
changing `data/tables.json`:

```bash
node tools/migrate-to-postgres.mjs --emit-schema
node tools/build-workflows.mjs --storage=postgres   # generic SQL mirror
```

Move existing rows from a JSON export (`data/export/<table>.json`):

```bash
node tools/migrate-to-postgres.mjs --export-dir=data/export > migrate.sql
node tools/migrate-to-postgres.mjs --export-dir=data/export --apply
```

`--apply` uses `psql` on PATH by default; override with
`--psql="docker compose exec -T postgres psql -U edubot -d n8n"`.

For a slim image with `lib/*.cjs` baked at `/opt/eg-lib`, build with
`npm run build:external`, then `docker build -t eg-n8n .` and point both
`n8n` and `n8n-worker` at that image. The image sets
`NODE_FUNCTION_ALLOW_EXTERNAL=/opt/eg-lib`.

## Everyday commands

```bash
cd /srv/endow-assistant
alias eg='docker compose -f docker-compose.yml -f docker-compose.vps.yml --env-file .env'

eg ps
eg logs -f n8n
eg restart n8n
eg down            # keeps volumes
```

## Re-import / republish workflows

Never `scp` a built JSON over the VPS copy and run `import:workflow` directly:
the built files carry no `id`, so n8n inserts a **new** workflow and deactivates
the original (this happened to `EG · 02` on 2026-11-29 and left a duplicate).
Either inject the existing id into the JSON first, or run the deploy tool on the
host, which upserts by name and bumps the published version:

```bash
cd /srv/endow-assistant
node tools/deploy-workflows.mjs            # deploy all eg-*.json + restart
node tools/deploy-workflows.mjs --dry-run
```

Manual import, when you must:

```bash
cd /srv/endow-assistant
for f in n8n/workflows/eg-*.json; do
  eg exec -T n8n n8n import:workflow --input="/workflows/$(basename "$f")"
done
# ids:
eg exec -T postgres psql -U edubot -d n8n -c "select id,name,active from workflow_entity order by name;"
# publish each runtime workflow:
eg exec -T n8n n8n publish:workflow --id=<id>
eg restart n8n
```

Check for duplicates after any import: `select name, count(*) from
workflow_entity group by name having count(*) > 1;`

## Setup run (already done once)

`EG · 00 Setup` is idempotent. Publish it, restart, POST the webhook, unpublish:

```bash
SECRET=$(grep '^WEBHOOK_SHARED_SECRET=' .env | cut -d= -f2-)
eg exec -T n8n n8n publish:workflow --id=<setup-id>
eg restart n8n && sleep 12
curl -sS -X POST http://127.0.0.1:5678/webhook/eg-setup \
  -H "X-EG-Token: $SECRET" -H 'Content-Type: application/json' -d '{}'
eg exec -T n8n n8n unpublish:workflow --id=<setup-id>
eg restart n8n
```

Current Data Table state after setup: 5 programmes, 5 counselors, 330
templates, 1 `__assignment_lock__` conversation row, 0 requirements.

## DNS (required for TLS)

`example.com` apex already points here. The subdomains must point here too:

```
A     n8n.example.com    203.0.113.10
A     waha.example.com   203.0.113.10
AAAA  n8n.example.com    2001:db8::10
AAAA  waha.example.com   2001:db8::10
```

If the subdomains are attached to a Hostinger *website*, remove that
assignment first — otherwise Hostinger's round-robin shared-hosting records
win and certbot fails HTTP-01.

Then:

```bash
sudo certbot --nginx -d n8n.example.com -d waha.example.com \
  --redirect --agree-tos -m admin@example.com -n
```

## Go-live checklist

1. `https://waha.example.com/dashboard` → log in with
   `WAHA_DASHBOARD_USERNAME` / `WAHA_DASHBOARD_PASSWORD` from `.env`.
2. Session `default` is already `SCAN_QR_CODE` — scan with the agency phone.
   Status must become `WORKING`. To change the number later, follow
   [number-swap.md](number-swap.md) (or `scripts/swap-whatsapp-number.ps1`).
3. Create the n8n owner account at `https://n8n.example.com`.
4. Replace `CNS-SAMPLE-1` in `eg_counselors`; import official rows into
   `eg_requirements`.
5. Set `EG_DRY_RUN=false` in `.env`, then `eg up -d n8n`.
6. Send a real WhatsApp message and watch `eg_messages`.

## Backups

```bash
# database (n8n metadata + Data Tables)
docker exec edubot-postgres-1 pg_dump -U edubot -d n8n | gzip > n8n-$(date +%F).sql.gz
# WAHA session (avoids re-scanning QR)
docker run --rm -v edubot_waha_sessions:/s:ro -v $PWD:/b alpine \
  tar czf /b/waha-sessions-$(date +%F).tgz -C /s .
```

## Notes

- n8n is pinned to `3.4.1` on both `n8n` and `n8n-worker`. Do not float
  `latest` without re-running `npm test` / `npm run verify` and the v3
  migration report.
- **Updating n8n 3.x:** back up the database **and** `N8N_ENCRYPTION_KEY` first.
  `OFFLOAD_MANUAL_EXECUTIONS_TO_WORKERS` was removed in 3.0; manual executions
  now always run on workers. `N8N_RUNNERS_TASK_TIMEOUT` is pinned to `300` in
  the base compose because 3.0 lowered the default to 60 seconds.
- n8n only migrates the database forward. To roll back, restore the pre-update
  database backup and start both services on the older image tag; changing the
  tag alone does not reverse migrations.
- `N8N_SECURE_COOKIE=true` — the editor will not log in over plain HTTP. Use
  the HTTPS hostname.
- The `Failed to start Python task runner` line in the log is expected: no
  Python nodes are used.
