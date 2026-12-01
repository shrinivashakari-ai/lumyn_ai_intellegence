# Lumyn Backend - Maintenance & Occupancy Report

## Overview
The Maintenance Report module provides a comprehensive diagnostic tool for building operators to verify device health and occupancy sensor coverage. It generates a detailed CSV report containing device identification, communication status, faults, and occupancy statistics.

## Architecture
- **API Endpoint**: `POST /settings/maintenance`
- **Logic**: `app.crud.maintenance_report.generate_maintenance_report`
- **Data Source**: Verified records from PostgreSQL database models (`SensorAndModule`, `Driver`, `Area`, `Floor`, `AreaOccupancyStat`).
- **AI Integration**: Local MiniCPM5 via Ollama provides natural language summaries and diagnostic recommendations.

## Lumyn AI Operational Reports

`POST /intelligence/chat` returns a deterministic answer and a validated,
floor-grouped `report` for these eight modules:

| Module | Data used |
|---|---|
| Occupancy | Latest non-filler area occupancy records and sensor coverage |
| Energy | Energy Dashboard consumption/savings calculations, stable area IDs, current power readings |
| Alarms | Existing active source alerts and unresolved driver faults |
| Alerts & Notifications | Existing alert records; notification lifecycle fields are unavailable |
| Shades | Mapped shade device health; position history is unavailable |
| Schedules | Stored schedules joined through quick controls to mapped areas |
| Device Health | Device availability and communication freshness |
| System Health | Current API/database responsiveness and stored processor health |

### Serial-number lookup

Intelligence serial questions read device details live from configured
controllers using authenticated, read-only LEAP requests. Controller selection
and area-to-floor mapping follow the user's authorized floor scope. Matching
ignores an optional `0x`
prefix and leading zeroes for hexadecimal serials but preserves the serial
reported by the controller. Distinct devices with equivalent serials are
returned as candidates. Incomplete controller scans are reported as
incomplete, not as a definitive no-match. If live reads fail and no live match
was verified, Intelligence may identify a device from last-recorded,
floor-authorized maintenance data, clearly labeled as not live-verified and
including the stored status/observation time. Devices in areas without a
unique, authoritative floor assignment are not identified in the answer.

The same live lookup is available from the authenticated maintenance API:
`GET /settings/maintenance/serial-lookup?serial_number=0968591D&floor_id=20`.

### Maintenance Intelligence capability map

The following maintenance questions are handled deterministically through
`POST /intelligence/chat`, with the same authorized floor scope as other
Intelligence answers. CSV category classification intentionally follows
`maintenance_report.classify_device_type()`; it is a model-string heuristic,
not an authoritative device taxonomy.

| Category | Source and supported fields | Gaps and interpretation |
|---|---|---|
| Devices | `sensors_and_modules`, model codes containing `qs` or `qw`; name, model, reported type, availability, fault flag, floor/area and observation time | Does not establish lighting-load state. |
| Keypad | `sensors_and_modules`, model codes containing `pn`, `pj` or `pm`; same device fields | Classifier uses substring matching and may include false positives. |
| Sensors | `sensors_and_modules`, model codes containing `lrf`; same device fields and 24-hour maintenance staleness | This is the CSV model classification, not Intelligence's narrower occupancy/daylight sensor taxonomy. |
| Drivers | Model-classified DALI/ballast records plus `drivers`; name, model when present, alert/error code, description, status and observation time | Standalone `drivers` have no serial or model field; records without an area/floor are excluded. |
| AWN RF | `sensors_and_modules`, model contains AWN and RF; same device fields | Model heuristic only. |
| AWN OCC | `sensors_and_modules`, model contains AWN and OCC; same device fields | Model heuristic only. |
| Others | `sensors_and_modules` records not matching the other maintenance model heuristics | Includes missing/unknown models; it is not a verified product family. |
| Occupancy Mode | `area_occupancy_stats` latest non-filler area record, plus `sensors_and_modules.device_kind == "sensor"` coverage in the CSV | No row is “no observation”; stale/unknown readings are not unoccupied. CSV staleness is 24 hours; Intelligence occupancy freshness uses `INTELLIGENCE_STALE_AFTER_SECONDS` (default 1800 seconds). Coverage does not establish sensor subtype. |

Maintenance queries use bounded, parameterized read-only queries and omit
unmapped devices. The CSV report endpoint is separate and retains its own
permission and data behavior; its broad queries are not reused for Intelligence.

### Chat API contract

The endpoint requires the same authenticated session as other application APIs.
`floor_id` is optional; Operators are always restricted to their authorized
floors, including when a floor is inferred from the question. Operational
values come from local database reads. MiniCPM5, when available, runs through
loopback-only Ollama and may explain those results; it does not calculate
metrics or receive data through a remote model service.

Request:

```json
{
  "question": "For the 3rd floor workstation areas, which consume more energy?"
}
```

The response contains `answer`, `intent`, `scope`, `captured_at`, `evidence`,
`report`, and optional local-model metadata. Each structured report includes:

```json
{
  "module": "energy",
  "title": "Energy report",
  "captured_at": "<server-captured timestamp>",
  "filters": {
    "floor_id": null,
    "area_category": "workstation",
    "reporting_period": {
      "label": "today (Energy Dashboard default)",
      "time_range": "this_day",
      "unit": "<dashboard-selected unit>"
    }
  },
  "summary": {
    "period_consumption": null,
    "energy_unit": "<dashboard-selected unit>",
    "energy_savings": null,
    "energy_savings_unit": "<dashboard-selected unit>",
    "energy_savings_available": false,
    "savings_percentage": null,
    "current_power_w": null,
    "highest_consuming_area": null
  },
  "groups": [{
    "floor_id": null,
    "floor_name": "<authorized floor name>",
    "summary": { "records": null },
    "records": [{
      "area_id": null,
      "area_name": "<mapped area name>",
      "area_categories": ["<mapped category>"],
      "current_power_w": null,
      "energy_consumption": null,
      "energy_unit": "<dashboard-selected unit>",
      "energy_savings": null,
      "energy_savings_unit": "<dashboard-selected unit>",
      "freshness": "unknown",
      "observed_at": null
    }]
  }],
  "data_quality": { "status": "unavailable" },
  "sources": [{ "source": "dashboard.energy_consumption" }],
  "availability": "unavailable"
}
```

Angle-bracket strings and nulls above are placeholders, not actual readings or
claims about live availability. Actual amounts, mappings, and timestamps are
read from the database and are never filled with example values. Reports
also include interval labels/values, data freshness, and unavailable fields
where supplied by the source. Floor totals sum known area values. Current power
is a separate W metric and is aggregated only from fresh readings.

### Energy Dashboard parity

Energy reports use `get_energy_consumption_optimized` and
`get_energy_savings_optimized`, the same calculations used by
`/dashboard/energy_consumption` and `/dashboard/energy_savings`. Intelligence
requests per-area series by stable `Area.id`; the normal dashboard response
shape is unchanged. The area-to-floor relationship uses `Area.floor_id`, and
categories such as workstations/cabins are selected through `AreaGroupMapping`
and `AreaGroup` IDs, not name-only floor matching. The default period is
`this_day`, matching the Energy Dashboard's initial period. Supported question
periods include today, yesterday, this week, this month, this year, and explicit
`YYYY-MM-DD to YYYY-MM-DD` dates; date buckets follow the backend/dashboard
server-local calendar and existing aggregation rules.

For example:

- `Show energy consumption of all workstations on the 3rd floor.`
- `Which cabin consumes the most energy this month?`
- `Show hourly consumption of WS_1 today.`
- `Compare today's consumption with yesterday's.`
- `Show current power by area.`

The Dashboard's energy series is the authority for accumulated consumption;
Intelligence does not distribute building totals across areas. Missing series
are unknown, stale current-power samples are identified, and area categories
with no mapping are reported unavailable. Savings amounts come from the
Dashboard savings calculation; savings percentages and carbon footprint are
unavailable because those values are not supplied by the existing source.
Per-meter identifiers and unmapped-meter counts are also not exposed. The
hourly request groups the dashboard's 15-minute series into hour buckets;
bucket values remain in the Dashboard-returned energy unit.

### Other module limitations

The current data model does not provide notification acknowledgement
lifecycles, alarm severity, shade-position history, or schedule execution/next
run history. These values remain unavailable rather than being inferred.
System health covers current API/database responsiveness and stored processor
health only; it does not imply every background service is healthy.

### RBAC and local deployment

- Admin and Superadmin reports use the requested floor or all visible floors.
- Operators can only receive records for permitted floors; requests for
  unauthorized floors are rejected.
- Configure the application database using the installation's normal local
  environment setup. Do not copy deployment credentials into source control.
- The read-only Intelligence database role needs `SELECT` access to
  `schedules`, `schedule_groups`, `quick_control_areas`, and
  `quick_control_area_actions` for module schedules, plus `area_groups` and
  `area_group_mappings` for dashboard-aligned Energy category filters. For an
  existing installation, apply the narrow grants with a local PostgreSQL administrator:

```powershell
psql -U postgres -d postgres -f backend\scripts\grant_intelligence_readonly_runtime_tables.sql
```

  The full LMS installer ensures current ORM tables exist before provisioning
  the role with `backend\scripts\create_intelligence_readonly_role.sql`.
  Manual deployments must create the required tables first; the role script
  intentionally fails rather than silently granting an incomplete table set.
- Install and run Ollama locally, install the configured MiniCPM5 model, and
  keep `INTELLIGENCE_OLLAMA_HOST` on loopback (`127.0.0.1` or `::1`). The
  provider rejects non-loopback hosts.
- For a local deployment, install backend requirements, configure the
  application environment using the installation's secure environment setup,
  build the frontend, then launch the local backend:

```powershell
Set-Location backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Set-Location ..\frontend
npm ci
npm run build
Set-Location ..\backend
python start_server.py --no-browser --host 127.0.0.1 --port 8000
```

The packaged Lumyn LMS deployment uses the same local API and Ollama
configuration. Restrict any non-loopback deployment to an explicitly approved
network and deployment policy.

For the packaged/PM2 deployment, use `deployment_scripts\Start_LMS.cmd` and
`deployment_scripts\Stop_LMS.cmd` as a pair. The separate `scripts\start.ps1`
and `scripts\stop.ps1` manage only their own `start_server.py` process and PID
file; they do not control services launched by PM2.

## Chat persistence

Chat exchanges are held in browser memory only for the current page session.
The backend does not save new exchanges, and conversation list/read/delete
API endpoints are disabled. `POST /intelligence/chat` does not accept or return
conversation IDs. Existing legacy records, if any, remain in
`backend\local_data\intelligence_rag.sqlite3`; they are not exposed or deleted
automatically. Local documents continue to use that user-scoped SQLite file.

Assistant messages use the shared
`frontend\src\shared\UnifiedMessageRenderer.jsx`. The chat page normalizes
API responses into the message shape before rendering. The renderer safely
supports headings, paragraphs, lists, emphasis,
inline/code blocks, links, citations, and Markdown tables; tables scroll within
the message instead of widening the chat. Structured operational reports
use floor/area report tables. Raw HTML is rendered as text, and unsafe link
schemes are not made clickable. Basic, Advanced, and Customized UI routes all
use this shared chat page.

The shared workspace uses a fluid application height, a 200px desktop
navigation rail (collapsible to an icon rail), and a local-document panel.
At compact viewport widths, the navigation rail collapses automatically and
the document panel moves above the chat. Message content, wide tables, and
long report groups scroll in their own regions; the composer stays at the
bottom of the chat panel. The composer grows with multiline input up to a
bounded height. Layout breakpoints use viewport width so browser zoom and
resizing follow the same responsive behavior.

Legacy conversation tables and helper functions remain in the local SQLite
database for compatibility, but are no longer reachable through the API. The
reported exact one-hour trigger is not established by the repository evidence; deployments
using a different `INTELLIGENCE_RAG_DB_PATH` or backend installation directory
can point at a different local database.

## Occupancy Mode
Occupancy Mode reporting includes:
- **Overview**: Counts of occupied, unoccupied, and unknown areas.
- **Sensor Coverage**: Verification of sensor assignments per area.
- **Diagnostics**: Identification of stale telemetry, missing sensors, and invalid readings.

## Security & Permissions
- **RBAC**: Access is restricted based on user roles (Superadmin, Admin, Operator).
- **Floor-Level Security**: Operators only receive report data for floors they are authorized to monitor.
- **Local AI**: All processing remains local; no data is transmitted to external cloud providers.

## Configuration
- **Stale telemetry threshold**: `INTELLIGENCE_STALE_AFTER_SECONDS` (default 1800 seconds).
- **AI model**: `INTELLIGENCE_OLLAMA_MODEL` (local model; default configured by the provider).
- **Local provider**: `INTELLIGENCE_OLLAMA_HOST` (loopback only).

## Testing
To run focused Intelligence report tests:
```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest tests\test_intelligence.py -q
```

To run live serial lookup and maintenance-report regressions:
```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest tests\test_intelligence_serial_lookup.py -q
```

To run the chat renderer tests:
```powershell
Set-Location frontend
npm test -- --runInBand src/shared/IntelligencePage.test.jsx
```

To run maintenance report tests:
```bash
$env:PYTHONPATH="backend"; backend/.venv/Scripts/python -m pytest backend/tests/test_maintenance_report.py
```

## Troubleshooting
- **Empty Report**: Verify that the user has authorized floors and that devices are correctly assigned to those floors.
- **AI Summary Unavailable**: Ensure the local Ollama service is running and the MiniCPM5 model is installed.
- **Stale Data**: Check the background sync workers and processor connectivity.

## Alert Action Center

The existing active alert sources remain authoritative; acknowledgement and
complaints are stored separately and do not write to processor/device alarm
state. The customized Lumyn dashboard polls the authenticated action center
every 30 seconds. Alert references identify a source record and its reported
episode, so a later report cycle is a new alert. Existing feed de-duplication
is retained.

| Endpoint | Behavior |
|---|---|
| `GET /alert/action-center` | Active alerts visible to the authenticated user, including acknowledgement and user-specific hidden state. |
| `POST /alert/{alert_ref}/acknowledge` | Records the first acknowledgement and its user/time; does not resolve or modify the source alert. |
| `POST /alert/{alert_ref}/hide` | Hides the popup for the current user only. |
| `GET /alert/{alert_ref}/troubleshooting` | Returns generic safe checks and verified source communication fields; device-control actions are unavailable. |
| `POST /alert/{alert_ref}/escalate` | Admin/Superadmin-only escalation audit record; this does not dispatch an external notification. |
| `POST /alert/{alert_ref}/complaints` | Creates a scoped complaint with a generated reference and an alert snapshot. |
| `GET /alert/complaints/{reference}` | Reads a complaint created by the caller, or any complaint for Admin/Superadmin. |
| `PATCH /alert/complaints/{reference}` | Admin/Superadmin updates complaint status and assigned technician. |

New tables are installed by `python migrations/apply_alert_workflow.py upgrade`
or created on application startup. `alert_acknowledgements` is granted
read-only access to the local `lumyn_intelligence_ro` role; the deployment
allowlist is also maintained in `scripts\create_intelligence_readonly_role.sql`
and `scripts\grant_intelligence_readonly_runtime_tables.sql`.

The source alert schema does not contain a verified severity classification.
The popup therefore displays “severity not classified” rather than assigning
an inferred severity. Complaint priority is selected by the user. Alerts are
updated by polling, not by a new WebSocket/SSE stream; the current alert feed
does not provide a durable source-event ingestion hook.

## Quarterly Preventive Maintenance

Admin and Superadmin users can create site schedules from Settings >
Maintenance. The contact email is entered as configured provider data; no
Lutron address is hard-coded. A quarterly schedule creates the next occurrence
three calendar months after the current occurrence is marked complete.

The APScheduler job scans every 15 minutes. At or after 08:00 in each schedule's
IANA site timezone, it creates one reminder per user for each of the seven
calendar dates before service (D-7 through D-1). Unique database constraints
and row locking prevent duplicate reminder records across workers. Persistent
records and scanning on each run recover missed generation after restart.
Reminder dismissal is per user; overdue state is tracked on the schedule.
Provider confirmation is a separate field from email delivery status.

| Endpoint | Behavior |
|---|---|
| `POST /maintenance/schedules` | Admin/Superadmin creates a quarterly or one-time schedule. |
| `GET /maintenance/schedules` | Lists schedules, including cancelled/completed occurrences. |
| `PATCH /maintenance/schedules/{schedule_id}` | Reschedules or edits a planned/overdue occurrence. |
| `POST /maintenance/schedules/{schedule_id}/cancel` | Cancels an occurrence. |
| `POST /maintenance/schedules/{schedule_id}/complete` | Completes an occurrence and, for quarterly recurrence, creates the next occurrence. |
| `POST /maintenance/schedules/{schedule_id}/confirmation` | Sets provider scheduling confirmation independently. |
| `GET /maintenance/reminders` | Returns the caller's reminder history. |
| `POST /maintenance/reminders/{reminder_id}/hide` | Dismisses only the caller's reminder. |
| `GET /maintenance/schedules/{schedule_id}/email-draft` | Generates a prefilled draft using the configured provider contact. |
| `POST /maintenance/schedules/{schedule_id}/send-email` | Records the attempt and returns HTTP 503 because outbound email is disabled in local-only mode; duplicate attempts are prevented. |
| `GET /maintenance/notification-history` | Returns the caller's recorded delivery attempts and separate confirmation status. |

Install the PPM tables with
`python migrations/apply_maintenance_ppm.py upgrade`; application startup also
creates missing tables. The current local-only email guard in
`app.utils.local_only.reject_email_delivery` is intentionally preserved.
Consequently, a reviewed email draft is available, but delivery and automatic
retry of transient SMTP failures are not implemented or claimed. Site records
are keyed by site name because the current application has no site entity or
site-to-user RBAC mapping; management is restricted to Admin/Superadmin.

## Structured Chat Rendering

`POST /intelligence/chat` continues to use deterministic, locally calculated
reports as its source of truth. The shared chat renderer displays summary
cards, floor-wise tables, captured timestamps, freshness/data-quality notes,
and source references. It now also derives bar charts from returned numeric
records, interval line charts only when verified bucket values/labels exist,
and pie charts from returned categorical status records. Missing or stale
values are not synthesized. Chart availability depends on the fields returned
by the selected module; no chart is generated from model prose.

Alarm reports now expose acknowledgement state from the read-only
`alert_acknowledgements` table. MiniCPM5 remains the configured local Ollama
provider described above; it explains verified evidence and does not receive
database write access.

## Install and Verify These Workflows

After configuring the existing local PostgreSQL connection in the secure
environment setup, apply the new schemas (or allow normal application startup
to create missing tables):

```powershell
Set-Location backend
.\.venv\Scripts\python.exe migrations\apply_alert_workflow.py upgrade
.\.venv\Scripts\python.exe migrations\apply_maintenance_ppm.py upgrade
```

If the Intelligence read-only role is provisioned separately, run
`scripts\grant_intelligence_readonly_runtime_tables.sql` after the alert
migration. No new cloud service, external telemetry service, or AI provider
configuration is introduced.

Targeted checks:

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest tests\test_intelligence.py tests\test_maintenance_report.py -q
Set-Location ..\frontend
npm test -- --runInBand src/shared/IntelligencePage.test.jsx
npm run build
```
