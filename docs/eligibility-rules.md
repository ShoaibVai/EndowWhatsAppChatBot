# Eligibility rules

`EG · 04 Eligibility` is pure deterministic code. No model is called.

## 1. Categories

| Category | Meaning |
|---|---|
| `Eligible` | Every mandatory criterion is known and passes. Preliminary only. |
| `Potentially Eligible` | Mandatory criteria pass, but at least one optional/unknown point remains. |
| `Not Eligible` | At least one mandatory criterion fails. |
| `Insufficient Information` | A mandatory criterion is unknown, or the requirement/configuration is missing. |

The response also contains per-university results and a `best` result. Overall category = best rank across the target universities: `Eligible` > `Potentially Eligible` > `Insufficient Information` > `Not Eligible`.

## 2. Requirement precedence

1. `active = true` only.
2. `effective_from` / `effective_to` must include today (if set).
3. `intake` must be `*` or equal the student's `target_intake`.
4. For each target university:
   - baseline row `university_id = *`;
   - specific row for that university;
   - specific fields override baseline fields; blank specific fields do not erase baseline values.
5. If the student has no target universities, the baseline is used. If no baseline exists, all configured universities are evaluated (up to 20) and the best result is returned.
6. No row at all → `Insufficient Information` with `no_configured_requirements`. It is **never** `Eligible`.

## 3. Empty is not zero

A blank requirement field means **“no criterion”**, not “must be zero”.

Examples:

- `backlogs_max = ''` → skip backlogs. A student with unknown backlogs is not failed.
- `language_test = ''` → skip language. No missing score is reported.
- `gpa_min = null` → skip GPA.
- `gpa_min = 0` is a real criterion (GPA ≥ 0), not a blank.

The `eligibility.test.cjs` suite covers this explicitly.

## 4. Criteria

### GPA

- Both `gpa_min` and `gpa_scale` are required. If either is missing while the other is set → `configuration_error` → `Insufficient Information` (fix the data, do not guess).
- Student `gpa` and `gpa_scale` are both required. Missing scale → `gpa_scale_missing`.
- Normalisation is linear: `gpa / scale * 4`, rounded to 2 decimals. This is screening only; universities may use different conversions. The counselor makes the final call.
- Student GPA outside its stated scale → `gpa_invalid` (missing, not fail).
- Compare with 0.01 tolerance.

### English / language test

- `language_test` blank or `*` **and** no `toefl_min` → skip.
- A row may publish more than one accepted test: `language_test = IELTS` with
  `language_min`, plus `toefl_min = 79`. The student's own test decides which
  minimum applies; no score is converted between tests.
- Student test blank or `none`/`plan`:
  - `moi_accepted = true` → pass (`language_moi`); medium of instruction covers it.
  - otherwise → `language_missing`.
- A test that the row does not accept → `language_different_test`; no conversion is invented.
- Score missing → `language_score_missing`.
- Score below the matching minimum → fail.

### Birth year

- `birth_year_min` set → the student's `date_of_birth` year must be ≥ the limit.
- Missing `date_of_birth` → `birth_year_missing` (Insufficient Information), never a pass.
- Earlier than the limit → `birth_year_below` (fail).
- A non-numeric `birth_year_min` → `birth_year_config` (configuration error).

### Korean

- `korean_required = true` → require a Korean level.
- If `korean_min` is set, a numeric TOPIK level is required; “Beginner” cannot be compared → `korean_non_numeric` (missing).
- Below the minimum → fail.

### Backlogs

- `backlogs_max` set and student `backlogs` unknown → missing.
- Above max → fail.

### Work / portfolio / interview / research

| Requirement | Student source |
|---|---|
| `work_experience_required` | `work_years` in `profile_json`; `work_years_min` compared |
| `portfolio_required` | `portfolio_url` or `documents_status.portfolio` |
| `interview_required` | `interview_ready` in `profile_json` |
| `research_required` | `research_area` or `publications > 0` |

Missing → `missing`; present but below a minimum → fail.

### Age

From `program.min_age` / `max_age` (not from the requirement row). Age is computed from `date_of_birth` (authoritative) and falls back to the `age` column. Missing → `age_missing`; outside the range → fail.

A **global policy cap of 30** always applies: a lead older than 30 is `Not Eligible` with reason `age_above`, even when the programme row leaves `max_age` empty or sets a higher value. Exactly 30 qualifies. The orchestrator skips counselor assignment and CRM lead forwarding for `age_above`, and the result carries `age_gate: { limit, age, over }`.

### Deadline

- `deadline_dates` (JSON array of `YYYY-MM-DD`) is authoritative when present.
  Only **every** published round being in the past is `deadline_passed` (fail);
  as long as one round is upcoming the row passes and the next round is named.
- A single `deadline` is used when `deadline_dates` is empty: today more than
  24 h past it → `deadline_passed`.
- An unparseable date → `deadline_config` (configuration error), not a pass.
- The sheet sync writes `deadline_dates` for every published round and sets
  `deadline` to the nearest upcoming one.

### Custom criteria

`extra_criteria_json` is an array:

```json
[
  { "key": "portfolio_url", "op": "exists", "mandatory": true, "label": "Portfolio" },
  { "key": "work_years", "op": "gte", "value": 2, "mandatory": true, "label": "Work experience" },
  { "key": "publications", "op": "gte", "value": 1, "mandatory": false, "label": "Publication" }
]
```

Supported: `eq`, `neq`, `gte`, `lte`, `gt`, `lt`, `includes`, `exists`. Missing mandatory → `missing`; missing optional → `warning` (yields Potentially Eligible). No invented conversions.

## 5. Never promise

The result text always says “preliminary check”, “screening result”, “not an admission offer”. It never says admitted, guaranteed, visa approved, scholarship approved or “you will get in”.

## 6. Data requirements

Before activating a requirement row:

- [ ] Official source URL/document in `source`.
- [ ] `program_id` and `university_id` correct (`*` for baseline).
- [ ] `intake` is `*` or the exact `YYYY-MM`.
- [ ] `gpa_scale` is set whenever `gpa_min` is set.
- [ ] `language_test` names the exact test you will compare (or leave blank and set `toefl_min` / `moi_accepted`).
- [ ] `toefl_min` and `moi_accepted` are set only when the source says so.
- [ ] `birth_year_min` is the four-digit year from the published rule, if any.
- [ ] Boolean requirements are explicitly `false` when not required (or left blank; blank = skip).
- [ ] `deadline` is ISO `YYYY-MM-DD` for the right intake; `deadline_dates` lists every published round.
- [ ] `extra_criteria_json` is valid JSON.
- [ ] `active` is true only after review.

The sample file [`data/requirements.sample.json`](../data/requirements.sample.json) contains **inactive** rows that exist only to show the format. Do not activate them.

## 7. Testing

`tests/eligibility.test.cjs` covers:

- no requirements → Insufficient;
- fully matching → Eligible;
- GPA below → Not Eligible;
- GPA without scale → Insufficient;
- missing English score → Insufficient;
- empty requirement fields → skipped, still Eligible;
- missing `gpa_scale` in the requirement → Insufficient;
- expired deadline → Not Eligible;
- university override → Not Eligible;
- one eligible university among several → Eligible;
- unknown intake → Insufficient;
- extra criteria mandatory/optional;
- optional missing → Potentially Eligible;
- inactive programme → Not Eligible (`program_inactive`);
- birth year below the limit → Not Eligible; missing DOB → Insufficient;
- TOEFL compared against `toefl_min` (never converted to IELTS);
- a row accepting IELTS and TOEFL uses the student's own test;
- `moi_accepted` covers a missing English test;
- multiple `deadline_dates` fail only when every round has passed.

Run:

```powershell
node --test tests/eligibility.test.cjs
```
