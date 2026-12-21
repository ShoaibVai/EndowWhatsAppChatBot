# Lead Forwarding (outbound POST)

The WhatsApp assistant collects a lead; the CRM website stores it. This document
is the contract between the two systems: the payload the sender produces, the
validation it applies before sending, the responses it understands, and how the
n8n workflow retries and records every attempt.

* Sender: `EG · 10 Lead Sync` (`n8n/workflows/eg-10-leadsync.json`)
* Sender library: `lib/leadforward.cjs` (pure, unit-tested, injected into Code nodes)
* Trigger: `EG · 02 Orchestrator` calls it after `Finalize`, only for a completed intake
* Receiver: the already-deployed Laravel app that owns the `leads` table
* Audit table: `eg_lead_sync`

---

## 1. Flow

```mermaid
flowchart LR
  F["EG · 02 Finalize<br/>action = final"] --> B["Build Lead Sync<br/>(returns [] unless complete)"]
  B -->|item| C["POST /webhook/eg-lead-sync<br/>X-EG-Token"]

  subgraph ING["🟦 1 · Ingress"]
    W[Webhook] --> AU[Auth]
  end
  subgraph MAP["🟪 2 · Map + validate"]
    P[Build payload<br/>lib/leadforward] --> V{Valid?}
  end
  subgraph ERR["🟥 3 · Reject"]
    IR[Log invalid<br/>status = invalid]
  end
  subgraph DED["⬜ 4 · Dedupe"]
    EX[Lookup eg_lead_sync] --> DS{Already sent?}
  end
  subgraph SND["🟩 5 · Send"]
    PS[Save pending] --> H[POST leads endpoint] --> CL[Classify 2xx/409/422/429/5xx]
  end
  subgraph RTY["🟨 6 · Retry"]
    FIN[Finalize result] --> NR["next_retry_ms = now + 60s"]
  end
  subgraph Q["⬜ 7 · Slow queue"]
    S[Every 5 min] --> QD["due rows (batch of 10)"] --> H
  end

  C --> W
  AU --> P
  V -->|no| IR
  V -->|yes| EX
  DS -->|yes| DUP[Return duplicate]
  DS -->|no| PS
  CL -->|retryable / terminal| FIN
  FIN --> R[Respond]

  classDef blue fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef purple fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
  classDef red fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
  classDef grey fill:#f1f5f9,stroke:#64748b,color:#1e293b
  classDef green fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef yellow fill:#fef9c3,stroke:#ca8a04,color:#713f12
  class W,AU blue
  class P,V purple
  class IR red
  class EX,DS,S,QD grey
  class PS,H,CL green
  class FIN,NR yellow
  class FIN,R,DUP blue
```

The forwarding branch hangs off `Finalize` in parallel with the persistence
branches. If it fails, the WhatsApp reply has already been sent and the profile
has already been saved: **lead forwarding can never break a conversation.**

---

## 2. Endpoint contract

```
POST {EG_LEAD_API_URL}
Authorization: Bearer {EG_LEAD_API_TOKEN}
Content-Type: application/json
Accept: application/json
Idempotency-Key: eg-<16 hex>
X-EG-Reference: EG-<21 chars>
X-EG-Source: endow-whatsapp
```

`EG_LEAD_API_URL` is the full URL of the receiving endpoint. For the current
Endow portal deployment that is:

```
https://<portal-host>/api/integrations/whatsapp/leads
```

which is `routes/api.php` → `WhatsAppLeadIntegrationController@store`, behind
`throttle:whatsapp-integration` (60/min) and `whatsapp.integration`. The
middleware accepts the bearer token from either `Authorization: Bearer …` or
`X-WhatsApp-Integration-Key`, and compares it to
`WHATSAPP_AI_INTEGRATION_KEY` on the portal. **`EG_LEAD_API_TOKEN` must be that
exact value** — when the portal variable is empty the middleware rejects every
request with `401`.

`GET /api/integrations/whatsapp/leads` is a health check and never creates a lead.

### What the receiver does with the payload

| Sender value | Receiver behaviour |
|---|---|
| `reference` | Stored in `leads.external_reference`. The portal keeps its own `reference` (`LC-000123`) for URLs and UI. |
| `Idempotency-Key` | Fallback when `reference` is absent. |
| `source_ref` / `source_id` | Resolved to `lead_sources.id`; falls back to the active `WhatsApp` source. |
| `branch_ref` | Resolved against `branches.code` (`BD`, `KR`, …). Unresolved → default branch. |
| `collected_by` / `collected_by_ref` | ID, or an email resolved to `users.id`. |
| `lead_quality`, `priority`, `qualification_status` | Clamped to the portal's allow-lists; unknown values become `null` / the column default. |
| `current_status` | Always `new` on create; never reset on an update. |
| unknown keys | Ignored. |

The receiver answers `201` on create, `200 {duplicate:true, updated:false}` for
a replayed reference, and `200 {duplicate:true, updated:true}` when it merged a
new enquiry into an existing lead. It always answers `200` for duplicates so the
sender stops instead of retrying.


---

## 3. Request payload

```json
{
  "reference": "EG-7A677DB5BC610DFCED542",
  "full_name": "Rafiul Islam",
  "phone": "+8801700000101",
  "phone_normalized": "8801700000101",
  "alternate_phone": null,
  "email": "rafiul@example.com",
  "date_of_birth": "2003-08-15",
  "source_id": null,
  "source_ref": "whatsapp",
  "source_details": "WhatsApp · 8801700000101",
  "whatsapp_id": "8801700000101",
  "campaign": "korea-2027",
  "interest": "Bachelor's degree · Computer Science",
  "collected_by": null,
  "collected_by_ref": "wa-bot",
  "collected_at": "2026-11-29T10:00:00.000Z",
  "qualification_status": "pending",
  "lead_quality": null,
  "current_status": "new",
  "priority": "normal",
  "notes": "WhatsApp lead via EG (Endow Global Education).\nProgramme: Bachelor's degree · Computer Science · intake 2027-03\nEducation: HSC · year 2021 · GPA 4.5/5 · IELTS 6.5\nEligibility (preliminary): ELIGIBLE\nCounselor: CNS-SAMPLE-1 · assigned\nConversation: 8801700000101\nReference: EG-7A677DB5BC610DFCED542",
  "branch_id": null,
  "branch_ref": "dhaka-main",
  "meta": {
    "system": "endow-whatsapp",
    "student_id": "8801700000101",
    "conversation_id": "8801700000101",
    "target_program": "BACHELOR",
    "target_intake": "2027-03",
    "programme_field": "Computer Science",
    "eligibility": "ELIGIBLE",
    "counselor_id": "CNS-SAMPLE-1",
    "counselor_name": "Sample Counselor",
    "assignment_id": "",
    "assignment_status": "assigned",
    "language": "en",
    "source_ref": "whatsapp",
    "collected_at": "2026-11-29T10:00:00.000Z"
  }
}
```

`meta` is optional context for the receiver (provenance, EG ids). A receiver that
maps only known columns can ignore it. Set `EG_LEAD_INCLUDE_META=false` to omit it.

### 3.1 Field rules

| Field | Type | Required | Rule |
|---|---|---|---|
| `reference` | string(24) | yes | `^[A-Za-z0-9][A-Za-z0-9._:-]*$`, ≤ 24 chars, unique |
| `full_name` | string(255) | yes | 2–255 chars |
| `phone` | string(32) | yes | 8–15 digits, stored as `+<country><number>` |
| `phone_normalized` | string(32) | yes | digits only; must equal `digits(phone)` |
| `alternate_phone` | string(32) | no | valid number when present |
| `email` | string(255) | no | valid address |
| `date_of_birth` | date | no | `YYYY-MM-DD`, age 8-100, not in the future |
| `source_id` | int | no | positive integer or null |
| `source_ref` | string(100) | no | lowercase slug; resolved by the receiver |
| `source_details` | string(255) | no | free text |
| `whatsapp_id` | string(255) | no | chat id; the receiver appends it to `notes` as `WhatsApp ID: …` |
| `campaign` | string(255) | no | free text |
| `interest` | string(160) | no | programme + subject, truncated to 160 |
| `collected_by` | int | no | positive integer or null |
| `collected_by_ref` | string(100) | no | external agent id / email |
| `collected_at` | timestamp | no | ISO-8601 |
| `qualification_status` | string(32) | yes | default `pending` |
| `lead_quality` | string(16) | no | `hot` / `warm` / `cold` / `unqualified` |
| `current_status` | string(32) | yes | default `new` |
| `priority` | string(16) | yes | default `normal` |
| `notes` | text | no | ≤ 5000 chars |
| `branch_id` | int | no | positive integer or null |
| `branch_ref` | string(20) | no | `branches.code`, case-insensitive (`BD`, `KR`) |

Unknown enum values **warn** by default and pass through; set
`EG_LEAD_STRICT_ENUMS=true` to reject them before the network call.

### 3.2 Reference and idempotency

`reference` is generated from `student_id | program | intake | YYYY-MM`:

* the same person asking about the same programme in the same month produces the
  **same** reference, so a retry, a replay, or a second tab cannot duplicate the lead;
* a different programme, intake or month produces a new reference, which is a
  genuinely new enquiry;
* `EG-` + 21 uppercase hash characters = 24, comfortably inside the 64-char
  `leads.external_reference` column and the 24-char `reference` column.

`Idempotency-Key` is a second, independent guard derived from
`reference | phone_normalized | interest | campaign`. The Endow portal stores the
`reference` in `leads.external_reference` and checks it before the phone/email
heuristic, so a race between two executions returns the same lead instead of
creating a second one. When `reference` is absent the `Idempotency-Key` header is
used as the fallback key.

---

## 4. Validation

Validation runs **before** the network call, in `Validate Payload`
(`lib/leadforward.cjs → validatePayload`). It mirrors the Laravel rules so a 422
is the exception, not the normal failure path.

```
Build Payload ──► Validate Payload ──► IF Valid ──false──► Build Invalid Row ──► Save Invalid (status=invalid) ──► Respond
                                        │
                                        └─true──► IF Configured ──false──► Skip Out (status=skipped)
                                                        │
                                                        └─true──► dedupe ──► send
```

A rejected payload is written to `eg_lead_sync` with the exact `field:rule` list,
never sent, and never retried automatically.

---

## 5. Response handling

| Status | Outcome | `eg_lead_sync.status` | Retry |
|---|---|---|---|
| 200 / 201 / 202 | `created` | `sent` | no |
| 200 / 201 with `duplicate: true` or `status: duplicate` | `duplicate` | `duplicate` | no |
| 409 with a duplicate signal | `duplicate` | `duplicate` | no |
| 409 without one | `conflict` | `failed` | no |
| 422 | `validation_error` + `field_errors` | `invalid` | no |
| 401 / 403 | `auth_error` | `auth_failed` | no |
| 404 | `endpoint_missing` | `failed` | no |
| 400 / 405 / other 4xx | `client_error` | `failed` | no |
| 429 | `rate_limited` (honours `Retry-After`) | `failed` → retried | yes |
| 408 / 425 | `timeout` | `failed` → retried | yes |
| 5xx | `server_error` | `failed` → retried | yes |
| no response / connection error | `network_error` | `failed` → retried | yes |

The workflow reads the status from `statusCode` (full-response mode) and also
accepts n8n's `error.httpCode` shape, so a thrown HTTP error is classified the
same way as a returned one.

### Sample responses

These are the actual shapes returned by the Endow portal integration.

**Created — 201**

```json
{
  "message": "Lead received successfully.",
  "id": 1042,
  "created": true,
  "duplicate": false,
  "reference": "LC-001042",
  "external_reference": "EG-7A677DB5BC610DFCED542"
}
```

**Replayed reference — 200**

```json
{
  "message": "Lead already exists.",
  "id": 1042,
  "created": false,
  "duplicate": true,
  "updated": false,
  "reference": "LC-001042",
  "external_reference": "EG-7A677DB5BC610DFCED542"
}
```

**New enquiry from the same person — 200**

```json
{
  "message": "Lead already exists; existing record enriched.",
  "id": 1042,
  "created": false,
  "duplicate": true,
  "updated": true,
  "reference": "LC-001042",
  "external_reference": "EG-7A677DB5BC610DFCED542"
}
```

The sender treats both duplicate shapes as `duplicate`: terminal, no retry.

**Validation — 422**

```json
{
  "message": "The given data was invalid.",
  "errors": { "phone": ["The phone field is required."] }
}
```

**Unauthenticated — 401** `{ "message": "Invalid integration credentials." }`

**Rate limited — 429** with `Retry-After: 30`.

**Server error — 503** `{ "message": "Service unavailable" }`.

---

## 6. Retry policy

The sender is **non-blocking**: the WhatsApp reply has already gone out, so a
slow or failing CRM must never hold the orchestrator.

**Updates:** after the first successful forward, every later turn from an
existing lead is forwarded as an update (`EG_LEAD_SYNC_ON=final,update`). EG · 10
fingerprints the enquiry (`contentHash`, ignoring `collected_at`, shortlist and
handoff brief) and skips the POST when nothing changed. A changed profile is
re-POSTed with the same `reference`; the receiver merges it and answers
`200 {duplicate:true, updated:true}`.

| Lane | When | Limit |
|---|---|---|
| Hot path | one attempt inside the request, capped at **10 s** (`Math.min(EG_LEAD_SYNC_TIMEOUT_MS, 10000)`) | 1 |
| Slow queue | `Schedule Trigger` every 5 min, **up to 10 due rows per run** | `maxAttempts + 3` attempts total |

* A retryable failure on the hot path sets `next_retry_ms = now + 60 s` and
  answers `{ ok: false, status: 'queued_retry' }`; the reply is not delayed.
* Backoff is deterministic per reference (`seededUnit`), so a replay produces the
  same plan and the same `Idempotency-Key`. `Retry-After` wins on 429.
* A row written as `sending` but never finalised (n8n crash, container restart)
  has `next_retry_ms = now + 2 min`; the slow lane recovers it.
* When a row is exhausted, `next_retry_ms = 0` and nothing retries it again.
  Fix the cause, then replay by hand (§9).

---

## 7. n8n workflow anatomy

`EG · 10 Lead Sync` is 38 nodes: 7 colour-coded boards + 31 functional nodes.
The boards are sticky notes placed behind the nodes; they explain each step
without adding logic.

| Board | Colour | Position | Contents |
|---|---|---|---|
| 1 · Ingress | 🟦 blue (6) | top-left | `Lead Sync Webhook`, `Init`, `IF Authorized`, `Unauthorized`, `IF Enabled`, `Disabled Out` |
| 2 · Map + validate | 🟪 purple (6) | below ingress | `Build Payload`, `Validate Payload`, `IF Valid`, `IF Configured` |
| 3 · Reject | 🟥 red (3) | left, middle | `Build Invalid Row`, `Save Invalid`, `Respond Invalid` |
| 4 · Dedupe | ⬜ grey (7) | middle | `Check Existing`, `IF Already Sent`, duplicate response |
| 5 · Send | 🟩 green (4) | right | `Build Sync Row`, `Save Pending`, `Prepare Send`, `Send Lead`, `Parse Response`, `Finalize Result` |
| 6 · Persist | 🟨 yellow (1) | right, below send | `Save Result`, `Respond` |
| 7 · Slow queue | ⬜ grey (7) | bottom-left | `Retry Schedule`, `IF Retry Enabled`, `Get Retry Rows`, `Build Retry Request`, `IF Any Retry` |

Every board carries the field-mapping notes, the expected payload, and the
retry/error labels, so an operator can read the graph without opening this file.

### Node-by-node

| Node | Type | Purpose |
|---|---|---|
| `Lead Sync Webhook` | webhook | `POST /webhook/eg-lead-sync`, secret-protected |
| `Init` | code | Auth check (fail-closed) + normalise the request body |
| `IF Authorized` | if | 401-equivalent body when the token is wrong |
| `Unauthorized` | code | `{ ok: false, status: 'unauthorized' }` |
| `IF Enabled` | if | `EG_LEAD_SYNC_ENABLED` master switch |
| `Disabled Out` | code | `{ ok: false, status: 'disabled' }` without touching the queue |
| `Build Payload` | code | `lib/leadforward.prepare` — map, reference, headers, row |
| `Validate Payload` | code | Flatten validation result |
| `IF Valid` | if | Branch to reject or send |
| `IF Configured` | if | `EG_LEAD_API_URL` present? else `skipped` |
| `Build Invalid Row` / `Save Invalid` / `Respond Invalid` | code / data table / code | Persist a rejected payload |
| `Check Existing` | data table | Lookup `eg_lead_sync` by `sync_id` |
| `IF Already Sent` | if | `sent` or `duplicate` → return duplicate |
| `Build Sync Row` | code | Row with `status=sending`, lease, attempt 1 |
| `Save Pending` | data table | Crash-safe write before the call |
| `Prepare Send` | code | Rebuild auth headers from env |
| `Send Lead` | HTTP | The outbound POST (10 s ceiling) |
| `Parse Response` | code | Classify each response, pair it with its own request state, decide retry |
| `Finalize Result` | code | Final status, remote id, error, `next_retry_ms` |
| `Save Result` / `Respond` | data table / code | Persist and answer (`queued_retry` for a retryable failure) |
| `Retry Schedule` | schedule | Every 5 minutes |
| `IF Retry Enabled` | if | Skip the sweep when forwarding is off |
| `Get Retry Rows` | data table | `next_retry_ms > 0`, oldest first |
| `Build Retry Request` | code | Up to 10 due rows, one request item each; replay stored payload |
| `IF Any Retry` | if | Send or stop |

---

## 8. Mapping table

`n8n field` is the value the workflow holds; `leads column` is the target.

The optional `meta` block also carries `shortlist` (deterministic ranking from
`lib/matcher.cjs`) and `handoff_brief` — a short counselor-facing summary built
only from values the student supplied and the sheet published. Both are
informational; they are never an admission promise.

| n8n field | `leads` column | Notes |
|---|---|---|
| generated `referenceFor(student, program, intake, month)` | `external_reference` | `EG-` + 21 chars, ≤ 24, stable across retries. The portal keeps `reference` for its own `LC-000123` key. |
| `student.full_name` (fallback `preferred_name`) | `full_name` | trimmed, whitespace collapsed |
| `student.phone` (fallback `wa_chat_id`, `conversation_id`) | `phone` | normalised to `+880…`; `00` and local `0…` handled |
| `digits(phone)` | `phone_normalized` | index column; must equal `digits(phone)` |
| `student.alternate_phone` | `alternate_phone` | null when absent |
| `student.email` | `email` | null when absent |
| `student.date_of_birth` | `date_of_birth` | coerced to `YYYY-MM-DD`, or null |
| `EG_LEAD_SOURCE_ID` | `source_id` | FK id when the deployment knows it |
| `EG_LEAD_SOURCE_SLUG` (or request `source`) | `source_ref` | **not a column** — receiver resolves to `source_id` |
| `conversation_id` | `source_details` | `WhatsApp · <chat id>` |
| `conversation_id` | `whatsapp_id` | **not a column** — receiver appends `WhatsApp ID: …` to `notes` |
| `EG_LEAD_CAMPAIGN` (or request `campaign`) | `campaign` | e.g. `korea-2027` |
| `target_program` + `programme_field` | `interest` | `"Bachelor's degree · Computer Science"`, ≤ 160 |
| `EG_LEAD_COLLECTED_BY_ID` | `collected_by` | FK id when known |
| `EG_LEAD_COLLECTED_BY_REF` | `collected_by_ref` | **not a column** — an email is resolved to `users.id`; anything else is ignored |
| send time | `collected_at` | ISO-8601, set by the sender |
| constant | `qualification_status` | `pending` |
| `eligibility.category` | `lead_quality` | `NOT_ELIGIBLE` → `cold`, `COUNSELOR_REVIEW` → `warm`, else null (human decides) |
| constant | `current_status` | `new` |
| constant | `priority` | `normal` |
| derived summary | `notes` | programme, education, GPA, English, eligibility, counselor, conversation, reference |
| `EG_LEAD_BRANCH_ID` | `branch_id` | FK id when known |
| `EG_LEAD_BRANCH_REF` | `branch_ref` | **not a column** — resolved against `branches.code` (`BD`, `KR`). Set it to the **code**, not the branch name. |
| `meta.*` | — | optional provenance block; receivers may ignore it |

### Columns the sender never writes

`id`, `created_at`, `updated_at`, `deleted_at`, `qualification_date`,
`qualified_by`, `assigned_counselor_id`, `assigned_at`, `assigned_by`,
`counselor_category`, `next_follow_up_at`, `last_contacted_at`,
`last_contact_outcome`, `created_by`, `updated_by`.

These belong to the CRM workflow (qualification, assignment, follow-up) and are
left to the receiver's defaults or to a human.

---

## 9. Operations

### Environment

| Variable | Default | Meaning |
|---|---|---|
| `EG_LEAD_SYNC_ENABLED` | `true` | master switch; `false` answers `disabled` on ingress and skips the retry sweep |
| `EG_LEAD_API_URL` | — | full endpoint URL; empty ⇒ `status=skipped`, no network call. Endow portal: `https://<host>/api/integrations/whatsapp/leads` |
| `EG_LEAD_API_TOKEN` | — | bearer token; must equal the portal's `WHATSAPP_AI_INTEGRATION_KEY`. Empty or wrong ⇒ 401 (`auth_failed`) |
| `EG_LEAD_SOURCE_SLUG` | `whatsapp` | `source_ref` |
| `EG_LEAD_SOURCE_ID` | — | numeric `source_id`, when known |
| `EG_LEAD_CAMPAIGN` | — | default campaign |
| `EG_LEAD_BRANCH_REF` / `EG_LEAD_BRANCH_ID` | — | branch resolver. The ref is a `branches.code` (`BD`, `KR`) |
| `EG_LEAD_COLLECTED_BY_REF` / `EG_LEAD_COLLECTED_BY_ID` | — | collector resolver. The ref must be a user email to resolve |
| `EG_LEAD_SYNC_ON` | `final,update` | comma list of orchestrator actions that forward (`final`, `update`, `human`, …) |
| `EG_LEAD_SYNC_MAX_ATTEMPTS` | `4` | total attempts before a row is terminal |
| `EG_LEAD_SYNC_TIMEOUT_MS` | `10000` | HTTP timeout; hard-capped at 10 s on the hot path |
| `EG_LEAD_INCLUDE_META` | `true` | send the `meta` block |
| `EG_LEAD_STRICT_ENUMS` | `false` | reject non-canonical enum values instead of warning |

### `eg_lead_sync.status`

| Status | Meaning | Action |
|---|---|---|
| `pending` | prepared, not sent yet | transient |
| `sending` | in flight; `next_retry_ms` is the lease | slow lane recovers after the lease |
| `sent` | receiver returned 2xx | done; `remote_lead_id` holds the CRM id |
| `duplicate` | receiver said it already exists | done; safe |
| `invalid` | failed sender validation | fix the profile, replay |
| `auth_failed` | 401 / 403 | rotate `EG_LEAD_API_TOKEN` |
| `failed` | terminal 4xx, or retries exhausted | read `error`, fix, replay |
| `skipped` | `EG_LEAD_API_URL` empty | configure and replay |

### Manual replay

1. Fix the cause (profile field, token, endpoint).
2. Open `eg_lead_sync`, find the row, set `next_retry_ms` to `Date.now() + 60000`
   and `status` to `failed`.
3. The slow lane picks it up within 5 minutes, or call the webhook directly:

```powershell
$body = @{ student = @{ student_id = '8801700000101'; full_name = 'Rafiul Islam'; phone = '01700000101'; target_program = 'BACHELOR' } } | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post `
  -Uri "$env:EG_INTERNAL_BASE_URL/webhook/eg-lead-sync" `
  -Headers @{ 'X-EG-Token' = $env:WEBHOOK_SHARED_SECRET } `
  -ContentType 'application/json' -Body $body
```

A replay produces the same `reference` and `Idempotency-Key`, so the receiver
returns `duplicate` rather than creating a second lead.

### Upgrading an existing instance

`eg_lead_sync` is new. `EG · 00 Setup` creates it (`createIfNotExists`), so
re-run setup once. No existing table changes shape, and no existing column is
renamed.

---

## 10. Why the sender does not retry blindly

The reply workflow deliberately does **not** retry a WAHA send, because a retry
after a successful send duplicates a WhatsApp message. The same reasoning applies
here, with a different mitigation: the lead endpoint is idempotent by
`reference` + `Idempotency-Key`, so retrying is safe **only because** the
receiver de-duplicates. That is why the reference is deterministic and why the
stored `payload_json` is replayed byte-for-byte by the slow lane.

The Endow portal holds up its end: `leads.external_reference` is indexed and
checked before the phone/email heuristic, a replayed reference returns the
existing lead, and a new enquiry from a known phone is merged into that lead
(`updated: true`) rather than dropped. If you point `EG_LEAD_API_URL` at a
different receiver that does **not** de-duplicate, set
`EG_LEAD_SYNC_MAX_ATTEMPTS=1` and treat every failure as manual.

### Receiver requirements (checklist)

Before enabling `EG_LEAD_SYNC_ENABLED=true` against a new deployment:

1. `WHATSAPP_AI_INTEGRATION_KEY` is set on the portal (an empty value 401s everything).
2. The `leads.external_reference` migration has run (`php artisan migrate`).
3. `GET /api/integrations/whatsapp/leads` returns `ok: true` with the bearer token.
4. `lead_sources` has an active `WhatsApp` row (seeded by the lead migration).
5. `lead_quality`, `date_of_birth`, `branch_id`, `collected_at` are copied
   through — the portal implementation in this repo already does this.
6. `LeadNotesSanitizer` preserves UTF-8 (Bangla notes and `·` must not become `Â·`).
