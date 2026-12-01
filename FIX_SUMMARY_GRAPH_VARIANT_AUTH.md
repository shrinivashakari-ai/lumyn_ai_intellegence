# Lumyn cross-variant graph and authentication fixes

## Graph consistency

- `backend/app/custom_dashboard/persistence_service.py`
  - Customized is the canonical graph source whenever a cross-variant copy exists, even if a legacy Basic/Advanced row has a later timestamp.
  - Shared widget listing deduplicates old non-system graph copies by owner, dashboard page, dashboard slug, and case/whitespace-normalized title, including records that have different external IDs.
  - Edits resolve title aliases to the canonical Customized row.
  - Editing/renaming or deleting a graph disables stale same-logical-graph aliases so older rows cannot reappear.
- `frontend/src/shared/dashboard/customGraphs/customWidgetStorage.js`
  - The localStorage fallback explicitly reads Customized first and uses a shared graph merge helper.
- `frontend/src/shared/dashboard/customGraphs/mergeCustomGraphs.js`
  - Legacy localStorage copies with different IDs but the same normalized title/page resolve to the Customized copy. Widgets on different pages and system widgets are kept separate.
- Regression tests cover same-ID duplicates, title aliases with different IDs/casing, Customized source-of-truth precedence, page isolation, and system-widget isolation.

## Authentication continuity

- `frontend/src/utils/uiVariant.js`
  - Variant switching validates token candidates and prefers the valid canonical `lutron` token. A stale `access_token` must not overwrite a valid session token.
- `frontend/tests/uiVariantAuthSwitch.test.js`
  - Covers token precedence and session preservation during variant switching.

## Validation performed

- Python syntax compilation passed for the modified persistence service and tests.
- Backend graph-selection regression tests: 5 passed using a lightweight database Base bootstrap; the normal PostgreSQL test bootstrap cannot collect in this environment because `psycopg2` is not installed.
- Frontend merge helper syntax checks and direct smoke checks passed.
- Jest, full frontend lint, and production build have not been run because `frontend/node_modules` is not present.

## Before deployment

1. Rebuild frontend assets from `frontend` after installing the locked dependencies (`npm ci`, then `npm run build`).
2. Run the normal backend tests in the project's configured PostgreSQL environment with its declared dependencies installed.
3. Verify the Energy00 graph across Basic, Advanced, and Customized with the same logged-in user, site, date, and floor selections.

No schema migration is included. Legacy duplicate rows are hidden by canonical listing and disabled on subsequent edit/delete operations.
