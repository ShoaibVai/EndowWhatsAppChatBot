# Sheet Sync — the university knowledge base from Google Sheets

**EG · 11 Sheet Sync** keeps the bot's university knowledge in lockstep with the
**[South Korea University Information List by Endow](https://docs.google.com/spreadsheets/d/1c5ztMTalK5YlvQE8oOvwxn5WkI-VgpmGRjYvZX8RccM/edit)**
spreadsheet. Employees edit the sheet; the bot reads the sheet — through a
daily snapshot, never live.

## 1. Why a snapshot, and how it works

Fetching the sheet on every chat message would add a network round trip to the
hot path, break the "no runtime dependency on Google" property, and give
different answers mid-conversation. Instead the sync runs **once a day at
11:59 AM (Asia/Dhaka)**:

```text
Schedule 11:59 ─▶ Fetch 3 tab CSVs ─▶ Parse & Format ─▶ Upsert eg_universities
 (Asia/Dhaka)      (public links,      lib/sheetsync.cjs      │
                    no credential)                          ▼
                                              Derive + Upsert eg_requirements
                                                            │
                              Deactivate removed rows ─▶ Sync Summary
```

- The sheet is shared "anyone with the link", so the CSV export URLs need no
  Google credential. `EG_SHEET_ID` can repoint the sync at another copy.
- **EG · 01–10 are untouched.** `EG · 04 Eligibility` keeps reading
  `eg_requirements`; the sync is the thing that fills it.
- A manual `Manual Run` node exists for test executions.
- A tab that returns **zero rows throws** → `EG · 08 Ops` alerts. A silent
  partial sync would quietly empty the eligibility engine, so it must fail
  loudly instead.

## 2. The sheet (3 tabs, different columns each)

| Tab | gid | Rows | Program |
|---|---|---|---|
| D-4 KLP & EAP | `1132479996` | 17 | `EAP` / `KLP` |
| D-2-2 Bachelors | `988798989` | 12 | `BACHELOR` |
| D-2-3 Masters | `809210622` | 16 | `MASTER` |

The columns differ per tab and the cells are human-typed. Parsing rules:

| Sheet value | Parsed into |
|---|---|
| `4 or Above out of 5 \| 3 or above out of 4` | `gpa_min_5 = 4`, `gpa_min_4 = 3` (dual scale kept) |
| bare CGPA `2.75` / `3.49` (Masters tab) | `gpa_min_4` (4.0 scale is the tab default) |
| bare GPA `4.0` (other tabs) | `gpa_min_5` (5.0 scale is the tab default) |
| `No Minimum …` | no criterion (never zero) |
| `IELTS 5.5`, bare `5.5`, typo `IETLTS 5.5` | `language_test = IELTS`, `language_min = 5.5` |
| `without IELTS`, `MOI accepted` | `moi_accepted = true` — and **no** English criterion |
| `TOEFL iBT: 80`, `TOEFL 59` | `toefl_min` (informational) |
| `TOPIK level 2`, `Topik 2` | `topik_min = 2` |
| `1996 / 32 years old limit` | `birth_year_min = 1996` |
| `Application Period: 07–14 October 2026`, `Sept 11–21, 2026`, `Result: Nov 16, 2026` | `deadline_dates = ["2026-10-07", …]` |
| `19 October - 30 October` (yearless) | **ignored** — guessing a year would fabricate a deadline |
| `• Public Administration — 38,00,000 ( 316716.78 BDT )` | `tuition_json = [{major, krw: 3800000, bdt: 316716.78}]` (lakh grouping normalised) |
| `3.5 lakh BDT` (BDT-only tuition) | `tuition_json = [{major, krw: null, bdt: 350000}]` |
| `• 1.8M/sem.` | `1,800,000` |

Every parsed value keeps its raw text beside it (`*_raw` columns), so nothing
is lost and every parse decision is auditable. See `lib/sheetsync.cjs` and
`tests/sheetsync.test.cjs` (fixtures are real sheet exports).

## 3. `eg_universities` — the structured mirror

One row per university per sheet tab. The id is **position independent**:
`<tab>-<university_key>-<degree_track>` (`MASTERS-CHUNGBUKNATIONALUNIVERSITY-MASTER`).
Inserting a row above it in the sheet does not change its identity. A genuine
duplicate (the same university and degree track twice) gets a four-character
hash of the distinguishing cells, e.g. `…-MASTER-1a2b`. 32 columns: identity
(`university_key` is the slug used for matching), the parsed eligibility
fields, the rich info (`tuition_json`, fees, scholarship text, remarks), and
sync control (`active`, `synced_at`, `source_url`). See
[data-tables.md](data-tables.md#10-eg_universities--the-sheet-mirror).

This table is what a counselor (or a future reply feature) consults for
"what does Hanseo cost / what majors exist". The eligibility engine does not
read it — `eg_requirements` is its input.

## 4. Derived `eg_requirements` rows

Each mirror row deterministically produces one requirement row:

- `requirement_id = SHEET-<university_row_id>` — stable across runs, so the
  daily upsert updates in place and hand-edits get overwritten (the sheet is
  the source of truth by design).
- GPA: the 4.0-scale figure is preferred (`gpa_min` + `gpa_scale = 4`); the
  5.0-scale figure is the fallback. The engine normalises both linearly.
- English: an explicit IELTS minimum → `language_test = IELTS` +
  `language_min`. `toefl_min` is carried for TOEFL students and
  `moi_accepted` for rows that accept medium of instruction; the engine compares
  the student's own test and never converts between tests.
- `birth_year_min` is carried from the sheet's age rule.
- TOPIK → `korean_required = true` + `korean_min`.
- Deadline: `deadline_dates` carries every published round; `deadline` is the
  nearest upcoming one (only dates the sheet gives a year for).
- `intake = '*'` — the sheet has no intake column; a counselor narrows later.
- `source` = the sheet edit URL, `updated_at` = sync time.
- **Activation:** rows with at least one parsable criterion are
  `active = true` immediately (approved policy). Rows with none — e.g.
  "Refer to Notes" GPA and no language — are inserted `active = false` with
  `needs_review` in the notes, because a zero-criterion row would auto-pass
  every student.

## 5. Removals

Rows that disappear from the sheet are **deactivated, never deleted**
(`Deactivate Removed Universities` / `Deactivate Removed Requirements`
compare `synced_at` / `updated_at` against the current run's stamp). History
stays inspectable and a bad sync is reversible.

## 6. Operating the sync

- Import `n8n/workflows/eg-11-sheetsync.json` (or run `npm run build` then the
  import script) and **activate** it. Re-running `EG · 00 Setup` creates the
  `eg_universities` table (it loops over every table in `data/tables.json`).
- Trigger `Manual Run` once to backfill immediately without waiting for noon.
- Check the last `Sync Summary` output: `{ ok, universities, by_tab,
  synced_at }` — 45± rows across the three tabs is healthy today.
- The daily run publishes a **diff digest** to `EG_OPS_WEBHOOK_URL` (added,
  removed, changed rows). `Get Previous Universities` snapshots the table
  before the upsert; a run with no change posts nothing.
- Editing a derived `eg_requirements` row by hand is allowed but pointless:
  the next sync overwrites `SHEET-*` rows. Hand-tune a university by editing
  the **sheet**, or add a separate row with a non-`SHEET-` id.
