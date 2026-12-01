# Building Intelligence — implementation report (2026-11-03)

## Phases completed in this increment

| Phase | Status | Notes |
| --- | --- | --- |
| 1 API / DB discovery | Done | Live OpenAPI (232 paths); models + RO script reviewed |
| 2 Data dictionary & API map | Done | `DATA_DICTIONARY.md`, `API_CAPABILITY_MAP.md` |
| 3 Query classification & time | Done | `query_plan.py`, `time_range.py` |
| 4 Read-only analytics service | Partial | RO session unchanged; `occupancy_logs` added to grant script |
| 5 Occupancy / energy analytics | Partial | Energy via existing dashboard report; occupancy history via `analytics.py` |
| 6 Device / sensor / lighting / alarms | Partial | Live snapshot only (existing `build_overview`) |
| 7 AI tool / chat integration | Partial | Chat branches for historical occupancy + energy |
| 8 Frontend tables / charts | Partial | Structured reports include dashboard + occupancy history records |
| 9 Tests | Done | `pytest tests/test_intelligence.py` — **70 passed** (executed 2026-11-03) |
| 10 README / docs | Done | README + architecture docs updated |

## Changed / added files (principal)

- `backend/app/intelligence/time_range.py` — NL reporting periods
- `backend/app/intelligence/query_plan.py` — multi-domain plan
- `backend/app/intelligence/analytics.py` — occupancy history tool layer
- `backend/app/intelligence/service.py` — historical gate fix; period parser delegation
- `backend/app/api/routes/intelligence.py` — occupancy history in chat
- `backend/app/intelligence/reports.py` — history report in structured output
- `backend/scripts/create_intelligence_readonly_role.sql` — `occupancy_logs` grant
- `backend/tests/test_intelligence.py` — updated historical tests
- `docs/intelligence/*` — capability map, dictionary, architecture, this report
- `README.md` — capability table and doc links

## Operator action required

Re-run `backend/scripts/create_intelligence_readonly_role.sql` on PostgreSQL so `lumyn_intelligence_ro` can SELECT `occupancy_logs`. Until then, historical occupancy chat answers will show empty/unavailable.

## Remaining gaps

- Point-in-time NL (`at 10:30 AM`) uses period-end snapshot, not sub-day precision unless logs exist at that instant.
- Combined occupancy + energy in one answer (single narrative) not merged.
- `space_utilization_*` facts, zones, scenes, lighting-load history not granted to RO role.
- No dedicated MCP tools for each analytics function (chat API is the integration surface).
- Site timezone not configured; server local time matches dashboard CRUD behavior.
- Room capacity / meeting-room taxonomy still unverified without area group configuration.

## Security verification

- Intelligence chat DB dependency: `get_intelligence_db` → read-only transaction, `lumyn_intelligence_ro` enforced in `database.py`.
- No LLM-generated SQL; analytics uses approved functions only.
- Grant script whitelist blocks non-approved table privileges.
