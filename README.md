# Lumyn AI

Lumyn AI is a local-first building-management application for Lutron systems. It combines a React web application with a FastAPI backend and Lumyn's existing PostgreSQL data model. It includes the existing building-management application and an Intelligence experience for answering selected operational questions from authorized Lumyn data.

This README is the main project guide: it describes the application, supported Intelligence capabilities, setup and operation, security boundaries, limitations, and where to find the deeper API and deployment references. It does not replace the existing Lumyn installation, database, or hardware commissioning procedures.

## Contents

- [Application overview](#application-overview)
- [Intelligence capabilities and data](#intelligence-capabilities-and-data)
- [Architecture and access control](#architecture-and-access-control)
- [Requirements](#requirements)
- [Local development setup](#local-development-setup)
- [Running and testing](#running-and-testing)
- [API, local documents, and MCP](#api-local-documents-and-mcp)
- [Configuration](#configuration)
- [Windows offline deployment](#windows-offline-deployment)
- [Security and privacy](#security-and-privacy)
- [Known limitations](#known-limitations)
- [Repository layout](#repository-layout)
- [Troubleshooting](#troubleshooting)
- [Documentation index](#documentation-index)

## Application overview

The existing application provides building, floor, area, device, and operational workflows through its web interface and APIs. Major backend API groups include authentication and users; floors and processors; areas, zones, and area groups; dashboard and energy data; schedules and quick controls; alerts and alert workflows; settings and installation configuration; activity reports and exports; custom dashboards; and monitoring.

The frontend includes the shared application plus Basic, Advanced, and Customized variants. The Intelligence page is integrated into all three. Existing Lumyn authentication, data models, device integrations, and workflows remain the foundation; Intelligence does not introduce a separate user system or parallel operational database.

## Intelligence capabilities and data

Intelligence returns a deterministic answer and supporting source evidence from a bounded snapshot of authorized Lumyn records. It can optionally ask a locally hosted Ollama model to explain that evidence. The model explanation is separate and non-authoritative; it does not calculate measurements, invent missing values, or replace the deterministic answer.

| Question or report | Data used | Important interpretation |
|---|---|---|
| Area inventory/count | `Area` records in the authorized floor scope | Includes areas even when they have no occupancy reading. A named visible floor can select its scope. |
| Current occupancy | Latest non-filler `area_occupancy_stats` sample for each area | Fresh occupied and unoccupied readings are distinguished from stale, unknown, and missing readings. |
| Current power | Latest saved `instantaneous_power` from `current_area_status` | Same source as the Heatmap. Scoped Intelligence totals include stale last-known values, label freshness and timestamps, and report a fresh-only subtotal separately; missing readings are never treated as zero. Historical energy remains sourced from `area_energy_stats`. |
| Current-month energy | Stored `energy_consumed_in_Wh` intervals from the start of the month through the last completed day | The current day is excluded. Synthetic gap-fill estimates are disclosed separately, and source interval completeness is not guaranteed. |
| Historical energy (dashboard periods) | Same sources as the Energy Dashboard via `get_energy_consumption_optimized` | Supports NL periods such as today, yesterday, last week/month, ISO date ranges, and today-vs-yesterday comparison. Instantaneous power remains a separate live metric. |
| Historical occupancy | `occupancy_logs` timespan aggregation (dashboard-equivalent semantics) | Requires `occupancy_logs` SELECT on `lumyn_intelligence_ro` (re-run `backend/scripts/create_intelligence_readonly_role.sql`). Returns unavailable when no log coverage exists. |
| Device and processor health | Stored device availability and processor ping fields | Missing or old readings are not interpreted as healthy. Sensor counts use explicitly classified sensor device types. |
| Alarms and alerts | Existing device, driver, and processor status fields | Counts are source records, not deduplicated incidents. Severity and a complete alarm lifecycle are not available in all source data. |
| Shade availability | Explicit shade device types and stored availability | Shade positions, group membership, and position history are not inferred. |
| Schedules | Stored schedules related to mapped areas | Limited to the existing schedule and quick-control data. |
| System health | Available API, database, and stored processor health signals | Reports only the health signals exposed by the existing application. |

Unsupported historical domains (for example verified lighting-load history), arbitrary natural-language entity lookup, and unsupported operational data requests do not receive fabricated values. Choose a floor in the UI when you need to narrow the request. The API also recognizes visible floor names in questions; existing user permissions still decide what the user may see.

Discovery references: [API capability map](docs/intelligence/API_CAPABILITY_MAP.md), [data dictionary](docs/intelligence/DATA_DICTIONARY.md), [building intelligence architecture](docs/intelligence/BUILDING_INTELLIGENCE_ARCHITECTURE.md).

## Architecture and access control

```text
Browser (React)
    | existing Lumyn session
    v
FastAPI (existing authenticated API)
    |                         \
    | authorized, read-only    \ optional local explanation
    v                           v
PostgreSQL on loopback       Ollama on loopback

User-scoped local documents are stored separately in a local SQLite database.
```

- Authentication uses Lumyn's existing session and authorization dependencies.
- Operators are restricted to floors granted in `user_permissions`. An explicit unauthorized floor is denied. Admin/Superadmin access follows the existing application roles.
- Intelligence PostgreSQL reads use the separate `lumyn_intelligence_ro` account, read-only transactions, bounded queries, and a statement timeout.
- If Ollama is unavailable, the deterministic result remains usable. There is no remote model fallback.
- Existing monitoring and alarms remain independent of model inference. Intelligence does not register arbitrary SQL, shell, filesystem, network, or device-control model tools.
- This application has floor permissions but no site/tenant identity model; it cannot provide site/tenant isolation beyond the existing schema.

See [AI architecture](docs/AI_ARCHITECTURE.md) and [AI security](docs/AI_SECURITY.md) for detailed data flow and controls.

## Requirements

- Windows and PowerShell for the supplied installation and operation scripts.
- Python compatible with the project's backend dependencies.
- Node.js `^20.19.0`, `^22.13.0`, or `>=24.0.0`, and npm `>=9.0.0` (see `frontend/package.json`).
- The existing Lumyn PostgreSQL database for application operation.
- Optional Ollama and the locally available configured model for model-generated explanations. The Windows local/offline startup workflow can require this model for its health check.
- Existing Lutron processors and devices on the required local device network when using hardware integration.

The local application is configured to bind to loopback. Existing Lutron LEAP connections and mDNS discovery are a documented local-network exception: they are not localhost-only.

## Local development setup

Run commands from the repository root in PowerShell unless otherwise stated. For a standard connected development environment:

1. Create a backend virtual environment and install Python dependencies:

   ```powershell
   py -m venv backend\.venv
   backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
   ```

2. Create the local configuration file without overwriting an existing one:

   ```powershell
   .\scripts\configure.ps1
   ```

3. Configure `backend\environment.env` for the local PostgreSQL installation. Set `DATABASE_HOST_URL` for the existing application and `INTELLIGENCE_DATABASE_URL` for the provisioned read-only Intelligence account. Do not put real credentials in source control. The read-only account provisioning and database requirements are documented in the [Windows deployment guide](docs/AI_DEPLOYMENT_WINDOWS.md).

4. Install and build the frontend:

   ```powershell
   Push-Location frontend
   npm ci
   npm run build
   Pop-Location
   ```

5. Start the local application:

   ```powershell
   .\scripts\start.ps1
   ```

The startup script expects the backend virtual environment, configured environment file, and built frontend assets to exist. When successful, the local UI is at `http://127.0.0.1:3000` and the backend is at `http://127.0.0.1:8000`. Database credentials, local PostgreSQL, existing migrations/installation prerequisites, and processor setup must be managed by the deployment owner.

For frontend-only development, run `npm start` inside `frontend`; API-backed workflows also need a compatible local backend and configuration.

## Running and testing

From the repository root:

```powershell
.\scripts\health-check.ps1
.\scripts\stop.ps1
```

`start.ps1` checks that required local ports are available, starts the backend process, and checks the local API and UI. The health script checks configured local services. Do not treat a health check as proof of authorization isolation, hardware behavior, model quality, or zero network traffic.

Run the project validation script after dependencies are installed:

```powershell
.\scripts\run_local_tests.ps1
```

It compiles backend application/tests, runs the backend pytest suite, runs frontend Jest tests, lints the selected Intelligence/API files, and builds the frontend. The frontend package also defines:

```powershell
# From frontend\
npm test -- --runInBand
npm run lint
npm run build
```

The repository includes targeted offline/Intelligence verification scripts; see the [Windows deployment guide](docs/AI_DEPLOYMENT_WINDOWS.md) and [operations runbook](docs/AI_OPERATIONS_RUNBOOK.md) before using them.

## API, local documents, and MCP

All application APIs use Lumyn's existing authentication policy. The principal Intelligence routes are:

| Route | Purpose |
|---|---|
| `GET /intelligence/overview` | Authorized, read-only operational snapshot; optionally filter with `floor_id`. |
| `GET /intelligence/provider` | Report the status of the configured local Ollama provider and exact model. |
| `POST /intelligence/chat` | Ask a bounded natural-language question; optionally include a `floor_id`. Chat exchanges are not persisted. |
| `POST /intelligence/rag/documents` | Index an authenticated local `.txt` or `.md` document. |
| `GET /intelligence/rag/documents` | List the signed-in user's indexed documents and metadata. |
| `GET /intelligence/rag/search` | Search that user's local document index. |
| `DELETE /intelligence/rag/documents/{id}` | Delete an owned local document. |

The detailed [API reference](docs/AI_API_REFERENCE.md) documents request/response shapes, status codes, report fields, evidence, and MCP setup.

Local document retrieval:

- Accepts UTF-8 `.txt` and `.md` files; up to 2 MiB per file, 20 MiB and 100 documents per user.
- Uses local lexical retrieval; it does not require embeddings, a vector database, or a remote document service.
- Stores local documents in the SQLite database, by default `backend\local_data\intelligence_rag.sqlite3`.
- Is user-scoped. Retrieved text is untrusted reference material, not operational database evidence.
- Conversation-history API endpoints are disabled. Existing legacy records, if present in the SQLite file, are not exposed or changed.

An optional local stdio MCP server exposes only `get_lumyn_overview`, `ask_lumyn`, and `search_local_documents`. It calls the existing authenticated loopback API and has no SQL, shell, device-control, or arbitrary filesystem tools. Configure its short-lived session cookie using an administrator-approved local secret mechanism; never add session tokens to source control or shared configuration.

## Configuration

The template is [backend/environment.env.template](backend/environment.env.template). Generate or update a machine-local `backend\environment.env` using `scripts\configure.ps1`, then configure valid credentials and values for that installation. The local environment file is ignored by Git and must remain protected.

| Setting | Purpose |
|---|---|
| `DATABASE_HOST_URL` | Existing Lumyn application PostgreSQL connection. Use a loopback host for local deployment. |
| `INTELLIGENCE_DATABASE_URL` | PostgreSQL connection for Intelligence reads, using `lumyn_intelligence_ro`. |
| `INTELLIGENCE_DB_STATEMENT_TIMEOUT_MS` | Intelligence database statement timeout (default 15000 ms; allowed range 1000–60000 ms). |
| `INTELLIGENCE_STALE_AFTER_SECONDS` | Freshness threshold for timestamped records (default 1800 seconds; allowed range 60–86400 seconds). |
| `INTELLIGENCE_OLLAMA_HOST` | Local Ollama endpoint (template default `http://127.0.0.1:11434`). Remote hosts are rejected. |
| `INTELLIGENCE_OLLAMA_MODEL` | Exact installed Ollama model name to check/use. Template default: `hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M`. |
| `INTELLIGENCE_OLLAMA_CONNECT_TIMEOUT_SECONDS` | Local provider connection timeout. |
| `INTELLIGENCE_OLLAMA_GENERATION_TIMEOUT_SECONDS` | Local model response timeout. |
| `INTELLIGENCE_OLLAMA_CONTEXT_TOKENS` / `INTELLIGENCE_OLLAMA_OUTPUT_TOKENS` | Bounds for local model context and output. |
| `INTELLIGENCE_OLLAMA_MAX_CONCURRENCY` | Bound on concurrent local model requests. |
| `INTELLIGENCE_OLLAMA_NUM_GPU` | GPU count requested for inference; template default is 0 (CPU-only). |
| `INTELLIGENCE_RAG_DB_PATH` | Optional local path for the per-user document/conversation SQLite store. Network shares are rejected. |
| `CORS_ALLOWED_ORIGINS`, `TRUSTED_PROXIES`, `AUTH_ALLOW_BEARER`, `AUTH_COOKIE_SECURE` | Existing deployment authentication, origin, proxy, and cookie controls; set for the actual deployment environment. |

The template contains generated-at-install placeholders rather than production credentials. Review [AI security](docs/AI_SECURITY.md) and [Windows deployment](docs/AI_DEPLOYMENT_WINDOWS.md) before changing network, authentication, or database settings.

## Windows offline deployment

Offline installation is supported only when compatible artifacts have already been staged locally. Before disconnecting, an administrator must stage:

- A Python wheelhouse matching the target OS/Python version and all backend requirements.
- An npm cache covering the locked `frontend\package-lock.json`.
- Any required local Ollama model files.

The source repository does not include these dependencies or model artifacts. Run:

```powershell
.\scripts\install_offline.ps1
```

This installer uses `pip --no-index` and `npm ci --offline`; it does not fall back to downloading dependencies. Configure the local PostgreSQL/read-only role and local model before launching the app. Follow the [complete Windows deployment guide](docs/AI_DEPLOYMENT_WINDOWS.md) for role provisioning, PostgreSQL loopback binding, model staging, startup, health checks, optional firewall rules, and stop commands.

## Security and privacy

- Browser API, backend database, and optional model endpoints are intended for loopback connections. The default UI and API binds are `127.0.0.1`.
- Intelligence requests reuse Lumyn authentication and floor authorization; they are not an authentication bypass.
- Intelligence database access uses a dedicated read-only role/transaction with a query timeout.
- Questions and model explanations are processed locally. There is no configured cloud-model fallback.
- Local document retrieval is stored per user on the local workstation and is subject to workstation file access, backup, and retention policies. Chat exchanges are not persisted.
- Keep environment files, certificates/private keys, database files, local SQLite data, logs, virtual environments, dependency folders, build output, and session cookies out of source control.
- SMTP email delivery and emailed reports/test emails are intentionally unavailable in local-only mode; use supported local downloads instead.
- The legacy Lutron processor network and mDNS paths use the local device network. This application is not strictly localhost-only and is not certified as zero-egress.
- Opt-in firewall scripts do not prove zero network traffic. Packet-level/disconnected-network verification and deployment-specific authorization tests remain the operator's responsibility.

See [AI security](docs/AI_SECURITY.md) for implemented controls and production verification requirements.

## Known limitations

- There is no site/tenant identity model in the current authorization schema; floor grants are the available boundary.
- Occupancy and current power are snapshots. Intelligence energy totals are limited to the current month through the last completed day; current-day partial readings are excluded.
- Gap-fill energy rows are estimates, and recorded interval coverage/completeness is not verified. Current power is not accumulated energy.
- Device, processor, shade, schedule, and alarm interpretations are limited to fields available in existing Lumyn records. Some telemetry, positions, alarm severity, deduplication, and lifecycle history are not available.
- Natural-language interpretation uses keyword classification plus bounded date/period parsing (`time_range.py`); it is not a general-purpose LLM query planner and does not execute model-generated SQL. Arbitrary entity names and ambiguous timestamps may still require clarification.
- Local retrieval supports text and Markdown only and uses lexical matching; it does not parse PDFs or office files or perform semantic embedding search.
- Model explanations are optional and non-authoritative. The deterministic answer and its evidence are the source for operational values.
- Existing processor connections and discovery need local network traffic. Loopback-only database/model/UI configuration does not remove this hardware requirement.
- Full building-wide historical analytics (all domains), combined occupancy+energy in one structured report, anomaly detection, new event ingestion, new alarm/notification lifecycle, and a new site/tenant model remain partial or out of scope.

The [known limitations](docs/AI_KNOWN_LIMITATIONS.md) file tracks implementation status, partial coverage, missing capabilities, and outstanding validation in more detail.

## Repository layout

| Path | Contents |
|---|---|
| `backend\` | FastAPI application, existing Lumyn APIs/models, Intelligence services, and Python requirements. |
| `frontend\` | React application, shared screens, and Basic/Advanced/Customized variants. |
| `docs\` | API, architecture, deployment, security, operations, test, implementation, limitations, and theme documentation. |
| `scripts\` | Windows setup, start/stop, health, test, offline-install, firewall, and verification scripts. |
| `backend\scripts\` | Database role provisioning SQL and related backend scripts. |
| `deployment_scripts\` | Existing Windows deployment/install/start/stop and PM2 configuration templates. |

## Troubleshooting

| Symptom | Check |
|---|---|
| Debug Intelligence from a terminal | Run `.\debug_intelligence_chat.bat` while Lumyn is running, then sign in with your Lumyn username and password. It calls the same authenticated local API as the web chat; common social replies are deterministic, while evidence-based answers may include a local Ollama explanation. It prints the full API response and does not save exchanges or send a conversation ID. |
| Backend fails to start | Confirm `backend\environment.env` exists, credentials and local PostgreSQL are correct, the virtual environment is installed, and port 8000 is available. Inspect `backend\logs\lumyn-server.err.log`. |
| UI is unavailable | Build `frontend\build`, confirm port 3000 is available, and inspect local frontend/backend logs. |
| Intelligence reports 401 | Sign in again; confirm the Lumyn session and deployment origin/cookie settings. |
| Intelligence reports 403 | Check the user's existing Lumyn role and floor grants. Do not bypass the denial by broadening API scope. |
| Intelligence reports 422 | Verify the request and IDs; narrow broad requests with an authorized floor selection. |
| Database access is denied | Confirm both local database URLs, that `INTELLIGENCE_DATABASE_URL` uses `lumyn_intelligence_ro`, and that its grants match the documented source tables. Do not place passwords in logs or tickets. |
| Ollama/provider is unavailable | Confirm the local Ollama service is running at the configured loopback address and that the exact `INTELLIGENCE_OLLAMA_MODEL` appears in `ollama list`. There is no remote model fallback. |
| A value is unknown or stale | Inspect its source timestamp and existing Lumyn collectors. Missing or stale readings are not zero and must not be interpreted as healthy. |
| Document upload/search fails | Check the signed-in user, UTF-8 `.txt`/`.md` format, local SQLite write access, local-drive path, and the per-file/user quotas. |
| MCP returns 401/403 | Refresh the local Lumyn session cookie or confirm the user's floor permission. Never share the session token. |

For the full operations checklist, service diagnostics, and recovery guidance, see [AI operations runbook](docs/AI_OPERATIONS_RUNBOOK.md).

## Documentation index

- [AI API reference](docs/AI_API_REFERENCE.md) — routes, schemas, errors, local document endpoints, and MCP.
- [AI architecture](docs/AI_ARCHITECTURE.md) — components, data sources, scope resolution, and request flow.
- [Windows deployment](docs/AI_DEPLOYMENT_WINDOWS.md) — online/offline setup, PostgreSQL role, Ollama, startup, firewall, and shutdown.
- [AI security](docs/AI_SECURITY.md) — authorization, database/provider restrictions, local storage, and production verification.
- [Operations runbook](docs/AI_OPERATIONS_RUNBOOK.md) — startup, health checks, troubleshooting, and rollback.
- [Known limitations](docs/AI_KNOWN_LIMITATIONS.md) — implemented, partial, unavailable, and unimplemented behavior.
- [AI implementation report](docs/AI_IMPLEMENTATION_REPORT.md) — implementation summary and verification records.
- [AI test report](docs/AI_TEST_REPORT.md) — recorded validation results and coverage notes.
- [Intelligence theme integration](docs/INTELLIGENCE_THEME_INTEGRATION.md) — shared page integration across frontend variants.
- [Backend guide](backend/README.md) — backend maintenance-report and operational-report details.
