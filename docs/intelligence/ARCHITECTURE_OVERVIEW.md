# Lumyn Intelligence Architecture Overview

## At a glance

```text
 Browser (React)                                  MCP-capable local client
       | existing Lumyn session                           | stdio / JSON-RPC
       v                                                   v
 ┌─────────────────────────────────────────────────────────────────────┐
 │ FastAPI Intelligence API                                            │
 │ Existing authentication · floor authorization · bounded routing    │
 └───────────────┬──────────────────┬──────────────────┬───────────────┘
                 |                  |                  |
                 v                  v                  v
     PostgreSQL on loopback   Lutron controllers   User-scoped local data
     read-only account        LEAP over TLS :8081  SQLite document index
     operational records      live availability    and conversation history
                 \                  |                  /
                  \                 v                 /
                   └──── verified answer + evidence ─┘
                                  |
                          optional explanation
                                  v
                Ollama on loopback
        MiniCPM5-2B (configured model)
```

## Components and trust boundaries

### React browser

The Intelligence page is part of the existing Lumyn frontend. It calls the
existing FastAPI service with the user's Lumyn session. The browser does not
connect directly to PostgreSQL, SQLite, Ollama, or Lutron processors.

### FastAPI Intelligence API

The authenticated API is the routing and authorization boundary. It validates
the request, identifies the user's visible floors, and dispatches to the
appropriate source. Floor-scoped device data is restricted to devices with
authoritative floor/area assignments in that scope; data from unmapped or
unauthorized areas is not included.

The API uses existing Lumyn authentication and data models. Intelligence
database access is configured for a local PostgreSQL connection using a
read-only account, read-only transactions, and bounded statement timeouts.

### Operational PostgreSQL

PostgreSQL contains Lumyn's operational records, such as floors, areas,
processor mappings, device records, occupancy, energy, schedules, and alerts.
Regular analytics and reports use these records. Stored device availability is
historical/last-reported evidence: it must not be presented as a fresh live
controller reading.

### Live Lutron data

Serial-number lookups and explicitly live device-status requests use the
existing LEAP/TLS connection utilities from the backend host to authorized
controllers on TCP port 8081. The backend applies bounded connection/read
timeouts and retries, runs blocking socket work off the async request loop,
and closes the connection after scanning.

Only controller responses establish a live availability reading. The response
includes a capture time and per-controller scan status. If the scan is partial
or unavailable, the answer must say so and must not infer the missing devices'
online/offline state from PostgreSQL. Any separate last-recorded fallback is
labeled as such.

### Local RAG and conversation storage

User documents and Intelligence conversation history are stored separately
from operational PostgreSQL in a local SQLite database. Document indexing
accepts bounded UTF-8 `.txt` and `.md` files, associates them with the
authenticated user, and enforces per-document and per-user size/count limits.

Retrieval is local keyword/token matching with bounded ranking and excerpts;
it is not a vector database or embedding pipeline. Search filters by user ID.
Retrieved passages are cited as local-document evidence, not as database or
controller readings.

### Ollama

Ollama is an optional local model provider configured on loopback. The
backend's default model identifier is
`hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M`; deployments can override it with
`INTELLIGENCE_OLLAMA_MODEL`. The deterministic API answer and evidence are
produced first; when available, MiniCPM5 may explain that evidence. It is not
authoritative, must not invent missing readings, and has no remote-model
fallback. If Ollama or the configured model is unavailable, the deterministic
answer remains the source of truth.

### MCP

The local MCP server is a stdio/JSON-RPC adapter for MCP-capable clients. Its
bounded tools call the local authenticated Lumyn API for an overview, a
question, or a search of the current user's local documents. It does not
connect directly to PostgreSQL or Lutron controllers; API authentication and
authorization remain in force. The MCP API endpoint is restricted to loopback
and uses a configured Lumyn session cookie.

## Request flows

### Operational question

1. React sends the question through the existing Lumyn session.
2. FastAPI authenticates the user and resolves permitted floor scope.
3. The question is routed to a deterministic report/analytics path over
   authorized PostgreSQL data, or to local-document retrieval when the
   operational question is unsupported and relevant documents exist.
4. The API returns the answer with source evidence. Ollama may optionally
   explain the answer without replacing that evidence.

### Live device-status question

1. FastAPI recognizes an explicitly live-status request or a serial lookup.
2. The backend derives the authorized controller set from the user's floor
   scope and performs read-only LEAP availability/inventory requests.
3. Verified device details are joined to an authoritative in-scope floor and
   area. Unmapped and out-of-scope devices are omitted.
4. The API returns controller/device identity, live availability, capture
   time, and controller completeness. A failed or partial scan is explicit;
   stored data is never substituted as a live result.

### MCP question or document search

1. The MCP client invokes one of the advertised bounded tools over stdio.
2. The MCP adapter forwards the operation to the local Lumyn API using its
   configured session.
3. FastAPI applies the same authentication, floor authorization, and
   user-scoped document filtering as browser requests.

## Important interpretation

- **PostgreSQL:** operational records, sometimes last-reported rather than
  live.
- **LEAP:** live controller evidence, only when a response was successfully
  received and validated.
- **SQLite:** user-owned local documents and conversation storage.
- **Ollama:** optional explanation only.
- **MCP:** local client adapter to selected API operations, not a bypass around
  API security.

Hardware connectivity and live behavior must be validated separately against
an authorized processor. A successful build or simulated test does not prove
that a controller is reachable or that its LEAP response is valid.
