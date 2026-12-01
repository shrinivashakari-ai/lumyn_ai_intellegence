# Lumyn Intelligence implementation roadmap

This roadmap reflects the current source, not a deployment certification.

## Completed in this increment

1. Reused Lumyn's FastAPI, existing JWT/session dependency, SQLAlchemy models, floor permission grants, shared React page, and three existing UI variants.
2. Added bounded authenticated Intelligence snapshot/provider/chat routes.
3. Added deterministic read-only occupancy, current power, device, processor, active source-alert, and reported shade-availability summaries.
4. Added optional local Ollama/MiniCPM5 explanation with bounded model settings and deterministic fallback.
5. Added floor selection, evidence display, response/error states, regression tests, Windows PowerShell lifecycle scripts, and implementation documentation.

## Remaining work before a production Intelligence release

### Authorization and data verification

- Run database-backed 401/403/invalid-floor/cross-floor tests against a disposable PostgreSQL database.
- Review the deployment's site/tenant architecture; implement site restrictions only when the actual model and grant semantics are defined.
- Validate the current snapshot results against known occupancy, energy, device, processor, and alert rows in a representative installation.

### Intelligence data and model coverage

- Add selected historical ranges and deterministic energy/occupancy trend APIs using the existing dashboard services.
- Define source-supported area/device/name semantics before adding room, zone, meeting-room, lighting, or shade-group parsing.
- Verify model answer quality with adversarial questions and source evidence; retain deterministic values as authoritative.
- Benchmark first-token latency, decode tokens/second, CPU/RAM peak, bounded concurrency, timeout behavior, and Windows restart/recovery on the target workstation.

### Monitoring and lifecycle

- Review the existing monitoring event pipeline and alarm lifecycle before deciding whether a durable outbox, notification retry, or deduplication change is needed.
- Add changes only against supported LEAP/integration events and the actual alarm/acknowledgement model; do not make AI an alarm prerequisite.

### Release gate

- Complete PostgreSQL migration/rollback checks, production-origin auth tests, backend-to-Ollama and frontend-to-backend tests, LEAP/email integration, all-variant regression, and Windows install/start/stop verification.
- Record any unavailable credentials/services as blockers; do not mark a deployment successful from static checks alone.
