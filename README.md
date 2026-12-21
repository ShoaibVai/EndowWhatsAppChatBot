# EndowWhatsAppChatBot

**A WhatsApp admissions assistant that turns "ami Korea e porbo" into a qualified, counselor-ready lead — in Bangla, Banglish or English, 24/7.**

Built for **Endow Global Education**'s South Korea admissions desk. It collects a student's profile conversationally, runs a deterministic preliminary eligibility check against editable university criteria, assigns a counselor without double-booking, and hands the conversation to a human the moment it is needed.

[![n8n](https://img.shields.io/badge/n8n-3.4.1-EA4B71?logo=n8n&logoColor=white)](https://n8n.io)
[![WAHA](https://img.shields.io/badge/WAHA-WhatsApp%20gateway-25D366?logo=whatsapp&logoColor=white)](https://waha.dev)
[![Postgres](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Tests](https://img.shields.io/badge/tests-501%20passing-2ea043)](#testing)
[![License](https://img.shields.io/badge/license-not%20specified-lightgrey)](#)

> **Demo data notice:** the repository ships with **fictional** counselors, phone numbers and hostnames (`nusrat@example.com`, `n8n.example.com`, `203.0.113.10`). Real production values and secrets are never committed — see [Demo data & privacy](#demo-data--privacy).

---

## Why it is different

Most "AI on WhatsApp" bots hand the whole conversation to a language model and hope for the best. This one splits the job:

| Layer | What it does | Technology |
|---|---|---|
| **Conversation engine** | Decides *what* to ask next, validates answers, enforces tone, language, anti-spam and handoff rules | Deterministic JavaScript modules in `lib/` (shared by n8n Code nodes and unit tests) |
| **Language model** | Only classifies hard-to-parse free text and varies wording; never invents eligibility, numbers or promises | Any OpenAI-compatible model (`EG_LLM_*`) |
| **Eligibility** | Pure rules over editable Data Table criteria, with evidence and confidence per field | `lib/eligibility.cjs` |
| **Assignment** | Global CAS lock, capacity, workload, priority and round-robin — no double-booking | `lib/assignment.cjs` |
| **Knowledge base** | Programmes, requirements, counselors, 338 templates, 62 topic answers | n8n Data Tables + `lib/kb.cjs` |

---

## Features

| Area | Behaviour |
|---|---|
| Profile collection | Four unified prompts, branch-aware, Bangla / English / Banglish, never re-asks known data |
| Education branch | Last completed education decides eligible levels and the academic block; undefined paths go to counselor review |
| Extraction | Strict JSON, evidence per field, confidence threshold, conflict detection, correction support |
| Validation | GPA scale, graduation year, dates, IELTS / TOEFL / PTE / Duolingo ranges, TOPIK |
| Eligibility | `Eligible`, `Potentially Eligible`, `Not Eligible`, `Insufficient Information`; empty requirement is never zero |
| Counselor assignment | Active + programme match + capacity, lowest workload, priority then round-robin, global CAS lock, queue |
| Anti-spam | WAHA message-id dedupe, per-chat / global rates, repeated-text detection, graduated warnings, mute |
| Human takeover | A phone-side reply pauses the AI; admin can resume; the AI never talks over a human |
| Manager duty hours | Bot silent while the manager is on duty (Sat–Thu 9–6 Dhaka, Friday off), takes over off shift, one follow-up after shift end |
| Lead forwarding | Validated, idempotent POST to a CRM endpoint with retry queue (`EG_LEAD_*`, [docs/lead-forwarding.md](docs/lead-forwarding.md)) |
| University sheet sync | Daily 11:59 AM pull from a 3-tab Google Sheet into Data Tables ([docs/sheet-sync.md](docs/sheet-sync.md)) |
| Operations | Error workflow, admin commands, sweeper, retention, dry-run, structured logs |

No university criteria, counselor names, programme availability or message bodies are hardcoded in prompts or nodes.

---

## Conversation policy

The reply is not improvised by the model. `lib/leadstate.cjs`, `lib/voice.cjs`,
`lib/outbound.cjs` and `lib/engine.cjs` are injected into the Code nodes and run
the same logic in unit tests, the fixture harness and production.

- **Lead state** is stored per phone number in `eg_conversations.flags_json.lead`.
  Every field is `{ value, source: "user_typed"|"inferred", confirmed, asked_at }`.
  A returning lead is loaded from that state (or rebuilt from `eg_students`).
- **Bundled questions**: up to 3 related items per message in natural prose; only missed/unparsed items are re-asked (with a format hint). Programme level + last education come first, then English test, name and DOB.
- **Ask only what is missing**, one unified prompt per message. A field with a value is never asked again. A clearly typed value is accepted silently and marked `confirmed`; a correction overwrites it and is acknowledged in a few words.
- **Four unified prompts**, not eight to ten fragmented questions:

  | Prompt | Asks | Then |
  |---|---|---|
  | `edu_snapshot` | Last completed education + result + passing year | Branch is set |
  | `program_goal` | Target level (restricted by branch), subject, country | Eligibility path is set |
  | `academic_records` | Branch-specific results + passing years, DOB where needed | Academic block is complete |
  | `final_details` | Intake, English test, passport name, DOB when not captured | One summary + handoff |

  Bachelor's completed → Master's / PhD and HSC + degree result. HSC completed →
  Bachelor's / EAP / KLP and SSC + HSC + DOB. Master's, PhD, SSC, Diploma and Other
  are collected then marked `COUNSELOR_REVIEW`; the bot never invents eligibility.
  A target level outside the branch is cleared and re-asked with the valid options.
- **No confirmation loop.** There is no "is that correct?" step. At most one
  confirmation sentence per conversation, and only for an inferred or ambiguous
  value. "Stop asking me to confirm" disables it for the session.
- **One closing summary**, then counselor handoff. A later yes/ok does not replay it. A later question is answered without re-running intake.
- **Voice**: greet by name only on the first message of a session; then start with substance or a varied connector. One thank-you maximum, only when earned. 1–3 short sentences, except the final summary. Language sticks (English, Bangla, Banglish) once the student uses it.
- **Outbound guard** runs before every send and checks six things: re-asks, "Hi Name" after the first message, thanks budget, forbidden phrases, over-length replies, and identical/repeated openers or template variants. A violation regenerates the reply with the violation as feedback (max 2), then falls back. Every violation is logged.
- **Anti-spam** selects from 10 editable variations per message category and five pre-written variants per unified prompt; recent variants are excluded. Affirmations come from a separate 12-entry bank per language, and the last four used are excluded so praise never repeats back-to-back.

---

## Architecture at a glance

```text
WAHA ──webhook──▶ EG · 01 Inbound ──internal webhook──▶ EG · 02 Orchestrator
                                                              │
                ┌─────────────────────────────────────────────┼──────────────────────────────┐
                ▼                                             ▼                              ▼
         EG · 03 Extract                              EG · 04 Eligibility            EG · 05 Assign
         Jev + LLM JSON                               deterministic rules            global CAS lock
                │                                             │                              │
                └─────────────────────────────────────────────┴──────────────────────────────┘
                                                              ▼
                                                       EG · 06 Reply
                                                 template + wording guard
                                                              │
                                                              ▼
                                                       WAHA sendText
```

Thirteen workflows (media is handled inside EG · 01 → EG · 02; the standalone EG · 12 was retired; EG · 02 uses a deterministic `Pre-Parse` and calls EG · 03 only when needed):

| File | Workflow | Role |
|---|---|---|
| `eg-00-setup.json` | EG · 00 Setup | Creates the Data Tables, seeds programmes / counselors / templates, creates the lock row |
| `eg-01-inbound.json` | EG · 01 Inbound | 200 immediately, dedupe, presence, takeover detection, routing |
| `eg-02-orchestrator.json` | EG · 02 Orchestrator | Processing lease, spam gate, Jev, extraction, state machine, eligibility, assignment, reply, persistence |
| `eg-03-extract.json` | EG · 03 Extract | Strict-JSON extraction, one repair retry, deterministic fallback |
| `eg-04-eligibility.json` | EG · 04 Eligibility | Pure deterministic evaluation |
| `eg-05-assign.json` | EG · 05 Assign | Capacity + workload + priority + round-robin, global lock |
| `eg-06-reply.json` | EG · 06 Reply | Outbound guard + 2 regenerations, 10 variations/category, idempotent send, log |
| `eg-07-sweeper.json` | EG · 07 Sweeper | Lease recovery, queued assignments, follow-ups, idle close, retention |
| `eg-08-ops.json` | EG · 08 Ops | Error Trigger → `eg_messages` + optional webhook alert |
| `eg-09-admin.json` | EG · 09 Admin | Secret commands: pause / resume / close / status / assign / portal_sync |
| `eg-10-leadsync.json` | EG · 10 Lead Sync | Maps a completed lead, validates, POSTs to the CRM, retries, audits in `eg_lead_sync` |
| `eg-11-sheetsync.json` | EG · 11 Sheet Sync | Daily 11:59 AM: fetches the university Google Sheet (3 tabs), parses/formats every row into `eg_universities` and derives `eg_requirements` — see [docs/sheet-sync.md](docs/sheet-sync.md) |
| `eg-13-counselor-notify.json` | EG · 13 Counselor Notify | Sends the assigned counselor a WhatsApp brief when a lead is handed over |

Sub-workflows are called through **secret-protected internal webhooks**, so exported JSON has no instance-specific workflow IDs to rewire.

### Data Tables

| Table | Purpose |
|---|---|
| `eg_students` | Student/lead profile, eligibility result, assignment fields |
| `eg_counselors` | Active state, programmes, languages, capacity, priority, last assignment |
| `eg_assignments` | Assignment history and the queued/unassigned queue |
| `eg_programs` | Programme metadata, intakes, required documents, age range |
| `eg_requirements` | Editable university/programme criteria (the knowledge base) |
| `eg_templates` | 10 variations per message category, field prompts, unified question prompts, 36 affirmations |
| `eg_conversations` | State machine, asked fields, leases, pause state, recent templates/hashes, last four affirmations |
| `eg_messages` | Inbound/outbound/human/system log, dedupe, spam score, AI mode |
| `eg_lead_sync` | Outbound CRM forwarding: payload snapshot, status, attempt, HTTP status, remote lead id, retry lease |
| `eg_universities` | Mirror of the university Google Sheet: parsed eligibility fields, raw text, majors, tuition, fees |
| `eg_turns` | Funnel counters for each processed turn, without message text |

> **Upgrading an existing instance:** the branch release adds `eg_students.last_education`, `education_branch`, `program_eligibility`, `eligible_programs`, `programme_field`, `study_gap_years`, per-level `{level}_{year,gpa,scale}` columns, `eg_templates.prompt_key` and `eg_conversations.last_affirmations`. The lead-forwarding release adds the whole `eg_lead_sync` table. `table/create` cannot add columns to an existing table, so add them in the Data Tables UI (or recreate the tables) before running the new build; `eg_lead_sync` is created by re-running `EG · 00 Setup`.

All data-table nodes use **By Name** (`mode: "name"`), so the JSON is portable. See [docs/data-tables.md](docs/data-tables.md).

---

## Repository layout

```text
lib/                 19 deterministic engine modules (state, voice, eligibility, assignment, ...)
n8n/workflows/       13 generated n8n workflow JSON files (eg-00 ... eg-13)
data/                seed JSON for programmes, counselors, requirements, templates + table schemas
schemas/             JSON schemas for extraction, reply, eligibility, assignment contracts
docs/                21 design, operations and runbook documents
scripts/             PowerShell helpers: import workflows, run setup, simulate inbound, VPS ops
tools/               build / verify / deploy / mock-AI / fixture harness / training scripts
tests/               501 node:test unit tests + fixtures (transcripts/reports are generated locally)
db/                  Postgres mirror generator and migration notes
docker-compose.yml   full stack: Caddy, n8n + worker (queue mode), WAHA, Redis, Postgres
```

---

## Quick start

### Prerequisites

- Docker Desktop / Docker Engine with Compose v2
- Node.js **20+** (only for building and testing outside Docker; the Docker image pins its own Node)
- PowerShell 7 (`pwsh`) for the helper scripts (bash equivalents are shown where useful)
- A WhatsApp number you can link to WAHA (use a test number first)

### 1. Environment

```powershell
cp .env.example .env
```

Fill every value marked `REQUIRED`. The important AI keys:

```dotenv
EG_LLM_BASE_URL=https://opencode.ai/inference/go
EG_LLM_MODEL=deepseek-v4.1-flash
EG_LLM_API_KEY=...                 # any OpenAI-compatible key
EG_JEV_URL=https://opencode.ai/inference/systemone/v1/systemone
EG_JEV_MODEL=jev-1.13-free         # free tier; paid models need credits
EG_JEV_API_KEY=...
EG_DRY_RUN=true                    # set false after the WAHA QR is linked
```

`EG_DRY_RUN=true` makes the bot compose and log replies without sending anything — use it for the first end-to-end check. Any OpenAI-compatible endpoint works for `EG_LLM_*`; Jev is optional and falls back to deterministic rules when it fails.

### 2. Start the stack

```powershell
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d
```

Local override: Caddy is disabled, n8n listens on `http://localhost:5678`, WAHA on `http://localhost:3000`, and Docker containers talk to each other over the `edge` network.

### 3. Link WhatsApp in WAHA

Open `http://localhost:3000/dashboard`, start the `default` session, scan the QR. WAHA posts to `http://n8n:5678/webhook/eg-inbound` with `X-EG-Token`.

### 4. Import workflows

Fresh install:

```powershell
pwsh ./scripts/import-workflows.ps1
```

Or manually:

```powershell
docker compose -f docker-compose.yml -f docker-compose.local.yml exec -T n8n `
  n8n import:workflow --input=/workflows/eg-00-setup.json
# repeat for eg-01 ... eg-13
```

The n8n CLI does not show imported workflows in `n8n list:workflow` on this build; query Postgres:

```sql
select id, name, active from workflow_entity where name like 'EG · %' order by name;
```

### 5. Run setup once

Publish `EG · 00 Setup` and either run:

```powershell
pwsh ./scripts/run-setup.ps1
```

or call the setup webhook directly:

```powershell
$token = (Get-Content .env | Where-Object { $_ -match '^WEBHOOK_SHARED_SECRET=' }) -replace '^WEBHOOK_SHARED_SECRET=', ''
Invoke-WebRequest -Uri 'http://localhost:5678/webhook/eg-setup' -Method Post `
  -Headers @{ 'X-EG-Token' = $token } -ContentType 'application/json' -Body '{}'
```

Setup is idempotent. It does **not** seed university requirements. Unpublish setup afterwards.

### 6. Activate runtime workflows

Publish `EG · 01` through `EG · 13`, then restart n8n once so all webhooks register. Set **EG · 08 Ops** as the Error Workflow in each workflow's settings.

### 7. Try it in dry-run

```powershell
pwsh ./scripts/simulate-inbound.ps1 -ChatId '8801700000000@c.us' -Text 'My name is Rahim, GPA 4.5/5, IELTS 6.5, bachelor March 2027'
docker compose -f docker-compose.yml -f docker-compose.local.yml logs -f n8n
```

Watch `eg_conversations`, `eg_messages` and `eg_students` in the n8n Data Tables UI to see the turn, the extracted profile and the eligibility result.

### 8. Go live

1. Replace the sample counselors in `eg_counselors` with your real team (or edit `data/counselors.seed.json` and rebuild).
2. Import official rows into `eg_requirements` (see [docs/requirements-import.md](docs/requirements-import.md)).
3. Review/edit `eg_templates`.
4. Set `EG_DRY_RUN=false`.
5. Restart n8n.
6. Send a real WhatsApp message.

---

## Configuration

All configuration lives in `.env` (see [.env.example](.env.example) for every key and comment). The main groups:

| Group | Keys | Notes |
|---|---|---|
| Deployment | `N8N_HOST`, `WAHA_HOST`, `ACME_EMAIL`, `TZ` | Domains and TLS email for production; `localhost` for local |
| n8n / Postgres | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `N8N_ENCRYPTION_KEY` | Keep `N8N_ENCRYPTION_KEY` stable — credentials are encrypted with it |
| WAHA | `WAHA_API_KEY`, `WAHA_DASHBOARD_USERNAME`, `WAHA_DASHBOARD_PASSWORD` | Dashboard login and API auth |
| Webhook secrets | `WEBHOOK_SHARED_SECRET`, `EG_INTERNAL_TOKEN`, `EG_ADMIN_TOKEN` | Shared secret on every internal webhook; admin commands use `EG_ADMIN_TOKEN` |
| Models | `EG_LLM_*`, `EG_JEV_*` | OpenAI-compatible wording/extraction model + optional Jev classifier |
| Conversation policy | `EG_MAX_QUESTIONS_PER_MESSAGE`, `EG_DEBOUNCE_MS`, `EG_QUIET_HOURS_*`, `EG_DUTY_HOURS_*` | Bundling, debounce, quiet hours, manager duty hours |
| Anti-spam | `EG_RATE_*`, `EG_DUPLICATE_WINDOW`, `EG_PAUSE_HOURS` | Per-chat and global limits, graduated warnings |
| Assignment | `EG_ASSIGN_LOCK_TTL_SEC`, `EG_LEASE_TTL_SEC`, `EG_COUNSELOR_NOTIFY_ENABLED` | Lease and lock expiry, counselor brief |
| Lead forwarding | `EG_LEAD_SYNC_ENABLED`, `EG_LEAD_API_URL`, `EG_LEAD_API_TOKEN`, `EG_LEAD_SYNC_ON` | CRM contract in [docs/lead-forwarding.md](docs/lead-forwarding.md) |
| Retention | `EG_RETENTION_DAYS`, `EG_RETENTION_CLOSED_DAYS` | Pruned daily by the sweeper |
| Safety | `EG_DRY_RUN` | Compose replies without calling WAHA `sendText` |

---

## Editing the business data

```text
Google Sheet (3 tabs, employees edit) ──▶ EG · 11 Sheet Sync, daily 11:59 AM ──▶
  eg_universities (mirror)  +  eg_requirements (derived, active)  ──▶ EG · 04 Eligibility
```

Everything student-facing is editable in the n8n Data Tables UI:

- **University sheet** — edit the Google Sheet; the 11:59 AM sync picks it up. See [docs/sheet-sync.md](docs/sheet-sync.md).
- **Programmes** — add/remove intakes, ages, required documents.
- **Requirements** — one row per university/programme/intake. `university_id = *` is the programme baseline; a specific row overrides it. See [docs/requirements-import.md](docs/requirements-import.md).
- **Counselors** — programmes, languages, capacity, priority, active. `active_assignments` is a display cache; assignment counts come from `eg_assignments`.
- **Templates** — 10 variations per message category, five per unified prompt, and 12 affirmations per language. `recent_template_ids` prevents immediate reuse; `last_affirmations` enforces a four-word rotation window.
- **Students / Conversations / Messages** — operational data; avoid hand-editing `version`, leases or state unless you know the state machine.

Do not edit replacements through the setup workflow: setup only inserts missing primary keys, so existing edits are preserved.

---

## AI modes and fallbacks

- **Jev** answers 8 typed questions: language, intent, wants-human, spam, answers-pending, has-profile-data, frustration, urgency. It never writes a message.
- **Wording / extraction model** returns strict JSON. Extraction is validated field by field; reply wording is checked for new numbers, promises, unapproved universities, too many questions, unresolved slots and wrong-script Bengali.
- **If Jev fails** (402 / 429 / timeout), `ai_mode=fallback` and deterministic rules continue the conversation.
- **If extraction fails**, a small deterministic extractor handles GPA, IELTS / TOEFL / PTE / Duolingo, TOPIK, programme and intake.
- **If wording fails**, the selected template is sent.

See [docs/ai-contracts.md](docs/ai-contracts.md).

---

## Testing

```powershell
npm test          # 501 deterministic unit tests (node:test, no network)
npm run verify    # validates all 13 workflow JSON files and 338 templates
npm run build     # regenerates n8n/workflows/*.json from lib/ + data/ + tools/build-workflows.mjs
npm run check     # build + verify + test
```

Local deterministic AI mock (no API keys needed):

```powershell
docker compose -f docker-compose.yml -f docker-compose.local.yml --profile mock up -d
# then in .env:
# EG_LLM_BASE_URL=http://mock-ai:8080/go, EG_LLM_MODEL=mock,
# EG_JEV_URL=http://mock-ai:8080/systemone/v1/systemone, keys=mock
# recreate n8n
```

Fixture harness (runs scripted conversations against the engine; can also run live):

```powershell
npm run fixtures
npm run fixtures:live
```

The verified end-to-end path is documented in [docs/testing.md](docs/testing.md).

---

## Operations and limits

- **Error workflow:** EG · 08 Ops.
- **Admin:** `POST /webhook/eg-admin` with `X-EG-Admin-Token`; commands `pause`, `resume`, `close`, `status`, `assign`, `portal_sync`.
- **Dry run:** `EG_DRY_RUN=true` sends nothing and logs `status=dry_run`.
- **Retention:** `EG_RETENTION_DAYS` (default 90), pruned daily by the sweeper.
- **Data Tables have no transactions**, unique constraints, atomic increments or JSON columns. The design uses a global CAS lock and JSON-as-text. Read [docs/limitations.md](docs/limitations.md) before scaling.
- **Compose project name:** kept as `edubot` on purpose to preserve existing n8n database and WAHA session volumes. See [docs/migration-from-edubot.md](docs/migration-from-edubot.md).

### Production deployment

- [docs/deployment-vps.md](docs/deployment-vps.md) — VPS layout, nginx TLS, backups, go-live checklist.
- [docs/lead-integration-go-live.md](docs/lead-integration-go-live.md) — CRM portal cutover runbook.
- [docs/number-swap.md](docs/number-swap.md) — changing the WhatsApp number: re-link session, script, verify, rollback.
- [docs/operations.md](docs/operations.md) — runbooks, editing data, admin commands, backups.

---

## Demo data & privacy

This public repository is a **sanitized** copy of the project:

- `.env` is ignored and **never** committed. Only `.env.example` with placeholders is tracked.
- Real staff names, phone numbers and email addresses were replaced with fictional values
  (e.g. `0170000020x`, `@example.com`). The 7 seed counselors in `data/counselors.seed.json`
  are examples — replace them with your own team.
- Server IPs, hostnames and paths use documentation placeholders (`203.0.113.10`,
  `n8n.example.com`, `/srv/endow-assistant`).
- Raw WhatsApp exports, training labels and review sheets live under `data/training/` and are
  git-ignored because they contain student PII.
- Local scratch files, backups and temporary dumps are git-ignored.

If you fork or adapt this project: rotate any key that was ever used in a non-private
environment, and keep `.env`, `data/training/`, `backups/` and `archive/` out of version control.

**Data handling inside the bot:** see [docs/data-handling.md](docs/data-handling.md) for what is
stored, what leaves the server, consent, opt-out and retention. Eligibility results are
preliminary screening only — not an admission decision or a promise.

---

## Documentation map

| File | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Components, sequence, state machine, design decisions |
| [docs/data-tables.md](docs/data-tables.md) | All eleven schemas, JSON fields, limits, setup |
| [docs/data-handling.md](docs/data-handling.md) | What is stored, what leaves the server, consent, opt-out, retention |
| [docs/sheet-sync.md](docs/sheet-sync.md) | Google Sheet → Data Tables daily sync: tabs, parsing rules, derived requirements |
| [docs/ai-contracts.md](docs/ai-contracts.md) | Jev questions, extraction/reply schemas, guards, fallbacks |
| [docs/eligibility-rules.md](docs/eligibility-rules.md) | Categories, precedence, GPA/dates/language rules, no-invention policy |
| [docs/assignment.md](docs/assignment.md) | Global lock, CAS, capacity, tie-breaks, queue, recovery |
| [docs/lead-forwarding.md](docs/lead-forwarding.md) | Outbound CRM contract: payload, validation, auth, responses, retries, mapping table |
| [docs/lead-integration-go-live.md](docs/lead-integration-go-live.md) | Cutover runbook: deploy the portal on the VPS, repoint the bot, backfill, rollback |
| [docs/anti-spam-and-takeover.md](docs/anti-spam-and-takeover.md) | Dedupe, rates, repetition, takeover, loop prevention |
| [docs/operations.md](docs/operations.md) | Runbooks, editing data, admin commands, backups |
| [docs/deployment-vps.md](docs/deployment-vps.md) | VPS layout, DNS/TLS, queue mode, backups, go-live checklist |
| [docs/number-swap.md](docs/number-swap.md) | Changing the WhatsApp number/account |
| [docs/training-data.md](docs/training-data.md) | Export + label real WhatsApp chats for bot training (scripts, labels, review) |
| [docs/workflow-review-prompt.md](docs/workflow-review-prompt.md) | Copy-paste prompt to review the whole workflow |
| [docs/testing.md](docs/testing.md) | Unit/verifier/mock/E2E scenarios and results |
| [docs/limitations.md](docs/limitations.md) | Platform and model limits, production cautions |
| [docs/requirements-import.md](docs/requirements-import.md) | Official criteria import format and checklist |
| [docs/migration-from-edubot.md](docs/migration-from-edubot.md) | What was replaced, what was preserved, rollback |
| [docs/decision-log.md](docs/decision-log.md) | ADRs for this build |

---

## Tech stack

**n8n 3.4.1** (queue mode, main + worker) · **WAHA** (WhatsApp HTTP API) · **PostgreSQL 17** · **Redis 7** · **Caddy 2** · **Node.js** · plain CommonJS modules in `lib/` with `node:test` — no build step for the engine itself.

## License

No license file is included in this repository. Contact the maintainer before redistributing.
