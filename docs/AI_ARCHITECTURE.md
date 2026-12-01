# Lumyn Intelligence architecture

## Status and rollout

Lumyn Intelligence is integrated into the existing FastAPI and React application. It uses existing authentication, floor permissions, canonical area/device/alert records, dashboard reporting sources, and the local Ollama provider. Intelligence calculations and authorization happen in the backend; the model may explain verified evidence but does not calculate metrics, select scope, or issue SQL.

The new operational utilization and alert-report paths are gated by `INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED`. The safe default is **disabled** when the variable is unset. Set it explicitly to `true` only after staging acceptance; set it to `false` to keep ordinary Intelligence behavior available without those new operational reports.

## Components and data flow

```mermaid
flowchart LR
  UI[Authenticated Intelligence UI in Settings]
  API[FastAPI Intelligence routes]
  AUTH[Existing JWT identity and floor authorization]
  DATA[Application PostgreSQL records and reporting facts]
  TREE[Authorized floors and fetched area_tree]
  LIVE[Live processor area-status evidence]
  FACTS[Dashboard utilization facts]
  ALERTS[Canonical source alert lifecycle]
  MODEL[Optional loopback Ollama explanation]
  LOG[Restricted developer diagnostics]
  UI --> API
  API --> AUTH
  API --> TREE
  TREE --> LIVE
  TREE --> FACTS
  API --> ALERTS
  API --> MODEL
  API --> LOG
```

The API authenticates with the existing Lumyn session. Operator scope is derived from `UserPermission`; selected floors are validated against that authorized scope. Area resolution uses the existing floor response and its `area_tree`, then joins measurable data using canonical area IDs. It does not recursively query PostgreSQL or call LEAP to rebuild the tree. Installation aliases are scoped by floor and target canonical IDs.

AI Intelligence is launched from Settings. The Intelligence workspace's
left navigation contains operational sections only; its toolbar action opens
the assistant without adding a Lumyn AI sidebar item.

## Sources and calculation semantics

| Capability | Evidence source | Interpretation |
|---|---|---|
| Current occupied monitored-area percentage | Live processor area-status query | Valid `Occupied` statuses / valid `Occupied` plus `Unoccupied` monitored-area statuses. The UI shows both the occupied percentage and the non-utilized complement with status counts, coverage, capture time, and unknown readings. Unknown, stale, missing, and failed statuses are excluded, not classified as unoccupied. This is not people-count or capacity utilization. |
| Current monitored-area non-utilized percentage | Same live statuses and denominator | Valid `Unoccupied` statuses / the same valid monitored-area status denominator. |
| Historical utilization | Existing space-utilization daily/hourly facts | Preserves duration-weighted occupied seconds / available seconds and valid Occupied/Unoccupied sample calculations as separate metrics. |
| Forecast utilization | Valid comparable historical daily facts | Same-weekday average over the configured look-back window. Duration and sample forecasts are reported separately, per area and with weighted floor roll-ups. Insufficient comparable days are reported; no value is invented. |
| Area hierarchy | Authorized `floors.area_tree` and normalized area rows | Full paths and parent/child selection come from the fetched tree; canonical IDs are required for fact attribution. Unknown or inconsistent mappings are excluded rather than guessed. |
| Alerts | Canonical processor, device, and driver records | Uses the event/report timestamp for event ordering and source lifecycle fields for resolution. Acknowledgement and UI hiding are not resolution. Severity is deterministically mapped from the alert/type/device category in active-alert answers and report summaries when evidence supports a category; otherwise it is unclassified. |
| Current power / energy | Existing area energy records and dashboard report | Fresh instantaneous power is distinct from historical energy consumption. Dashboard reporting source and period are retained. |

Forecast look-back and minimum same-weekday sample count are installation-configurable. The current documented defaults are 28 look-back days and 3 comparable days. Long-pending alert age defaults to 24 hours unless configured otherwise. Live reading freshness defaults to 1800 seconds and can be set using `INTELLIGENCE_STALE_AFTER_SECONDS`.

## Question and response flow

1. The client submits a bounded question and optional floor selection.
2. The API authenticates, applies existing request protections, and resolves authorized floor scope.
3. Explicit current/live occupancy questions use fresh live processor evidence. Historical utilization, forecasts, and operational alert questions use deterministic backend reporting only when the operational-report flag is enabled.
4. With the flag disabled, new operational report builders are bypassed; ordinary Intelligence, Energy, Occupancy, and Alerts continue through the existing deterministic flow.
5. Backend code resolves areas, reads source records, aggregates values, calculates percentages/forecasts, selects alerts, and constructs compact authorized evidence.
6. If configured and available, local Ollama may explain the verified result. A timeout, unavailable service, missing model, or invalid configuration does not replace the deterministic answer.

The serial-number location response contains only floor and area location information. Other serial query types follow the existing question-specific response behavior.

## Alerts and developer diagnostics

Alert acknowledgement, temporary hide, confirmed resolution, troubleshooting, and complaint workflows remain distinct. A confirmed resolve action is authorized and updates the canonical source lifecycle rather than creating an Intelligence-only resolved flag. Complaint email delivery uses the configured SMTP helper and is subject to the application's explicit local email-delivery gate; acceptance tests use a mock, not real SMTP.

The `intelligence_interaction_logs` table retains developer diagnostics, including question, deterministic answer, intent, floor scope, query-history evidence, and timestamps. It is created through normal model metadata startup. Startup revokes `PUBLIC` privileges and revokes access from the `lumyn_intelligence_ro` role when that role exists. These records are not presented as user-facing conversation history.

## Limits

- Current live percentage measures monitored-area statuses, not people or occupancy capacity.
- Forecasts are baselines from valid history, not live readings or guaranteed predictions.
- A model explanation is optional and is never the authority for access, calculations, source state, or forecast output.
- Live controller, real SMTP, and production model checks require an authorized staging environment. Automated and isolated startup checks do not substitute for those integrations.
- Existing Lutron private-network and mDNS communication is separate from Intelligence model/database access.
