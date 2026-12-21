# Limitations and production cautions

These are known, tested constraints — not a wish list.

## Platform

1. **Data Tables are not a relational database.** Column types are only `string`, `number`, `boolean`, `date`. There is no JSON type, no unique constraint, no transaction, no `SELECT … FOR UPDATE`, no atomic increment and no Code-node access. Arrays/objects are JSON strings; concurrency uses leases and CAS.
2. **No unique constraints.** Dedupe, assignment and reply idempotency are application-level. A bug or a direct SQL insert can create duplicates.
3. **Default 200 MiB per table.** `eg_messages` grows fastest. The sweeper prunes after `EG_RETENTION_DAYS` (90 by default); monitor size.
4. **No schema migration API.** `table/create` does not add columns to an existing table. Adding a column is a manual UI operation plus code changes; deleting/recreating loses data.
5. **Physical tables are instance-specific.** They are named `data_table_user_<tableId>`; never target them from another system. Use the n8n UI/Data Table node.
6. **Data Tables are disabled in `n8n execute` CLI mode.** Use the setup webhook or the editor. This build uses a secret `/webhook/eg-setup` for that reason.
7. **n8n publish semantics (verified on 2.48.7).** `n8n publish:workflow` updates the DB; a running process may need a restart to register/remove webhooks. A publish can conflict if an old workflow with the same path is still active — unpublish, restart, publish, restart.
8. **Queue mode is not validated.** The global assignment lock assumes a single n8n instance. Multiple workers may require a real distributed lock (Postgres advisory lock/Redis).
9. **No per-workflow concurrency setting.** `N8N_CONCURRENCY_PRODUCTION_LIMIT` is global. The application leases are the actual safety mechanism.

## Jev

10. **Jev is a decision model, not a chat model.** It returns Choice/Score/Noul only; it cannot write a WhatsApp message. The hybrid wording model is mandatory.
11. **Jev is weak at arithmetic, counting and dates.** GPA, deadlines, ages and counters are deterministic code.
12. **Billing.** `jev-1.13-free` works on the free tier and is rate-limited. `jev-1.13`, `jev-1.14`, `gemini-decision-1` and `gpt-6-luna-decision` are pay-as-you-go and return **402** with the current Go-only key. Add OpenCode Console credits or use a TypeSafe key. `EG_JEV_MODEL` switches.
13. **Free-tier availability can change.** The free model returned 429 earlier in the build and 200 later. The fallback path exists so the conversation continues.

## Wording model

14. **OpenCode Go is intended for coding-agent traffic.** Using it for a WhatsApp bot works technically (with `x-opencode-session`) but is not a guaranteed production entitlement. Use a dedicated OpenAI-compatible provider for production.
15. **The reply guard is a safety net, not a proof.** It rejects new numbers, promises, unapproved universities, links, too many questions and wrong-script Bengali. It cannot catch every subtle hallucination or tone problem. Review templates and sample outputs.
16. **Bangla/Banglish quality varies.** The templates provide fallback wording; the model may paraphrase. Keep the 10 message variations and five unified-prompt variants and run periodic reviews.
17. **Extraction confidence is a heuristic.** Low-confidence values are not auto-filled; conflicts require an explicit correction. The deterministic extractor only covers a subset (GPA, tests, TOPIK, programme, intake, country).

## WhatsApp / WAHA

18. **The session must be linked.** The current local WAHA session is `SCAN_QR_CODE`; scan the QR. Losing the `waha_sessions` volume means scanning again.
19. **Anti-ban is not guaranteed.** Rate limits and typing indicators help, but WhatsApp policy, number reputation and volume matter. Do not cold-blast.
20. **Media is not processed.** Images, voice notes and documents are logged and answered with “please send text”. OCR/transcription is out of scope.
21. **The shared webhook secret is the only gate on internal sub-workflows.** The endpoints are reachable through the public n8n host. Use a long random secret and keep n8n behind TLS/access control.
22. **WhatsApp message IDs are the dedupe key.** A WAHA retry with a new id would not be caught by the first layer; the conversation lease and reply guard still protect.

## Product / policy

23. **No university criteria are seeded.** This is deliberate. Import official rows; do not invent them. See [requirements-import.md](requirements-import.md).
24. **No admission, visa or scholarship promises.** The wording guard rejects the common phrasings; templates say “preliminary check” and “not an admission offer”. Counselors own the final decision.
25. **GPA normalization is linear screening.** A 4.5/5 becomes 3.6/4. Real universities may use different equivalencies. The counselor verifies.
26. **The sample counselor is not a real person.** `CNS-SAMPLE-1` must be replaced/deactivated before production.
27. **Admin `resume` sets state to `collecting`.** If the student was already assigned, the next message may re-run the readiness check; the assign workflow returns the existing assignment rather than duplicating. A future improvement is to restore the previous state.
28. **Global rate limiting is a table scan.** The gate counts all inbound rows in the last minute; at high volume this becomes expensive. A dedicated counter row or Redis is the next step.

## Migration

29. **The compose project name remains `edubot`.** Changing it creates new Docker volumes and loses the n8n database/WAHA session. Rename only with a planned volume migration.
30. **The old `edubot` Postgres schema remains.** It is unused by this system. Do not drop it without a backup; the old EduBot workflows are inactive but still present for reference.
31. **The old EduBot workflow JSON is archived, not deleted.** See `archive/edubot-india-2026-11-23/`.

## Operations

32. **Error workflow must be set per workflow.** This instance is configured; a fresh import needs the manual step (or `tools/set-error-workflow.sql` with the Ops ID).
33. **Dry-run is on by default.** Set `EG_DRY_RUN=false` only after WAHA is `WORKING` and a test number is ready.
34. **Email/phone are optional and sensitive.** Do not add passport numbers or bank details to prompts. The profile asks for passport **status**, not the number.
35. **Timezone.** Workflows use `Asia/Dhaka`; the container `TZ` is also `Asia/Dhaka`. Change both if the agency operates elsewhere.
36. **Concurrent first messages can create two conversation rows.** Data Tables have no unique constraint. The processing lease protects subsequent work, but the initial insert is check-then-insert. The probability is low (two messages arriving before the first row exists). A unique database index/migration is the durable fix if this becomes a problem.
37. **The processing lease is a time-to-live, not a heartbeat.** `EG_LEASE_TTL_SEC` (default 180 s) must exceed the slowest real turn (extract retry 12 s + 12 s, plus eligibility, assign, reply). A turn that runs longer than the lease can overlap with a second turn for the same chat; the version-gated final save prevents the slower turn from overwriting, and `Reply Gate` silences it only if a human/admin pause is what changed the row.
38. **Model-extracted facts are unconfirmed (`source: 'model'`).** They still count as answered values so the student is not re-asked, but they are not "typed by the student": corrections need confidence ≥ 0.8, and values below 0.6 are dropped. Deterministic `parseText` candidates still take precedence for the same field.
39. **`EG · 05 Assign` reads every assignment row.** Workload counts and the duplicate-assignment check are exact but O(all rows). Archive closed rows (or add a status filter) before `eg_assignments` reaches tens of thousands of rows. Do not cap it with a page limit: a missed settled row means a second assignment for the same student.
40. **Limit-only reads are honoured.** A `dtGet` with `limit` now returns at most that many rows. `EG · 02` reads at most 100 recent / 200 global message rows for the spam gate, which is far above the 25/10 min and 60/min thresholds; a chat with 50+ pending messages in one 60 s burst has the overflow recovered by the sweeper instead of the same execution.
41. **n8n 3.4.1 queue mode still stores successful executions.** `saveDataSuccessExecution = none` (now set in both `workflow_entity` and the published `workflow_history` row) only trims trigger-mode runs to metadata; webhook-triggered successes are kept with node data (EG · 01's payload includes chat id and message text), and every row carries a workflow snapshot. The executions table is bounded by `EXECUTIONS_DATA_MAX_AGE` (48 h). The deploy tool (`tools/deploy-workflows.mjs`) writes `settings` into `workflow_history` as well — before that the published version had `{}` and n8n fell back to its "save all successes" default.
