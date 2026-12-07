# RVLTN text-reply and appointment approvals (Hermes ↔ Talos)

Two new `POST /webhook/grok-ingest` event types let Hermes put an RVLTN client text draft, or an appointment a client confirmed by text, in front of Cody in **Needs You → RVLTN**. Nothing is sent and nothing lands on the schedule until Cody approves it in Talos. Chat approval does not count.

> **Who sends (changed in T1).** For a **single-recipient** draft, **Talos sends the text itself** through the Android SMS gateway after Cody approves. Hermes must **not** send it. Hermes receives the outcome as a `rvltn_text_result` item (section 3). For a **group** draft (`recipient_mode: "group"`), Hermes still sends after approval, because a group message has to go out in the existing Google Messages thread. Full detail in `docs/rvltn-texting.md`.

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
  "recipient_mode": "single",
  "purpose": "reply",
  "expires_at": "2026-12-06T15:00:00-05:00",
  "dry_run": false,
  "test": false
}
```

| Field | Rule |
|---|---|
| `draft_id` | Required. `A-Z a-z 0-9 _ . : -`, max 60. Unique per draft. |
| `client_id` | Required for `single`. A client id from `GET /grok-rvltn-clients`. Unknown id is rejected. Not allowed together with `client_ids`. |
| `recipient_mode` | Optional, `single` (default) or `group`. |
| `client_ids` | Required for `group`: 2 to 10 distinct client ids. Not allowed for `single`. |
| `purpose` | Optional, lowercase letters and underscores, max 40 (for example `reply`, `reminder`, `group_update`, `day_after_checkin`). Mostly display only. **`day_after_checkin`** is special: for a single-recipient draft where the client has at most one Completed session, Talos appends the first-session Google review request to `draft_text` itself and recomputes the stored hash. Do not add the review link yourself. |
| `expires_at` | Optional ISO-8601 with offset, must be in the future and within 7 days. Default is 24 hours after creation. After it passes, the card is marked stale and approval needs an explicit "Send anyway". |
| `thread_ref` | Required. Opaque Google Messages thread reference, max 200. No phone number needed. |
| `draft_text` | Required, max 1600 chars. Rejected if it contains an email, phone number, or a full client name. |
| `draft_hash` | Required. Lowercase hex SHA-256 of the **UTF-8 bytes of `draft_text` exactly as sent**: no trimming, quoting, or wrapping. A mismatch is rejected. |
| `inbound_preview` | Optional, max 280, same PII rule. |
| `dry_run` | Optional. Validates and rolls back. Returns `accepted`, `rejected[]`, no push. |
| `test` | Optional. `true`, or a `draft_id` starting with `Test` (any case): stored but hidden from Needs You, never decidable, no push, never on `/grok-decisions`. |

Re-sending the same `draft_id` with identical content returns it as a duplicate. Changed content while still pending updates the card. Once Cody has decided, a changed draft needs a **new** `draft_id`.

Needs You shows one RVLTN card (client name looked up from `client_id`, or "Group text to N people" with the names): **Approve and send** (single) or **Approve** (group), **Edit** (his replacement text, new hash), **Hold** (optional note), **Redraft** (Hold with a `REDRAFT:` note). One push when a non-test draft is created: "RVLTN text draft needs approval."

## 1b. `card_withdrawn` (pull back a pending text draft)

Use it when a draft Hermes posted is no longer wanted (for example Cody already sent that text by hand). Post it to `/webhook/grok-ingest` like any other event.

```json
{ "type": "card_withdrawn", "card_kind": "rvltn_text_draft", "draft_id": "TXT-2026-12-05-02", "reason": "Cody sent this by hand", "source": "hermes" }
```

`rvltn_text_draft_withdrawn` is accepted as an alias with the same fields.

| Field | Rule |
|---|---|
| `draft_id` | Required. Same character rules as `rvltn_text_draft_ready`, max 60. |
| `reason` | Required, plain text, max 200. Goes through the same PII filter as other events (no phone numbers or emails). |
| `source` | Required: `rvltn`, `chiron`, `apollo`, `endeavour`, `pheme`, `tyche` or `hermes`. |
| `card_kind` | Optional. Only `rvltn_text_draft` is supported for now. Anything else is rejected. |
| `dry_run` | `true` validates and changes nothing. |

- **Only while pending.** It works only on a draft Cody has not decided and Talos has not touched (`pending`, no decision, no send state). Anything approved, held, edited, queued, sending or sent is rejected with a clear reason so nothing already decided is lost.
- **Result.** The card leaves Needs You and History shows "Withdrawn by Hermes: <reason>". No push. Posting it again for a withdrawn draft is a duplicate (counted in `duplicates`), not an error.
- **Post it alone** (one event, or a batch that contains only withdrawals). A batch that mixes withdrawals with other event types is rejected for the withdrawal items.
- **Response shape** is the normal `{accepted, duplicates, skipped, rejected[], alerts[], request_id}`.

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

Group drafts, holds and redrafts (Hermes acts on these):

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

- `recipient_mode` is `group` or `single`. Items of this type are only emitted for **group** drafts and for **holds** (any mode). Group items carry `client_ids` in place of `client_id`.
- `decision` is `approve`, `edit` or `hold`. `edit` carries Cody's replacement text and its new hash.
- **For a group draft, send only when `decision` is `approve` or `edit`, and only if the SHA-256 of the exact text you are about to send equals `draft_hash`.** For `hold` there is no `draft_text`; `redraft: true` means the note began with `REDRAFT:` and a new draft (new `draft_id`) is wanted.
- **Never send a single-recipient draft.** Talos does that. Approved single drafts never appear as `approve_rvltn_text`.

Single-recipient outcome (information only, nothing to send):

```json
{
  "type": "rvltn_text_result",
  "decision_id": 6000000009,
  "draft_id": "TXT-2026-12-05-02",
  "client_id": "…",
  "thread_ref": "opaque-thread-ref",
  "result": "handed_to_gateway",
  "delivery_state": "Pending",
  "sent_by": "talos",
  "sent_at": "…",
  "decided_at": "…"
}
```

`result` is `handed_to_gateway` (the gateway accepted it; delivery is not confirmed) or `not_sent` (with a short `error`). `delivery_state` is the gateway's latest report for that draft: `Pending`, `Processed`, `Sent` (sent from the phone), `Delivered` or `Failed`. It is absent until the delivery check has run (every 5 minutes). Treat anything other than `Sent` or `Delivered` as not confirmed; the card in Needs You warns Cody after 5 minutes. Ack it `done` to clear it. Use it to keep your thread state in step, for example not drafting a duplicate reply.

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
  "location_source": "proposal",
  "note": "optional",
  "decided_at": "…"
}
```

- `start` and `end` are the **final** values (UTC, `Z`), after any edit and after defaults.
- `location_source` says where the location came from: `proposal` (your value), `edited` (Cody changed it), `client_address_on_file` (recovery default) or `none`. The address itself is not returned; Hermes already knows what it proposed, and an on-file address stays in Talos.
- `applied: true` means the event is already on the calendar. Approved appointments appear here only after the calendar write succeeded. **Do not create a calendar event yourself.** `hold` items carry no times.

## 4. `decision_ack`

Same event as today:

```json
{"type":"decision_ack","decision_id":6000000008,"status":"done","note":"short note, no PII"}
```

`status` is `done`, `failed`, `in_progress` or `skipped`. Acking removes the item from `rvltn_decisions` and updates the card's history line (group text: "Sent" / "Hermes reported a failure"; appointment: "Hermes confirmed"). A single-recipient text's history line comes from Talos's own send result, not from the ack. Re-sending the same ack is a harmless duplicate. For a group text: ack `done` once it is sent, `failed` with a short note if it should not be retried blindly. For an appointment: ack `done` once you have seen it applied.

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
- Phone numbers are read inside the database at send time. They never appear in a payload, a push, a log or a Hermes feed.
- Draft text, snippets and names appear only in the Needs You UI (rendered as plain text, never HTML) and in the decisions feed.

## 7. Notes for reviewers

- **Source of truth for upcoming sessions is Google Calendar (`info@`)**, with the Session Creation Sync producing the `sessions` row about a minute later. That is the path reused, so an approved appointment may take about a minute to show on Home.
- **Duration default** is the existing 60 minutes from the chat scheduling path. No new default was invented.
- Home's `session_confirmation` / `pending-confirmations` flow is untouched.
- **Appointment approval refuses a start time in the past.** Approving or editing to a past time returns an error telling Cody to pick a future time or hold. `rvltn_appointment_proposed` already rejected starts more than an hour in the past.
- **PII filter.** Phone numbers are matched as US-style numbers with any mix of spaces, dots, dashes and parentheses, and `+` international numbers. Long digit runs (invoice or order numbers) are not treated as phones. Rejections name the reason in `rejected[]`.
