# Anti-spam, anti-repetition and human takeover

## 1. Dedupe layers

| Layer | Mechanism |
|---|---|
| WAHA retry | `EG · 01 Inbound` checks `eg_messages.message_id`; duplicate → stop |
| Concurrent duplicate | Orchestrator compares `eg_conversations.last_inbound_message_id`; duplicate → `{status:"duplicate"}` |
| Concurrent execution | Per-conversation processing lease (`processing_owner` + `version` CAS); loser exits `busy` |
| Reply retry | `EG · 06 Reply` returns the existing outbound row when `meta_json.inbound_message_id` already exists |
| Assignment | Global CAS lock + existing-assignment check |

Data Tables have no unique constraints, so these are application-level guards. The per-conversation lease is what makes concurrent duplicates safe.

## 2. Rate limits

The spam gate reads the last 10 minutes of `eg_messages` for the conversation (excluding the current message) and the global count supplied by the workflow.

| Config | Default | Effect |
|---|---|---|
| `EG_RATE_CHAT_PER_MIN` | 6 | ≥ 6 in 60 s → mute |
| `EG_RATE_CHAT_PER_10MIN` | 25 | ≥ 25 in 10 min → mute |
| `EG_RATE_GLOBAL_PER_MIN` | 60 | ≥ 60 globally in 60 s → 20 s throttle |
| `EG_DUPLICATE_WINDOW` | 5 | Look back this many inbound messages for repeats |

Actions:

| Action | Behaviour |
|---|---|
| `allow` | Continue |
| `warn` | Continue; record `last_warning_ms`; cooldown `EG_WARNING_COOLDOWN_MIN` |
| `throttle` | Wait 20 s, then continue |
| `mute` | Pause the conversation 15 min; send `rate_limited`; release processing lease |
| `block` | Log `blocked`; no reply; release processing lease |

## 3. Repetition

Each inbound body is hashed (FNV-1a). The gate counts identical hashes in the recent window:

- 2 repeats → `warn`;
- 3+ repeats → `mute`.

The current message is excluded from the count; it is already in `eg_messages` by the time the gate runs.

## 4. Content signals

Score 0–100:

- link (`http`, `https`, `www.`) +30;
- known spam term +15 each (crypto, casino, loan offer, earn money, SEO, job offer, t.me, …);
- very long body +10;
- `!!!` / `???` +10.

`isSpamText` uses ≥ 40 for intent classification; `block` uses ≥ 60. This means a suspicious message can be classified as spam in intent without an automatic block, while a link + scam terms blocks. A **link alone** (30, no other signal) is allowed — students do send portfolio/transcript links; the link still contributes to the block score when anything else is present.

## 5. Warning cooldown

`flags_json.last_warning_ms` is persisted. A warning is only sent when the cooldown has elapsed (default 30 min). This prevents a warning loop when a user keeps sending.

## 6. Outgoing loop prevention

- WAHA `message` events are processed only when `fromMe:false`.
- WAHA `message.any` is used **only** for takeover detection (`fromMe:true` + `source != api`).
- `recent_outbound_hashes` stores the last 6 outbound hashes; the reply workflow's `Select Template` excludes recent template IDs.
- Proactive follow-ups pass the conversation's `recent_template_ids` and `recent_outbound_hashes` into `EG · 06`, vary the selection seed with `nudge_count`, and `EG · 07 Update Followup` records the sent template/body via `EG.state.recordOutbound`. `EG.outbound.validate` also rejects a body hash present in `recent_outbound_hashes`, so the same follow-up cannot be resent to the same recipient outside the 5-minute history window.
- `EG · 06` checks for an existing outbound row for the same inbound id before sending.
- The orchestrator's reply call has **no retry**; retries after a successful WhatsApp send are the classic duplicate-message failure.

## 7. Send retry policy

| Call | Retry |
|---|---|
| Jev | 1 retry (idempotent decision) |
| Extraction | 1 retry + repair prompt (idempotent) |
| Reply call | **none**; inbound-id guard handles duplicates |
| WAHA `sendText` | none; failure is logged, never silently marked sent |
| Assignment / eligibility | none; caller handles `busy`/queue |

## 8. Human takeover

Detection:

```text
event = message.any
payload.fromMe = true
payload.source != "api"
```

This is a message typed on the linked phone, not sent by the bot. The inbound workflow:

1. Chooses the chat id (`payload.to` for fromMe, `payload.from` for the user).
2. Updates `eg_conversations`: `ai_paused=true`, `pause_reason=human_takeover`, `state=human`, `paused_until_ms=...`. During the manager's duty hours (see `docs/operations.md` §2.1) the pause ends when that shift ends (`shiftEndMs`); outside the shift and on the off day it is `now+EG_PAUSE_HOURS`.
3. Logs a `direction=human` message.
4. The AI stays silent until the pause expires or an admin resumes.

A user message while paused returns `{status:"paused"}` and creates no reply.

Independently of any stored pause, while the human manager is on duty (`EG_DUTY_HOURS_*`) the orchestrator returns `{status:"paused", reason:"manager_on_duty"}` before the paused handler, so inbound messages are persisted but ignored — no language-switch reply, no presence receipts, no LLM. This is a clock check, not a stored flag, so nothing needs resuming at the end of the shift.

Admin:

```http
POST /webhook/eg-admin
X-EG-Admin-Token: ...
{ "command": "resume", "chatId": "8801...@c.us" }
```

`pause`, `resume`, `close`, `status`, `assign` are supported. `resume` clears `ai_paused`, `pause_reason`, `paused_until_ms` and sets the state to `collecting`.

## 9. Dry run

`EG_DRY_RUN=true`:

- `EG · 06` skips WAHA, returns `sent:true, dry_run:true`, logs `status=dry_run`.
- No real WhatsApp message is sent.
- The rest of the pipeline (Jev, extraction, eligibility, assignment, templates, guards) runs normally.

Use dry-run until the WAHA QR is linked and a test number is ready.

## 10. Limits

- The duty-hours stand-down is expressed by returning the existing `paused` status; a monitor that treats every `paused` as a human takeover should also read `reason` (`manager_on_duty` is expected during scheduler hours).
- Rate windows are counted from `eg_messages`; if the table is pruned aggressively, old counts disappear. Keep `EG_RETENTION_DAYS` comfortably above the window.
- Global throttle reads all inbound `eg_messages` rows for the last 60 s (`Get Global Recent`). At high volume this scan is expensive; a dedicated counter row or Redis is better.
- A determined spammer can rotate numbers; WhatsApp/WAHA-level blocking is still required.
- The AI pause is per conversation, not per phone number across chats.
