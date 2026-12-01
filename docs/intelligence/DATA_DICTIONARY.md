# Lumyn Intelligence — verified data dictionary

Sources: SQLAlchemy models under `backend/app/models/`, Intelligence read-only grants in `backend/scripts/create_intelligence_readonly_role.sql`, and dashboard CRUD usage. Only verified columns are listed.

| Domain | Table / view | Important columns | Relationships | Timestamp field |
| --- | --- | --- | --- | --- |
| Floors | `floors` | `id`, `name` | `areas.floor_id`, `floor_proc_mapping`, `user_permissions.floor_id` | N/A |
| Areas | `areas` | `id`, `name`, `code`, `floor_id`, `processor_id` | FK to `floors`, `processor` | N/A |
| Current occupancy | `area_occupancy_stats` | `area_id`, `occupancy_status`, `approximated_filler`, `created_at`, `created_date`, `timespan_15min`, `timespan_6hr` | Latest row per area (excludes filler) | `created_at` |
| Historical occupancy | `occupancy_logs` | `area_id`, `occupation_status`, `event_time`, `event_date`, `timespan`, `count` | `processor_id` → `processor`, `floor_id` → `floors` | `event_time` |
| Instantaneous power | `current_area_status` | `area_id`, `instantaneous_power`, `updated_at`, `id` | Latest live row per authorized area; current power source shared with Heatmap | `updated_at` |
| Energy consumption | `area_energy_stats` | `energy_consumed_in_Wh`, `energy_saved_in_Wh`, `time_elapsed_in_sec`, `approximated_filler` | Same as power; interval rows aggregated by dashboard CRUD | `created_at` |
| Utilization facts | `space_utilization_daily_fact`, `space_utilization_hourly_fact` | `occupied_seconds`, `available_seconds`, `event_count`, `date` / `bucket` | `area_id`, `floor_id` | `date` or `bucket` |
| Devices | `sensors_and_modules` | `device_name`, `device_type`, `availability`, `area_id`, `processor_id` | `areas`, `processor` | device `updated_at` in model |
| Processors | `processor` | `ipv4`, `ping_status`, `name` | Floors via `floor_proc_mapping` | varies |
| Driver faults | `drivers` | `error_code`, `description`, `alert_status`, `area_id`, `resolved` | `processor`, optional `zones` | driver timestamps in model |
| Alarms / ack | `alert_acknowledgements` | acknowledgement lifecycle | tied to alert identity in app layer | model timestamps |
| Schedules | `schedules`, `schedule_groups`, `quick_control_*` | configured automation, not execution history | areas / floors via mappings | schedule dates |
| Area groups | `area_groups`, `area_group_mappings` | group name → area membership | categories for dashboard filters | N/A |
| RBAC | `user_permissions` | `user_id`, `floor_id` | Operator floor scope | N/A |

## Intelligence read-only role

Role: `lumyn_intelligence_ro` (see `INTELLIGENCE_DATABASE_URL`).

**SELECT granted (approved):** `user_permissions`, `floors`, `floor_proc_mapping`, `processor`, `areas`, `area_occupancy_stats`, `area_energy_stats`, `sensors_and_modules`, `drivers`, schedules/quick-control tables, `area_groups`, `area_group_mappings`, `alert_acknowledgements`, `occupancy_logs`, **`space_utilization_daily_fact`**, **`space_utilization_hourly_fact`**. On `current_area_status`, Intelligence receives column-level SELECT only for `area_id`, `instantaneous_power`, `updated_at`, and `id`.

**Not granted:** `zones`, `area_scenes`, and all other columns in `current_area_status`. Startup applies the narrow live-power grant when the read-only role exists; run `backend/scripts/create_intelligence_readonly_role.sql` when provisioning the role.

## Metric definitions (Intelligence)

| Metric | Source | Notes |
| --- | --- | --- |
| Current occupancy status | Latest non-filler `area_occupancy_stats` | Stale if observation older than freshness window in `build_overview` |
| Occupancy history | `occupancy_logs` timespan aggregation | Same semantics as Energy Dashboard `compute_area_occupancy_timespans_from_logs` |
| Latest reported power | Latest saved `current_area_status.instantaneous_power` per area | Watts; same source as Heatmap. Scoped totals include stale last-known values and show their freshness/timestamps; fresh-only and stale-only subtotals are separate. Missing values are excluded, never treated as zero. `area_energy_stats` remains the historical energy source. |
| Historical energy | Dashboard `get_energy_consumption_optimized` | Wh totals over reporting period; gap-fill rows labeled when present |
| Device online/offline | `sensors_and_modules.availability`, processor ping | Not inferred from absence of energy rows |

## After-hours meeting-room occupancy

The report uses fresh `area_occupancy_stats` readings, authorized processor area hierarchy, and `occupancy_logs` transition history. A room is included only when its hierarchy/area name or an authorized area-group name explicitly identifies it as a meeting, conference, board, or huddle room. Occupied-since and duration are shown only when an `Unoccupied` → `Occupied` transition can be confirmed.

Employee hours are configured through the existing Superadmin installation-settings endpoint using the optional `employee_working_hours` setting:

```json
{
  "employee_working_hours": {
    "start": "09:00",
    "end": "18:00",
    "days": ["monday", "tuesday", "wednesday", "thursday", "friday"]
  }
}
```

The times are 24-hour `HH:MM`; `days` uses lowercase weekday names. The example is illustrative only—no employee schedule is seeded or assumed. The report uses the configured installation `timezone`; an absent or `null` schedule means the after-hours threshold is not configured. Overnight intervals are supported, with `days` describing the day on which the interval starts.

For different schedules across floors, Superadmins can set `employee_working_hours_by_floor`, keyed by floor ID. Each value uses the same schedule shape and may include its own IANA `timezone`; a floor-specific schedule overrides the installation-wide schedule. Example:

```json
{
  "employee_working_hours_by_floor": {
    "7": {
      "start": "08:00",
      "end": "17:00",
      "days": ["monday", "tuesday", "wednesday", "thursday", "friday"],
      "timezone": "America/Los_Angeles"
    }
  }
}
```

The verified `floors` model has no building/site identifier, so settings cannot safely be grouped or inferred by building. Configure overrides by authorized floor ID until building membership is represented in the data model.

## Known gaps

- No verified **room capacity** column on `areas`; head-count NL questions return unavailable.
- A room without an explicit meeting-room label in its hierarchy, area name, or area-group name is not inferred as a meeting room.
- `occupancy_logs.event_time` is written as a naive server-local timestamp; duration calculations normalize it using the server timezone convention used by the existing occupancy readers.
- **Combined occupancy + energy** in one answer uses separate queries; no single materialized view.
