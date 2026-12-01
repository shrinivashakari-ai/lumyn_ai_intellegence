# Lumyn Intelligence security

## Implemented controls

- Every Intelligence API route uses Lumyn's existing `get_current_user` dependency. The existing HttpOnly session cookie, token-version check, active-user check, password-change gate, CSRF origin check for unsafe cookie requests, and configured bearer policy are unchanged.
- Operator floor IDs are read from `user_permissions`; an explicitly requested unassigned floor returns 403. Unknown floors are not exposed as valid scope. Admin/Superadmin behavior follows the current Lumyn role model.
- Data queries for areas, occupancy, energy, devices, alerts, and processors are constrained to the resolved floor set. Processor rows are joined through `floor_proc_mapping`.
- Request models reject extra fields and bound questions to 1–1000 characters. Floor IDs must be positive. Query result limits are 200 floors, 2500 areas, and 5000 devices/processors; oversized broad requests return 422 and should be narrowed.
- Chat requests use the existing per-IP mutation limiter (30 requests per 60 seconds by default).
- The AI provider uses configured local Ollama only, bounded context/output tokens, connect/generation timeouts, and a maximum concurrency of 1–4 (default 2). No model tools are registered.
- All backend database URLs must use PostgreSQL on a loopback IP; `localhost` is rewritten to `127.0.0.1` before connecting, so the database connection does not require DNS. Intelligence snapshot/chat queries use the dedicated `lumyn_intelligence_ro` account, a read-only transaction, and a statement timeout. The role provisioning SQL grants SELECT only on the Intelligence source tables.
- Ollama connections reject remote hosts and normalize `localhost` to `127.0.0.1`. Frontend API URLs must be HTTP loopback endpoints; the UI normalizes `localhost` and rejects remote API origins. Vite scripts bind to `127.0.0.1`.
- The model receives only a deterministic answer and evidence from the already-authorized query. User question text is treated as untrusted input. Deterministic values remain authoritative, and model failure falls back to the deterministic response.
- Local document retrieval accepts authenticated UTF-8 `.txt`/`.md` uploads (2 MiB per file, 20 MiB and 100 documents per user). The SQLite index is on a local drive under `backend\local_data` by default, rejects Windows network drives, parameterizes SQL, and isolates every read/delete by Lumyn user ID. Documents are not logged or sent to external embedding services. Retrieved excerpts and user questions are explicitly treated as untrusted model input.
- The stdio MCP server exposes only three read-only tools and forwards requests to existing loopback FastAPI routes using a short-lived Lumyn session cookie. The API remains responsible for authorization and floor scope. MCP accepts only literal 127/8 API addresses, uses direct HTTP without inherited proxy settings, and has no SQL, shell, device-control, or arbitrary file access.
- Chat exchanges are not persisted, and conversation-history list/read/delete endpoints are disabled. Existing legacy records, if any, remain in the local SQLite index but are not exposed or modified.
- Ollama HTTP clients disable environment-proxy inheritance, re-check the exact installed model name before every generation, and never invoke inference when the configured model is absent. `INTELLIGENCE_OLLAMA_NUM_GPU=0` is the default CPU-only request; administrators may explicitly set a local GPU count.
- Query logs contain user ID, authorized floor IDs, intent, and question length; question content and evidence are not written to the Intelligence query log.
- Errors from request validation and authorization are surfaced without returning database exception text.
- SMTP email delivery, including emailed report exports and test emails, is disabled in local-only mode with HTTP 503. Local CSV downloads remain available. A loopback SMTP relay could forward messages outside the workstation, so loopback-only SMTP configuration alone is not treated as sufficient privacy protection.
- Browser URL imports are loopback-only, rich-text external anchors are inert, project map lookups are unavailable, and help downloads must resolve to local API assets.
- Lutron processor sockets require literal loopback, RFC1918, IPv6 ULA, or link-local IP addresses; hostnames and public IPs are rejected. Existing processor discovery still uses local mDNS/multicast and processor connections still traverse the local device network, not localhost.

## Scope and limitations

- There are no site/tenant identifiers in the current Lumyn authorization schema. Floor-level permissions are enforced; site/tenant isolation cannot be asserted independently.
- Conversation history is local to this workstation's SQLite index and is not synchronized or remotely backed up.
- Local RAG uses bounded lexical retrieval rather than embeddings. It currently indexes only UTF-8 text and Markdown; PDF and office-document parsing are unavailable.
- `active_source_alert_count` counts current rows from existing status fields. It is not a deduplicated incident count and does not provide acknowledgement history.
- The UI displays model-generated explanation separately from the verified deterministic answer. Treat only the deterministic answer and evidence as authoritative.
- The existing rate limiter is process-local; multiple backend workers do not share counters.
- The API does not expose a SQL tool, issue device commands, modify alarms, or change existing shade-control authorization.

## Verification still required before production

Run cross-floor authorization tests against a disposable PostgreSQL database using the actual deployment environment. Verify cookie/CSRF behavior over the production origin and TLS settings. Configure trusted proxies explicitly. Review database grants, backups, audit retention, and production log access under the deployment's operational policy.

The PowerShell firewall script can add inbound-block and outbound-Internet-block rules for discovered application executables, including PostgreSQL when its service executable can be located. It was not applied or tested in this environment. It preserves local-subnet traffic for existing local device integrations and can affect shared Node.js/Ollama executables. The remaining LEAP/mDNS local-network traffic means the system is not strictly localhost-only; the existing hardware integration requires this local network exception. `verify_no_external_connections.ps1` checks sampled TCP connections/listeners only; it does not prove absence of DNS/UDP traffic or brief connections. A disconnected-network acceptance test and packet-level egress capture remain required. Offline package caches and model artifacts still must be staged by the administrator.
