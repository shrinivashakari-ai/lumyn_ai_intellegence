import { isLoopbackHost, resolveLocalApiUrl } from './localApiUrl';
import fs from 'node:fs';
import path from 'node:path';

describe('resolveLocalApiUrl', () => {
  it('uses the loopback API when no endpoint is configured', () => {
    expect(resolveLocalApiUrl(undefined)).toBe('http://127.0.0.1:8000');
  });

  describe('isLoopbackHost', () => {
    it.each(['localhost', '127.0.0.1', '127.255.255.254', '[::1]'])(
      'accepts loopback host %s',
      (host) => {
        expect(isLoopbackHost(host)).toBe(true);
      },
    );

    it.each(['example.com', '192.168.1.10', '::ffff:127.0.0.1'])(
      'rejects non-loopback host %s',
      (host) => {
        expect(isLoopbackHost(host)).toBe(false);
      },
    );
  });

  it.each([
    'http://127.0.0.2:8080',
    'http://[::1]:8000',
  ])('accepts a loopback endpoint: %s', (url) => {
    expect(resolveLocalApiUrl(url)).toBe(url);
  });

  it('normalizes localhost to an IP literal so it cannot invoke DNS', () => {
    expect(resolveLocalApiUrl('http://localhost:8000')).toBe('http://127.0.0.1:8000');
  });

  it.each([
    'http://example.com:8000',
    'https://127.0.0.1:8000',
    'http://user:password@127.0.0.1:8000',
    'http://127.0.0.1:8000/api',
  ])('rejects a non-local or ambiguous endpoint: %s', (url) => {
    expect(() => resolveLocalApiUrl(url)).toThrow();
  });

  it('ships a production serve CSP that permits the default local API and live socket', () => {
    const configPath = path.resolve(__dirname, '../../public/serve.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const csp = config.headers
      .flatMap(({ headers }) => headers)
      .find(({ key }) => key === 'Content-Security-Policy')?.value;
    const directives = csp.split(';').map((directive) => directive.trim());
    const styleSrc = directives.find((directive) => directive.startsWith('style-src '));
    const scriptSrc = directives.find((directive) => directive.startsWith('script-src '));

    expect(csp).toContain('connect-src \'self\' http://127.0.0.1:8000 ws://127.0.0.1:8000');
    expect(csp).toContain('img-src \'self\' data: blob: http://127.0.0.1:8000');
    expect(csp).toContain("style-src-attr 'unsafe-inline'");
    expect(directives.filter((directive) => directive.startsWith('style-src-attr '))).toHaveLength(1);
    expect(styleSrc).toContain("'self'");
    expect(styleSrc).toContain("'nonce-");
    expect(styleSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).toBe("script-src 'self'");
    expect(csp).not.toContain('__LMS_API_');
  });
});
