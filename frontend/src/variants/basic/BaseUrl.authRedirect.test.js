import { BaseUrl } from './BaseUrl';
import { AUTH_REDIRECT_FLAG_KEY } from '../../utils/authRedirectGuard';

describe('basic API auth redirect recovery', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/intelligence');
    const payload = btoa(JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 60,
    }));
    localStorage.setItem('lutron', `header.${payload}.signature`);
  });

  it('retries protected requests after recovering a stale persisted redirect flag', async () => {
    sessionStorage.setItem(AUTH_REDIRECT_FLAG_KEY, '1');

    const response = await BaseUrl.get('/intelligence/overview', {
      adapter: (config) => Promise.resolve({
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
    });

    expect(response.data).toEqual({ ok: true });
    expect(sessionStorage.getItem(AUTH_REDIRECT_FLAG_KEY)).toBeNull();
    expect(response.config.headers.Authorization).toMatch(/^Bearer /);
  });
});
