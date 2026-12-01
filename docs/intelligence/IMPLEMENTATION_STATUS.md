# Lumyn Intelligence implementation status

## Rollout

The operational utilization and alert-report paths are gated by
`INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED`. The unset default is **false**.
Set the variable to `true` only after staging validation. With the path
disabled, ordinary Intelligence, Energy, Occupancy, and Alerts remain
available through their existing behavior.

## Implemented

- Intelligence entry is available from the Settings page; it is not a
  Dashboard sidebar item. Its Lumyn AI chat is not a section in the
  Intelligence left navigation; chat remains accessible from the toolbar.
  The legacy Basic and Advanced variants now expose
  the Settings entry and no longer show Intelligence in the global top
  navigation. The customized variant retains its in-page Settings section.
- Authenticated Intelligence routes use existing role and authorized-floor
  scope. Operational area resolution uses the authorized floor's already
  fetched `area_tree`; canonical area IDs are used for fact joins.
- Current occupied monitored-area percentage is calculated from live
  processor statuses. The denominator contains only valid `Occupied` and
  `Unoccupied` statuses. The response includes occupied numerator,
  denominator, non-utilized complement, capture time, and coverage.
  Unknown/stale/missing/failed readings are excluded, not counted as
  unoccupied. This metric is not a people-count or capacity-utilization
  percentage. The current UI displays both occupied and non-utilized
  percentages with valid-status counts, capture time, coverage, and unknown
  readings.
- Historical utilization retains the dashboard's duration-weighted and
  valid-sample calculations as separate measures.
- Historical after-hours meeting-room questions use the dedicated report path.
  "Last week" is resolved as the previous Monday through Sunday for this
  report only. Occupancy is counted only for intervals supported by
  `occupancy_logs` timespans or bounded opposite-state transitions; missing
  schedule, room mapping, or log coverage is reported as partial/unavailable,
  never as a verified zero. The report retains authorized floor scope and
  provides a full-dataset CSV export.
- Same-weekday forecasts use comparable historical daily results with
  configurable look-back and minimum history. Individual areas are reported
  independently; duration and sample forecasts retain separate availability
  and sample counts; floor roll-ups use the matching weights. Insufficient
  history is distinct from a missing valid denominator.
- Installation-specific aliases are floor-scoped and target canonical area
  IDs. Existing washroom aliases are retained, with a matching `toilet` alias
  added to the same verified washroom area IDs on each configured floor.
  Capitalization and whitespace variations are normalized; similar terms are
  not globally treated as synonyms.
- Operational alert reports use event/report timestamps and canonical source
  lifecycle fields. Acknowledged alerts remain unresolved unless the source
  lifecycle says otherwise. Confirmed, authorized resolution updates the
  canonical record and records a workflow event.
- The Intelligence report and active-alert feed use the same deterministic
  severity classifier: processor-not-responding is Critical, DALI/module
  faults are High, and sensor/driver faults are Low. The generic stored
  `sensor_or_module` value is not treated as a module; the standalone
  `AthenaWirelessNode` model is explicitly grouped with modules (High), while
  its sensor-equipped model is grouped with sensors (Low). Other unsupported
  categories remain unclassified. Ordinary active-alert answers and report
  summaries expose the classification and severity counts.
  Acknowledgement, one-hour hide, resolution, troubleshooting, and complaint
  email remain distinct workflows.
- Complaint email uses the configured SMTP helper. Automated acceptance
  coverage uses a mocked sender; it does not deliver email.
- MiniCPM/Ollama is optional and may explain deterministic evidence. A timeout
  or unavailable model leaves the deterministic answer intact.
- Developer diagnostics are persisted in
  `intelligence_interaction_logs`, created by normal metadata startup, and
  protected by startup privilege revocation for `PUBLIC` and the read-only
  Intelligence database role.
- Serial-number location answers expose only floor and area.

## Partial or not production-validated

- Authenticated Settings-to-Intelligence navigation was verified against the
  local PM2 app. Staging/production identity-provider behavior was not tested.
- A read-only live `LEAP /area/status` response was rendered in the UI; no
  controller action or independent controller reliability test was performed.
- No real SMTP delivery or staged SMTP server check was performed.
- No actual MiniCPM/Ollama availability check was performed during final
  acceptance. Timeout fallback was tested with a simulated timeout.
- Cross-floor behavior has automated coverage, but no production PostgreSQL
  identity/floor-permission walkthrough was performed.
- Historical after-hours routing, period boundaries, interval calculations,
  timezone handling, coverage states, and CSV rendering pass automated tests.
  An authenticated live Intelligence chat/database verification was not
  available during this implementation.
- Site/tenant scope is not available in the repository; floor permissions
  remain the applicable authorization boundary.
- Forecasts cannot be considered reliable if the configured minimum
  comparable-day history is not met or the metric has no valid denominator.

## Acceptance evidence

See [`../AI_TEST_REPORT.md`](../AI_TEST_REPORT.md) for the latest commands,
test counts, isolated PostgreSQL startup results, UI smoke limits, and
integration blockers. The final acceptance suite is automated evidence, not
production sign-off.
