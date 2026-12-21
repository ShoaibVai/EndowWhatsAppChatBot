# Testing

## 1. Unit tests

```powershell
npm test
```

485 tests across 33 files. The conversation-quality work adds these suites:

| File | Covers |
|---|---|
| `tests/leadforward.test.cjs` | phone normalisation, deterministic 24-char reference, payload→`leads` mapping and defaults (incl. `whatsapp_id`), Laravel-equivalent validation (required/max/format/date/mismatch/FK/enums), bearer + idempotency headers, response classification for 2xx/409/422/401/404/429/408/5xx/network, exponential backoff + caps, sync-row bookkeeping, forwarding gate |
| `tests/leadstate.test.cjs` | per-field `{value, source, confirmed, asked_at}`, silent acceptance, ambiguous GPA, corrections, branch-aware required fields, ask order, storage round-trip, bare answers |
| `tests/unified-flow.test.cjs` | first `edu_snapshot` prompt, HSC and Bachelor's branch order, counselor-review routing, allowed-level guard, four-prompt end-to-end runs, student mapping, five prompt variants, affirmation rotation |
| `tests/outbound.test.cjs` | every guard item 1–6, every forbidden phrase (English/Bangla/Banglish), greeting, thanks budget, length, duplicate/opener/template, confirm-after-opt-out |
| `tests/voice.test.cjs` | ten structural variants per field/sub question bank, no repeated opener across 22 turns, one-summary rules, safe topic answers, regeneration |
| `tests/engine.test.cjs` | long message in one turn, one-fact-per-message, correction, stop-confirming, question-first, impatience, media, Bangla, returning lead, no summary replay |
| `tests/engine-live-regressions.test.cjs` | question answered when the same message carries data, no redundant intake explainer, `IELTS নেই`, sticky session language |
| `tests/duty.test.cjs` | manager duty hours: 09:00–18:00 Dhaka boundaries, Friday off-day, takeover pause to shift end vs 24 h, queued-assignment notice withheld, catch-up once per duty day, boundary duplicate guard |
| `tests/kb-and-bundling.test.cjs` | every KB entry passes the outbound forbidden/script guards in three languages (full + compact), mandatory policy boundaries (no 100% guarantee, 95% ratio caveats, office, fake documents), composite two-topic answers, bundled delta re-ask |
| `tests/training-topics.test.cjs` | the 8 training-derived KB topics (eligibility, application process/status, contact, office hours, English test, transfer, interview) and the widened EAP/KLP/university/documents/bank/intake/deadline detection |

Existing suites still cover profile, eligibility, assignment, spam, templates, contracts, state and seeds.

## 2. Workflow verifier

```powershell
npm run verify
```

Checks all 13 JSON files, node types/versions, unique names, reachability, Data Table `mode: "name"`, column coherence, internal tokens, webhook paths, sticky notes and 338 templates (18 message categories: 17 × 10 plus 24 follow-ups, 78 field prompts, 30 question prompts, 36 affirmations).

### Duty-hours dry run

```powershell
npm run build          # regenerate n8n/workflows/*.json first
npm run dryrun:duty    # add --verbose or --json for detail
```

`tools/duty-dryrun.cjs` executes the real Code-node scripts and IF conditions
from the **built** workflows in a sandbox with mocked n8n globals and a
controlled clock. It sends nothing, writes nothing and needs no running n8n.
It covers the schedule boundaries (08:59, 09:00, 17:59, 18:00, Friday,
Saturday, env switches), the presence gate and takeover pause in `EG · 01`,
the `manager_on_duty` routing in `EG · 02`, and the nudge gate, queued-lead
notice, 18:05 catch-up timing and catch-up selection in `EG · 07`. Run it after
every build and before deploying; it exits non-zero on any failure.

## 3. Fixtures and rounds

```powershell
npm run fixtures                 # local pure harness, fast
npm run fixtures:live            # real n8n webhooks + real Jev/extraction model
node tools/run-fixtures.cjs --live --round=12 --only=fresh_hi,all_in_one
```

- `tests/fixtures/leads.json` — 24 committed fixtures covering the required matrix
  (fresh, one long message, piecemeal, Bachelor's/Master's/PhD/EAP/KLP,
  no English/IELTS/CEFR/MOI, low GPA, ambiguous GPA, impossible year,
  corrections, Bangla/Banglish/typos, off-topic detours, impatience,
  returning lead, summary follow-up, voice note, emoji, stop-confirming).
  Fixtures state the **last completed education first**, then the target
  programme, matching the four-prompt flow; expectations include `last_education`,
  branch eligibility and the per-level passing year.
- Local mode runs the same `lib/*.cjs` modules the workflow injects, plus the
  real eligibility and assignment logic and the seeded programmes/counselors.
- Live mode resets the fixture's chat, posts WAHA-shaped messages to
  `/webhook/eg-orchestrator`, and reads the transcript back from `eg_messages`
  (including `lead_fields` from each outbound `meta_json`, which makes re-ask
  detection exact).
- Each round writes `tests/transcripts/round_N/*.md|*.json` and
  `tests/reports/round_N.md`, and prints a scoreboard.

### Scoring

Automated checks first (any failure fails the fixture): forbidden phrase,
re-ask of a filled field, confirmation after the first, greeting after the first
message, more than one thank-you, repeated consecutive message/opener, more than
one summary, over-length reply, wrong collected data, missing handoff.

Then the rubric, weighted: repetition 30%, naturalness 30%, efficiency 20%,
warmth/clarity 20%. No dimension may be below 7. Messy/off-topic handling or
incorrect data caps the fixture at 7; a wrong programme level caps at 5; any
automated violation caps at 6.5. Pass = every fixture ≥ 8, average ≥ 8.5,
zero violations, no dimension below 7, and no previously passing fixture drops
below 8.

## 4. Seeding the live instance

```powershell
npm run build                      # regenerate workflow JSON from lib/
npm run deploy                     # write workflow versions + restart n8n
npm run seed                       # programmes, counselors, active requirements
```

`tools/deploy-workflows.mjs` writes `workflow_history` + `workflow_published_version`
because n8n 2.x activates from the published version, not from `workflow_entity`
alone. `tools/seed-runtime.mjs` replaces the three reference tables
idempotently; deadlines are 2027-01-15 / 2027-01-31 / 2027-07-15.

For a dry-run live test, `EG_DRY_RUN=true` in `.env`. The fixture runner assumes
dry-run is on: no real WhatsApp message is sent. Multi-turn fixtures exceed the
production rate limits (6/min/chat, 25/10min/chat, 60/min global), so for a live
round raise them temporarily in `.env` and recreate n8n:

```dotenv
EG_RATE_CHAT_PER_MIN=100
EG_RATE_CHAT_PER_10MIN=500
EG_RATE_GLOBAL_PER_MIN=500
```

Production values are restored in the delivered `.env`; lower them again after a
live run if you raised them.

## 5. What is not covered

- Real WhatsApp delivery, QR scan and anti-ban behaviour at volume.
- WAHA retry timing.
- n8n UI rendering.
- Jev paid-tier behaviour.
- Voice notes/images beyond “type it out”.
