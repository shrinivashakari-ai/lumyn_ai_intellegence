# Building Intelligence — architecture and data flow

## Overview

Lumyn AI answers natural-language questions using **verified evidence only**. The stack is local-only: FastAPI Intelligence routes, PostgreSQL via `lumyn_intelligence_ro`, Ollama/MiniCPM5 for optional explanation text (never for SQL generation).

```mermaid
flowchart LR
  UI[IntelligencePage chat] --> API["POST /intelligence/chat"]
  API --> Scope[resolve_chat_floor_id]
  Scope --> Overview[build_overview]
  Overview --> Classify[answer_from_evidence]
  Classify --> Plan[query_plan + time_range]
  Plan --> Energy[build_dashboard_energy_report]
  Plan --> Occ[build_occupancy_history_report]
  Energy --> CRUD[energy_stats_optimized]
  Occ --> Logs[occupancy_logs analytics]
  Classify --> Explain[explain_evidence optional]
  Explain --> Ollama[Ollama loopback]
  API --> Report[build_structured_report]
  Report --> UI
```

## Modules

| Module | Responsibility |
| --- | --- |
| `time_range.py` | NL → reporting period (`this_day`, `custom`, comparisons) |
| `query_plan.py` | Multi-domain classification (occupancy, energy, devices, …) |
| `analytics.py` | Approved occupancy history queries (no LLM SQL) |
| `service.py` | Live snapshot (`build_overview`), classification, deterministic answers |
| `reports.py` | Structured tables for frontend |
| `database.py` | Read-only session, statement timeout |
| `scope.py` | Floor scope for chat follow-ups |

## Live vs historical

| Question style | Path |
| --- | --- |
| Current occupancy / power / devices | `build_overview` snapshot |
| Energy over a period / today vs yesterday | `build_dashboard_energy_report` → dashboard CRUD |
| Occupancy over a period / yesterday / last 7 days | `build_occupancy_history_report` → `occupancy_logs` |
| Unsupported history (lighting load, ad-hoc SQL) | Explicit unavailable message |

## Security

- Intelligence chat uses `get_intelligence_db` (read-only role).
- Operators: areas restricted via `user_permissions` and overview scope.
- LLM receives question, deterministic answer, and evidence JSON — not raw table dumps.
- Admin write actions (driver resolve, documents) are separate mutation endpoints with rate limits.

## Frontend

`frontend/src/shared/IntelligencePage.jsx` hosts chat and renders `report` payloads (tables/charts where implemented). Dashboard variants embed the same shared workspace.

## Extending

1. Add table to RO grant SQL + whitelist block.
2. Add typed function in `analytics.py` (parameterized SQLAlchemy only).
3. Wire chat route branch after `plan_question`.
4. Add tests in `tests/test_intelligence.py`.
