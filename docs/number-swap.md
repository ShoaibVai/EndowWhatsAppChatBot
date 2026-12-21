# Changing the WhatsApp number or account

The bot has **no number of its own**. The number exists only as the WAHA
session named `default`, stored in the `edubot_waha_sessions` volume. n8n, the
workflows, the Data Tables, the CRM sync and the duty-hours schedule are all
number-agnostic.

Changing the number therefore means **re-linking that one session** — nothing
else. `EG_DUTY_HOURS_*`, `EG_DRY_RUN`, `EG_LEAD_*` and the rest of `.env` stay
as they are.

---

## 1. Before you start

Have ready:

- the new phone with WhatsApp **already installed and verified** (an
  unregistered SIM cannot scan);
- the ability to receive an SMS/OTP on that number, in case WhatsApp asks;
- the WAHA dashboard login: `WAHA_DASHBOARD_USERNAME` /
  `WAHA_DASHBOARD_PASSWORD` from the server's `.env`;
- a second phone, to send the test message afterwards.

Decide beforehand whether the **manager will use the new account on her phone**.
Takeover detection works from `message.any` where `fromMe` and
`source = app`: a reply typed in the WhatsApp app of the linked account pauses
the bot. If she keeps using the old number's phone app, the bot will not see her
replies and will not step aside during her shift.

> **A different account is not the same as a changed number.** If the agency
> keeps the same WhatsApp account and only moves it to a new SIM, use WhatsApp's
> own *Change number* on the phone instead of a fresh registration. WAHA still
> needs re-linking, but the account, contacts and chat history survive. With a
> completely new account, the old threads on the old phone do not come along.

---

## 2. Swap it (scripted, recommended)

```powershell
# 1. Read-only. Safe at any time; changes nothing.
pwsh -File scripts/swap-whatsapp-number.ps1

# 2. Do the swap. Keep the new phone in hand.
pwsh -File scripts/swap-whatsapp-number.ps1 -Apply
```

Read the preflight output first. It prints the session name, the **current
number**, the display name, the status and the existing backups. If the number
shown is not the one you intend to replace, stop.

`-Apply` then runs, in order:

| Step | What happens |
|---|---|
| 1 | Backs up `edubot_waha_sessions` and the n8n database to `backups/number-swap-<timestamp>/`. **Aborts here if the backup fails** — the swap never starts without one. |
| 2 | `POST /api/sessions/default/logout` — releases the current number from WAHA. |
| 3 | `DELETE /api/sessions/default` — removes the stored credentials. |
| 4 | Recreates and starts session `default`, so WAHA begins showing a QR. |
| 5 | Waits up to `-WaitMinutes` (default 15) for the scan, then prints `NEW_NUMBER` and `NEW_NAME` once the status is `WORKING`. |

While it waits, scan the QR:

1. Open <https://waha.example.com/dashboard> and log in.
2. Open session `default`, which is in `SCAN_QR_CODE`.
3. On the new phone: WhatsApp → **Settings → Linked devices → Link a device**.
4. Scan. The code refreshes roughly every 20 seconds; the dashboard refreshes
   itself, so keep it open until the status turns `WORKING`.

The script prints the new number when it succeeds. Exit code `4` means the wait
timed out — the session still exists in `SCAN_QR_CODE`, so scan again or rerun
the script.

### Manual alternative (no script)

Run these on the server in `/srv/endow-assistant`, or use the dashboard
buttons (Stop → Logout → Start):

```bash
K=$(grep -E '^WAHA_API_KEY=' .env | cut -d= -f2-)
curl -s -X POST  -H "X-Api-Key: $K" http://127.0.0.1:3010/api/sessions/default/logout
curl -s -X DELETE -H "X-Api-Key: $K" http://127.0.0.1:3010/api/sessions/default
curl -s -X POST  -H "X-Api-Key: $K" -H 'Content-Type: application/json' \
  -d '{"name":"default"}' http://127.0.0.1:3010/api/sessions
curl -s -X POST  -H "X-Api-Key: $K" http://127.0.0.1:3010/api/sessions/default/start
curl -s -H "X-Api-Key: $K" http://127.0.0.1:3010/api/sessions/default   # status
```

WAHA is published on `127.0.0.1:3010` of the host, not 3000 — port 3000 on the
host belongs to another application.

---

## 3. Verify

1. Status is `WORKING` and `me.id` is the new number:
   ```bash
   curl -s -H "X-Api-Key: $K" http://127.0.0.1:3010/api/sessions/default
   ```
2. From a **different** phone, send a WhatsApp message to the new number.
   The bot should answer within seconds.
3. Confirm the rows in `eg_messages`:
   ```bash
   docker exec edubot-postgres-1 psql -U edubot -d n8n -c \
     "select conversation_id, direction, kind, left(body,60), created_ms
        from data_table_user_xO2TWoUL9hcALvS2 order by created_ms desc limit 10;"
   ```
4. `EG · 07` logs a `__ops__` row every 5 minutes while the session is not
   `WORKING`. After the swap those rows stop. A few rows from the scan window
   are harmless; no alert webhook is configured by default.
5. The duty-hours schedule needs no check — it is clock-based, not
   number-based. It is worth confirming the bot stays silent during the next
   weekday shift (9:00–18:00 Dhaka, Friday off).

---

## 4. What changes and what does not

| Item | Effect of the swap |
|---|---|
| `.env`, `docker-compose.yml`, workflows, Data Tables | Unchanged |
| Duty hours, takeover, nudges, catch-up, CRM sync | Unchanged — all clock- or conversation-based |
| Existing conversations and leads | Kept, but keyed to the **old** number's chat ids (`8801…@c.us`) |
| Students still messaging the old number | Not received at all. They must write to the new number, which starts a fresh conversation and re-asks the intake questions |
| Anything publishing the number | Update it by hand: website, Facebook/Instagram bios, business cards, email signatures, Google Business |

The bot does not carry history across numbers. A migration that maps old chat
ids to new ones is possible but is a deliberate data change, not part of a swap.

---

## 5. If something goes wrong

The swap only widens the blast radius in one place: deleting the session
credentials. Everything is recoverable from the backup taken in step 1.

**Restore the previous session** (in `backups/number-swap-*`):

```bash
cd /srv/endow-assistant
b=backups/number-swap-20261221-041642          # the folder named in the script output
docker compose stop waha
docker run --rm -v edubot_waha_sessions:/s -v "$PWD/$b:/b:ro" alpine \
  sh -c 'rm -rf /s/* && tar xzf /b/waha-sessions.tgz -C /s'
docker compose up -d waha
```

Then check the session status. If it reports `FAILED` or needs a QR, the old
credentials no longer work and the old number must be scanned again — this is
why the old phone should stay reachable until the new link is verified.

**Restore the database** (rarely needed for a number swap):

```bash
docker compose stop n8n n8n-worker
gunzip -c $b/n8n.sql.gz | docker exec -i edubot-postgres-1 psql -U edubot -d n8n
docker compose up -d n8n n8n-worker
```

**Rollback of a stopped session** is just the dashboard: session `default` →
Start → scan.

---

## 6. Things to avoid

- **Do not rename the Compose project.** It stays `edubot` on purpose. Renaming
  creates new volumes and loses both the n8n database and the WAHA session
  (`docs/decision-log.md` D-102, `docs/limitations.md` #29).
- **Do not point a cold SIM at outreach traffic.** A fresh number with the
  sweepers nudging a backlog looks like spam and can be banned. Warm it up with
  normal use first, and keep the rate limits at their production values
  (`EG_RATE_*`).
- **Do not delete `backups/number-swap-*`** until the new number has run a full
  duty cycle (a weekday shift plus one evening catch-up) without problems.
- **Do not run two numbers on one stack** by just adding a session. The five
  send nodes and the 5-minute health poll reference session `default` by name
  (`tools/build-workflows.mjs`). Two live numbers need the session name
  parameterised (an `EG_WAHA_SESSION` env var), a rebuild, `npm run check`,
  `npm run dryrun:duty` and a redeploy — a code change, not a config change. A
  second brand is usually cleaner as a second stack.

---

## 7. Why the numbers differ

The bot's current account is `8801700000000` (*Endow Global Education*). The
main line published on the website is different. After a swap, check every place
a number is published before switching off the old phone.
