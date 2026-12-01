/**
 * The JWT now lives in an HttpOnly cookie, so API fetch() calls must send credentials.
 * Axios instances set withCredentials; this gives raw fetch() the same default.
 */
export function installCredentialedFetch() {
  if (typeof window === 'undefined' || window.__lutronFetchPatched || !window.fetch) return;
  window.__lutronFetchPatched = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (init && init.credentials) return nativeFetch(input, init);
    return nativeFetch(input, { ...(init || {}), credentials: 'include' });
  };
}
