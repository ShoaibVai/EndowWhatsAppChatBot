# Data Tables

Eleven tables. All workflow nodes reference them **by name**:

```json
"dataTableId": { "__rl": true, "mode": "name", "value": "eg_students" }
```

The canonical column list is [`data/tables.json`](../data/tables.json). `EG · 00 Setup` creates every table with those columns and `options.createIfNotExists = true`.

## 1. `eg_students` — profile and eligibility

The live intake collects only: full name, date of birth, last completed
education with its result, language proficiency (English test/score), and a
WhatsApp number for counselor follow-up. Programme level, subject, country and
intake are optional volunteered fields, not questions.

| Column | Type | Notes |
|---|---|---|
| `student_id` | string | Primary business key = WhatsApp chat id |
| `wa_chat_id` | string | Same value, kept explicit |
| `full_name`, `preferred_name` | string | |
| `date_of_birth` | string | `YYYY-MM-DD` |
| `current_country`, `city` | string | Optional; not part of the intake |
| `phone`, `email` | string | Optional; sensitive. A WhatsApp number is required before handoff (`EG_ASK_PHONE=false` disables it) |
| `highest_education` | string | SSC / HSC / Bachelor / Master / PhD / Diploma |
| `last_education` | string | Last **completed** qualification: SSC / HSC / Bachelor's / Master's / PhD / Diploma / Other |
| `education_branch` | string | `UNDERGRAD`, `GRADUATE`, `POSTGRAD`, `DOCTORAL`, `SECONDARY`, `DIPLOMA`, `OTHER`, `UNKNOWN` |
| `program_eligibility` | string | `ELIGIBLE`, `COUNSELOR_REVIEW`, `NOT_ELIGIBLE`, `PENDING` |
| `eligible_programs` | string | **JSON array** of allowed target levels from the branch |
| `programme_field` | string | Subject, only if volunteered |
| `study_gap_years` | number | Current year − last passing year |
| `graduation_year` | number | Passing year of the last completed qualification |
| `gpa`, `gpa_scale`, `gpa_normalized` | number | `gpa_normalized` is linear to 4.0 only for screening |
| `{ssc,hsc,bachelor,masters,phd,diploma,other}_{year,gpa,scale}` | number | One record per completed level; only the last completed level is required |
| `backlogs` | number | |
| `english_test`, `english_score` | string/number | IELTS / TOEFL / PTE / Duolingo / Cambridge / none / plan |
| `korean_test`, `korean_level` | string | TOPIK 1–6, Beginner / Intermediate / Advanced |
| `target_program` | string | EAP / KLP / BACHELOR / MASTER / PHD; only if volunteered |
| `target_intake` | string | `YYYY-MM`; only if volunteered |
| `target_universities` | string | **JSON array** of names |
| `budget_usd`, `sponsor` | number/string | Optional |
| `passport_status` | string | Status only; never the passport number |
| `documents_status` | string | **JSON object** of booleans |
| `profile_json` | string | **JSON object** of extra fields (work years, research area, publications, portfolio, interview readiness, raw notes) |
| `completeness` | number | 0–100 |
| `eligibility_status` | string | Latest category |
| `eligibility_json` | string | **JSON** full eligibility result |
| `assigned_counselor_id` | string | Latest counselor |
| `assignment_status` | string | assigned / queued / unassigned / not_eligible |
| `created_at`, `updated_at` | string | ISO |
| `version` | number | Display/debug only; assignment does not use it |

## 2. `eg_counselors`

| Column | Type | Notes |
|---|---|---|
| `counselor_id` | string | Business key |
| `name`, `email`, `phone`, `wa_number` | string | |
| `programs` | string | **JSON array**; `["*"]` or `["ALL"]` matches everything |
| `languages` | string | **JSON array** |
| `max_capacity` | number | `0` = unavailable |
| `active_assignments` | number | **Display cache only**; counts come from `eg_assignments` |
| `active` | boolean | Only active counselors are considered |
| `priority` | number | Higher wins a workload tie |
| `last_assigned_ms` | number | Round-robin tie-break; updated by the assign workflow |
| `timezone` | string | |
| `is_sample` | boolean | Marks the seeded samples |
| `notes` | string | |
| `created_at`, `updated_at` | string | |
| `version` | number | |

Seeded: `CNS-SAMPLE-1` (active, capacity 20, all programmes) and `CNS-SAMPLE-2` (inactive). Replace/deactivate before production.

## 3. `eg_assignments`

| Column | Type | Notes |
|---|---|---|
| `assignment_id` | string | Business key |
| `student_id`, `conversation_id` | string | |
| `counselor_id` | string | Empty for queued |
| `program` | string | |
| `status` | string | queued / assigned / active / closed / reassigned / cancelled |
| `reason` | string | `auto`, `lock_busy`, `no_program_match`, `admin_override`, … |
| `assigned_by` | string | auto / sweeper / admin |
| `assigned_at_ms`, `sla_due_ms`, `closed_at_ms` | number | Epoch ms |
| `notes` | string | |
| `created_at` | string | |
| `version` | number | |

This table is both assignment history and the unassigned queue. Do not delete rows; close them.

## 4. `eg_programs`

| Column | Type | Notes |
|---|---|---|
| `program_id` | string | EAP / KLP / BACHELOR / MASTER / PHD |
| `name`, `level`, `description` | string | |
| `duration_months` | number | |
| `intakes` | string | **JSON array** of `YYYY-MM` |
| `required_documents` | string | **JSON array** |
| `min_age`, `max_age` | number | `null` = no limit |
| `active`, `sort_order` | boolean/number | |
| `updated_at` | string | |

Seeded with five generic programmes. Replace intakes with official dates.

## 5. `eg_requirements` — the university knowledge base

One row per university/programme/intake. `university_id = '*'` is the programme baseline; a specific university row overrides the fields it sets.

| Column | Type | Notes |
|---|---|---|
| `requirement_id` | string | Business key |
| `university_id`, `university_name` | string | `*` = baseline |
| `program_id` | string | |
| `intake` | string | `*` = any; otherwise `YYYY-MM` |
| `gpa_min`, `gpa_scale` | number | Both required if `gpa_min` is set |
| `language_test`, `language_min` | string/number | IELTS/TOEFL/PTE/Duolingo; blank = no criterion |
| `toefl_min` | number | Second accepted test: TOEFL minimum (blank = none) |
| `moi_accepted` | boolean | Medium of instruction accepted: a student with no/`plan` test passes the English criterion |
| `birth_year_min` | number | Earliest birth year from the sheet ("born 1996 or later") |
| `korean_required`, `korean_min` | boolean/number | TOPIK level |
| `backlogs_max` | number | Blank = no criterion |
| `work_experience_required`, `work_years_min` | boolean/number | |
| `portfolio_required`, `interview_required`, `research_required` | boolean | |
| `deadline`, `deadline_dates` | string | Single ISO date, or **JSON array** of ISO dates (multiple rounds: only "every round passed" fails) |
| `tuition_usd`, `scholarship_available` | number/boolean | Informational; not an eligibility criterion |
| `extra_criteria_json` | string | **JSON array** of custom criteria |
| `source` | string | Official URL/document reference |
| `active` | boolean | Only active rows are evaluated |
| `effective_from`, `effective_to` | string | Optional ISO dates |
| `notes` | string | |
| `updated_at` | string | |

No requirements are seeded. This is deliberate: inventing criteria would violate the product rule. See [requirements-import.md](requirements-import.md).

### `extra_criteria_json`

```json
[
  { "key": "portfolio_url", "op": "exists", "mandatory": true, "label": "Portfolio" },
  { "key": "work_years", "op": "gte", "value": 2, "mandatory": true, "label": "Work experience" }
]
```

Operators: `eq`, `neq`, `gte`, `lte`, `gt`, `lt`, `includes`, `exists`. Values come from the student row or `profile_json`.

## 6. `eg_templates`

| Column | Type | Notes |
|---|---|---|
| `template_id` | string | Business key |
| `category` | string | greeting, greeting_religious, greeting_formal, greeting_casual, ask_profile, confirm_profile, eligible, potentially_eligible, not_eligible, insufficient_info, counselor_assigned, human_takeover, spam_warning, rate_limited, followup, closing, error, answer, field_prompt, question_prompt, affirmation |
| `prompt_key` | string | Unified prompt key for `question_prompt` (`edu_snapshot`, `program_goal`, `academic_records`, `final_details`) or the field for `field_prompt` |
| `language` | string | en / bn / banglish |
| `variation_no` | number | 1–10 for message categories (follow-up is extended to 24 rows), 1–5 for `question_prompt`, 1–12 for `affirmation` |
| `body` | string | Slot placeholders `{{name}}`, `{{program}}`, `{{questions}}`, `{{missing}}`, `{{eligibility}}`, `{{summary}}`, `{{counselor}}`, `{{next_step}}`, `{{agency}}`, `{{intake}}`, and for unified prompts `{{edu}}`, `{{goal}}`, `{{records}}`, `{{details}}` |
| `slots` | string | **JSON array** (documentation) |
| `active` | boolean | |
| `weight` | number | Reserved for weighted selection |
| `use_count`, `last_used_ms` | number | Updated after a send |
| `notes`, `updated_at` | string | |

Seeded: **338 rows** = 18 message categories × 10 (180) + 14 extra follow-up variants (24 follow-up rows total) + 78 field prompts + 30 question prompts (2 keys × 3 languages × 5 variants) + 36 affirmations (12 × 3 languages). The engine uses the five-variant prompt bank in `lib/voice.cjs` as the offline floor. The orchestrator also reads the `question_prompt` rows, picks the least-used variant for the prompt/language, and updates `use_count` + `last_used_ms` after the ask. This rotates wording across consecutive users; `last_prompt_template_id` on the lead state prevents same-user repetition. Follow-up selection additionally excludes the conversation's `recent_template_ids` and varies its seed with `nudge_count`; after a follow-up is sent, `EG · 07` records the template and body hash via `EG.state.recordOutbound`, and `EG.outbound.validate` rejects a body already in `recent_outbound_hashes`.

## 7. `eg_conversations`

| Column | Type | Notes |
|---|---|---|
| `conversation_id` | string | = WhatsApp chat id; `__assignment_lock__` is the internal lock row |
| `student_id` | string | |
| `state` | string | new / collecting / confirming / evaluating / advising / assigned / human / paused / closed / lock |
| `current_step` | string | Last action (`ask`, `confirm`, `evaluate`, `assigned`, `followup`, …) |
| `pending_fields` | string | **JSON array** |
| `asked_fields` | string | **JSON object** `{field: {count,last_ms}}` |
| `last_question_keys` | string | **JSON array** |
| `last_question_at_ms` | number | |
| `last_inbound_message_id` | string | Dedupe |
| `last_outbound_hash`, `recent_outbound_hashes` | string | Loop/repetition guard |
| `recent_template_ids` | string | **JSON array**; anti-repeat |
| `last_affirmations` | string | **JSON array** of the last four affirmation phrases, so a word cannot repeat back-to-back |
| `language`, `intent` | string | |
| `consecutive_unanswered`, `nudge_count` | number | |
| `assignment_lease_owner`, `assignment_lease_expires_ms` | string/number | Global assignment lock fields |
| `processing_owner`, `processing_expires_ms` | string/number | Per-conversation processing lease |
| `version` | number | CAS version |
| `flags_json` | string | **JSON object** (`profile_confirmed`, `last_warning_ms`, …) |
| `last_activity_ms` | number | Follow-up / idle close |
| `ai_paused`, `pause_reason`, `paused_until_ms` | boolean/string/number | Takeover / mute |
| `last_error` | string | |
| `outbound_pending_json` | string | Reserved |
| `last_retention_ms` | number | Daily pruning marker |
| `created_at`, `updated_at` | string | |

The `__assignment_lock__` row is internal. Do not delete it.

## 8. `eg_messages`

| Column | Type | Notes |
|---|---|---|
| `message_id` | string | WAHA id / generated outbound id / `err-…` / `session-…` |
| `conversation_id`, `student_id` | string | `__ops__` for error logs |
| `direction` | string | in / out / human / system |
| `kind` | string | text / media / session / error / counselor_notice |
| `body` | string | Truncated to 4000 chars |
| `body_hash` | string | FNV-1a hash for repetition |
| `status` | string | received / processed / blocked / duplicate / sent / failed / dry_run / error |
| `spam_score` | number | 0–100 |
| `template_id` | string | |
| `ai_mode` | string | hybrid / template / llm / fallback / spam / system / human |
| `error` | string | |
| `wa_timestamp_ms`, `created_ms` | number | |
| `execution_id` | string | n8n execution id |
| `meta_json` | string | **JSON object**; includes `inbound_message_id` for reply dedupe |

This table is the audit trail and the rate-limit source. The sweeper prunes rows older than `EG_RETENTION_DAYS` once per day.

## 9. `eg_lead_sync` — outbound CRM forwarding

One row per lead that is offered to the CRM website. This is the sender's audit
trail, not a copy of the CRM lead. See [lead-forwarding.md](lead-forwarding.md).

| Column | Type | Notes |
|---|---|---|
| `sync_id` | string | `ls-<hash(reference)>`; stable per reference |
| `student_id`, `conversation_id` | string | |
| `reference` | string | The `leads.reference` sent to the CRM; unique per logical lead |
| `idempotency_key` | string | `eg-<16 hex>`; sent as `Idempotency-Key` |
| `payload_json` | string | **JSON** — the exact body that was sent; replayed verbatim by the slow retry lane |
| `status` | string | pending / sending / sent / duplicate / invalid / auth_failed / failed / skipped |
| `attempt` | number | Attempts made so far |
| `http_status` | number | Last HTTP status, `0` for a network failure |
| `remote_lead_id` | string | `leads.id` returned by the CRM |
| `error` | string | Field errors, response message, or the transport error |
| `next_retry_ms` | number | `0` = terminal. Otherwise the lease / slow-lane due time |
| `created_at`, `updated_at`, `last_attempt_at` | string | ISO |

`payload_json` is deliberately a snapshot: a retry must send the same bytes with
the same `reference` and `Idempotency-Key`, or the receiver could create a second
lead. Do not edit it unless you intend to replay a different payload.

## 10. `eg_universities` — the sheet mirror

One row per university per tab of the [South Korea University Information List](sheet-sync.md).
Written only by **EG · 11 Sheet Sync** (daily 11:59 AM). Raw cell text is kept
in `*_raw` columns beside every parsed value.

| Column | Type | Notes |
|---|---|---|
| `university_row_id` | string | Business key: `MASTERS-01`, `BACHELORS-07`, `KLP_EAP-03` |
| `sheet_tab` | string | `KLP_EAP` / `BACHELORS` / `MASTERS` |
| `row_no` | number | The sheet's `No.` column |
| `university_name`, `university_key` | string | `university_key` is the slug (`HANSEOUNIVERSITY`) used for matching |
| `location`, `degree_track`, `visa_type` | string | `degree_track`: `EAP` / `KLP` / `BACHELOR` / `MASTER` / `MASTER+PHD` |
| `language_req_raw` | string | Raw English-requirement cell |
| `language_test`, `language_min` | string/number | `IELTS` minimum when parseable |
| `toefl_min`, `topik_min` | number | Informational TOEFL; TOPIK level |
| `moi_accepted` | boolean | "without IELTS / MOI accepted" |
| `dob_req_raw`, `birth_year_min` | string/number | "1996 / 32 years old limit" → earliest year |
| `gpa_req_raw` | string | Raw GPA cell |
| `gpa_min_5`, `gpa_min_4` | number | Dual-scale minimums; blank = no criterion |
| `deadline_raw`, `deadline_dates` | string | Raw text + **JSON array** of ISO dates (year present only) |
| `tuition_json` | string | **JSON array** of `{major, krw, bdt}`; lakh grouping normalised |
| `language_tuition` | string | D-4 language tuition raw (KLP/EAP tab) |
| `scholarship_raw` | string | Waiver tiers text |
| `fee_application`, `fee_admission`, `fee_housing`, `fee_insurance` | string | Fee cells verbatim (mixed formats stay text) |
| `remarks` | string | |
| `source_url` | string | Sheet edit URL stamped on every row |
| `active` | boolean | False when the row disappeared from the sheet |
| `synced_at` | string | ISO stamp of the last sync that refreshed the row |

`EG · 11` also derives one `eg_requirements` row per mirror row
(`requirement_id = SHEET-<key>-<program>`) so eligibility tracks the sheet;
see [sheet-sync.md](sheet-sync.md) for the parsing rules.

## 11. `eg_turns` — funnel counters without message text

One row per processed inbound turn. Written by **EG · 02 Orchestrator** after
the reply attempt. It exists so the daily digest can report turns, completion
and language mix without enabling n8n success-execution retention (which would
store message text).

| Column | Type | Notes |
|---|---|---|
| `turn_id` | string | Business key = the inbound WAHA message id |
| `conversation_id`, `message_id` | string | |
| `language` | string | `en` / `bn` / `banglish` |
| `action` | string | Engine action for the turn |
| `stage` | string | Conversation state after the turn |
| `fields_collected`, `fields_missing` | number | Profile completeness snapshot |
| `sent` | boolean | Whether the reply was delivered |
| `ai_mode`, `candidate_sources`, `applied`, `rejected`, `conflicts`, `ask_count` | string/number | Per-turn extraction audit: JSON lists of field names only (no values), never message text |
| `created_ms`, `created_at` | number/string | |

No message body, phone number or profile value is stored here. Retention is
the same as `eg_messages`; see [data-handling.md](data-handling.md).

---

## Limits that shape the design

| Limit | Consequence |
|---|---|
| Column types are only `string`, `number`, `boolean`, `date` | Arrays/objects are JSON strings; code parses/serialises them |
| No JSON column type | `profile_json`, `documents_status`, `eligibility_json`, `flags_json`, `meta_json`, `extra_criteria_json` are text |
| No unique constraints | Dedupe is application-level; assignment uses a global lock |
| No transactions | Multi-row operations use CAS/leases and ordered writes |
| No atomic increment | Workload is counted from assignment rows, not a counter |
| No Code-node access | All access goes through Data Table nodes or the UI |
| Default 200 MiB/table | Messages are pruned; see `EG_RETENTION_DAYS` |
| Table names, not IDs | Portable JSON; physical tables are instance-specific |
| `table/create` cannot add columns | Schema changes need a new table or manual column management |

## Setup and schema changes

- First install: run `EG · 00 Setup`. It creates tables/seeds and never overwrites existing primary keys.
- Re-running setup: safe; it inserts only missing seeds.
- Editing a template/requirement/counselor: edit the row in the UI. Setup will not overwrite it.
- Adding a column: the Data Table UI can add a column manually, then update `data/tables.json`, `lib/` serializers and the workflow mappings. Re-running setup will not add it to an existing table.
- Deleting a table: re-run setup; the table will be recreated with seed rows. Existing data is lost.

### Branch release upgrade

This release adds:

- `eg_students.last_education`, `education_branch`, `program_eligibility`, `eligible_programs`, `programme_field`, `study_gap_years`
- `eg_students.{ssc,hsc,bachelor,masters,phd,diploma,other}_{year,gpa,scale}`
- `eg_templates.prompt_key`
- `eg_conversations.last_affirmations`

`table/create` cannot add columns to an existing table. Add these in the Data Tables UI (or recreate the tables and re-seed) before running the new workflows.

### Lead-forwarding release upgrade

This release adds one new table and no column changes:

- `eg_lead_sync` (15 columns) — outbound CRM audit trail, see §9

`EG · 00 Setup` loops over every table with `createIfNotExists`, so re-running it once creates `eg_lead_sync` and leaves the other eight tables untouched. No manual column work is needed for this release.

### Sheet-sync release upgrade

This release adds one new table and no column changes:

- `eg_universities` (32 columns) — structured mirror of the university sheet, see §10

Re-run `EG · 00 Setup` once; it creates `eg_universities` and leaves the other nine tables untouched. Then activate the new **EG · 11 Sheet Sync** workflow. See [sheet-sync.md](sheet-sync.md).

## Backup

Back up the n8n Postgres volume/database and the WAHA session volume. The Data Tables are in the same n8n database. A logical backup:

```powershell
docker compose exec -T postgres pg_dump -U edubot -d n8n > backups/n8n-$(Get-Date -Format yyyyMMdd-HHmm).sql
```

Restore into a fresh n8n database before starting n8n. Never restore over a running instance.
