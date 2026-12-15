# Olympus (preview)

A second front end for the same Talos backend, in `olympus/`. It is additive: no existing Talos file is changed, so Talos keeps working while this is evaluated.

- **Same session:** it reads the `talos_key` already stored by Talos (same origin) and uses the same passcode login (`auth-login`). Locking it ("Seal the gates") clears that shared session.
- **Same endpoints, no new backend:** `dashboard-data`, `dashboard-action`, `pending-confirmations`, `v2-resolve-confirmation`, `needs-overview`, `rvltn-text-compose`, `rvltn-text-decide`, `rvltn-appt-decide`, `rvltn-delivery-ack`, `pipeline-batch-decide`, `weekly-decide`, `clients-data`, `pipeline-overview`, `weekly-review`, `numbers-by-business`, `bot-message(s)`, `jarvis-agent-step`.
- **Rules kept:** a send shows Sent only when the server says so (compose, then decide, then read `send_state`); unknown-outcome retries need two taps; outreach batches must be expanded before Approve enables; nothing sends without a tap.
- **Not in the preview yet:** social batch item editing, session-completion and reschedule confirmations, profile-change review, clinic and commission screens, trading, Nido. These link back to Talos.
- **Removing it:** delete the `olympus/` folder and this file.
