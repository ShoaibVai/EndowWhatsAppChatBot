# Importing university requirements

The system does not ship university criteria. `eg_requirements` is the editable knowledge base, and every row must come from an official source.

## 1. Row shape

| Field | Required | Example | Notes |
|---|---|---|---|
| `requirement_id` | yes | `SNU-BACHELOR-2027-03` | Unique business key |
| `university_id` | yes | `SNU` or `*` | `*` = programme baseline |
| `university_name` | yes | `Seoul National University` | Human label |
| `program_id` | yes | `BACHELOR` | EAP/KLP/BACHELOR/MASTER/PHD |
| `intake` | yes | `2027-03` or `*` | `*` = any intake |
| `gpa_min` + `gpa_scale` | if GPA is a criterion | `3.5` + `4` | Both or neither |
| `language_test` + `language_min` | if language is a criterion | `IELTS` + `6.5` | Do not mix tests |
| `korean_required` + `korean_min` | if Korean is required | `true` + `3` | TOPIK level |
| `backlogs_max` | if capped | `2` | Blank = no cap |
| `work_experience_required` + `work_years_min` | if required | `true` + `2` | |
| `portfolio_required` | if required | `true` | |
| `interview_required` | if required | `true` | |
| `research_required` | if required | `true` | |
| `deadline` | if applicable | `2026-09-30` | ISO date |
| `tuition_usd`, `scholarship_available` | optional | | Informational only |
| `extra_criteria_json` | optional | `[]` | JSON array |
| `source` | yes | Official URL or document name | Audit trail |
| `active` | yes | `false` until reviewed | Only active rows are evaluated |
| `effective_from`, `effective_to` | optional | `2026-01-01` | ISO dates |
| `notes` | optional | | |

## 2. Baseline + overrides

Use one baseline row per programme:

```json
{
  "requirement_id": "BASE-BACHELOR",
  "university_id": "*",
  "university_name": "Programme baseline",
  "program_id": "BACHELOR",
  "intake": "*",
  "gpa_min": 2.5,
  "gpa_scale": 4,
  "language_test": "IELTS",
  "language_min": 5.5,
  "korean_required": false,
  "backlogs_max": 5,
  "active": true,
  "source": "https://official.example/bachelor"
}
```

A university-specific row overrides only the fields it sets:

```json
{
  "requirement_id": "SNU-BACHELOR-2027-03",
  "university_id": "SNU",
  "university_name": "Seoul National University",
  "program_id": "BACHELOR",
  "intake": "2027-03",
  "gpa_min": 3.5,
  "gpa_scale": 4,
  "language_test": "IELTS",
  "language_min": 6.5,
  "backlogs_max": 1,
  "deadline": "2026-09-30",
  "active": false,
  "source": "https://official.example/snu"
}
```

Leave `active=false` until a second person checks the source.

## 3. Import methods

### n8n UI

1. Open **Data Tables → `eg_requirements`**.
2. Add a row or import CSV if your n8n build exposes it.
3. Paste the fields; keep `extra_criteria_json` as `[]` unless using custom rules.
4. Save with `active=false`.

### CSV

Use the header order from [`data/requirements.template.csv`](../data/requirements.template.csv), or create a CSV with the same column names as the table. Booleans are `true`/`false`; blank numeric fields mean “no criterion”. Import through the Data Table UI.

### JSON via a Data Table node

For bulk imports, create a temporary workflow with a Code node that returns an array of row objects, then a Data Table `insert` node targeting `eg_requirements` by name. Validate with `npm run verify` if you keep the workflow.

> The physical Postgres tables (`data_table_user_*`) are instance-specific. Do not import through SQL on a different install.

## 4. Activation checklist

- [ ] Official source recorded in `source`.
- [ ] Programme and university IDs correct.
- [ ] Intake is `*` or exact `YYYY-MM`.
- [ ] `gpa_scale` set whenever `gpa_min` is set.
- [ ] Language test is the exact test the row means (no IELTS/TOEFL conversion).
- [ ] Deadlines are for the same intake.
- [ ] `extra_criteria_json` parses.
- [ ] A second person reviewed the row.
- [ ] `active=true` only after review.

## 5. Interpreting results

- `Insufficient Information` with `no_configured_requirements` = no active row for that programme.
- `Insufficient Information` with `no_requirements_for_intake` = rows exist, but not for the selected intake.
- `gpa_config` = `gpa_min`/`gpa_scale` misconfigured; fix the row.
- `language_different_test` = the student has a different test; do not convert; ask a counselor.
- `deadline_passed` = the row is for an intake whose deadline has passed.

## 6. Sampling

`data/requirements.sample.json` contains two **inactive** rows:

- a baseline Bachelor sample;
- a Seoul National University sample (name is illustrative only).

They exist to show the format. Do not activate them as real criteria. The delivered `eg_requirements` table is empty by design.
