# Floor Plan Live Status and Energy Changes

## Summary

The current working tree was inspected before editing. The frontend contains shared heatmap behavior and three Redux-backed dashboard variants (Basic, Advanced, Customized), plus a separate Customized/Lumyn floor-plan implementation. The changes preserve the existing REST routes, authentication, floor authorization, and manual light controls. PM2 backend/frontend processes were restarted after the follow-up build; no lighting command was sent and no physical devices were changed.

## Follow-up RCA: CSP warning and missing live status

On 2026-11-05, after the application restart, the served page was inspected in Chrome and the backend logs were checked:

1. **Confirmed frontend defect:** each heatmap variant rendered a raw, nonce-free `<style>` element containing the `searchBounce` keyframes. The server CSP requires `'self'` or a nonce for style elements. The page response did contain a CSP nonce, and Emotion had nonce support; this particular style block bypassed that setup. Chrome reported the exact `style-src` violation. The keyframes were moved to the variant's same-origin CSS file (and the legacy screen stylesheet); no CSP allowance was weakened.
2. **Confirmed live-source issue:** backend logs around the page load record `WinError 10054` followed by empty LEAP `/area/status` results and failed retries from processors `192.168.1.201` and `192.168.1.206`. Thus the app's local HTTP servers being healthy did not mean the Lutron live feed was healthy. The current authorized processor connection did not provide a successful live snapshot in those log events. This report does not establish whether the controller, network, or a specific transport condition caused the remote close.
3. **Confirmed browser behavior:** after a fresh browser reload, the floor and area labels were present in the DOM. The client tab had to reload to reacquire the served application and WebSocket after a server restart. This is separate from the processor-level LEAP failures.
4. **Other server warning:** the backend logs also report missing Python module `pypdfium2` while attempting to rasterize stored PDF floor plans. This can prevent PDF-to-image rasterization for affected floors; it is not the source of the CSP violation or the LEAP connection resets. Do not install a new package during this follow-up without confirming the deployment's dependency/installation policy.

The CSP fix was rebuilt and the frontend Jest suite passed. After restarting the frontend and reloading the browser, the DOM contained **zero style elements without a nonce**, the `searchBounce` animation rule loaded from CSS, and the browser emitted **zero console/page errors** during the check. The live WebSocket then delivered a `floor_light` snapshot with `source=live`, `live=true`, `processor_reachable=true`, 13 areas, and capture time `2026-11-05T11:04:21.074513Z` (16:34 local time). The screenshot after reload showed area overlays. Earlier LEAP resets were therefore intermittent in this observation window; this one successful sample does not guarantee ongoing processor availability. No light commands were sent and no physical devices were changed.

## Follow-up RCA: Lumyn floor overlay and area sidebar not loading

The Customized/Lumyn client opened `/ws/heatmap/live` but did not send the JSON `action: "subscribe"` message that `heatmap_ws.py` requires. The floor ID in the WebSocket URL is not used to register a hub subscription. As a result, the connection could appear open while receiving neither the initial live floor snapshot nor later floor broadcasts. Area selection also did not send an updated subscription, and the hub intentionally suppressed snapshots except on the first subscription, so the sidebar could not receive its selected-area live snapshot.

The area-detail API added a second failure mode: after one transient `/area/full_area_status` failure, an in-memory set permanently bypassed that live endpoint for that area for the rest of the SPA session. Its fallback could also reuse floor-map light/occupancy fields without proving they were a current area reading.

Corrections made in this follow-up:

- Send an authorized floor/area/display-mode subscription when the socket opens and whenever the selected floor, area, or mode changes. Reconnects subscribe using the latest selection.
- Have the backend send the needed live floor/area snapshot for a changed subscription, while suppressing an in-flight snapshot if the subscription changed during its processor read.
- Retry `/area/full_area_status` on each subsequent selection after a failure. If the live area request fails, do not present map-derived light/occupancy values as current; show `Unknown` until a verified reading is available.
- Add regression tests for socket subscription changes, old-floor message rejection, area-status retry, subscription snapshot updates, and delayed/outdated backend snapshots.

After rebuilding, both PM2 processes returned online; `http://127.0.0.1:3000/` and `http://127.0.0.1:8000/openapi.json` returned HTTP 200. The local browser at `http://localhost:3000` displays the Sign In page. No authenticated floor/area E2E run or live authorized Lutron processor verification could be completed in this session; no lighting command was sent. The source/build and regression tests were validated, but the UI must be tested with an authorized account to verify visible area overlays and sidebar readings against the connected controller.

## Findings and root causes

| Defect | Root cause | Current correction |
|---|---|---|
| 1. Floor-switch races | Async floor, energy, occupancy, and light refresh results could be accepted after the active floor changed. | Request IDs and active-floor checks now gate responses; switching floors clears previous map/sidebar state. Customized/Lumyn floor loads also use generation checks. |
| 2. Cross-floor/area WebSocket updates | Message handlers did not consistently normalize nested and flat message shapes or verify message scope before merging. | Shared and Lumyn handlers normalize both supported shapes and filter updates to the active floor/area. |
| 3. Stale area details | A delayed area-detail response could overwrite a later sidebar selection. | Request identity/generation checks reject responses for a no-longer-selected area. |
| 4. Control acknowledgement/order | Command state could be presented before a successful controller response; duplicate attempts and out-of-order status events could interfere. | Commands have pending/confirmed/failure handling, failures are surfaced, duplicate submissions are guarded, and sequenced live updates are ordered. Missing confirmation is not presented as a verified controller state. |
| 5. Ambiguous energy joins | Energy values could be associated through display names or non-unique device codes. | Energy merging uses stable area IDs; backend selection is constrained by the owning processor relationship and newest stored event. |
| 6. Failed control responses | HTTP failure responses and pending responses were not consistently distinguished from successful confirmation. | Frontend control handling validates HTTP/acknowledgement outcomes and restores/revalidates state after failure rather than treating a rejected request as success. |
| 7. Sidebar energy freshness | Sidebar data was not reliably updated from incoming energy/status events, and missing values could look like zero. | Matching area-status events update the selected sidebar. Missing energy remains unknown; source and timestamp metadata label stored event values as last-known/unavailable. |

### Data provenance and limitations

- The backend floor-status path reads through the existing authorized processor integration. WebSocket snapshots carry source, capture time, reachability, and sequence metadata where available. A `live=0` or stored database event is not labeled live.
- The energy values exposed from `CurrentAreaEvent`/stored records are **last-known database/listener values**, not verified live LEAP energy readings. Unknown energy remains unknown; it is not converted into zero consumption or 100% savings.
- A persistent shared LEAP connection manager and request/response correlation protocol were not introduced. The existing per-request synchronous LEAP transport remains because the current repository does not establish a supported correlation-ID capability; inventing one could misroute controller responses. Blocking floor snapshot reads are kept off the asynchronous WebSocket loop.
- Frontend request correlation prevents stale responses from changing the UI, but explicit network cancellation/AbortController wiring is not complete.
- No live authorized Lutron processor verification was performed. Processor reachability, physical light changes, and real-device command confirmation are therefore **not verified**. No real device was changed during this task.

## Changed working-tree files

The following paths are modified, added, or deleted in the delivered working tree. Existing CSP and plan artifacts from earlier work were retained; this list is not a claim that every file was first changed in this task.

```text
backend/app/crud/area.py
backend/app/crud/floor.py
backend/app/heatmap/live_hub.py
backend/app/heatmap/live_payload.py
backend/tests/test_area_control_ack.py
backend/tests/test_floor_status_retry.py
backend/tests/test_heatmap_live_hub_subscriptions.py
backend/tests/test_heatmap_live_payload.py
deployment_scripts/scripts/LMS_nginx.ps1
frontend/jest.esbuildTransform.cjs
frontend/package.json
frontend/public/serve.json
frontend/src/shared/heatmap/heatmapLiveSocket.js
frontend/src/shared/heatmap/heatmapLiveStateMerge.js
frontend/src/shared/heatmap/heatmapLiveStatus.spec.js
frontend/src/shared/heatmap/heatmapReduxRace.test.js
frontend/src/shared/heatmap/mergeHeatmapEnergyStatus.js
frontend/src/shared/heatmap/mergeHeatmapEnergyStatus.test.js
frontend/src/shared/heatmap/useHeatmapLiveStatusSync.js
frontend/src/shared/heatmap/useHeatmapLiveStatusSync.test.js
frontend/src/shared/localApiUrl.test.js
frontend/src/variants/advanced/redux/slice/settingsslice/heatmap/HeatmapSlice.js
frontend/src/variants/advanced/screens/heatmap/HeatMap.jsx
frontend/src/variants/basic/redux/slice/settingsslice/heatmap/HeatmapSlice.js
frontend/src/variants/basic/screens/heatmap/HeatMap.jsx
frontend/src/variants/customized/index.css
frontend/src/variants/customized/redux/slice/settingsslice/heatmap/HeatmapSlice.js
frontend/src/variants/customized/screens/heatmap/HeatMap.jsx
frontend/src/variants/customized/lumyn/api/areaControl.ts
frontend/src/variants/customized/lumyn/api/areaControl.jest.test.ts
frontend/src/variants/customized/lumyn/api/client.ts
frontend/src/variants/customized/lumyn/api/floorPlan.ts
frontend/src/variants/customized/lumyn/components/floorplan/FloorPlanAreaPanel.tsx
frontend/src/variants/customized/lumyn/components/floorplan/FloorPlanMap.tsx
frontend/src/variants/customized/lumyn/components/floorplan/FofpOverlay.tsx
frontend/src/variants/customized/lumyn/components/floorplan/LiveFreshnessBadge.tsx
frontend/src/variants/customized/lumyn/lib/fofp/fofpStatusStyles.ts
frontend/src/variants/customized/lumyn/lib/heatmap/heatmapLiveMessage.jest.test.ts
frontend/src/variants/customized/lumyn/lib/heatmap/heatmapLiveMessage.ts
frontend/src/variants/customized/lumyn/lib/heatmap/heatmapLiveSocket.ts
frontend/src/variants/customized/lumyn/lib/heatmap/heatmapLiveStateMerge.jest.test.ts
frontend/src/variants/customized/lumyn/lib/heatmap/heatmapLiveStateMerge.test.ts (deleted empty test)
frontend/src/variants/customized/lumyn/lib/heatmap/heatmapLiveStateMerge.ts
frontend/src/variants/customized/lumyn/lib/heatmap/powerCommand.jest.test.ts
frontend/src/variants/customized/lumyn/lib/heatmap/powerCommand.ts
frontend/src/variants/customized/lumyn/lib/heatmap/useHeatmapLiveStatusSync.jest.test.tsx
frontend/src/variants/customized/lumyn/lib/heatmap/useHeatmapLiveStatusSync.ts
frontend/src/variants/customized/lumyn/lib/lightStatus.jest.test.ts
frontend/src/variants/customized/lumyn/lib/lightStatus.ts
frontend/src/variants/customized/lumyn/pages/FloorPlanPage.tsx
frontend/src/variants/customized/lumyn/types/areaControl.ts
frontend/src/variants/customized/lumyn/types/floorPlan.ts
LIVE_STATUS_CHANGELOG.md
```

`CSP_INLINE_STYLE_FIX_PLAN.md` and `LIVE_STATUS_PLAN.md` were also present in the worktree as prior-session artifacts. No ZIP was created; changes remain in the source working tree.

## Test and build report

Commands were run from PowerShell in the repository:

| Command | Result |
|---|---|
| `Set-Location frontend; npm test -- --runInBand` | **Passed:** 27 suites, 187 tests. |
| `Set-Location frontend; npm run build` | **Passed:** Vite production build completed. |
| `Set-Location backend; python -m pytest -q tests/test_heatmap_live_hub_subscriptions.py tests/test_heatmap_live_payload.py tests/test_floor_status_retry.py tests/test_area_control_ack.py` | **Passed:** 17 tests, 4 dependency deprecation warnings. |
| `Set-Location backend; python -m pytest -q` | **Not fully green:** 226 passed; 3 setup errors because `tests/test_maintenance_report.py` requests a `db` fixture that is not defined. |
| `Set-Location frontend; npm run lint` | **Not green:** 226 errors and 13 warnings across the existing frontend tree; the configured lint command covers `.js`/`.jsx`, not the changed TypeScript files. |
| `git diff --check` | **Passed:** no whitespace errors (Git emitted line-ending normalization warnings for two TypeScript files). |

The regression tests cover shared and customized payload shapes, scoped/ordered live merges, null and unknown readings, energy ID matching, request/floor/area races, and command acknowledgement behavior. Automated results are not a substitute for testing the authorized physical controller.

## Windows validation commands

From the repository root in PowerShell, with the project dependencies already installed:

```powershell
Set-Location frontend
npm test -- --runInBand
npm run build

Set-Location ..\backend
python -m pytest -q tests/test_area_control_ack.py tests/test_heatmap_live_payload.py tests/test_floor_status_retry.py
```

The complete backend suite and lint commands are `python -m pytest -q` and `npm run lint`, respectively; their current limitations are recorded above.

## Deployment and rollback

1. Back up the deployed application directory and machine-local configuration (especially `backend\environment.env`, certificates, and any local database/data files). Do not put those secrets or data files in the source ZIP.
2. Deploy the source to a staging/copy of the existing installation. Keep the existing database schema and processor configuration; no migration is required by these changes.
3. Install dependencies according to the existing Windows deployment guide. Build the frontend with `Set-Location frontend; npm ci; npm run build`.
4. Use the existing installation scripts from the deployed installation, not an unrelated process-wide kill:

   ```powershell
   .\deployment_scripts\scripts\LMS_stop.ps1
   .\deployment_scripts\scripts\LMS_start.ps1
   ```

5. Verify the app's existing local health/readiness endpoints and browser UI, then inspect live-feed reachability/freshness before operating controls. Do not infer physical device confirmation from a successful frontend build.
6. To roll back, stop the application with `LMS_stop.ps1`, restore the backed-up application directory and machine-local configuration, then start with `LMS_start.ps1`. Do not restore or alter the database unless the deployment operator has separately approved a database backup restore.

The scripts and installation paths differ by deployment. Confirm the installed paths and local deployment procedure before running them on a production host.
