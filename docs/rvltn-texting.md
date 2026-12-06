# RVLTN texting: one send path (Talos)

How an approved RVLTN client text actually leaves Talos. Placeholders only; no client data in this file.

## Principle

One door out. A single-recipient text is sent by Talos through the Android SMS gateway **only** after Cody approves it in Needs You. Hermes writes drafts and never sends single-recipient texts. Group texts still go out through Hermes in the existing Google Messages thread, after Cody approves.

## State machine (single recipient)

```
pending ──approve/edit──▶ queued ──claim──▶ sending ──▶ sent        (gateway accepted)
   │                         │  ▲              │
   │                         │  └─ rate-limited┘ (requeued, up to 5 tries)
   │                         └─ quiet hours: stays queued until 8:00 AM Miami, or "Send now"
   ├─hold / redraft──▶ held / redraft          └──────▶ failed      (see Retry rules)
   └─ stale (past expires_at): approval needs "Send anyway"
```

`status` records Cody's decision (and Hermes's acks overwrite it). `send_state` is the send itself and is what the UI and the scheduler use.

## Rules

| Rule | Behavior |
|---|---|
| Atomic claim | `talos_rvltn_text_send_claim` locks the row and flips `queued → sending` in one transaction. A second claim returns `not_queued`. Double-tapping or the scheduler racing the approval cannot send twice. |
| Hash check | The approved text must still match its SHA-256 (`final_hash`) at claim time, else `failed: approved text no longer matches its hash`. |
| Phone | Read from `clients.phone` inside the database at claim time. Never in a payload from Hermes, a push, or a Hermes feed. Missing phone fails without calling the gateway. |
| Quiet hours | 8:00 AM to 9:00 PM Miami time. Outside it the draft stays `queued` with `send_after` = next 8:00 AM. **Send now** on the card sets an override for that draft. The scheduler (every minute) releases due drafts. |
| Stale | A draft past `expires_at` (default 24 h) cannot be approved with a plain Approve. The card shows **Send anyway**. |
| No blind retry | The gateway call has retry off. If the gateway errors or times out after we may have handed it the text, the result is `failed: unknown_outcome` and the card says to check Messages first. Retrying an `unknown_outcome` failure requires an explicit confirm (two taps on the card: `Retry anyway`, then `Yes, send again`). Failures that happened before the gateway (`not_sent: ...`) retry with a plain Retry. |
| Rate limits | Existing gateway limits are unchanged (10 per minute, 3 per 10 seconds, 30 seconds per recipient). A rate-limited draft is requeued automatically for one minute later (max 5 attempts), not failed. |
| Stuck sends | A draft in `sending` for more than 10 minutes with no result is marked `failed: unknown_outcome`. |
| Wording | `sent` means **the gateway accepted the text** ("Handed to gateway"). Delivery is not claimed because the gateway's delivery state has not been verified yet. |

## Functions and endpoints

- `rvltn-text-decide` (existing webhook, UI key): actions `approve`, `edit`, `hold`, `send_now`, `retry`; optional `confirm: true` for stale approvals and unknown-outcome retries.
- `talos_rvltn_text_send_claim`, `talos_rvltn_text_send_finish`, `talos_rvltn_text_due`, `talos_rvltn_text_send_status`, `talos_rvltn_outbox`: service role only.
- The "Jarvis Dispatch Outbound SMS" workflow is wrapped, not replaced: it gained an optional `draftId` input. With a `draftId` it reports its result to `talos_rvltn_text_send_finish` (sent, not_sent, rate-limited, unknown outcome) and writes the `sms_send_log` row with `source = talos_draft`, `draft_id` and the body hash. Without a `draftId` (Home buttons, chat) it behaves exactly as before.
- `sms_send_log` gained `source`, `draft_id`, `body_hash`, `status`, `error`.

## Hermes feed

Single-recipient outcomes appear as `rvltn_text_result` (information only). Group drafts and holds appear as `approve_rvltn_text`. See `docs/grok-rvltn-text-approvals.md` section 3.

## Day-after check-ins (T2)

Every day at 9:30 AM Miami time a job (`talos_dayafter_generate`) looks at recovery sessions marked Completed yesterday or the day before whose notes carry a `[CHECKIN_DRAFT]` line (written by whatever logs the session notes; that writer is outside n8n). For each one with a phone number on file it creates a normal single-recipient draft (`purpose = day_after_checkin`, id `dayafter-<session id>`, so it can never be created twice). It then shows up in Needs You as a "Check-in text" card and sends through the same path as every other approved text.

- **First-session review line.** If the session is the client's first Completed session of any type, the draft ends with a Google review request and the review link. Cody can edit the wording on the card before approving.
- **Home card retired.** The generator marks the old Home day-after card for that session done (`resolved_via = needs_you`), so it is never offered twice. Dashboard Data is unchanged.
- **Push.** One push after the run when new drafts were created: "N check-in texts waiting for your approval".
- **Expiry.** Drafts expire after 36 hours. Approving a stale one needs "Send anyway".
- **Bot drafts take over.** The RVLTN bot can draft day-after check-ins itself with `rvltn_text_draft_ready` and `purpose: "day_after_checkin"`. Talos adds the first-session review line on ingest (client has at most one Completed session) and the notes-based generator skips any client that already has a day-after draft from the last 3 days, so a client is never offered two. Once the bot reliably does this, the notes-based generator can be switched off.
- **Limits.** The draft body is exactly the existing `[CHECKIN_DRAFT]` line. If a session has no such line, no draft is made. Talos does not write the body itself yet.

## Not in this change

- Moving the other Home text cards (recovery reach-out, session confirmation, custom, holiday) onto this queue (T3).
- Delivery receipts. Needs a gateway test text to learn what the gateway reports.
- A push when a draft fails before reaching the gateway (no phone on file, hash mismatch). The card shows it in Needs You. Push for those arrives with the `bot_alert` work.
