# Data handling, consent and retention

This page states exactly what the bot stores, what leaves the server, and how a
student stops the conversation.

## What is stored

| Table | Contents | Retention |
|---|---|---|
| `eg_students` | Profile fields the student gave (name, phone, GPA, tests, goals, …) | Until the lead is deleted by an operator |
| `eg_conversations` | Conversation state, language, pause/lease data, `flags_json` (lead snapshot) | `EG_RETENTION_DAYS` after idle close, closed rows kept `EG_RETENTION_CLOSED_DAYS` |
| `eg_messages` | Inbound/outbound text, status, timestamps, `meta_json` (message ids, media reference) | `EG_RETENTION_DAYS` (90 default) |
| `eg_turns` | Counts only: language, action, stage, fields collected/missing, sent | Same as messages |
| `eg_assignments` | Counsellor assignment history | Kept as an audit trail |
| `eg_lead_sync` | Outbound CRM payload and result | Kept as an audit trail |

`meta_json` in `eg_messages` holds message ids and a media URL reference only.
It never holds a provider stack trace, a request body or a full profile.

## What leaves the server

Only these calls leave the bot:

1. **Wording model** (`EG_LLM_*`) — the current turn's text, the language, the
   pending question and the profile facts needed to phrase the reply.
2. **Jev decision model** (`EG_JEV_*`) — the turn text and the conversation
   decisions supplied by the workflow.
3. **WhatsApp** (WAHA) — the reply text and the chat id.
4. **CRM lead sync** (`EG_LEAD_API_URL`) — the completed profile, only when
   `EG_LEAD_SYNC_ENABLED=true` and the intake reaches `final`/`update`.
5. **Ops alert endpoints** (`EG_OPS_WEBHOOK_URL`, `EG_OPS_ALERT_URL`) — the
   workflow name, execution id, node name and error message. No profile data.

No other third party receives student data. The Google Sheet sync only reads
the university sheet; it never uploads student data.

## Consent

The first reply of a conversation includes one short localized line:

> Reply STOP anytime to opt out. / যেকোনো সময় STOP লিখে বন্ধ করতে পারেন। /
> Jekono somoy STOP likhe bondho korte paren.

The full explanation lives here, not in the chat, so packed intake stays short.

## Opt-out

An explicit request in English, Bangla or Banglish sets:

* `eg_conversations.state = closed`
* `ai_paused = true`, `pause_reason = opted_out`, `paused_until_ms = 0`
* `flags_json.opted_out = true`

The bot sends one confirmation and then stays silent. Follow-ups, idle nudges
and the sweeper skip the conversation. Only an explicit admin `resume` command
clears the flag.

Only explicit phrases trigger it (`stop`, `unsubscribe`, `remove me`, `do not
message me`, `আর মেসেজ দেবেন না`, `মেসেজ পাঠাবেন না`, `bondho koro`, …). A word
such as "stop" inside an ordinary sentence does not.

## Retention

The sweeper prunes once a day:

* `eg_messages` older than `EG_RETENTION_DAYS` (default 90).
* `eg_conversations` rows in `closed` state with no activity for
  `EG_RETENTION_CLOSED_DAYS` (default 365).

Messages referenced by a live lead are not deleted; the message window is
deliberately shorter than the conversation window.

## Observability without PII

`saveDataSuccessExecution` stays `none` for every workflow, so n8n does not
retain successful execution payloads. The `eg_turns` table and the daily digest
carry counts only (turns, chats, sent, completed, language mix).
