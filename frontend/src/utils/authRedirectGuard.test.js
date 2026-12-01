import {
  AUTH_REDIRECT_FLAG_KEY,
  clearStaleAuthRedirectFlag,
} from './authRedirectGuard';

describe('clearStaleAuthRedirectFlag', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('clears a persisted redirect flag after the page state has reset', () => {
    sessionStorage.setItem(AUTH_REDIRECT_FLAG_KEY, '1');

    expect(clearStaleAuthRedirectFlag(false)).toBe(true);
    expect(sessionStorage.getItem(AUTH_REDIRECT_FLAG_KEY)).toBeNull();
  });

  it('preserves the flag while a redirect is active in this page', () => {
    sessionStorage.setItem(AUTH_REDIRECT_FLAG_KEY, '1');

    expect(clearStaleAuthRedirectFlag(true)).toBe(false);
    expect(sessionStorage.getItem(AUTH_REDIRECT_FLAG_KEY)).toBe('1');
  });
});
