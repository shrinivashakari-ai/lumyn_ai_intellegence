/** Session flag set during auth-failure redirects; must not block fresh login attempts. */
export const AUTH_REDIRECT_FLAG_KEY = 'lutronRedirectInProgress';

export function clearAuthRedirectFlag() {
  try {
    sessionStorage.removeItem(AUTH_REDIRECT_FLAG_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearStaleAuthRedirectFlag(redirectInProgress) {
  if (redirectInProgress) return false;

  try {
    if (!sessionStorage.getItem(AUTH_REDIRECT_FLAG_KEY)) return false;
    sessionStorage.removeItem(AUTH_REDIRECT_FLAG_KEY);
    return true;
  } catch {
    return false;
  }
}
