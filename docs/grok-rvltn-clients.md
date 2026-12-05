# GET /webhook/grok-rvltn-clients (read-only RVLTN client feed for Hermes)

Lets Hermes tell which Google Messages threads belong to RVLTN clients so it can draft replies for Cody's approval. Uses the scoped ingest key only. `clients-data` and the Clients page are unchanged and still use `X-Api-Key`.

## Auth
Header `X-Ingest-Key` (same key as `/grok-ingest`, `/grok-decisions`, `/grok-bot-messages`). Checked inside Supabase (`grok_check_key`).
- Missing or wrong key: `401 {"error":"unauthorized"}`
- Ingest disabled: `503`
- Unknown `status` value: `400`

## Request
- `GET /webhook/grok-rvltn-clients`
- `?status=active|repeat|inactive` (optional)
- `?limit=` (optional, clamped to 1..200, default 200)

## Response (200)
```json
{ "clients": [ { "id": "example-id", "name": "Example Name", "phone": "+15555550100", "status": "active" } ] }
```
Only `id`, `name`, `phone`, `status`. Sorted by name. `phone` is E.164 (`+1...` for 10-digit or 1+10-digit US numbers, `+` numbers of 8-15 digits kept) or `null`. Clients with a blank name are omitted. Source rows are the RVLTN `clients` table only; Replete RX clinic leads are a different table and are never read.

## Status rule
- `inactive`: client row status is not `active`, OR (active client with no active package and no completed session)
- `active`: client row status is `active` AND at least one package has `renewal_status = 'active'`
- `repeat`: client row status is `active`, no active package, and at least one completed session (`session_status = 'Completed'`)

## How it is built
Supabase function `grok_rvltn_clients(p_key, p_status, p_limit)`: SECURITY DEFINER, `search_path public,pg_temp`, execute granted to `service_role` only, read-only (no writes). n8n workflow "Talos - RVLTN Clients Feed (Hermes, read-only)" is a thin webhook -> RPC -> respond. The workflow saves no execution data, so names and numbers are not stored in n8n logs. The ingest key gains no new write access.

## Test (placeholder key only)
```bash
curl -sS -D - -H "X-Ingest-Key: YOUR_INGEST_KEY" \
  "https://affable-chachalaca.pikapod.net/webhook/grok-rvltn-clients"

curl -sS -D - -H "X-Ingest-Key: YOUR_INGEST_KEY" \
  "https://affable-chachalaca.pikapod.net/webhook/grok-rvltn-clients?status=active"

# no key: expect 401
curl -sS -D - "https://affable-chachalaca.pikapod.net/webhook/grok-rvltn-clients"
```
