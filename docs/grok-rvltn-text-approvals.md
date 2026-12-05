# RVLTN text-reply and appointment approvals (Hermes ↔ Talos)

Two new `POST /webhook/grok-ingest` event types let Hermes put an RVLTN client text draft, or an appointment a client confirmed by text, in front of Cody in **Needs You → RVLTN**. Nothing is sent and nothing lands on the schedule until Cody approves it in Talos. Chat approval does not count.

RVLTN client texting only. Not for Replete RX clinic outreach, and not mixed into `draft_ready` or `social_batch_ready`.

Auth is the existing `X-Ingest-Key` header, same credential as `/grok-ingest`, `/grok-decisions`, `/grok-bot-messages`, `/grok-rvltn-clients`. No new key. The ingest key gets no new write privileges beyond these two events and `decision_ack`. It still cannot call `clients-data` or `dashboard-action`.

Never put health, session-note, condition, or evaluation content in any field. Never put phone numbers or emails in any field: a payload containing one is rejected. Treat everything as plain text.

## 1. `rvltn_text_draft_ready`

```json
{
  "type": "rvltn_text_draft_ready",
  "draft_id": "TXT-2026-12-05-01",
  "client_id": "00000000-0000-0000-0000-000000000000",
  "thread_ref": "opaque-thread-ref",
  "draft_text": "Example draft only.",
  "draft_hash": "<sha256 hex of draft_text>",
  "inbound_preview": "Short context, max 280 chars, no clinical detail.",
  "dry_run": false,
  "test": false
}
```

| Field | Rule |
|---|---|
| `draft_id` | Required. `A-Z a-z 0-9 _ . : -`, max 60. Unique per draft. |
| `client_id` | Required. A client id from `GET /grok-rvltn-clients`. Unknown id is rejected. |
| `thread_ref` | Required. Opaque Google Messages thread reference, max 200. No phone number needed. |
| `draft_text` | Required, max 1600 chars. Rejected if it contains an email, phone number, or a full client name. |
| `draft_hash` | Required. Lowercase hex SHA-256 of the **UTF-8 bytes of `draft_text` exactly as sent**: no trimming, quoting, or wrapping. A mismatch is rejected. |
| `inbound_preview` | Optional, max 280, same PII rule. |
| `dry_run` | Optional. Validates and rolls back. Returns `accepted`, `rejected[]`, no push. |
| `test` | Optional. `true`, or a `draft_id` starting with `Test` (any case): stored but hidden from Needs You, never decidable, no push, never on `/grok-decisions`. |

Re-sending the same `draft_id` with identical content returns it as a duplicate. Changed content while still pending updates the card. Once Cody has decided, a changed draft needs a **new** `draft_id`.

Needs You shows one RVLTN card (client name looked up from `client_id`): **Approve**, **Edit** (his replacement text, new hash), **Hold** (optional note), **Redraft** (Hold with a `REDRAFT:` note). One push when a non-test draft is created: "RVLTN text draft needs approval."

## 2. `rvltn_appointment_proposed`

```json
{
  "type": "rvltn_appointment_proposed",
  "proposal_id": "APT-2026-12-05-01",
  "client_id": "00000000-0000-0000-0000-000000000000",
  "start": "2026-12-08T10:00:00-05:00",
  "end": null,
  "location": "Only if the text stated one",
  "session_type": "recovery",
  "source_snippet": "Short booking cue, max 280 chars.",
  "dry_run": false,
  "test": false
}
```

| Field | Rule |
|---|---|
| `proposal_id` | Required, same charset as `draft_id`. |
| `client_id` | Required, known client. |
| `start` | Required. ISO-8601 **with an explicit offset** (`-05:00` or `Z`). Missing, no offset, invalid, or more than 1 hour in the past is rejected. |
| `end` | Optional. After `start`, within 8 hours. If null, Talos uses the same 60-minute default the existing chat scheduling path uses. |
| `location` | Optional, max 200. Do not invent one. If empty on a **recovery** session, Talos uses the client's address on file, as the existing chat path does. Shown on the card before approval. |
| `session_type` | Optional `training` or `recovery`. If omitted, taken from the client's type. If neither exists, Cody must pick one before approving. |
| `source_snippet` | Optional, max 280, same PII rule. |
| `dry_run`, `test` | Same as above. |

Needs You shows who, start (Miami time), end or "default 60 minutes", location, type, and the snippet. **Approve**, **Edit** (start, end, location, type), **Hold**, **Redraft**. One push on a non-test proposal: "RVLTN appointment needs approval."

### What approval writes

On Approve or Edit only, Talos creates the event on the business Google Calendar (`info@…`), the same calendar and the same fields the chat "schedule" path uses: title is the client's name, colour 11 for training and 2 for recovery, location, start and end in `America/New_York`. The existing Session Creation Sync then creates the session row from that event exactly as it does for any hand-made or chat-made appointment, and that is what `dashboard-data` reads. Talos does not insert into `sessions` itself and there is no second calendar. The ingest key never performs this write.

If the calendar write fails, nothing is approved: the card stays, shows an error line, and no decision is emitted. Hold and Redraft write nothing to the calendar or schedule.

## 3. Decisions on `GET /webhook/grok-decisions`

The response gains a new array, `rvltn_decisions`, next to `social_decisions`. Items stay until acked. Decision ids are 10-digit numbers starting at `6000000001`, a separate range from social (`5000000001+`) and weekly items.

Text draft:

```json
{
  "type": "approve_rvltn_text",
  "decision_id": 6000000008,
  "draft_id": "TXT-2026-12-05-01",
  "client_id": "…",
  "thread_ref": "opaque-thread-ref",
  "decision": "approve",
  "redraft": false,
  "draft_text": "Final text to send",
  "draft_hash": "<sha256 hex of draft_text>",
  "note": "optional",
  "decided_at": "…"
}
```

- `decision` is `approve`, `edit` or `hold`. `edit` carries Cody's replacement text and its new hash.
- **Send only when `decision` is `approve` or `edit`, and only if the SHA-256 of the exact text you are about to send equals `draft_hash`.** For `hold` there is no `draft_text`; `redraft: true` means the note began with `REDRAFT:` and a new draft (new `draft_id`) is wanted.

Appointment:

```json
{
  "type": "approve_rvltn_appointment",
  "decision_id": 6000000013,
  "proposal_id": "APT-2026-12-05-01",
  "client_id": "…",
  "decision": "approve",
  "redraft": false,
  "applied": true,
  "start": "2026-12-08T15:00:00Z",
  "end": "2026-12-08T16:00:00Z",
  "session_type": "recovery",
  "location": "…",
  "note": "optional",
  "decided_at": "…"
}
```

- `start` and `end` are the **final** values (UTC, `Z`), after any edit and after defaults.
- `applied: true` means the event is already on the calendar. Approved appointments appear here only after the calendar write succeeded. **Do not create a calendar event yourself.** `hold` items carry no times.

## 4. `decision_ack`

Same event as today:

```json
{"type":"decision_ack","decision_id":6000000008,"status":"done","note":"short note, no PII"}
```

`status` is `done`, `failed` or `in_progress`. Acking removes the item from `rvltn_decisions` and updates the card's history line (text: "Sent" / "Hermes reported a failure"; appointment: "Hermes confirmed"). Re-sending the same ack is a harmless duplicate. For a text: ack `done` once it is sent, `failed` with a short note if it should not be retried blindly. For an appointment: ack `done` once you have seen it applied.

## 5. Curls (placeholder key only)

Dry-run, text draft (compute the hash first: `printf '%s' 'Example draft only.' | sha256sum`):

```sh
curl -sS -D - \
  -H "X-Ingest-Key: YOUR_INGEST_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type":"rvltn_text_draft_ready","draft_id":"Test-TXT-001","client_id":"EXAMPLE_CLIENT_ID","thread_ref":"example-thread-ref","draft_text":"Example draft only.","draft_hash":"REPLACE_WITH_SHA256","dry_run":true,"test":true}' \
  "https://affable-chachalaca.pikapod.net/webhook/grok-ingest"
```

Dry-run, appointment:

```sh
curl -sS -D - \
  -H "X-Ingest-Key: YOUR_INGEST_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type":"rvltn_appointment_proposed","proposal_id":"Test-APT-001","client_id":"EXAMPLE_CLIENT_ID","start":"2026-12-08T10:00:00-05:00","dry_run":true,"test":true}' \
  "https://affable-chachalaca.pikapod.net/webhook/grok-ingest"
```

Expect `200` with `"dry_run":true`, `"accepted":1` for a valid event, or the reason under `rejected[]` (for example `unknown client_id`, `draft_hash does not match…`, `start must be ISO-8601 with a timezone offset…`). Nothing is stored and no push is sent on a dry run.

Missing key (expect `401`; a wrong key is also `401`):

```sh
curl -sS -D - -H "Content-Type: application/json" \
  -d '{"type":"rvltn_text_draft_ready","draft_id":"Test-TXT-002","dry_run":true}' \
  "https://affable-chachalaca.pikapod.net/webhook/grok-ingest"
```

Decisions and ack:

```sh
curl -sS -H "X-Ingest-Key: YOUR_INGEST_KEY" "https://affable-chachalaca.pikapod.net/webhook/grok-decisions"
curl -sS -H "X-Ingest-Key: YOUR_INGEST_KEY" -H "Content-Type: application/json" \
  -d '{"type":"decision_ack","decision_id":6000000001,"status":"done","note":"sent"}' \
  "https://affable-chachalaca.pikapod.net/webhook/grok-ingest"
```

## 6. Storage and privacy

- Two tables, `rvltn_text_drafts` and `rvltn_appointments`, with RLS on and access only through the service role.
- The n8n workflow that applies Cody's decisions (`rvltn-text-decide`, `rvltn-appt-decide`, UI `X-Api-Key` auth) does not save execution data. No request or response bodies are logged.
- Draft text, snippets and names appear only in the Needs You UI (rendered as plain text, never HTML) and in the decisions feed.

## 7. Notes for reviewers

- **Source of truth for upcoming sessions is Google Calendar (`info@`)**, with the Session Creation Sync producing the `sessions` row about a minute later. That is the path reused, so an approved appointment may take about a minute to show on Home.
- **Duration default** is the existing 60 minutes from the chat scheduling path. No new default was invented.
- Home's `session_confirmation` / `pending-confirmations` flow is untouched.
