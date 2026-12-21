# Architecture

Endow Global Education — South Korea admissions assistant.

## 1. Shape of the system

```mermaid
flowchart LR
  WA[WAHA<br/>WhatsApp] -->|message / message.any / session.status| IN[EG · 01<br/>Inbound]
  IN -->|X-EG-Token| OR[EG · 02<br/>Orchestrator]
  OR --> SP[spam gate]
  SP --> JE[Jev 1.13<br/>8 typed questions]
  SP --> EX[EG · 03 Extract<br/>strict JSON]
  EX --> ST[state machine]
  ST --> EL[EG · 04 Eligibility<br/>deterministic]
  ST --> AS[EG · 05 Assign<br/>global CAS lock]
  EL --> AS
  ST --> RP[EG · 06 Reply<br/>template + guard]
  AS --> RP
  RP --> WA
  OR -->|action = final| LS[EG · 10 Lead Sync<br/>outbound POST]
  LS -->|bearer + idempotency| CRM[(CRM website<br/>leads table)]
  OR --> TB[(11 Data Tables)]
  EL --> TB
  AS --> TB
  SW[EG · 07 Sweeper] --> AS
  SW --> RP
  SW --> TB
  ER[EG · 08 Ops] --> TB
  AD[EG · 09 Admin] --> TB
```

| Workflow | Trigger | Responsibility | Approx. nodes |
|---|---|---|---|
| EG · 00 Setup | Manual + secret webhook | Create tables, seed programmes/counselors/templates, create lock row | 27 |
| EG · 01 Inbound | WAHA webhook | Persist-first, 3.5 s burst debounce, presence, takeover detection, session alerts | 57 |
| EG · 02 Orchestrator | Internal webhook | Lease, duty-hours check, spam gate, extraction, decision, eligibility, assignment, reply, persistence | 89 |
| EG · 03 Extract | Internal webhook | Strict-JSON extraction + repair + deterministic fallback | 14 |
| EG · 04 Eligibility | Internal webhook | Pure rules + deterministic shortlist, no model | 9 |
| EG · 05 Assign | Internal webhook | Global CAS lock, workload, priority, round-robin, queue, counselor notice | 43 |
| EG · 06 Reply | Internal webhook | Template variation, guard, WAHA send, idempotent log | 29 |
| EG · 07 Sweeper | Every minute + 5 min | Lock recovery, queued assignments, pending-message recovery, quiet-hours follow-ups, idle close, retention, WAHA health, duty-hours catch-up | 69 |
| EG · 08 Ops | Error Trigger | Deduplicated alert, then persist error | 12 |
| EG · 09 Admin | Secret webhook | pause / resume / close / status / assign / portal_sync, counselor notice | 40 |
| EG · 10 Lead Sync | Internal webhook + every 5 min | Create + update by reference, validate, POST, retry, audit | 39 |
| EG · 11 Sheet Sync | Daily + secret webhook | Fetch/parse the sheet, mirror + requirements, diff digest | 25 |
| EG · 13 Counselor Notify | Internal webhook | WhatsApp brief to the assigned counselor, idempotent | 23 |

(EG · 12 Media was retired: media messages are persisted by EG · 01 and routed straight to EG · 02.)

**Manager duty hours.** `EG · 01` skips presence receipts and caps a phone-side
takeover pause at the shift end while the manager is on duty. `EG · 02`'s
`Hydrate` computes the schedule once and returns `paused` (`manager_on_duty`)
before the paused handler, so the bot is silent during the shift without a
stored per-chat pause. About five minutes after a duty day's shift ends,
`EG · 07` runs the duty catch-up: it reads that day's messages and sends one
`/webhook/eg-orchestrator` turn per chat whose shift messages were never
answered (no later `human` row and no bot reply meta pointing at the message).
Follow-up nudges are also skipped while the manager is on duty. See
`docs/operations.md` §2.1.

- **A `busy` answer is not a failed delivery.** When two messages from one chat arrive close together, the second is answered `busy` (409) while the first turn still holds the lease. Since the recovery fix the batch simply stays `pending_process` and is picked up by the sweeper; it does not spend one of the three `recovery_attempts`.
- A blocked or muted burst marks every message in the batch (`blocked` / `rate_limited`), not only the newest id.
- A phone-side reply stores the pause even when the chat had no conversation row yet (first contact during a shift inserts one), and bumps the conversation `version`.
- **Success executions.** `saveDataSuccessExecution = none` is set on every workflow (in `workflow_entity` and in the published `workflow_history` row). On n8n 3.4.1 queue mode this reduces trigger-mode runs (sweeper, lead sync) to tiny metadata, but n8n **still stores a success execution row and keeps node data for webhook-mode runs** (notably EG · 01's WAHA payload). Size is bounded by `EXECUTIONS_DATA_MAX_AGE` (48 h). Failed and manual executions are kept for triage. To debug a live success path temporarily, inspect from the n8n UI; there is no need to re-enable anything.
- Retention also prunes `eg_turns` with the same `EG_RETENTION_DAYS` window as `eg_messages`.

The orchestrator is the largest workflow by design; the heavy policy lives in `lib/*.cjs`, not in the graph. Splitting it further would move the state machine into a sub-workflow without reducing the logic. `npm run verify` warns above 75 nodes; the pre-existing warning for EG · 02 (currently 89) is accepted.

## 2. Why internal webhooks instead of Execute Workflow

`n8n-nodes-base.executeWorkflow` stores a **workflow ID**, which is instance-specific. Importing the same JSON on another instance requires re-wiring every reference.

Every sub-workflow here exposes a webhook (`/webhook/eg-extract`, `/webhook/eg-eligibility`, `/webhook/eg-assign`, `/webhook/eg-reply`, `/webhook/eg-lead-sync`) and validates `X-EG-Token` against `WEBHOOK_SHARED_SECRET`. The parent calls `$env.EG_INTERNAL_BASE_URL + '/webhook/...'`.

Consequences:

- Exported JSON is portable and has no placeholders to replace.
- Sub-workflows are independently testable with `Invoke-WebRequest`.
- The endpoints are reachable through the public n8n host, so the shared secret is mandatory and must be long/random.
- Each sub-workflow must be **published**; unpublished = 404.

## 3. Inbound path

`EG · 01`:

1. Webhook `POST /webhook/eg-inbound`, `responseMode: onReceived` → WAHA gets 200 immediately.
2. `Init` validates `X-EG-Token` (fail-closed), parses `event` + `payload`, normalises the WAHA timestamp.
3. `message` from a user → **persist first**: the `eg_messages` row is upserted as
   `pending_process` before any model or reply runs. An already `processed`/
   `received` id is a duplicate and stops.
4. `Wait Debounce` sleeps `EG_DEBOUNCE_MS` (default 3.5 s), then reads every
   still-pending row for the chat. The newest message owns the burst: it
   concatenates all bodies into one turn, marks them `processed`, and replies
   once. Older executions mark themselves `buffered` and exit, so three
   messages in one second never produce three replies.
5. Presence (`sendSeen`, `startTyping`) is fire-and-forget behind `IF Presence`
   (`EG_WAHA_PRESENCE_ENABLED`).
6. `Call Orchestrator` posts the combined text plus `message_ids` to the
   internal webhook with a short timeout; the orchestrator continues even if the
   inbound call has already returned.
7. `message.any` + `fromMe:true` + `source != api` → human takeover: pause the conversation and log the human message.
8. `session.status` → only `FAILED`, `STOPPED`, `WORKING` are logged. `SCAN_QR_CODE` repeats every few seconds and is ignored.
9. Media → logged, then forwarded to `EG · 12` (`/webhook/eg-media`). With
   `EG_MEDIA_AI_ENABLED=false` the student gets a short request to type the
   question; with `true` the caption continues as a normal media turn.

## 4. Orchestrator lifecycle

### 4.1 Processing lease

Data Tables have no transactions. Before doing any work, the orchestrator acquires a per-conversation lease:

```text
read conversation (version = N, processing_expires_ms)
if lease is live and owned by another execution → busy
else UPDATE ... WHERE conversation_id = ? AND version = N
     SET processing_owner = execution_id,
         processing_expires_ms = now + 90s,
         version = N + 1
```

`Check Lease` verifies the returned row's owner and version. Only one execution can win. If the row does not exist, `Seed Conversation` inserts the default row first (first-contact path).

The lease length is its own setting, `EG_LEASE_TTL_SEC` (default 180 s). It must outlast the slowest legitimate turn — the worst case is extract (two 12 s model calls) + eligibility + assign + reply — and is deliberately not the assignment-lock TTL. A second message that arrives while the lease is held gets `busy`; that reply does not count as a failed delivery attempt.

If a run crashes, the lease expires; the next message can acquire it. The sweeper also clears expired assignment locks.

### 4.2 Spam gate

Reads the last 10 minutes of `eg_messages` for the conversation (excluding the current message), plus the text signals, then decides:

| Action | Meaning |
|---|---|
| `allow` | Continue |
| `warn` | Continue; warning cooldown is recorded |
| `throttle` | Wait 20 s, then continue |
| `mute` | Pause the conversation 15 min, send `rate_limited`, release lease |
| `block` | Log `blocked`, no reply, release lease |

Spam-blocked messages never reach Jev or the wording model.

### 4.3 Jev and extraction

Jev is called with a structured state and 8 typed questions. Its answers are normalised into `{language, intent, wantsHuman, isSpam, answersPending, hasProfileData, frustration, urgency, confidence}`.

`EG · 03` calls the wording model with `response_format: json_object`, validates every field, and retries once with the parse error. If the model fails, a deterministic extractor fills what it can (GPA, IELTS/TOEFL/PTE/Duolingo, TOPIK, programme, intake).

`Turn` (the engine, `lib/engine.cjs`):

1. Loads the per-phone lead state from `flags_json.lead` (or rebuilds it from `eg_students`). Every field is `{value, source, confirmed, asked_at}`.
2. Merges deterministic extraction (`lib/leadstate.cjs`, English/Bangla/Banglish) with the model’s `EG · 03` output. Typed values are accepted silently; explicit corrections overwrite; conflicts without a correction cue are ignored.
3. Chooses `ask`, `final`, `answer`, `human`, `media` or `assigned`. Questions are answered first; otherwise the next **unified prompt** is asked, not one field at a time.
4. Projects the state to `eg_students` (`last_education`, branch, eligibility and per-level passing years), saves before replying, then persists `flags_json.lead`.
5. `final` runs eligibility and assigns a counselor for **every** completed intake — eligible, not eligible or insufficient — then sends one summary. The category changes the wording, not whether a human takes over.

There is no confirmation state. At most one confirmation sentence is allowed per conversation, and only for an inferred/ambiguous value; “stop asking me to confirm” disables it.

### 4.3a Unified prompt flow

The intake asks four related blocks instead of eight to ten fragmented questions. One message can carry several fields; the parser fills everything it can, and the next prompt only covers what is still missing.

```mermaid
flowchart TD
  S([new lead]) --> E["1 · edu_snapshot<br/>last completed education<br/>+ result + passing year"]
  E --> B{last education}
  B -->|Bachelor's| G1["2 · program_goal<br/>Master's / PhD + subject + country"]
  B -->|HSC| G2["2 · program_goal<br/>Bachelor's / EAP / KLP + subject + country"]
  B -->|Master's, PhD, SSC, Diploma, Other| G3["2 · program_goal<br/>allowed levels + subject + country<br/>program_eligibility = COUNSELOR_REVIEW"]
  G1 --> A1["3 · academic_records<br/>HSC result + year<br/>(degree result already captured)"]
  G2 --> A2["3 · academic_records<br/>SSC result + year<br/>+ date of birth"]
  G3 --> A3["3 · academic_records<br/>branch-specific records<br/>+ date of birth where needed"]
  A1 --> F["4 · final_details<br/>intake + English test + passport name<br/>+ DOB when not captured"]
  A2 --> F
  A3 --> F
  F --> SUM["one summary<br/>+ counselor handoff"]
```

| Last completed education | Branch | Eligible target levels | Academic block |
|---|---|---|---|
| Bachelor's | `GRADUATE` | Master's, PhD | HSC result + year; degree result + year |
| HSC | `UNDERGRAD` | Bachelor's, EAP, KLP | SSC result + year; HSC result + year; DOB |
| Master's | `POSTGRAD` | PhD (otherwise counselor review) | Bachelor's result + year; Master's result + year |
| PhD | `DOCTORAL` | Counselor review | Bachelor's result + year; Master's result + year |
| SSC | `SECONDARY` | EAP, KLP (otherwise counselor review) | SSC result + year; DOB |
| Diploma | `DIPLOMA` | Bachelor's, EAP, KLP (otherwise counselor review) | Diploma result + year; DOB |
| Other | `OTHER` | Counselor review | Last education result + year; DOB |

A target level outside the branch is never silently kept: if one is volunteered, the engine clears it, records `programme_level_outside_branch`, and never asks the student to pick a level. The booked intake is simply name, date of birth, last completed education + result, language proficiency and a WhatsApp number for counselor follow-up. A branch marked "counselor review" still collects the academic block and hands off; the bot does not invent eligibility.

Prompt wording is deterministic. `lib/voice.cjs` holds five pre-written variants per unified prompt per language and fills only slots (levels, records, details). The orchestrator also reads the editable `question_prompt` rows and prefers the least-used variant for that prompt/language, then records `use_count` and `last_used_ms`; `last_prompt_template_id` prevents the same user from seeing the same variant twice in a row. The LLM is used for extraction and for optional non-intake answers, not to invent intake questions.

### 4.4 State machine

```mermaid
stateDiagram-v2
  [*] --> new
  new --> collecting: missing data
  collecting --> collecting: next unified prompt / question answered
  collecting --> evaluating: all required fields present
  evaluating --> assigned: counselor assigned
  evaluating --> advising: no capacity (queued)
  collecting --> human: user asks / too many ignored questions
  assigned --> assigned: question answered, no intake replay
  human --> collecting: admin resume
  assigned --> closed: idle close
  collecting --> closed: idle close
```

`flags_json.lead` is the source of truth for what has been asked and confirmed. `assigned` and `advising` answer free-form questions without re-running the profile form and without replaying the summary.

### 4.5 Eligibility and assignment

`EG · 04` is pure: programme + active requirements + student. It returns per-university results and a best category. See [eligibility-rules.md](eligibility-rules.md).

`EG · 05` assigns only while holding a **global lock row** (`eg_conversations.__assignment_lock__`). It counts active assignments from `eg_assignments`, filters active counselors by programme/capacity, sorts by workload → priority → oldest assignment → id, inserts one row, and releases the lock. See [assignment.md](assignment.md).

### 4.6 Reply and persistence

`EG · 06`:

1. Checks `eg_messages` for an outbound row whose `meta_json.inbound_message_id` matches this inbound message → idempotent duplicate response.
2. Selects one of 10 message templates for the category/language, excluding recent IDs. Intake asks come from the engine’s five-variant prompt bank and are already final text.
3. Deterministic categories (`human_takeover`, `spam_warning`, `rate_limited`, `error`, `closing`) skip the model.
4. Other categories ask the model to phrase one message from the facts + template examples.
5. The guard rejects new numbers, promises, unapproved universities, too many questions, unresolved slots, unapproved links and wrong-script Bengali.
6. Sends via WAHA (`sendText`), or returns a dry-run success.
7. Logs the outbound row with `meta_json.inbound_message_id`.

Before the wording step, `lib/kb.cjs` matches a question against 62 answer topics (`detectTopics`, at most two per message) and returns the deterministic answer in bn / banglish / en (`answerFor`, full for a direct topic or compact when a follow-up question is bundled). Eight topics were added from the training analysis of real lead/student chats (see [training-data.md](training-data.md)). A topic answer still passes the reply guard; a message with no matching topic uses the counsellor-verification wording or the complex-question handoff.

`Finalize` writes the conversation row, the student row and the inbound message status. These are **parallel branches** from `Finalize`, each with `continueOnFail`, so one failed write does not cancel the others.

The conversation save is version-gated: it only updates when the stored `version` still equals the version this turn leased. A human takeover or admin command that lands mid-turn bumps the version, so the in-flight turn cannot overwrite the pause. Before replying, the orchestrator also re-reads the conversation (`Recheck Pause` / `Reply Gate`): if `ai_paused` became true with a human/admin reason during the turn, the reply is skipped.

On a failed send, the conversation reverts to the pre-decision snapshot, so the question is asked again next time. Extracted facts remain saved.

### 4.7 Lead forwarding

`Finalize` also starts `Build Lead Sync` in parallel. The branch returns no items
unless the decision was `final` (or whatever `EG_LEAD_SYNC_ON` lists) and the
profile has a name and a phone, so a half-filled lead never reaches the CRM.
`EG · 10` maps the student onto the target `leads` columns, validates with the
receiver's rules, posts with bearer auth + a deterministic `reference` +
`Idempotency-Key`, classifies 2xx/409/422/429/5xx, and retries within a bounded
budget. Every attempt is written to `eg_lead_sync`. See
[lead-forwarding.md](lead-forwarding.md).

The portal keeps its own `LC-000123` reference and stores ours in
`leads.external_reference`, which makes a replayed reference a no-op rather than a
second lead; a new enquiry from a known phone is merged into the existing lead
instead of being discarded.

Because the branch is a sibling of the persistence writes, a CRM outage cannot
change what the user sees or lose the profile.

## 5. Error handling

- `EG · 08 Ops` is the Error Workflow. It writes to `eg_messages` (`conversation_id=__ops__`) and optionally posts to `EG_OPS_WEBHOOK_URL`.
- `EG · 08` is excluded from setting itself as its own error workflow.
- HTTP calls:
  - Jev/extract/reply: `continueOnFail` + one retry where idempotent.
  - Reply call: **no retry**; the reply workflow has its own inbound-ID guard. A retry after a successful send is the classic duplicate-message bug.
  - WAHA send: no automatic retry; a failure is logged and surfaced.
- A failed reply reverts the state; a failed extraction degrades to deterministic fields.
- Lead forwarding is fire-and-forget from the orchestrator's point of view: the
  HTTP call has `continueOnFail`, and `EG · 10` owns its own retry, classification
  and audit. A CRM outage never rolls back a conversation.

## 6. Security

- WAHA → n8n: `X-EG-Token` = `WEBHOOK_SHARED_SECRET`.
- Parent → sub-workflow: same header.
- Admin: separate `X-EG-Admin-Token` = `EG_ADMIN_TOKEN`.
- `EG_ADMIN_TOKEN` must be non-empty; empty means admin is disabled.
- Secrets live in `.env` (not committed); n8n accesses them via `$env` (`N8N_BLOCK_ENV_ACCESS_IN_NODE=false`).
- Student PII is stored in the n8n Postgres database. Execution success data is not saved for production workflows on older n8n builds; on **3.4.1 in queue mode it is still recorded** (see `docs/limitations.md` 41), and failed executions may contain PII; all executions are pruned by n8n (`EXECUTIONS_DATA_MAX_AGE`, 48 h).
- The wording model receives the message and known profile. Never send passport numbers or bank details; the profile only asks for passport **status**, not the number.

## 7. Tables and portability

All Data Table nodes use `dataTableId: { mode: "name", value: "eg_..." }`. The tables are created by name in `EG · 00 Setup` with `createIfNotExists: true`.

The physical PostgreSQL tables are named `data_table_user_<tableId>` and are **not portable**. Never target them from another system; use the Data Table node/API or the n8n UI.

## 8. Key design decisions

See [decision-log.md](decision-log.md). The short version:

1. Data Tables over a custom Postgres schema (requirement, and editable in the n8n UI).
2. By-name locators for portability.
3. Internal webhooks instead of Execute Workflow IDs.
4. One global assignment lock instead of optimistic counters.
5. Jev for bounded decisions; a generative model only for wording/extraction.
6. Template-first for state transitions, LLM wording inside an allowlist.
7. Dry-run and mock AI for safe local verification.
8. Keep the compose project name `edubot` to preserve volumes.
