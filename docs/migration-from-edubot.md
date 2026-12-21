# Migration from the India EduBot

This repository previously contained a different project: an India-focused EduBot with a Postgres schema and CAGE FAQ flow. The South Korea system replaced it in place on **2026-11-23**.

## 1. Backup

The complete previous project is archived at:

```text
archive/edubot-india-2026-11-23/
  db/                     Postgres schema and seed
  docs/                   architecture, decision log, research summary
  n8n/workflows/          EduBot Inbound/Process/Sweeper/Ops JSON
  scripts/                old dev-up and import scripts
  tools/                  old workflow generator and mock LLM
  knowledge-base.json     old FAQ knowledge base
  Caddyfile
  docker-compose.yml
  docker-compose.local.yml
  .env.example
  .env.local.example
```

The archive does **not** contain `.env` (secrets) or Docker volumes. The old `.env` secrets were migrated into the new `.env`; keep a copy in a password manager.

## 2. What was replaced

| Previous | Now |
|---|---|
| `docs/architecture.md`, `docs/decision-log.md`, `docs/research-summary.md` | New Endow docs in `docs/` |
| `n8n/workflows/edubot-*.json` | `n8n/workflows/eg-*.json` |
| `db/01-schema.sql` + `edubot` schema usage | n8n Data Tables (`eg_*`) |
| `knowledge-base.json` FAQ | `eg_requirements` + `eg_templates` |
| `tools/build-workflows.mjs` (Postgres/SQL) | New generator (Data Tables/webhooks) |
| `tools/mock-llm.mjs` | `tools/mock-ai.mjs` (Jev + chat) |
| `scripts/dev-up.ps1`, `dev-import-workflows.ps1` | `scripts/import-workflows.ps1`, `simulate-inbound.ps1` |
| `.env.example` EduBot keys | Endow `EG_*` keys |

## 3. What was preserved

- The Docker Compose **project name** `edubot` and its volumes:
  - `edubot_pgdata` → n8n database, including Data Tables;
  - `edubot_n8n_data` → n8n encryption key/credentials;
  - `edubot_waha_sessions` → WhatsApp session (currently `SCAN_QR_CODE`, needs a fresh scan);
  - `edubot_caddy_*` → TLS state.
- The Postgres server and database `n8n`.
- The old `edubot` Postgres schema and tables. They are unused by the new system and were **not dropped**.
- The old EduBot workflows in `workflow_entity`; they were **unpublished** but not deleted. They are inactive reference material.
- The `edubot-n8n-1`, `edubot-postgres-1`, `edubot-waha-1` container names (cosmetic).

Renaming the Compose project would create new volumes and lose the n8n database and WAHA session. Do that only with a deliberate volume migration.

## 4. Environment migration

Old keys → new keys:

| Old | New |
|---|---|
| `LLM_BASE_URL` | `EG_LLM_BASE_URL` (default `https://opencode.ai/inference/go`) |
| `LLM_MODEL` | `EG_LLM_MODEL` (default `deepseek-v4.1-flash`) |
| `LLM_API_KEY` | `EG_LLM_API_KEY` and `EG_JEV_API_KEY` |
| `OPS_WEBHOOK_URL` | `EG_OPS_WEBHOOK_URL` |
| `RATE_*` | `EG_RATE_*` |
| `AGENCY_NAME` | `Endow Global Education` |
| — | `EG_JEV_URL`, `EG_JEV_MODEL`, `EG_JEV_ENABLED` |
| — | `EG_ADMIN_TOKEN`, `EG_INTERNAL_BASE_URL`, `EG_DRY_RUN` |
| — | `EG_ASSIGN_*`, `EG_FOLLOWUP_*`, `EG_IDLE_CLOSE_HOURS`, `EG_RETENTION_DAYS` |

`N8N_ENCRYPTION_KEY` must remain the same; changing it makes existing n8n credentials unreadable.

## 5. Data migration

- Old EduBot leads/courses/FAQ are not imported. They are a different domain.
- New Data Tables are created by `EG · 00 Setup`.
- Official university requirements are **not** seeded. Import them from official sources.
- Local E2E test rows were removed; the delivered tables start clean.

## 6. WAHA

The session volume is preserved, but the session is currently `SCAN_QR_CODE`. Open the WAHA dashboard and scan the QR. The webhook path changed from `edubot` to `eg-inbound`; the compose file and WAHA env are updated. The custom header changed from `X-EduBot-Token` to `X-EG-Token`.

## 7. Rollback

1. Stop the stack.
2. Restore the archived files from `archive/edubot-india-2026-11-23/` over the root (or into a separate directory).
3. Restore the old `.env` from your password manager.
4. Restore the Postgres database from a pre-migration backup, or keep the existing volume (the old `edubot` schema is still there).
5. Import the archived EduBot workflows and activate them.
6. Change the WAHA webhook back to `/webhook/edubot` and the old header.

Without a pre-migration Postgres dump, the old `edubot` schema data is still in the volume, but the old n8n workflow definitions were replaced. The archived JSON can be re-imported.

## 8. Current state after migration

- 8 Data Tables created.
- 5 programmes, 5 counselors, 330 templates (message, field, unified prompt and affirmation rows), 1 lock row.
- 0 requirements (intentional).
- 0 students/assignments/messages.
- `EG_DRY_RUN=true`.
- 9 runtime workflows active; setup is inactive.
- `EG · 08 Ops` set as the error workflow on the 8 runtime workflows (Ops excluded).
- Old EduBot workflows inactive.
