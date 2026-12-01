# Lumyn Intelligence operations runbook

## Startup

1. Keep the local `backend\environment.env` and certificate material outside source archives and source control.
2. Verify PostgreSQL availability, loopback-only `DATABASE_HOST_URL`, and the separately provisioned read-only `INTELLIGENCE_DATABASE_URL`.
3. Start the local Ollama service and verify the exact configured model is present; `scripts\start_local.ps1` refuses to start without it.
4. Build `frontend\build`, then run `scripts\start_local.ps1`.
5. Run `scripts\health_check_local.ps1`. It checks PostgreSQL, the app endpoints, and performs a short local CPU-only Ollama inference. A passing response does not prove database authorization isolation, LEAP integration, or model quality.
6. Sign in through Lumyn and verify an allowed floor plus a denied floor using two test accounts before release.

## Health and diagnostics

- Frontend: `http://127.0.0.1:3000/`
- Backend process: `http://127.0.0.1:8000/health` (process health only; unauthenticated).
- Intelligence snapshot: authenticated `GET /intelligence/overview`.
- Local model: authenticated `GET /intelligence/provider`.
- Local documents: manage `.txt`/`.md` files in the Intelligence page; content is user-scoped in the workstation's local SQLite index.
- Local MCP: use the documented STDIO client launch configuration; check Lumyn's normal session expiration and floor permissions when calls return 401/403.
- Network observation: `scripts\verify_no_external_connections.ps1` samples TCP listeners and established connections for Lumyn/Ollama/PostgreSQL processes. It cannot certify zero DNS/UDP or brief traffic.
- Existing monitoring and alarms: use Lumyn's existing monitoring UI and APIs; they are independent of Ollama.
- Launcher logs: `backend\logs\lumyn-server.out.log` and `backend\logs\lumyn-server.err.log`.

The overview returns the configured stale threshold and source timestamps. Stale or unknown data should not be operationally interpreted as a healthy/zero reading.

## Troubleshooting

| Symptom | Action |
|---|---|
| PostgreSQL check fails | Confirm local PostgreSQL is running, both URLs use loopback IPs, the read-only role exists and has the documented SELECT grants, and credentials are valid. Do not paste credentials into logs or tickets. |
| Backend process starts then exits | Inspect the local launcher error log; verify port 8000, database configuration, migrations/startup prerequisites, and Python environment. |
| Frontend is unavailable | Re-run `npm ci --offline --cache ..\offline\npm_cache` and `npm run build` in `frontend`; check port 3000 and the frontend build output. |
| Overview returns 401 | Sign in again; verify the HttpOnly cookie origin, TLS, token version, and configured CORS/auth policy. |
| Overview returns 403 | Confirm the Operator's floor grant in Lumyn user settings; do not broaden permissions to bypass the denial. |
| Overview returns 422 | Select a floor to reduce scope, or review the configured page/data limits. |
| Provider is unavailable | Check that Ollama is running at `127.0.0.1:11434` and the exact model name appears in `ollama list`. There is no remote model fallback; check the response's provider status. |
| Provider response is slow or invalid | Check the local model logs/resources; reduce concurrent load or context/output settings within documented limits. The API should return its deterministic answer when generation fails. |
| Local document upload/search fails | Confirm the authenticated session, UTF-8 `.txt`/`.md` format, 2 MiB per-file and 20 MiB per-user limits, and writable local storage. Network/UNC storage paths are rejected. |
| MCP calls return 401 | Re-inject a valid, unexpired local Lumyn session cookie using the client’s secret mechanism; do not enable external auth or share the token. |
| MCP calls return 403 | The session user lacks permission for the requested floor; correct the Lumyn floor grant rather than widening MCP access. |
| Occupancy/energy appears stale or unknown | Inspect the actual source timestamps and existing Lumyn collectors. Do not fill missing readings with fabricated values. |

## Restart and rollback

Use `scripts\stop.ps1` and `scripts\start.ps1`; inspect the PID and command line before terminating any process. Preserve the environment file, certificates, database, and logs. Roll back using the deployment owner's prior release artifact and database backup. This Intelligence increment introduces no schema migration.
