# Heatmap CSP Root-Cause Analysis

## Result

The current local deployment already permits inline style attributes. There was no missing `style-src-attr` directive to add:

- `frontend/public/serve.json`
- generated `frontend/build/serve.json`
- the active `http://127.0.0.1:3000/heatmap` response
- `frontend/vite.config.mjs`
- `backend/app/security_headers.py`
- `deployment_scripts/scripts/LMS_nginx.ps1`

The active policy has one `style-src-attr 'unsafe-inline'` directive, keeps `style-src 'self' 'nonce-…'`, and keeps `script-src 'self'`.

## Actual browser warning and cause

The prior browser warning named `style-src 'self' 'nonce-…'`, not `style-src-attr`. HeatMap rendered a raw, nonce-free `<style>` element containing the `searchBounce` keyframes in its React component. `style-src-attr` applies to `style=""` attributes; it does not authorize inline `<style>` blocks. The raw style element was therefore blocked as intended by the nonce-based `style-src`.

The correction moved the keyframes to same-origin variant CSS in the legacy, Basic, Advanced, and Customized HeatMap implementations. No CSP policy was weakened. Emotion/MUI cache creation continues to read the nonce from the HTML metadata and pass it to `createCache`.

## Separate observations

- The COOP warning on plain HTTP/untrusted hosts is separate from the HeatMap inline-style policy and was not changed.
- React-PDF is a fallback rendering path. The current policy permits its inline style attributes; no browser evidence tied it to the reported `style-src` block.
- The prior browser reload after the keyframe correction reported no page/console errors, had no style elements without a nonce, loaded the `searchBounce` CSS rule, and displayed floor-plan overlays. A later successful live WebSocket snapshot was separately verified; neither observation guarantees ongoing controller availability.

## Regression protection and verification

The packaged UI CSP test now verifies:

- the single `style-src-attr 'unsafe-inline'` directive is present;
- `style-src` includes same-origin and a nonce but not `'unsafe-inline'`;
- `script-src` remains exactly `'self'`.

`backend/tests/test_security_headers_csp.py` verifies the generated API-hosted UI policy has the same style-attribute allowance while preserving nonce-restricted style elements and scripts.

Commands and results:

```powershell
Set-Location frontend
npx jest --runInBand src/shared/localApiUrl.test.js
# 1 suite, 16 tests passed

Set-Location ..\backend
python -m pytest -q tests/test_security_headers_csp.py
# 1 test passed

Set-Location ..\frontend
npm run build
# Vite production build passed
```

The policy comparison also confirmed `frontend/build/serve.json` matches `frontend/public/serve.json`, and both the `/heatmap` response and `/serve.json` response expose the expected policy. No lighting commands were sent.
