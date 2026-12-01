# Lumyn full-project integration review

## Baseline decision

Use `lumyn-ai-implementation-plan.zip` (Version A) as the **design reference**: it has the broader modular feature surface. Use Version B only as a selective source of security patterns. Neither plan ZIP is a drop-in replacement for this Lumyn repository: both are Next.js/TypeScript applications, while this full project is a FastAPI + React/Vite application with existing PostgreSQL models, authentication, dashboards, and device-control workflows. Copying their routes or schema directly would create a parallel application and risk breaking current integrations.

## Implemented in this full project

- Hardened `backend/app/dependencies/permissions.py` so an explicitly supplied but invalid area/floor scope fails closed instead of being silently interpreted as an unscoped permission check.
- Validates requested area IDs and floor IDs against database records before evaluating operator grants.
- Combines floor scope supplied directly with floors resolved from requested areas, preventing partial scope inputs from accidentally omitting floors from authorization.
- Preserved the existing role hierarchy and permission levels.

The existing project also contains the graph-variant consistency and UI-variant token-precedence fixes documented in `FIX_SUMMARY_GRAPH_VARIANT_AUTH.md`; these were retained.

## Validation performed

- ZIP integrity check passed for all three uploaded archives before edits.
- Python `compileall` passed for backend application and test sources after edits.
- `pytest -q` could not collect the suite in this environment because `psycopg2` is not installed. Errors also affect existing tests that import the PostgreSQL-backed application at module import time.
- Frontend build/lint and database-backed authorization regression tests were not run; frontend dependencies and a configured PostgreSQL test database were not verified here.

## Important limitations / next validation gate

This is a targeted security hardening, not a claim that the full AI monitoring workspace, MiniCPM5 inference provider, CDMS/tool catalog, or AI dashboard/chat have been fully integrated. The plan ZIPs are architecturally different and need a deliberate port into this FastAPI/Vite codebase using its actual data models and APIs. Before production deployment, install locked dependencies, run the backend tests against a disposable PostgreSQL database, add integration tests for invalid/mixed area-floor scopes and role levels, and run the frontend test/build pipeline.
