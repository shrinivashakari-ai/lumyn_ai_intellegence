# Plan: Finish Live Status for Floor Plan and Lumyn Intelligence

## Current state

The Customized/Lumyn floor-plan live status fix is implemented and builds. It handles nested WebSocket payloads, applies full-floor live snapshots, rejects older messages, preserves unknown light values, shows freshness, and keeps power commands pending until confirmation. The CSP inline-style warning was also fixed.

Verification completed:

- Targeted Jest tests: 5 suites, 48 tests passed.
- `npm run build`: passed.
- No live processor verification was performed. No real device commands were sent.

Basic/Advanced variants and Intelligence are not yet fully aligned with the same freshness and source behavior.

## 1. Inspect before editing

- Check `git status --short --branch`; preserve unrelated or uncommitted changes.
- Confirm which frontend variant is actually selected by runtime/build configuration.
- Trace the backend live WebSocket producer, shared socket consumers, each variant's state merge/render path, power-command handling, and Intelligence query/response pipeline.
- Preserve authentication, floor authorization, control permissions, and existing manual controls.

## 2. Establish one live-data contract

- Keep the nested backend message shape (`type` plus `payload`), which the shared Basic/Advanced clients already read.
- Normalize legacy flat messages on the client only if needed for compatibility.
- Define consistent metadata: `source` (`live` or `last_known`), `captured_at`, `processor_reachable`, and sequence/revision when reliable.
- Mark messages live only when they come from a processor read. Database/cache reads must be clearly marked last-known.
- Treat missing reachability evidence as unknown, not as offline or disconnected.
- Handle reconnects and backend restarts so old sequence state cannot block newer valid readings.

Relevant files:

- `backend/app/heatmap/live_payload.py`
- `frontend/src/variants/customized/lumyn/lib/heatmap/heatmapLiveMessage.ts`
- `frontend/src/variants/customized/lumyn/lib/heatmap/useHeatmapLiveStatusSync.ts`

## 3. Complete floor-plan behavior in every variant

- Use the same authorized live source and status definitions in Basic, Advanced, and Customized/Lumyn; do not create competing processor connections.
- Apply newer full-floor live snapshots and incremental updates. Reject only messages that are demonstrably older or out of order.
- Keep null, missing, and unknown light readings unknown. A confirmed OFF or actual level `0` must remain OFF.
- Never count unknown occupancy as unoccupied. Staleness alone must not make a device offline.
- Show source/freshness states: Live, Last known, Stale, Disconnected, Connecting, and Unknown/unavailable. Include last update time when available.
- Do not silently present cached values as current. Label last-known data explicitly and follow existing policy for whether it may be shown.
- Keep manual controls and floor/area authorization unchanged.
- For power commands, show Pending, prevent duplicates, and update confirmed ON/OFF only after a successful response or verified processor read. On failure or timeout, refresh confirmed status; do not let an optimistic value suppress real updates.

Customized/Lumyn files already touched:

- `frontend/src/variants/customized/lumyn/lib/lightStatus.ts`
- `frontend/src/variants/customized/lumyn/lib/heatmap/powerCommand.ts`
- `frontend/src/variants/customized/lumyn/components/floorplan/LiveFreshnessBadge.tsx`
- `frontend/src/variants/customized/lumyn/pages/FloorPlanPage.tsx`

## 4. Use the same verified source for Intelligence

- Trace each Intelligence status answer to determine whether it uses processor data, cache, or stored records. Do not assume database records are live.
- Route current-status questions through the same authorized backend snapshot/source and definitions used by the floor plan.
- Reuse existing processor connections; do not add another connection.
- Enforce the user's authorized floor scope before answering.
- For occupancy, only list verified occupied/unoccupied readings. Exclude unknown/missing readings from both categories.
- Distinguish unavailable, stale, and reachable data. Stale data alone does not mean offline.
- Include source and last verified time when available.
- If live reads fail or are stale, state that current status is unavailable. Show a last-known value only with a clear label and when existing policy permits.
- Keep status questions read-only. They must never invoke lighting commands or interfere with manual controls.

## 5. Automated tests and verification

Add or extend tests for:

- Nested and flat payload contracts and consistent status definitions across variants.
- Full-floor and incremental updates; older/out-of-order messages, duplicates, reconnects, and sequence reset.
- Null/missing readings as Unknown and actual OFF at level zero as OFF.
- Reachable, unreachable, and unknown processor status; disconnected socket, stale feed, and cached/last-known data.
- Unknown occupancy never being classified as unoccupied.
- Successful, failed, and timed-out power commands; refresh/rollback and duplicate-click prevention.
- Floor authorization, read-only Intelligence behavior, and preservation of existing controls.
- Agreement between the floor plan and Intelligence for the same authorized scope and snapshot.

Run from `D:\lutron_lumyn_ai\frontend`:

```powershell
npx jest --runInBand
npm run build
```

Run from `D:\lutron_lumyn_ai\backend`:

```powershell
python -m pytest -q
```

Report failures precisely, separating existing environment/test failures from regressions. Inspect the current lockfile and dependency state before restoring packages; do not change dependency versions without need.

## 6. Live verification and delivery

- Perform only read-only verification against the authorized local Lutron connection, if available.
- Do not send commands to real devices.
- If no processor is reachable, state that explicitly. Do not claim live verification based only on unit tests.
- Final report should include confirmed findings/root causes, changed files, exact test commands and results, results per variant, what was and was not verified against a real processor, and verified Windows restart commands.

## Windows restart commands

Confirm the repository's backend startup command from its scripts or documentation before using it. Start the backend from `D:\lutron_lumyn_ai\backend`, then start the frontend from `D:\lutron_lumyn_ai\frontend`:

```powershell
npm start
```

