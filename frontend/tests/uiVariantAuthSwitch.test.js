import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { prepareAuthForVariantSwitch } from '../src/utils/uiVariant';

function tokenWithExpiry(exp) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64');
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64');
  return `${header}.${payload}.signature`;
}

describe('prepareAuthForVariantSwitch', () => {
  const originalLocalStorage = global.localStorage;

  beforeEach(() => {
    const values = new Map();
    Object.defineProperty(global, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key),
        clear: () => values.clear(),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(global, 'localStorage', {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it('does not replace a valid canonical token with a stale access_token', () => {
    const validToken = tokenWithExpiry(Math.floor(Date.now() / 1000) + 3600);
    const staleToken = tokenWithExpiry(Math.floor(Date.now() / 1000) - 60);
    localStorage.setItem('lutron', validToken);
    localStorage.setItem('access_token', staleToken);
    localStorage.setItem('role', 'Superadmin');

    prepareAuthForVariantSwitch('advanced');

    expect(localStorage.getItem('lutron')).toBe(validToken);
    expect(localStorage.getItem('access_token')).toBe(validToken);
  });

  it('recovers a valid access_token when the canonical token is stale', () => {
    const validToken = tokenWithExpiry(Math.floor(Date.now() / 1000) + 3600);
    const staleToken = tokenWithExpiry(Math.floor(Date.now() / 1000) - 60);
    localStorage.setItem('lutron', staleToken);
    localStorage.setItem('access_token', validToken);
    localStorage.setItem('role', 'Superadmin');

    prepareAuthForVariantSwitch('customized');

    expect(localStorage.getItem('lutron')).toBe(validToken);
    expect(localStorage.getItem('access_token')).toBe(validToken);
  });
});
