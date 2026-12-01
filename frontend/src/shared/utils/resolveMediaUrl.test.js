import { resolveApiAssetUrl, resolveApiOrigin } from './resolveMediaUrl';

describe('local-only API media URLs', () => {
  it('uses the loopback backend for relative paths', () => {
    expect(resolveApiOrigin()).toBe('http://127.0.0.1:8000');
    expect(resolveApiAssetUrl('/floor_plans/plan.pdf'))
      .toBe('http://127.0.0.1:8000/floor_plans/plan.pdf');
  });

  it('rejects absolute URLs that would fetch from another origin', () => {
    expect(resolveApiAssetUrl('https://files.example.com/plan.pdf')).toBeNull();
    expect(resolveApiAssetUrl('http://192.168.1.10:8000/plan.pdf')).toBeNull();
  });

  it('retains the configured loopback origin', () => {
    expect(resolveApiAssetUrl('http://127.0.0.1:8000/plan.pdf'))
      .toBe('http://127.0.0.1:8000/plan.pdf');
  });

  it('normalizes localhost asset URLs to an IP literal', () => {
    expect(resolveApiAssetUrl('http://localhost:8000/plan.pdf'))
      .toBe('http://127.0.0.1:8000/plan.pdf');
  });
});
