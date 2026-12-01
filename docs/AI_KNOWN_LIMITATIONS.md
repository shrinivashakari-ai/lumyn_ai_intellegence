# Lumyn Intelligence known limitations

## Implemented

- Shared Intelligence route remains in Basic, Advanced, and Customized variants.
- Authenticated current data snapshot with Operator floor filtering.
- Deterministic occupancy summary using the latest non-filler occupancy sample.
- Deterministic current instantaneous-power summary from fresh area readings.
- Current-month energy total from recorded `energy_consumed_in_Wh` intervals through the last completed day; current day is excluded and approximated gap-fill rows are identified as estimates.
- Current device availability, processor ping health, and active source alert summaries.
- Sensor-only counts, offline-device listings, and unresolved driver-error listings from explicit existing fields.
- Authenticated local text/Markdown document indexing and lexical retrieval, isolated by Lumyn user in a local SQLite database.
- A local stdio MCP server with only authenticated overview, question, and local-document search tools.
- CPU inference requested by default, model existence verified before each inference, and environment proxy inheritance disabled for Ollama calls.
- Optional bounded Ollama explanation with a deterministic fallback.
- Loopback-only PostgreSQL, Ollama, and frontend API endpoint validation; Intelligence database reads use a dedicated read-only role/transaction with a query timeout.
- SMTP email/report delivery is unavailable in local-only mode; report downloads remain available.
- Browser URL imports and image/API endpoints reject non-loopback hosts; external rich-text/map links are inert or unavailable.
- Read-only chat; no arbitrary query tools, device commands, or AI-managed alarm state.

## Partial or unavailable data

- No site or tenant entities exist in the authorization model; only existing floor grants can be enforced.
- Occupancy and current power are snapshots. Energy history is limited to the current calendar month through yesterday; earlier ranges, consumption trends, savings comparisons, and abnormal-energy detection are not available in this Intelligence API. Existing dashboard energy APIs remain separate.
- Monthly energy totals include stored interval rows only. Gap-fill rows are estimated and reported separately; interval coverage/completeness is not verified, and the current partial day is excluded.
- Device-health coverage is limited to stored `sensors_and_modules` availability and processor ping fields; lighting zones, communication telemetry, and LEAP source-specific capabilities are not normalized by this increment.
- Shade coverage is limited to explicit shade `device_type` strings. Shade-group membership, positions, zone state, and response telemetry are not present in the selected model fields.
- Alarm records are not a complete lifecycle. The Intelligence read model has no acknowledgement state, resolution history, escalation, incident grouping, or source-event deduplication. The count is explicitly a source-record count.
- Alarm severity is not stored in the selected source records. Requests for “critical alarms” explicitly report that severity cannot be verified; they do not label all active alerts as critical.
- Natural-language interpretation is keyword-based and operates on the selected floor scope; it does not resolve building, area, device, or arbitrary date expressions.
- Local RAG uses lexical matching (no embeddings/vector index) and supports only UTF-8 `.txt` and `.md` files, up to 2 MiB each and 20 MiB/100 documents per user.
- MCP requires the client to inject a current Lumyn session cookie through its local secret mechanism; session expiry and client-side secret storage require deployment validation.
- Chat history is not exposed or saved by the current UI/API. Existing legacy records may remain in the local SQLite file and are not exposed or deleted automatically.
- Model explanations are separately labelled and are not authoritative. The deterministic answer and evidence should be used for measurements and status.
- The Ollama model smoke test verified runtime compatibility only. The generated response did not satisfy the short output instruction under a 12-token cap; quality, CPU/RAM peak, concurrency, timeout, and load tests remain incomplete.
- Existing Lutron LEAP connections use numeric private-network addresses and discovery uses local mDNS/multicast; these legacy hardware paths are not localhost-only. Strict localhost-only deployment requires replacing or disabling them.

## Not implemented by this increment

- CDMS/canonical multi-source event ingestion and provenance schema.
- New monitoring queue/outbox, alarm lifecycle, notification retries, and email delivery tracking.
- User-facing audit history and long-term analytics.
- Full historical intelligence and anomaly services.
- PDF/office document extraction, semantic embedding search, and streaming inference.
- The offline Python wheelhouse/npm cache and model artifacts must be staged by an administrator; they are not included in this source archive.
- Database migration, multi-tenant/site model, or new role model.
- Automated auth, cross-site, cross-floor database integration tests.
- Strict zero-egress and disconnected-network verification. The supplied TCP observer is sampled evidence only; firewall rules have not been applied.

## External blockers

- PostgreSQL credentials/service, production-origin credentials, real LEAP traffic, and deployment validation must be supplied by the deployment owner. SMTP is deliberately disabled in local-only mode.
- No controlled network-disconnection or packet-capture validation was performed. The network-check script observes sampled TCP connections only and cannot prove zero DNS/UDP traffic or absence of brief outbound connections.
- Firewall rules are supplied as an opt-in script and were not applied; local PostgreSQL `listen_addresses`/`pg_hba.conf` still require workstation administration.
- The new backend tests and Windows inference health check have not yet been executed in this sandbox; installed pytest imports are blocked by sandbox permissions, and the offline backend virtualenv/model/service are not available here.
