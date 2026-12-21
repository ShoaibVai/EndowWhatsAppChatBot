# Decision log

## D-01 — Data Tables, not a custom Postgres schema

**Date:** 2026-11-23
**Status:** accepted

Use n8n Data Tables for all business data. The requirement explicitly names Data Tables and expects editable knowledge without SQL.

**Consequences:** stringified JSON, no unique constraints/transactions/atomic increments; leases and CAS in code; 200 MiB per table.

## D-02 — Reference tables by name, never by ID

**Date:** 2026-11-23
**Status:** accepted

`dataTableId` uses `{ mode: "name" }`. Instance-specific table IDs make exported JSON non-portable.

**Consequences:** table names are part of the contract; renaming a table requires a JSON regeneration and a UI-visible break.

## D-03 — Internal webhooks instead of Execute Workflow

**Date:** 2026-11-23
**Status:** accepted

Sub-workflows expose secret-protected webhooks; parents call `$env.EG_INTERNAL_BASE_URL`.

**Why:** `Execute Workflow` stores instance-specific workflow IDs and requires post-import wiring. Webhooks make the JSON portable and independently testable.

**Consequences:** endpoints are reachable through the public n8n host; `X-EG-Token` is mandatory; each sub-workflow must be published.

## D-04 — One global assignment lock

**Date:** 2026-11-23
**Status:** accepted

Assignment runs inside a CAS lock on `eg_conversations.__assignment_lock__`; capacity is counted from `eg_assignments`.

**Why:** no transactions/unique constraints/atomic increment. A per-conversation lock alone cannot prevent two different students over-assigning the same counselor.

**Consequences:** assignments are serial; a queued path is required; the lock lease expires after 90 s and is cleared by the sweeper.

## D-05 — Jev for decisions, a generative model for wording

**Date:** 2026-11-23
**Status:** accepted

Jev 1.13 returns typed judgments. It cannot generate text and is weak at math/dates. An OpenAI-compatible model handles strict-JSON extraction and natural phrasing; deterministic code handles GPA/dates/assignment/validation.

**Consequences:** two model dependencies; fallbacks for both; the wording model is guarded against new facts.

## D-06 — Template-first state messages, LLM only inside an allowlist

**Date:** 2026-11-23
**Status:** accepted

Every state transition has 10 template variations. The model may rephrase using only supplied facts; the template is the fallback. Safety categories are deterministic and never call the model.

**Consequences:** anti-repetition uses `recent_template_ids`; the guard rejects new numbers/promises/universities.

## D-07 — No university criteria seeded

**Date:** 2026-11-23
**Status:** accepted

The requirements table starts empty. The sample file contains inactive rows for format only.

**Why:** inventing admission criteria is worse than returning `Insufficient Information`.

**Consequences:** the system cannot declare eligibility until official rows are imported. This is intentional.

## D-08 — Per-conversation processing lease

**Date:** 2026-11-23
**Status:** accepted

The orchestrator acquires `processing_owner` + `processing_expires_ms` with a `version` CAS before doing work.

**Why:** WAHA retries and rapid messages can start concurrent executions. A conversation-level lease prevents double extraction/replies.

**Consequences:** a second execution returns `busy`; the lease expires in 90 s; the first-contact path inserts the conversation row before acquiring.

## D-09 — Two-layer reply idempotency

**Date:** 2026-11-23
**Status:** accepted

1. The orchestrator reply call has **no retry**.
2. The reply workflow checks `meta_json.inbound_message_id` and returns the existing outbound row.

**Why:** an HTTP retry after a successful WhatsApp send duplicates the message. The guard also protects manual/repeated calls.

**Consequences:** `eg_messages.meta_json` stores the inbound id; the reply workflow does one extra query.

## D-10 — Keep the Compose project name and volumes

**Date:** 2026-11-23
**Status:** accepted

The app is Endow, but the Compose project remains `edubot`.

**Why:** renaming creates new volumes and loses the n8n database/Data Tables and the WAHA session.

**Consequences:** container names and `.env` defaults still say `edubot`; the UI/docs say Endow. Rename only with a volume migration.

## D-11 — Dry-run and deterministic mock

**Date:** 2026-11-23
**Status:** accepted

`EG_DRY_RUN=true` skips WAHA; `tools/mock-ai.mjs` implements both Jev and chat contracts.

**Why:** local E2E must be possible without a linked WhatsApp number or API spend.

**Consequences:** the delivered instance is dry-run until the QR is linked; the mock is the default local test path.

## D-12 — Setup runs in the main process, not the CLI

**Date:** 2026-11-23
**Status:** accepted

The setup workflow has a Manual Trigger and a secret webhook. The webhook is used for automated setup.

**Why:** n8n 2.48.7 disables the Data Table module in `n8n execute` CLI mode (`Attempted to use Data table node but the module is disabled`).

**Consequences:** setup must be run from the editor or the active webhook; the CLI can still import/publish workflows.

## D-13 — Error workflow set per workflow

**Date:** 2026-11-23
**Status:** accepted

`EG · 08 Ops` is the Error Workflow for the eight runtime workflows (not itself).

**Why:** unhandled errors need one persisted trail and an optional alert.

**Consequences:** a fresh import requires setting it manually or running `tools/set-error-workflow.sql` with the Ops ID.

## D-14 — Four unified prompts, branch by last completed education

**Date:** 2026-11-25
**Status:** accepted

The intake asks four related blocks instead of one field at a time:

1. `edu_snapshot` — last completed education + result + passing year.
2. `program_goal` — target level (restricted by branch), subject, country.
3. `academic_records` — branch-specific records, plus DOB where the branch needs it.
4. `final_details` — intake, English test, passport name, plus DOB when not already captured.

The branch is decided by `last_education`, not by the target level:

| Last education | Allowed target levels | Academic block |
|---|---|---|
| Bachelor's | Master's, PhD | HSC + degree result |
| HSC | Bachelor's, EAP, KLP | SSC + HSC + DOB |
| Master's | PhD, otherwise counselor review | Bachelor's + Master's |
| PhD | Counselor review | Bachelor's + Master's |
| SSC | EAP/KLP, otherwise counselor review | SSC + DOB |
| Diploma | Bachelor's/EAP/KLP, otherwise counselor review | Diploma + DOB |
| Other | Counselor review | Last education + DOB |

**Why:** the old flow asked eight to ten fragmented questions, often re-asking closely related values. Grouping them reduces turns and keeps the conversation natural without inventing policy.

**Consequences:** `last_education`, `education_branch`, `program_eligibility`, `eligible_programs`, `programme_field`, `study_gap_years` and per-level `{level}_{year,gpa,scale}` are first-class student columns. A level outside the branch is cleared and re-asked with the allowed options. “Counselor review” still collects the academic block and hands off; the bot never guesses eligibility for an undefined path.

## D-15 — Five pre-written prompt variants and affirmation rotation

**Date:** 2026-11-25
**Status:** accepted

Every unified prompt has five pre-written variants per language in `lib/voice.cjs` and `eg_templates` (`category = question_prompt`, `prompt_key = ...`). Only slots (levels, records, details) are dynamic. Affirmations live in a separate 12-entry bank per language and the last four are excluded from selection.

**Why:** templated asks minimise free-form generation and keep tone consistent; a separate affirmation bank prevents praise words from colliding with neutral connectors or repeating back-to-back.

**Consequences:** `eg_templates.prompt_key` identifies the prompt; `eg_conversations.last_affirmations` stores the rotation history. A word can only return after at least four other affirmations. The engine records the chosen affirmation on the lead state. The orchestrator selects the least-used `question_prompt` row for the prompt/language and updates `use_count` + `last_used_ms`, so wording rotates across consecutive users; `last_prompt_template_id` prevents same-user repetition. Strict cross-user atomicity would need a global lock; the current update is best-effort under simultaneous executions.

## D-16 — Lead sync gates on the engine turn kind, not the mapped decision

**Date:** 2026-11-29
**Status:** accepted

`Turn` maps the engine's `final` turn to `decision.action = "evaluate"`, because the summary is composed in the evaluate branch, and keeps the turn kind in `decision.reason`. `Finalize` therefore publishes both `action` and `reason`, and `Build Lead Sync` gates on `reason` (`f.reason || f.action`).

**Why:** the branch previously read only `action`, so `shouldForward({ action: "evaluate" })` rejected every conversational lead. The profile was saved and the summary composed, but `eg_lead_sync` stayed empty — only the direct `/webhook/eg-lead-sync` call ever forwarded. A dry-run intake on the VPS proved it: `eg_students` and `eg_conversations` written, no sync row, no portal lead.

**Consequences:** `tests/lead-sync-wiring.test.cjs` pins the contract (Finalize emits `reason`, Lead Sync reads `f.reason`, `evaluate` stays rejected). `EG_LEAD_SYNC_ON` still lists turn kinds, so `final` remains the correct value. Do not "fix" this by setting `EG_LEAD_SYNC_ON=evaluate`; that would forward on any evaluate turn and hide the mapping.

## D-17 — Pin n8n 3.4.1 and adopt the v3 environment defaults

**Date:** 2026-12-02
**Status:** accepted

Upgrade both `n8n` and `n8n-worker` from `2.48.7` to the current stable `3.4.1`. Pin the tag in the base compose and the VPS override instead of using `latest`.

**Why:** Docker `latest`/`stable` now resolves to `3.4.1`; pinning makes local and VPS identical and reproducible. The update stays Docker-based (v3 no longer ships an npm package) and keeps queue mode.

**Consequences:**
- `OFFLOAD_MANUAL_EXECUTIONS_TO_WORKERS` is removed in 3.0; manual executions always run on workers. The variable is gone from the shared environment.
- `N8N_RUNNERS_TASK_TIMEOUT` is set to `300` to keep the 2.x five-minute default; 3.0 lowers it to 60 seconds.
- `~/.n8n/binaryData` becomes `~/.n8n/storage` on first start. The whole `n8n_data` volume is mounted at `/home/node/.n8n`, so no host path changes.
- Encryption-key rotation is on by default; the pre-update database backup **and** `N8N_ENCRYPTION_KEY` must be kept together.
- A v3 upgrade is one-way: rollback requires restoring the pre-update database, not just changing the image tag.

## D-18 - Hard 30-year lead age cap

**Date:** 2026-12-13
**Status:** accepted

A lead older than 30 is not a real lead. `lib/eligibility.cjs` exposes `MAX_LEAD_AGE = 30`; `evaluate()` returns `Not Eligible` with reason `age_above` and `age_gate = { limit, age, over }`. A programme may set a stricter `max_age`, but it can never raise the cap.

**Why:** the business requires that only applicants aged 30 or younger enter the pipeline. Age is a universal policy, not a university criterion, so it must not depend on campaign row configuration.

**Consequences:**
- `EG · 02` branches on `age_above` before `EG · 05 Assign`: no counselor assignment, no counselor notification, no CRM forward. The conversation is closed with `pause_reason = not_eligible` and `eg_students.assignment_status = not_eligible`.
- `lib/leadforward.shouldForward()` rejects `age_above`, and `EG · 10` has a direct-call guard, so `portal_sync` cannot bypass it.
- Missing date of birth stays `Insufficient Information`; date of birth is required before the final step. A manual admin assign remains an explicit override.
- `lib/voice.cjs` owns the rejection wording (English, Bangla, Banglish); no counselor promise is made.


## D-19 - Complex-question handoff to a named counselor

**Date:** 2026-12-13
**Status:** accepted

A question with no knowledge-base topic, or an off-topic message, is not guessed at. An unassigned lead is handed to the complex-question counselor, resolved from `eg_counselors` by `EG_COMPLEX_COUNSELOR_EMAIL` (default `nusrat@example.com`, Nusrat Jahan). That counselor is excluded from automatic rotation by email, but stays assignable manually or by an explicit handoff.

**Consequences:**
- The bot asks for a phone twice when none is known; after the second unanswered ask it hands over with the chat id and `phone not provided`.
- `EG · 05` writes an explicit assignment (`assigned_by=handoff`, `reason=complex_question`) only when no settled assignment exists. A busy assignment lock, an existing owner or a missing counselor row falls back to a normal counselor handoff rather than a false Nusrat claim.
- `EG · 13` sends the phone, the exact question and a short brief. The conversation becomes `human` with `pause_reason=nusrat_handoff` and no timed resume; the paused handler stays silent.
- An already-assigned lead is not reassigned and gets no bot reply. `EG · 13` sends the owner a `wrong_channel` brief with the question and asks them to follow up; the chat is paused with `pause_reason=wrong_channel`.
- Complex-question handoffs forward to the CRM once a name and phone exist, even though the turn is a human handoff.

## D-20 - Manager duty hours: bot silent during the manager's shift

**Date:** 2026-12-20
**Status:** accepted

The human lead-collection manager answers chats from the same WhatsApp account
during her shift; the bot must not talk over her. Default schedule:
`EG_DUTY_HOURS_START=9`, `EG_DUTY_HOURS_END=18`, `EG_DUTY_OFF_DAYS=FRI`, Dhaka
time. Outside the shift and on the off day the bot takes over. The check is a
pure time function (`EG.util.dutyState` / `dutyFromEnv`) evaluated when a
message arrives, not a per-conversation pause row written at 09:00 and cleared
at 18:00.

**Why:** a scheduling job that pauses and resumes every conversation would have
to touch many rows, can be missed if n8n restarts at the boundary, and would
rely on `ai_paused` for two unrelated meanings (human takeover vs shift).

**Consequences:**
- `EG · 02` returns `{status:"paused", reason:"manager_on_duty"}` right after
  duplicate detection; messages are persisted by `EG · 01` and marked
  processed, no LLM, no spam call, no presence receipts.
- A takeover reply during a shift sets `paused_until_ms` to the shift end;
  outside a shift it stays `now + EG_PAUSE_HOURS`.
- About five minutes after a duty-day shift ends, `EG · 07` sends one bot turn
  for each chat whose unanswered text messages arrived during the shift
  (`EG.util.dutyUnanswered`), using the existing orchestrator webhook. A
  `flags_json.duty_catchup_day` marker on `__assignment_lock__` keeps it
  once-per-day without a schema change.
- Follow-up nudges are skipped while on duty. Assignment, eligibility and CRM
  forwarding are unchanged: off-shift leads still forward automatically.
- `EG_DUTY_HOURS_ENABLED=false` restores the pre-D-20 behaviour.

## D-23 - Incoming-call auto-decline removed (2026-12-21)

**Date:** 2026-12-21
**Status:** accepted (product request)

**Change:** the bot no longer rejects incoming WhatsApp calls and no longer sends the
"calls to this number are not answered" message. Removed from `EG · 01 Inbound`: the
`call.received` branch in `Init` and the 13 call nodes (`IF Call` … `Log Call Reply`).
`lib/calls.cjs` is deleted, and `docker-compose.yml` drops `call.received` from
`WHATSAPP_HOOK_EVENTS`, so WAHA stops posting call events entirely. A call now simply
goes unanswered in WhatsApp (no auto-decline, no log row in `eg_messages`).
`tests/hardening.test.cjs` pins the removal. Rollback: restore from the pre-change
backup and redeploy; re-add `call.received` to `WHATSAPP_HOOK_EVENTS`.

## D-22 - Hardening pass from the end-to-end review (2026-12-21)

**Date:** 2026-12-21
**Status:** accepted

**Changes (with regression tests in `tests/hardening.test.cjs` unless noted):**

1. **Busy is not a failed attempt.** `EG · 01 Retry Plan` and `EG · 07 Bump Recovery` no longer increment `recovery_attempts` when the orchestrator answers `busy`. Before, three messages sent during one slow turn exhausted the 3-attempt budget and were marked `failed` without ever being tried.
2. **Mid-turn takeover is respected.** `EG · 01 Pause Chat` bumps the conversation `version`; `EG · 02 Save Conversation Final` is version-gated (`conversation_id` + leased `version`); a new `Recheck Pause` / `Reply Gate` step silences the reply when `ai_paused` became true (human_takeover/admin/admin_closed) during the turn. Takeover also inserts a conversation row when the chat had none (first contact during a shift).
3. **Lease has its own TTL.** `EG_LEASE_TTL_SEC` (default 180 s) replaces the reused `EG_ASSIGN_LOCK_TTL_SEC` (90 s), which could expire mid-turn while a slow extract or eligibility call was still running.
4. **Model output is untrusted.** `leadstate.fromExtraction` tags candidates `source: 'model'` (never `confirmed`), carries the model's own confidence with no floor, and drops values below 0.6. Model corrections need confidence ≥ 0.8 and never mark a field confirmed.
5. **Extraction timeouts align.** `EG · 03` model calls are 12 s with no HTTP-level retry (its repair retry is the single retry), so its worst case stays inside the orchestrator's 30 s call and no orphan run keeps spending tokens.
6. **Link-only messages no longer get a spam warning.** A bare URL still scores 30 for blocking but warns only when another signal (scam term, shouting, very long body) backs it up.
7. **`U.num("N/A")` is `null`, not `0`.**
8. **Ops alert deduplication is real.** `EG · 08` reads recent `__ops__` errors, notifies on the first occurrence and every tenth within 15 minutes with `[xN suppressed]`, logs every occurrence, and fails open when the table is unreadable.
9. **Duty catch-up is acknowledged.** The day marker is written only when every catch-up call returned `accepted`/`duplicate`/`paused`.
10. **A blocked burst marks every message in the batch.**
11. **Real page limits.** `dtGet` emits `returnAll:false` + `limit` when a limit is given. `EG · 05 Get All Assignments` stays deliberately unbounded.
12. **Queue fairness.** `EG · 07` reads up to 10 queued rows and rotates through them, so one unassignable student cannot starve the queue.
13. **`EG · 09 portal_sync`** reads assignment status `assigned` (was `active`, which never matched).
14. **Execution-data settings aligned with the documentation — with a caveat.** `saveDataSuccessExecution` is now `none` for every workflow (it was `all` for 00, 01, 02, 03, 05, 06, 13), in both `workflow_entity.settings` and the published `workflow_history.settings` row — n8n 3.4.1 reads the published row, and the deploy tool now writes `settings` into `workflow_history` (it used to leave it `{}`). Verified on the live 3.4.1 queue-mode instance: n8n still stores a row for every successful execution, and for `webhook`-mode runs it keeps node data (EG · 01 retains the WAHA payload incl. chat id/message text). Trigger-mode runs (sweeper, lead sync) are reduced to tiny metadata. Retention of successful runs is bounded by `EXECUTIONS_DATA_MAX_AGE` (lowered from 168 h to 48 h).
15. **Retention covers `eg_turns`**; `continueOnFail` on the parallel Finalize writes.
16. **Config defaults aligned** (compose / vps override / `.env.example`): `EG_MAX_QUESTIONS_PER_MESSAGE=3`, `EG_LEAD_SYNC_ENABLED=true`, `EG_LEAD_SYNC_ON=final,update`, `EG_LEAD_SYNC_TIMEOUT_MS=10000`; WAHA pinned by digest; `EG_JEV_URL` optional (nothing calls Jev).

**Not done, on purpose:** narrowing `Get Question Templates` needs an OR filter the Data Table node does not expose safely (revisit with a category view); multi-chat recovery per sweep; pruning `eg_assignments`; fewer workflow hops.

## D-21 - Answer topics derived from real lead/student chats

**Date:** 2026-12-21
**Status:** accepted

Real conversations from the agency's lead/student chats were exported, labelled
and categorised to find the questions the bot could not answer. Only the 504
question-like messages in lead and student chats were analysed; colleague and
partner chats were excluded. Existing `lib/kb.cjs` topics matched only 22% of
them.

**Decision:** extend `lib/kb.cjs` rather than add a model-training loop:
- eight new topics appended after `visa` — `eligibility_check`,
  `application_process`, `application_status`, `contact_counselor`,
  `office_hours`, `english_test_requirement`, `transfer_change`,
  `interview_info`;
- widen the regexes of `eap_info`, `klp_info`, `university`,
  `required_documents`, `bank_statement`, `intake` and `deadline`;
- skip rules in `detectTopics` keep the new generic topics from doubling up
  on more specific ones (`no_ielts`, `low_cgpa`, `study_gap`, `age_limit`,
  `after_hsc`, `bachelor_to_masters`, `application_process`).

**Why:** the bot's replies are deterministic KB answers followed by the existing
intake flow. Adding topics keeps that model (no extra LLM calls, testable by
`npm test`), whereas changing prompts or fine-tuning would be opaque and risky
for fee/date/visa accuracy.

**Consequences:**
- KB entry count 54 -> 62; question coverage on the 504 real questions 22% ->
  51.8%.
- New answers are deliberately conservative (no invented fees, dates, scores or
  guarantees); file-specific questions route to the counselor. `office_hours`
  states Saturday-Thursday 9 AM-6 PM, Friday closed, taken from an actual reply.
- `data/training/` (raw chat export, labels, Q&A pairs) is gitignored because it
  contains student PII; kept locally only.
- Regression tests in `tests/training-topics.test.cjs` pin the new detection and
  wording. Workflow JSON rebuilt and the four workflows that inline `kb.cjs`
  redeployed (`EG 02`, `03`, `06`, `07`).
- Next: use the 112 direct human answers for prompt few-shot examples or
  further gap analysis (documents/status phrases).
