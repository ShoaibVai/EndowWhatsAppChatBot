# Training data: real WhatsApp chats

Real conversations from the agency WhatsApp (`8801700000000`) are exported and
labelled so the bot's replies can be trained on how the team actually answers
students. Everything lives in `data/training/`, which is **gitignored** (it
contains student phone numbers and personal data).

## Pipeline

| Step | Command | Output |
|---|---|---|
| 1. Export | on the VPS: `python3 tools/training-export.py --out /tmp/eg-training-export` | `chats.json`, `messages.jsonl`, `meta.json` |
| 2. Copy | `scp` the export to `data/training/raw/` | local raw copy |
| 3. LLM labels | `node tools/training-classify-llm.mjs [--resume]` | `llm-labels.json` |
| 4. Merge + report | `node tools/training-label.mjs` | `labels.json`, `labels.csv`, `review.tsv`, `labels-report.md` |
| View a chat | `node tools/training-show.mjs <name-or-id> [--turns N]` | transcript in the terminal |

`training-export.py` is read-only towards WhatsApp: it lists chats and reads
messages (`downloadMedia=false`), never sends or marks anything.
`training-classify-llm.mjs` calls the bot's own LLM endpoint
(`EG_LLM_BASE_URL` / `EG_LLM_MODEL`) with a compact transcript digest per chat
(first 5 + last 5 + sampled middle messages) and asks for one of the labels
below. Nothing is sent anywhere else.

## Labels

| Label | Meaning |
|---|---|
| `colleague` | staff / internal team member |
| `lead` | prospective student, enquiry not yet in an application |
| `student` | current student in process (documents, application, fees, interview, visa, EAP/KLP) |
| `other` | partner/agent agency (`sub: partner`), self-chat (`self`), system notification (`system`), vendor, personal, spam, `unknown` |
| `group_colleague` | internal team group |
| `group_other` | partner group (`sub: partner`) or unclassified group (`unknown`) |

Priority when merging: **manual override** (`labels.manual.json`) > **LLM**
(`llm-labels.json`) > heuristic fallback. Colleague and partner chats are
labelled but excluded from student-reply training.

## State (2026-12-21)

- 418 chats, 21,000 messages, 25 Sep – 21 Dec 2026.
- `colleague` 17 · `lead` 228 · `student` 22 · `other` 80 · `group_colleague` 10 · `group_other` 61 (58 partner groups).
- 58 chats flagged for review (mostly bare greetings / call-log-only chats —
  `other/unknown` or low-confidence `lead`).
- Two large internal groups have partial history: **Education Team** (50) and
  **EGE** (113). WAHA's offset paging repeats pages on those groups, so the
  export stops at the first repeat.

## Files

- `raw/chats.json` — WAHA chat list as received.
- `raw/messages.jsonl` — one normalised message per line: `chat_id`, `chat_name`,
  `is_group`, `id`, `ts`, `from_me`, `source`, `type`, `body`, `caption`,
  `filename`, `has_media`, `quoted`.
- `labels.manual.json` — hand labels (edit this to correct a chat).
- `labels.json` / `labels.csv` — final labels and evidence.
- `review.tsv` — flat one-line-per-chat view for review.
- `labels-report.md` — counts, colleague list, partner list, needs-review list.
- `qa-pairs.jsonl` — question → next human reply from the 250 lead/student chats
  (504 question-like inbound messages; 297 answered).
- `qa-labelled.jsonl` — the same pairs + LLM topic (`topic`) and `answer_type`.
- `qa-summary.json` — counts per topic / answer type.

## Lead/student question analysis (2026-12-21)

`tools/training-qa.mjs` extracts pairs, `tools/training-categorize.mjs` labels
each with one of 22 topics (eligibility, office_contact, eap_klp, documents,
intake_deadline, visa, university, status_update, english_test, fees, …) and an
answer type (direct_answer, auto_template, refer_counselor, no_reply, …).

| | Before | After |
|---|---:|---:|
| Pairs matched by an existing `lib/kb.cjs` topic | 111 / 504 (22.0%) | **261 / 504 (51.8%)** |

The gap was closed in `lib/kb.cjs` (inlined into the workflows on `npm run build`):

- **New topics** (appended after `visa`): `english_test_requirement`,
  `interview_info`, `transfer_change`, `office_hours`, `contact_counselor`,
  `application_status`, `application_process`, `eligibility_check`.
- **Widened detection**: `eap_info`, `klp_info`, `university`,
  `required_documents`, `bank_statement` (solvency/fixed deposit), `intake`
  (month name + intake), `deadline`.
- Skip rules in `detectTopics` keep `eligibility_check` /
  `english_test_requirement` from double-answering when a more specific topic
  (no_ielts, low_cgpa, study_gap, age_limit, after_hsc, bachelor_to_masters,
  application_process) already matched.
- Regression tests: `tests/training-topics.test.cjs`.
