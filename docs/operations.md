# Operations

## 1. Daily checks

| What | Where | Expected |
|---|---|---|
| WAHA session | `http://localhost:3000/dashboard` | `WORKING` |
| Unassigned queue | `eg_assignments` status `queued` | Empty or aging < SLA |
| Errors | `eg_messages` direction `system`, status `error` | Investigate |
| Paused chats | `eg_conversations.ai_paused=true` | Expected human takeovers only |
| Sweeper | Executions of `EG · 07 Sweeper` | Success every minute |
| Stale locks | lock row `assignment_lease_expires_ms` | 0 when idle |
| Table size | `eg_messages` | Below 200 MiB; retention running |
| Lead sync | `eg_lead_sync` status `failed` / `invalid` / `auth_failed` | Empty, or explained |

## 2. Admin commands

```http
POST http://localhost:5678/webhook/eg-admin
X-EG-Admin-Token: $EG_ADMIN_TOKEN
Content-Type: application/json
```

| Command | Body | Effect |
|---|---|---|
| `status` | `{ "command":"status", "chatId":"..." }` | Conversation + student summary |
| `pause` | `{ "command":"pause", "chatId":"..." }` | AI paused, state human, reason admin |
| `resume` | `{ "command":"resume", "chatId":"..." }` | AI resumed, state collecting |
| `close` | `{ "command":"close", "chatId":"..." }` | State closed, AI paused |
| `assign` | `{ "command":"assign", "chatId":"...", "counselorId":"...", "note":"..." }` | Admin override; bypasses capacity/lock |
| `portal_sync` | `{ "command":"portal_sync", "chatId":"..." }` | Re-send the profile to the CRM through `EG · 10`, return its status |

`EG_ADMIN_TOKEN` must be non-empty. Empty disables the endpoint (returns unauthorized).

**Every webhook fails closed.** An empty `WEBHOOK_SHARED_SECRET` or
`EG_ADMIN_TOKEN` rejects all requests instead of admitting them, and the two
secrets are compared in constant time (`EG.util.safeEqual`). Set both before the
first import; a missing value is a deployment error, not an open door.

### 2.1 Manager duty hours

While the human lead-collection manager is on duty, the bot stays silent; when
she is off duty the bot handles every chat. The schedule is a pure time check
(`EG.util.dutyFromEnv`) in `Asia/Dhaka` (fixed offset, no DST):

| Setting | Default | Meaning |
|---|---|---|
| `EG_DUTY_HOURS_ENABLED` | `true` | `false` = the bot never stands down (previous behaviour) |
| `EG_DUTY_HOURS_START` | `9` | Local hour the manager's shift starts (inclusive) |
| `EG_DUTY_HOURS_END` | `18` | Local hour the shift ends (exclusive); must be later than start |
| `EG_DUTY_OFF_DAYS` | `FRI` | Comma-separated day names or numbers (`0=Sun … 5=Fri, 6=Sat`) |

The offset reuses `EG_QUIET_HOURS_OFFSET_MIN` (default `360`). There is no
per-chat pause row for the schedule: each message is checked against the clock
when it arrives, so changing a setting takes effect after n8n restarts, and an
unanswered message is handled at the next eligible moment.

| Window | Bot behaviour |
|---|---|
| Shift hours (default Sat–Thu 09:00–18:00) | Inbound messages are persisted but no reply, no `sendSeen`/`startTyping`, no nudges, no LLM call. `EG · 02` returns `status=paused, reason=manager_on_duty`. |
| A phone-side reply by the manager during a shift | The chat pauses (`pause_reason=human_takeover`) until the shift ends (`paused_until_ms = shiftEndMs`), not for `EG_PAUSE_HOURS`. |
| A phone-side reply outside the shift or on the off day | The full `EG_PAUSE_HOURS` (24 h) still applies. |
| Off shift (default 18:00–09:00) and all Friday | The bot collects, answers and assigns normally. |
| Proactive follow-ups | Sent only off shift and outside Dhaka quiet hours (`EG_QUIET_HOURS_*`). |
| Queued lead gets a counselor during a shift | The assignment and the counselor's WhatsApp brief still run immediately; only the student-facing "counselor assigned" message is withheld (the counselor contacts the student directly). |
| About 5 min after a duty-day shift ends | `EG · 07` runs the **duty catch-up**: each chat whose unanswered text messages arrived during the shift gets one normal bot reply that combines those messages. Chats the manager replied to, chats answered by a bot reply, media and closed/opted-out chats are skipped. The once-per-day marker is stored in `__assignment_lock__.flags_json.duty_catchup_day`. It is written only when every catch-up call was acknowledged (`accepted`/`duplicate`/`paused`); a `busy` reply, timeout or restart leaves it unset so the next 5-minute sweep retries — chats already answered then return `duplicate`. |

The schedule does not touch `EG · 04`, `EG · 05`, `EG · 10` or the CRM forward:
leads the bot collects off shift are forwarded through the normal workflow.
Turning `EG_DUTY_HOURS_ENABLED=false` disables all of the above.

## 3. Counselor notifications

`EG · 13 Counselor Notify` is called by `EG · 05` (auto/queued assignment) and
`EG · 09` (admin override) after the lock is released.

- Destination: `eg_counselors.wa_number`, falling back to `phone`.
  Accepted spellings: `01…`, `880…`, `+880…`, `00…`, or a full `@c.us` id.
- Body: a short brief with name, programme, phone, education, preliminary
  eligibility, chat id and assignment id. It never promises admission.
- Idempotent: the message id is `counselor-notify-<assignment_id>`; a sent
  notice is not repeated, a failed one can be retried.
- `EG_COUNSELOR_NOTIFY_ENABLED=false` disables delivery (assignment still works).
- No number on the counselor row → `skipped`, with `no_counselor_number`.

Fill real numbers in `eg_counselors`; the seeded `.example` rows cannot receive
WhatsApp messages.

## 4. Editing the business data

### Programmes

`eg_programs` — edit `name`, `intakes` (JSON array), `required_documents`, `min_age`, `max_age`, `active`. Do not delete a programme that is referenced by a student/requirement; deactivate it instead.

### Requirements

`eg_requirements` — see [requirements-import.md](requirements-import.md). Activate only after review. A baseline row (`university_id=*`) applies to all universities; a specific row overrides the fields it sets.

### Counselors

`eg_counselors` — set `active`, `max_capacity`, `programs` JSON, `languages` JSON, `priority`, `last_assigned_ms`. `active_assignments` is a cache; do not use it for decisions. Do not delete a counselor with history; set `active=false`.

### Templates

`eg_templates` — edit `body` and `active`. Keep 10 active variations per category where possible. Slot names are `{{name}}`, `{{program}}`, `{{questions}}`, `{{missing}}`, `{{eligibility}}`, `{{summary}}`, `{{counselor}}`, `{{next_step}}`, `{{agency}}`, `{{intake}}`. Re-running setup will not overwrite edits.

### Answer topics (knowledge base)

`lib/kb.cjs` holds the 62 deterministic question topics — regex detection, bn / banglish / en answers and short forms. Edit it there, not in `eg_templates` (that table holds chat-category and intake prompt wording). After changing it run `npm run check` and `npm run dryrun:duty`, then deploy the rebuilt workflows. Order matters: `detectTopics` takes at most two hits in array order, so place specific patterns before generic ones and add a skip rule there when a new topic overlaps an existing specific one. The training-derived topics and the analysis behind them: [training-data.md](training-data.md).

### Students / conversations

Avoid editing `state`, `version`, `processing_*`, `assignment_lease_*`, `asked_fields`, `flags_json` unless you are fixing a specific incident. Use the admin commands instead.

## 4. Import / re-import

Fresh install:

```powershell
pwsh ./scripts/import-workflows.ps1
```

Manual import:

```powershell
$compose = @('-f','docker-compose.yml','-f','docker-compose.local.yml')
foreach ($f in Get-ChildItem n8n/workflows/*.json | Sort-Object Name) {
  docker compose @compose exec -T n8n n8n import:workflow --input="/workflows/$($f.Name)"
}
```

The CLI import creates new IDs and leaves workflows inactive. Get IDs:

```sql
select id, name, active from workflow_entity where name like 'EG · %' order by name;
```

Publish with:

```powershell
docker compose @compose exec -T n8n n8n publish:workflow --id=<id>
```

n8n applies the publish to the running process only after a restart (or shortly, but a restart is deterministic). Restart once after publishing. This was verified on 2.48.7; re-check if webhooks do not register on 3.4.1.

**Webhook conflicts:** if an old workflow with the same path is still active, `publish` reports `There is a conflict with one of the webhooks`. Unpublish the old one, restart n8n, then publish the new one. This happened while iterating; the final instance has one canonical workflow per path.

**Error workflow:** set `EG · 08 Ops` in each runtime workflow's settings. On this instance it is already set. A fresh import requires:

1. Get the Ops ID.
2. For each runtime workflow, set `settings.errorWorkflow` (UI: Workflow settings → Error Workflow).
3. Alternatively, run [`tools/set-error-workflow.sql`](../tools/set-error-workflow.sql) with the Ops ID substituted.

## 5. Setup workflow

`EG · 00 Setup`:

- creates all 8 tables with `createIfNotExists`;
- seeds programmes/counselors/templates only if the primary key is missing;
- creates `eg_conversations.__assignment_lock__`;
- does **not** seed requirements.

Run it from the editor (Manual Trigger) or publish it and call `/webhook/eg-setup` with `X-EG-Token`. Unpublish it after setup to reduce exposure.

## 6. Dry run

```dotenv
EG_DRY_RUN=true
```

Restart n8n after changing. The reply workflow logs `status=dry_run`, `ai_mode` and the exact text; WAHA is not called. Turn it off only after the WhatsApp session is `WORKING` and a test number is available.

## 7. WAHA session

- Dashboard: `http://localhost:3000/dashboard` (local) or `https://waha.<host>/dashboard`.
- Start the `default` session, scan the QR.
- The session volume is `waha_sessions`. Losing it means a new QR scan.
- WAHA posts `message`, `message.any`, `session.status` to `/webhook/eg-inbound` with `X-EG-Token`.
- If the session is `FAILED`/`STOPPED`, `EG · 08 Ops` receives a system row and (if configured) an alert.
- `EG · 07` also polls `GET /api/sessions/default` every 5 minutes. Anything other
  than `WORKING` writes a `__ops__` row and alerts, so a silent dead session is
  visible even when no customer messages arrive.
- Media events go to `EG · 12` (`EG_MEDIA_AI_ENABLED`). Presence receipts can be
  disabled with `EG_WAHA_PRESENCE_ENABLED=false`.
- Proactive nudges respect Dhaka quiet hours (`EG_QUIET_HOURS_START=22`,
  `EG_QUIET_HOURS_END=9`); inbound replies are never delayed.
- **Changing the number or account:** the number lives only in the WAHA session,
  so it is a re-link, not a redeploy. See [number-swap.md](number-swap.md) and
  `scripts/swap-whatsapp-number.ps1` (run it without `-Apply` first; that mode
  only reads).

## 8. Errors and logs

- `EG · 08 Ops` writes `conversation_id=__ops__`, `direction=system`, `kind=error` rows to `eg_messages`.
- `EG · 08` is configured as the Error Workflow on every runtime workflow (verified: the instance rows carry its workflow id).
- Alerts are **deduplicated** by the `Alert Plan` node: the key is `hash(workflow name | first 120 chars of the error)`, counted over `__ops__` error rows in `eg_messages` from the last 15 minutes. The operator is notified on the first occurrence and then every tenth, with a `[xN suppressed]` suffix; every occurrence is still logged. The read fails open — if the table cannot be read (the database is often the failure) the alert is sent anyway. Note: **set `EG_OPS_WEBHOOK_URL` / `EG_OPS_ALERT_URL`** — with both empty, alerts are only written to `eg_messages` and nobody is paged.
- Set `EG_OPS_WEBHOOK_URL` to receive a JSON `{ "text": "..." }` alert.
- Execution history: n8n UI → Executions. Production **success data is not saved** for any workflow (message bodies would be stored in the execution payload); failed executions are saved and contain PII.
- **Caveat on n8n 3.4.1 (verified live):** `EXECUTIONS_DATA_MAX_AGE` is **48 h** (compose env, overridable in `.env`). With `saveDataSuccessExecution = none` the sweeper/lead-sync runs shrink to ~1 KB metadata, but n8n still records every successful execution and webhook-triggered runs keep their node data (EG · 01's inbound payload includes the chat id and message text). The executions table is therefore **not** PII-free: it grows with traffic (each row also carries a workflow snapshot) and is bounded by that 48 h window. `EXECUTIONS_DATA_MAX_AGE` (n8n and n8n-worker) is the lever; changing it needs `docker compose up -d n8n n8n-worker` (WAHA untouched).
- n8n prunes executions after 48 h (`EXECUTIONS_DATA_MAX_AGE`). Messages are pruned after `EG_RETENTION_DAYS` (90).

## 9. Backup and restore

Back up:

- n8n Postgres database (Data Tables, workflows, credentials);
- `waha_sessions` volume (WhatsApp login);
- `.env` (secrets) in a password manager, not git.

Logical backup:

```powershell
docker compose exec -T postgres pg_dump -U edubot -d n8n > backups/n8n-$(Get-Date -Format yyyyMMdd-HHmm).sql
```

Restore into a fresh database before starting n8n. Test the restore on a separate stack; never restore over a running instance.

## 10. Retention

`EG · 07 Sweeper` deletes `eg_messages` and `eg_turns` rows older than `EG_RETENTION_DAYS` once per day, and closed conversation rows past `EG_RETENTION_CLOSED_DAYS`. It uses the lock row's `last_retention_ms` as the daily marker. Data Tables have a default 200 MiB limit; monitor the messages table and lower retention if needed. `eg_assignments` and `eg_lead_sync` are not pruned yet: `EG · 05` reads every assignment row, so archive closed rows before that table grows into the thousands.

## 11. Scaling

- The design assumes **one n8n instance** and Data Tables in the same database. The global assignment lock is a row-level CAS, not a distributed lock.
- In queue mode with multiple workers, Data Table CAS still works for single-row updates, but the processing lease and assignment lock should be re-tested. A dedicated database lock or Redis is a better fit at high volume.
- n8n `N8N_CONCURRENCY_PRODUCTION_LIMIT` is global, not per workflow. It does not replace the application-level leases.
- The sweeper processes one queued assignment per minute. Increase only after re-testing the lock.

## 12. Troubleshooting

| Symptom | Check |
|---|---|
| WAHA 404 `webhook not registered` | Workflow not published, or n8n restarted before publish; publish and restart |
| No reply | `EG_DRY_RUN=true`; conversation `ai_paused`; `eg_messages` failed rows; WAHA `sendText` response |
| `{status:"busy"}` | A live processing lease exists (a turn is running for this chat). Wait for the lease to expire (`EG_LEASE_TTL_SEC`, default 180 s) or check `processing_expires_ms`. A `busy` reply does not consume a recovery attempt. |
| `{status:"paused"}` | Human takeover or rate mute; admin `resume` |
| Jev 402/429 | Paid model without credits, or free-tier limit; switch `EG_JEV_MODEL=jev-1.13-free` or add credits |
| `MissingSessionID` | `x-opencode-session` header missing; the workflows add it |
| Duplicate replies | Ensure only one `EG · 06 Reply` is active; the inbound-id guard should prevent duplicates |
| Eligibility always Insufficient | `eg_requirements` has no active row for the programme/intake |
| Assignment always queued | No active counselor with capacity/programme match |
| Lead missing in the CRM | `eg_lead_sync` row for the reference: `status`, `http_status`, `error`. Check `EG_LEAD_API_URL` / `EG_LEAD_API_TOKEN`, then replay (§9 of [lead-forwarding.md](lead-forwarding.md)) |
| Lead sync row stuck `sending` | The execution died mid-call; the slow lane retries after `next_retry_ms`, or set it manually |
| Setup created no tables | Run setup in the main n8n process (webhook/editor), not `n8n execute` CLI — Data Tables are disabled in CLI mode |

## 13. Security

- Rotate `WEBHOOK_SHARED_SECRET`, `EG_ADMIN_TOKEN`, `WAHA_API_KEY`, `EG_LLM_API_KEY`, `EG_JEV_API_KEY` periodically.
- Keep n8n behind Caddy/TLS; do not expose Postgres.
- The internal webhooks are reachable through the public n8n host; the shared secret is the only gate. Use a 32+ character random value.
- Limit n8n user access; Data Tables contain student PII.
- Do not put secrets in workflow JSON or git. `.env` is ignored by `.gitignore` (add one if missing).
