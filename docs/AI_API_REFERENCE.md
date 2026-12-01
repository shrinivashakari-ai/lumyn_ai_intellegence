# Lumyn Intelligence API reference

The routes are mounted at `/intelligence`. They use the existing Lumyn authentication/session policy; no separate token or login system is added. Requests from the browser use the existing HttpOnly session cookie and same-origin/CORS configuration.

## `GET /intelligence/overview`

Returns an authorized, read-only snapshot from Lumyn PostgreSQL. Intelligence data queries use the dedicated `lumyn_intelligence_ro` connection, require a loopback PostgreSQL URL, set the transaction read-only, and apply a statement timeout.

Query:

- `floor_id` (optional positive integer): limits calculations to one floor. The response includes only floors the caller is allowed to see.

Example:

```http
GET /intelligence/overview?floor_id=7
Cookie: lutron_session=<HttpOnly session cookie>
```

Important response fields:

```json
{
  "captured_at": "2026-10-30T06:00:00+00:00",
  "scope": {
    "floors": [{"id": 7, "name": "North"}],
    "available_floors": [{"id": 7, "name": "North"}],
    "area_count": 24
  },
  "stale_after_seconds": 1800,
  "occupancy": {
    "source": "area_occupancy_stats",
    "summary": {
      "occupied": 4,
      "unoccupied": 8,
      "stale": 2,
      "unknown": 1,
      "areas_without_observation": 9,
      "occupancy_percent": 33.3
    },
    "areas": []
  },
  "energy": {
    "source": "area_energy_stats",
    "month_to_date": {
      "source": "area_energy_stats.energy_consumed_in_Wh",
      "period_start": "2026-10-01",
      "period_end": "2026-10-29",
      "measured_energy_wh": 120000,
      "estimated_energy_wh": 2500,
      "total_energy_wh": 122500,
      "total_energy_kwh": 122.5,
      "current_day_included": false
    },
    "summary": {
      "fresh_area_power_readings": 6,
      "stale_area_readings": 1,
      "unknown_area_readings": 0,
      "current_power_w": 412.5,
      "power_aggregation": "sum of fresh per-area instantaneous power samples"
    },
    "areas": []
  },
  "devices": {"summary": {}, "items": [], "processors": []},
  "alarms": {
    "active_source_alert_count": 1,
    "items": [],
    "truncated": false,
    "acknowledgement_lifecycle_available": false
  },
  "shades": {"summary": {}, "items": []}
}
```

The values above are illustrative response shapes, not live readings. Month-to-date use sums interval `energy_consumed_in_Wh` records from the first of the local month through the last completed day. It reports `approximated_filler=true` gap-fill data separately as estimates, excludes today's incomplete readings, and does not assert complete interval coverage. Current power is a separate instantaneous measurement. Alarm totals are source rows rather than deduplicated incidents.

## `GET /intelligence/provider`

Checks the loopback Ollama `/api/tags` endpoint and exact configured model name. The host must be a loopback IP or `localhost`; `localhost` is normalized to `127.0.0.1` before connecting. Requires an authenticated user. Returns one of `ready`, `model_missing`, `unavailable`, or `configuration_error`; it never includes the configured host URL.

Chat history is not exposed or persisted. Conversation list/read/delete endpoints are disabled, and `POST /intelligence/chat` accepts no conversation ID. Existing local history records, if present, remain in the SQLite file but are not returned or extended.

## `POST /intelligence/chat`

Accepts a maximum 1000-character question and optional positive `floor_id`. Extra JSON fields are rejected.

```json
{
  "question": "How many areas are currently occupied?",
  "floor_id": 7
}
```

The response contains a deterministic `answer`, a bounded intent, authorized `scope`, snapshot time, and source evidence. When evidence is available, `model.status` is `ready` or an explicit fallback status; `model.explanation` is optional and non-authoritative.

Supported intents include greetings, authorized area counts, current occupancy, current instantaneous power, current-month energy through completed days, recorded active source alerts, device/processor status, and reported shade availability. Greetings receive a deterministic capability-oriented response without invoking the local model or document retrieval. Area counts come from the scoped `Area` records and include areas without occupancy readings. Visible floor names in a question can select a floor; the existing floor permissions still apply. Earlier historical ranges and unsupported questions receive a clear availability response rather than fabricated values.

Current sensor questions use only records explicitly classified with `device_kind=sensor`. Driver error questions list unresolved records using the existing `solved_time` field. The source schema does not record alert severity, so “critical alarms” are reported as unavailable rather than inferred. Device-list questions can name currently offline records.

The chat's data database is accessed through `INTELLIGENCE_DATABASE_URL`, which must use the local `lumyn_intelligence_ro` PostgreSQL login. A separate existing Lumyn session remains responsible for authenticating the user.

When a question is outside the deterministic database intents, chat may search the signed-in user's local document index. Retrieved document excerpts are returned as quoted evidence and may be explained by local Ollama; they are not database records and are not treated as trusted instructions.

## Local document RAG endpoints

- `POST /intelligence/rag/documents`: authenticated multipart upload of a UTF-8 `.txt` or `.md` file. Each file is capped at 2 MiB; each user is capped at 100 files and 20 MiB total. Files are stored in the local SQLite index under `backend\local_data` by default, not in PostgreSQL.
- `GET /intelligence/rag/documents`: lists the signed-in user's document titles and metadata only.
- `GET /intelligence/rag/search?query=...&limit=3`: performs bounded local lexical retrieval and returns short excerpts. Search results are user-scoped.
- `DELETE /intelligence/rag/documents/{id}`: deletes only a document owned by the signed-in user.

No remote embedding, vector database, or document API is used. The current retrieval uses local lexical scoring, so a separate embedding model is not required.

## Local MCP

The stdio server is `python -m app.intelligence.mcp_server` from `backend`. It exposes only `get_lumyn_overview`, `ask_lumyn`, and `search_local_documents`; each call goes to the existing authenticated loopback API and therefore retains Lumyn authorization and floor filtering. It has no SQL, shell, device-control, or arbitrary filesystem tools.

Configure the MCP client to launch the existing backend virtual environment's Python executable with `-m app.intelligence.mcp_server`, working directory `backend`, and a locally injected `LUMYN_MCP_SESSION_COOKIE`. Do not put a session token in source control or shared configuration. The short-lived Lumyn session must remain valid, and MCP requests stop working when it expires. `LUMYN_MCP_API_URL` may be set to a local `127.x.x.x` API address only; the server uses direct HTTP without proxy settings.

## Errors

- `401`: missing, invalid, expired, or invalidated session.
- `403`: selected floor is outside an Operator's grant.
- `404`: selected floor does not exist for a role allowed to query it.
- `422`: invalid question/ID or scope exceeds the configured result bounds.
- `429`: existing per-IP request limit exceeded.
- `503`: locally unavailable capability, including SMTP email delivery in local-only mode.
- `5xx`: server-side failure; internal database details are not part of the API contract.

Email-based report endpoints and the SMTP test endpoint intentionally return `503` in local-only mode. Use the corresponding authenticated local download endpoints; a loopback SMTP relay is not guaranteed to keep mail on the workstation.
