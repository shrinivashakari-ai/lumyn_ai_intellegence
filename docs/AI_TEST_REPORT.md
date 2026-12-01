# Lumyn Intelligence test report

## Latest acceptance run

The following checks were run against the current working tree on
2026-11-07. They validate code and isolated test services; they are not
production integration sign-off.

| Check | Result | Command / evidence |
|---|---|---|
| Full backend suite | PASS — 349 passed, 61 warnings | From `backend`: `.\.venv\Scripts\python.exe -m pytest -q --tb=short` |
| Focused severity selectors | PASS — 8 passed, 21 deselected, 5 warnings | From `backend`: `.\.venv\Scripts\python.exe -m pytest -q tests\test_active_alerts_intelligence.py tests\test_intelligence_utilization_alerts.py -k "severity or active_alerts_use_canonical"` |
| Frontend tests | PASS — 31 suites, 221 tests | From `frontend`: `npm test -- --runInBand` |
| Frontend production build | PASS | From `frontend`: `npm run build` |
| Diff whitespace validation | PASS | `git diff --check`; Git emitted line-ending conversion warnings. |
| Disposable PostgreSQL backend startup | PASS | Started at `127.0.0.1:8899` with a newly created disposable DB, controller/listener processes disabled, `MONITORING_ENABLED=false`, and `ALLOW_SMTP_EMAIL_DELIVERY=false`. `/health` returned HTTP 200 / healthy. The temporary DB was dropped afterward. |
| Diagnostics creation and permissions | PASS in disposable PostgreSQL | Startup created `public.intelligence_interaction_logs`; PostgreSQL privilege checks returned no SELECT for `PUBLIC` or `lumyn_intelligence_ro`. |
| Settings navigation tests | PASS — 4 tests | Basic, Advanced, legacy Customized Settings paths and the customized in-page Settings section expose AI Intelligence. Global top navigation no longer includes Intelligence in the legacy variants. |
| Settings UI smoke | PASS with authenticated local PM2 session | Settings > AI Intelligence opened `/intelligence`. The section navigation has no Lumyn AI tab; chat remains reachable with the page toolbar action. |
| Operational report feature flag | PASS in unit/route tests | Explicit `true` reaches the operational path. Explicit `false` bypasses utilization/alert operational report builders and ordinary Intelligence continues. Unset default is false. |
| Forecast insufficient-history message | PASS, formatter test | The one-of-three comparable-day case renders `1 of 3 comparable days; insufficient same-weekday history.` A separate metric basis with no valid denominator continues to be reported separately. |
| Area aliases and capitalization | PASS, backend tests + current installation setting | Added floor-scoped `toilet` aliases targeting the existing canonical washroom area IDs on floors 20–24. Washroom mappings were preserved; uppercase/lowercase questions resolve case-insensitively. No global synonym rule was added. |
| Repeated serial question wording | PASS, parser/route tests | Repeated prefix `where is the serial number is where is the serial number is 08FEAB87 located?` now extracts `08FEAB87`; uppercase and lowercase serial text are covered. |
| Current occupancy wording and coverage | PASS, authenticated UI smoke + unit/route tests | A read-only live query rendered 50% occupied and 50% non-utilized, 3/6 valid statuses, coverage 6/14 (42.9%), and 8 unknown readings. The UI labels this “occupied monitored-area percentage”; this is not people-count or capacity utilization. |
| Active-alert severity | PASS, authenticated UI smoke + backend tests | The live “Device Not Responding” query returned three High-severity records. Its detailed report showed High=3, Critical/Medium/Low/Unclassified=0 and classification Available. The generic `sensor_or_module` kind is not treated as a module; `AthenaWirelessNode` is High and `AthenaWirelessNodeWithSensor` is Low. |
| PM2 smoke | PASS | Restarted `lutron-backend` and `lutron-frontend`; `/health` and the frontend root both returned HTTP 200. |
| Mocked complaint delivery | PASS | SMTP helper was stubbed; no mail server was contacted. Complaint/event persistence was asserted after mocked success. |
| Model timeout fallback | PASS, simulated | Simulated explanation timeout preserves the deterministic report answer. No model service was contacted. |
| Serial location response | PASS, authenticated UI smoke + unit/route tests | A successful live lookup returned only floor and area. A regression test covers incomplete LEAP scans: use last-recorded DB location only within authorized floor IDs, while returning only `Floor` and `Area`; serial/device details stay hidden. |

## Not verified

- Staging/production identity-provider behavior was not tested. The Settings
  flow was verified using the authenticated local PM2 session.
- A read-only UI query returned data identified by the application as live
  processor `LEAP /area/status`; no controller action or independent
  controller reliability test was performed.
- Incomplete-scan serial fallback is covered by tests, not independently
  verified against a failing live controller during this pass.
- No real SMTP delivery or staging SMTP connection was tested.
- No actual MiniCPM/Ollama availability, installed model tag, or answer quality
  was tested during this acceptance run.
- No migration, alert acknowledgement/hide/resolve action, or SMTP complaint
  was performed. Read-only Intelligence questions may be written to the
  developer diagnostics log as designed.

## Rollout and rollback

Keep `INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED=false` in production until
staging checks pass. The code also defaults to false when the setting is
unset; the local PM2 process had the variable unset, so the default remained
false. Enable with `true` only after validating authorized real-user flows,
area/floor reporting, the insufficient-history example, and integration
dependencies in staging.

To roll back operational reports, set
`INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED=false` and restart the deployed
backend. This preserves ordinary Intelligence, Energy, Occupancy, and Alerts.
The acceptance run changed no alert lifecycle records, alias settings, SMTP
configuration, or database schema. PM2 services were restarted to serve the
current code.
