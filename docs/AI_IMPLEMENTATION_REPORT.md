# Lumyn Intelligence implementation report

## Executive status

**PARTIAL / NOT ACCEPTANCE-READY** — authenticated deterministic Lumyn answers, local Ollama explanations, a user-scoped local document index, and a local stdio MCP server are implemented in the existing application. This sandbox does not have the backend virtualenv, offline package/model artifacts, verified local PostgreSQL/Ollama services, or permission to run pytest. Firewall enforcement and disconnected-network/packet-level zero-egress validation are not complete. Legacy LEAP/mDNS still requires local device-network traffic, so strict localhost-only communication is not met.

## 1. Repository baseline

- Existing platform retained: FastAPI backend, PostgreSQL/SQLAlchemy models, React/Vite frontend, and Basic, Advanced, and Customized UI variants.
- The workspace does not contain Git metadata, so a Git branch/diff review was unavailable. A source baseline archive was captured before source edits.
- Previous source and patch archives predate the local-only hardening and are stale; refreshed archives must exclude local environment files, certificates, and private keys.

## 2. Architecture findings

- Authentication is provided by Lumyn's existing JWT/HttpOnly session-cookie dependency.
- Operators have floor-level grants through `UserPermission`; Admin and Superadmin retain the existing application-wide role behavior.
- Existing occupancy, energy, device, processor, alarm, and monitoring records remain the source of truth.
- The repository has no site/tenant identity model. Site isolation cannot be asserted beyond the existing floor grants.
- See [`AI_ARCHITECTURE.md`](./AI_ARCHITECTURE.md) for the architecture diagram and existing data-source map.

## 3. Existing features retained

Existing authentication, role/floor permissions, dashboards and graphs, occupancy/energy logging, device and shade workflows, LEAP integrations, alert routes, monitoring pipeline, and all three UI variants were retained. No existing control route was changed.

## 4. Features newly implemented

- Three authenticated read-only endpoints: current Intelligence snapshot, Ollama provider health, and evidence-based chat.
- Deterministic current occupancy, fresh instantaneous power, device availability, processor ping health, source-alert, and explicitly reported shade-device summaries.
- A shared floor-aware Intelligence UI that opens on a Lumyn AI chat page, with suggestions, evidence display, and API error states. Chat exchanges are not persisted.
- Bounded local provider settings, timeouts, context/output limits, concurrency limits, and deterministic fallback.
- Local document RAG endpoints and UI with per-user SQLite storage on a local drive, lexical retrieval, and bounded UTF-8 text/Markdown input.
- A stdio MCP server with three approved read tools, authenticated through Lumyn's existing loopback API and session policy.
- Local provider HTTP ignores environment proxies, checks the exact installed model before every inference, and defaults to CPU inference.
- Loopback-only backend, PostgreSQL, Ollama, frontend API, browser CSP, and monitoring ingest configuration.
- A separate read-only Intelligence database session, role provisioning SQL, and month-to-date energy aggregation through the prior completed day; estimated filler rows are reported separately.
- Local-only install/start/stop/health/test/firewall/network-observation scripts and offline operation guidance.
- SMTP email and report-email endpoints now return HTTP 503 in local-only mode because a loopback relay could forward data externally; local CSV downloads remain available.

## 5. Security improvements

- Every new route uses existing authentication. Operators are restricted to assigned floors; empty grants and unassigned floor requests are denied.
- Queries are scoped to resolved floor and area IDs; processor reads are scoped through the existing floor mapping.
- Inputs are bounded, extra chat fields rejected, and broad reads capped. Chat uses the existing per-IP request limiter.
- The model has no direct SQL, shell, filesystem, network-tool, alarm-write, or device-control access. Deterministic results remain authoritative. MCP has no arbitrary SQL or local-file tool.
- RAG documents are user-scoped, bounded to 2 MiB per file and 20 MiB/100 documents per user; only excerpts are returned and document content is not logged.
- Query logs include IDs, scope, intent, and question length, not question text.
- SMTP delivery is disabled; the current local SMTP implementation is not allowed to relay private data.
- The read-only role bootstrap removes inherited role memberships and direct grants, then fails closed if PUBLIC/inherited database grants, ownership, or non-approved schema/function access remain. It has not been applied to a representative database.
- The leaked legacy SMTP encryption key is no longer embedded as plaintext in source; startup checks its fingerprint instead. Any deployment using that key must rotate it.
- See [`AI_SECURITY.md`](./AI_SECURITY.md) for the complete controls and limitations.

## 6. API changes

Added `/intelligence/overview`, `/intelligence/provider`, `/intelligence/chat`, and `/intelligence/rag/documents` (GET/POST/DELETE) and `/intelligence/rag/search`. Conversation-history endpoints are disabled and chat exchanges are not persisted. Existing email delivery endpoints intentionally return HTTP 503 in local-only mode; report download endpoints remain available. See [`AI_API_REFERENCE.md`](./AI_API_REFERENCE.md).

## 7. Database changes

No PostgreSQL application schema migration or production database write path was added. Existing data models are queried read-only by Intelligence. Local documents are stored separately in a user-scoped SQLite file. The PostgreSQL role bootstrap SQL is not applied or tested against a representative database.

## 8. Frontend changes

The existing shared page now calls the backend API, opens on the Lumyn AI chat interface, offers permitted-floor selection, source evidence, and local document upload/search. It does not show or save chat history. It retains the other data views and explicitly labels unsupported historical, severity, lifecycle, and shade-position data. The same shared page remains routed through all three variants.

## 9. AI provider and model verification

- A prior local smoke reported Ollama `0.40.8` and the configured MiniCPM5 Q4_K_M model, but it does not verify the current workstation or the new CPU-only path.
- Provider settings default `num_gpu=0`, use `trust_env=False`, and re-check `/api/tags` before chat so missing models do not trigger inference.
- This environment has no discoverable Ollama executable in the active PATH/services probe; actual local model load/inference and CPU/resource/quality benchmarks are **NOT VERIFIED** here. The updated health check performs an inference smoke test when run on the target workstation.

## 10. Monitoring and alarm implementation

No new alarm lifecycle, event ingestion, deduplication, notification outbox, or email retry system was added. Existing monitoring and alarms remain independent of model inference. Intelligence reads existing alert status fields and explicitly reports their incomplete lifecycle semantics.

## 11. Backend test results

**BLOCKED** — current `python -m pytest -q tests/test_intelligence.py` failed before test collection because the sandbox denied access to the installed pytest package under the user profile. The latest source compiled with `python -m compileall -q app tests`; newly added RAG/MCP/sensor/driver/provider/conversation tests remain unexecuted.

## 12. Frontend test results

**PASS** — the full frontend suite passed (13 suites, 65 tests), changed Intelligence-page ESLint passed, and Vite production build completed. The full repository ESLint still has pre-existing failures. No npm install was run for this change.

## 13. Integration test results

- **BLOCKED:** current backend test run; local RAG API against an authenticated live backend; current PostgreSQL read-only role provisioning/isolation; authenticated live question; MCP client interoperability; LEAP ingestion and restart/recovery integration.
- **DISABLED BY DESIGN:** SMTP delivery and emailed reports; use local report downloads.

## 14. Windows execution results

- **PASS, STATIC:** Node.js 22.23.3 and Python 3.13.15 are available. No backend `.venv` or offline wheel/npm caches are present.
- **BLOCKED:** `scripts\run_local_tests.ps1` exits because `backend\.venv\Scripts\python.exe` is missing. `scripts\install_offline.ps1` cannot proceed without the administrator-staged wheelhouse and npm cache.
- **NOT VERIFIED:** firewall rule application, PostgreSQL loopback binding, current Ollama/model availability, authenticated API-to-database/model operation, no-DNS/no-egress, and disconnected-network acceptance.ed. Starting the changed app would invoke existing schema/bootstrap startup work against an unidentified database, so no deployment was attempted.
- Install/start/stop, authenticated live queries, and a production-origin test remain unverified.

## 15. Known limitations

The Intelligence API is current-snapshot and keyword-based. It does not implement a site/tenant model, historical trend queries beyond the month-to-date energy rollup, room-category recognition, shade positions/groups, full device telemetry normalization, alarm acknowledgement/history/grouping, or SSE streaming. Local MCP and lexical RAG are implemented, but MCP client interoperability and live RAG/API round trips remain unverified. Offline wheelhouse/npm cache/model artifacts are not included. Existing Lutron LEAP connections and mDNS discovery still use the private local network rather than localhost. No disconnected-network, packet-capture, Windows Firewall, or zero-egress validation has been completed. See [`AI_KNOWN_LIMITATIONS.md`](./AI_KNOWN_LIMITATIONS.md).

## 16. Remaining tasks

Rerun the backend suite after sandbox access to the pytest installation is available. Use a disposable PostgreSQL instance to validate the SQL role bootstrap, live data/auth isolation, MCP interoperability, and startup behavior. Stage offline packages/model artifacts, then validate with network disconnected and packet-level egress capture. Verify authorized UI behavior, local device integrations, Windows restart, and model resources; triage repository-wide lint/dependency advisories before release.

## 17. Delivery archives and checksums

Refreshed `Lumyn_Full_Project.zip` and `Lumyn_Intelligence_Patch.zip` archives are provided in the session delivery files; their SHA-256 values accompany the delivered files. The original `Lumyn_Full_Project_Baseline.zip` is preserved separately. The refreshed archives exclude local environment files, private certificates/keys, uploaded help documents and customized floor/background/logo images, dependency directories, build output, and runtime data/logs. These are sanitized source deliverables, not evidence that the deployment meets the local-only acceptance criteria above.
