# Lumyn Intelligence local/offline deployment (Windows)

Lumyn remains the existing FastAPI + React application. The local-only scripts bind the web app to `127.0.0.1`; backend database/model URLs reject remote hosts. PostgreSQL and Ollama must be installed locally and configured to listen only on loopback.

## 1. Stage offline dependencies

Before disconnecting the workstation, an administrator must place compatible Python wheels and the npm package cache in local directories (default: `offline\python_wheels` and `offline\npm_cache`). These artifacts are not included in the source ZIP. The Python wheelhouse must match the workstation's Python version/platform and include every transitive package in `backend\requirements.txt`; the npm cache must cover the locked `frontend\package-lock.json`.

Run installation without network fallback:

```powershell
.\scripts\install_offline.ps1
```

The script uses `pip --no-index --find-links` and `npm ci --offline`. If an artifact is missing it exits with an error; it never downloads dependencies. `scripts\install.ps1` delegates to this offline installer.

## 2. Configure local PostgreSQL

Use the existing local Lumyn PostgreSQL database. The regular Lumyn account remains in `DATABASE_HOST_URL`; Intelligence reads use `INTELLIGENCE_DATABASE_URL` with the dedicated read-only role.

An administrator can provision the role against the local database with `backend\scripts\create_intelligence_readonly_role.sql` using local `psql` and a PostgreSQL administrator. The script grants SELECT only on the tables read by Intelligence and prompts for the role password; no password is stored in source. Confirm the database name/table grants match the existing installation before running it.

In the protected, untracked `backend\environment.env`, set both connection URLs to loopback IPs, for example:

```text
DATABASE_HOST_URL=postgresql+psycopg2://<existing-user>:<local-password>@127.0.0.1:5432/lutron
INTELLIGENCE_DATABASE_URL=postgresql+psycopg2://lumyn_intelligence_ro:<local-password>@127.0.0.1:5432/lutron
```

`localhost` is normalized to `127.0.0.1`; other hostnames, remote IPs, URI `host`/`hostaddr`/`service` overrides, and non-PostgreSQL URLs are rejected. Intelligence transactions are read-only and use `INTELLIGENCE_DB_STATEMENT_TIMEOUT_MS` (1000–60000 ms, default 15000).

The Intelligence database role is created with `NOINHERIT`, `NOBYPASSRLS`, and read-only transactions; the provisioning script removes role memberships and prior object grants before granting the approved table list. It aborts if remaining PUBLIC/inherited grants, object ownership, or schema/function access would still expose unapproved database objects. Role provisioning must be reviewed against the actual database before use.

Configure PostgreSQL `listen_addresses='127.0.0.1'` (and `::1` only if required) and a loopback-only `pg_hba.conf`; restart PostgreSQL through the workstation's normal service process. Do not expose port 5432 to the LAN.

Existing Lutron LEAP communication is a legacy hardware integration: processor connections use literal private-network IPs, and discovery uses local mDNS/multicast. Public IPs and hostnames are rejected, but this traffic is not localhost-only. Strict localhost-only deployment requires replacing or disabling those hardware paths and has not been implemented.

## 3. Stage and verify the local model

The configured model is `hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M` on `http://127.0.0.1:11434`. Model files must already exist locally. Do not run `ollama pull` during offline deployment.

Verify locally:

```powershell
ollama --version
ollama list
Invoke-RestMethod http://127.0.0.1:11434/api/tags
```

If importing an administrator-provided GGUF, create a local `Modelfile` whose `FROM` points to the staged local GGUF, then run `ollama create <approved-local-name> -f <local-Modelfile>`. Update `INTELLIGENCE_OLLAMA_MODEL` to exactly match the locally listed model name. Lumyn rejects non-loopback provider hosts and reports `model_missing`/`unavailable`; it never falls back to a cloud model.

The provider checks `/api/tags` before each inference; it does not request model installation. CPU-only inference is the default (`INTELLIGENCE_OLLAMA_NUM_GPU=0`). `scripts\health-check.ps1` performs a short local inference smoke check and fails if the model cannot load/respond. This check is not a quality, resource, or load benchmark.

## 4. Build and launch locally

Install Node.js and Python from administrator-provided offline media. Start the existing Lumyn PostgreSQL and Ollama Windows services locally, then:

```powershell
.\scripts\configure.ps1
# Set/protect backend\environment.env and provision the read-only AI role first.
Push-Location frontend
npm run build
Pop-Location
.\scripts\start_local.ps1
.\scripts\health_check_local.ps1
```

The launcher uses the existing ports 3000/8000 and binds the backend to `127.0.0.1`. Vite `start`, `serve`, and `preview` scripts also bind to `127.0.0.1`. The frontend API helper accepts only HTTP loopback URLs and normalizes `localhost` to `127.0.0.1`. The production `serve.json` policy permits the default loopback API and live WebSocket origins; deployment startup rewrites those entries for the configured API origin and stops if the CSP cannot be verified. After a manual frontend build, restart the frontend server so it reloads the generated CSP.

## Local document retrieval and MCP

The Intelligence page accepts UTF-8 `.txt` and `.md` files and provides local search. Documents are stored in a per-user SQLite index under `backend\local_data\intelligence_rag.sqlite3` by default; `INTELLIGENCE_RAG_DB_PATH` may select another local fixed/removable drive but not a UNC or mapped network drive. Limits are 2 MiB per file, 20 MiB and 100 documents per user. No embedding service/model or vector database is used; retrieval is bounded local lexical matching. Unsupported chat questions can return relevant local excerpts, which are kept distinct from database evidence.

To configure a local MCP client, launch the same `.venv\Scripts\python.exe` used by Lumyn with arguments `-m app.intelligence.mcp_server` and working directory `backend`. Inject `LUMYN_MCP_SESSION_COOKIE` from an administrator-approved local secret source; do not save session tokens in the repository or a shared MCP configuration. The short-lived token is sent only to the loopback API, expires under Lumyn's normal session policy, and is subject to existing user/floor permissions. The server communicates with the client over STDIO and exposes only the overview, question, and local-document search tools.

For a manual development run on alternate ports, start Vite with its API URL configured and start the backend on the matching port:

```powershell
# Terminal 1
Push-Location frontend
$env:REACT_APP_API_URL = 'http://127.0.0.1:8008'
npm run start -- --host 127.0.0.1 --port 3001 --strictPort

# Terminal 2
Push-Location backend
python .\start_server.py --no-frontend --no-browser --host 127.0.0.1 --port 8008
```

The backend sets its runtime API port before starting monitoring workers, so the default local monitoring ingest URL follows `--port`. An explicitly configured `MONITORING_INGEST_URL` or non-default installation setting is preserved and must point to the running local API. The startup docs URL also reflects the selected port.

SMTP delivery, email reports, and test email are deliberately unavailable in local-only mode because a local SMTP relay could forward private data externally. Download reports through the existing local CSV endpoints instead.

To stop Lumyn:

```powershell
.\scripts\stop_local.ps1
```

## 5. Optional Windows Firewall rules

Review the affected executable paths first. From an elevated PowerShell prompt, apply inbound-block and outbound-Internet-block rules to the Lumyn virtualenv Python, discovered Node.js, and Ollama executables:

```powershell
.\scripts\configure_local_firewall.ps1 -Apply
```

Undo only this script's rules:

```powershell
.\scripts\configure_local_firewall.ps1 -Remove
```

Node.js and Ollama may be shared by other applications. Rules preserve private local-subnet traffic for existing Lumyn device integrations; they do not prove zero network traffic or block local DNS/mDNS. Configure PostgreSQL loopback binding separately. Firewall changes have not been applied or tested in this environment.

## 6. Offline validation and test commands

```powershell
.\scripts\run_local_tests.ps1
.\scripts\verify_no_external_connections.ps1 -DurationSeconds 30
```

The network script samples TCP listeners/connections for the Lumyn, Ollama, and local PostgreSQL processes. It fails on public established TCP connections or non-loopback listeners. It cannot prove absence of DNS/UDP traffic, connections shorter than the polling interval, or any transmission before the observation window. A disconnected-network test plus packet capture is still required for a zero-egress acceptance claim.

An authenticated end-to-end question against the configured read-only DB, cross-floor authorization, local model CPU/resource benchmarks, and real monitoring/LEAP integration require an approved test installation and accounts; local unit tests do not certify these.

## Rollback

Use `scripts\stop_local.ps1`, preserve `environment.env`, certificates, database files, and logs, then restore the previous application release using the workstation owner's backup procedure. No Intelligence migration is required.
