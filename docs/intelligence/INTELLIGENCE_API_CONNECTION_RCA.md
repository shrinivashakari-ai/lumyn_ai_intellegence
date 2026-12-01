# Intelligence API Connection Error: RCA and Resolution

**Incident date:** 2026-11-06  
**Affected page:** `/intelligence`  
**Status:** Resolved

## Summary

The Intelligence page showed “Could not reach the Lumyn API” even though the
backend was running and the browser could reach it. The Intelligence overview
request failed inside the backend with a PostgreSQL permission error. The
frontend surfaced that failed request as a generic connection/CORS message,
which obscured the database cause.

## User impact

The Intelligence page could not load its authorized building overview. Other
application pages and API requests continued to respond.

## Root cause

The Intelligence API connects to PostgreSQL using the restricted
`lumyn_intelligence_ro` role. The startup helper
`backend/app/database/migrate_alert_workflow.py` originally granted this role
`SELECT` access only to `alert_acknowledgements`.

The active-alert overview also reads:

- `alert_type_display_settings` to apply alert visibility settings.
- `alert_user_actions` to apply per-user alert actions such as hiding alerts.

Those two tables were not included in the startup grants. PostgreSQL therefore
rejected the overview query with `permission denied for table
alert_type_display_settings`. After that missing grant was addressed, the next
request exposed the same missing permission on `alert_user_actions`.

The browser reported a CORS/network failure because the failed API response
did not include the expected CORS headers. This was a misleading symptom, not
the underlying cause: the backend was reachable, and the CORS preflight for
the page origin succeeded.

## Resolution

Updated `ensure_alert_workflow_read_access()` to grant the Intelligence role
read-only `SELECT` access to all three alert workflow/settings tables:

- `alert_acknowledgements`
- `alert_user_actions`
- `alert_type_display_settings`

The migration remains conditional on the `lumyn_intelligence_ro` role being
present and runs during backend startup. Restarting the backend applied the
grants. No frontend URL, CORS allowlist, authentication behavior, or database
role permissions beyond these read grants needed to change.

## Verification

- Confirmed the backend was listening and `/docs` returned HTTP 200.
- Confirmed the browser-origin CORS preflight returned HTTP 200 with the
  expected allowed origin and credentials header.
- Inspected the backend traceback and identified PostgreSQL
  `InsufficientPrivilege` errors on the alert settings/workflow tables.
- Restarted the backend after updating the startup migration.
- Verified `lumyn_intelligence_ro` had `SELECT` privileges on all three tables.
- Reloaded the signed-in Intelligence page; `/intelligence/overview` returned
  HTTP 200 and the page rendered its authorized dashboard data without the
  connection banner.
- Added a regression test for the startup grants. Targeted backend tests
  passed: **117 passed**.

## Prevention

When Intelligence adds a query against a table that is not already readable by
`lumyn_intelligence_ro`, add the least-privilege grant to the startup access
migration and cover it in the migration test. When a browser reports a CORS or
network failure, check the corresponding backend request status and traceback
before changing CORS configuration.

## Related code

- `backend/app/database/migrate_alert_workflow.py`
- `backend/tests/test_migrate_alert_workflow.py`
- `backend/app/main.py` (runs the access migration during startup)
