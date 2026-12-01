# Utilization and alert reporting

## Utilization data and calculations

Chat utilization reports use the already-authorized floor records and their
cached `floors.area_tree`. Area readings are joined by canonical `areas.id`;
tree nodes that conflict with normalized area IDs, codes, or floor assignments
are excluded and reported as data-quality issues. A parent node is resolved to
its measurable descendants so a parent and its children are not counted twice.
No LEAP area lookups are made.

The verified fact grains are one area and hour in
`space_utilization_hourly_fact` (`bucket`, `area_id`) and one area and calendar
date in `space_utilization_daily_fact` (`date`, `area_id`). The duration metric
is the same weighted calculation used by the utilization duration rollup:

```text
duration utilization % = 100 * SUM(occupied_seconds) / SUM(available_seconds)
```

The response separately reports the dashboard's sample-count basis:

```text
valid-sample utilization % =
  100 * count(Occupied samples) / count(Occupied or Unoccupied samples)
```

Filler rows and unknown occupancy states do not enter the valid denominator.
For both bases, non-utilization is the complement over that same denominator.
Missing or stale data is reported as unknown, with area/sample coverage where
available; it is never assumed to be unoccupied. Reports include both metrics
with their calculation labels rather than averaging area percentages.

Live occupancy percentages use the count of verified occupied areas divided by
verified occupied plus unoccupied areas; unknown, offline, and no-reading areas
are excluded from that denominator. Requests for occupancy by floor return
separate floor roll-ups.

Yesterday uses the completed local date. Today uses available observations
through the latest timestamp and is labeled observed-to-date by default.
Tomorrow is forecast by default. An explicit forecast, estimate, or prediction
request can target today, yesterday, or tomorrow; the target's baseline uses
valid same-weekday daily percentages strictly before that date. By default,
the forecast averages those daily percentages rather than summing them and
requires the configured minimum number of valid comparable days. Forecast
reports retain their source, comparison dates, sample/coverage counts, method,
and denominator basis as auditable evidence; ordinary historical requests
remain measured reports.

## Runtime configuration

These settings are read by key through the authenticated application database
session. The Intelligence read-only database role is not granted access to the
entire `installation_settings` table, which also contains secrets.

| Setting | Default | Validation / meaning |
|---|---:|---|
| `timezone` | `Asia/Kolkata` | IANA timezone used for local calendar boundaries |
| `intelligence_area_aliases` | `{}` | Floor-ID keyed aliases to canonical area IDs; example: `{"12":{"workstation":[301,302]}}` |
| `intelligence_forecast_lookback_days` | `28` | Inclusive historical look-back window; accepted range 7–366 |
| `intelligence_forecast_min_days` | `3` | Minimum valid comparable days; accepted range 1–52 |
| `intelligence_long_pending_hours` | `24` | Age threshold for unresolved alerts; accepted range 1–720 |
| `INTELLIGENCE_STALE_AFTER_SECONDS` | `1800` | Environment setting for stale observations; accepted range 60–86400 |

Aliases are floor-scoped. Exact area-tree names take precedence over an alias
with the same spelling. A setting change or database migration is not required;
the application defaults are used until installation settings override them.

## Alert lifecycle

Alert reports read processor, device, and driver source rows directly, scoped
to authorized floor mappings. `reported_time` is the event timestamp;
`solved_time` marks resolution. A failing row without `solved_time` is active.
An acknowledgement changes its displayed status to acknowledged, but does not
resolve it. Long-pending includes active and acknowledged alerts older than the
configured threshold and sorts by event time, oldest first. Most-recent
includes resolved events and sorts by `reported_time`, not row-update time.
The source schema does not store a consistent severity value; available driver
error codes are included as type/severity information.

## Model boundary

Area resolution, authorization, database queries, calculations, forecasts,
and alert selection are completed before local Ollama is called. The model
receives compact evidence containing only the authorized floor and resolved
area results. The deterministic answer remains authoritative and is returned
if local explanation is unavailable or exceeds its short timeout. Model
responses cannot select scope, issue SQL, or change numeric values.
