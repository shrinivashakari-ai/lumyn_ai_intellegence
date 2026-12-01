import { normalizeRankingPayload } from './customDashboardApi';

describe('normalizeRankingPayload', () => {
  it('omits inactive ranking options from query payloads', () => {
    expect(
      normalizeRankingPayload({
        enabled: false,
        direction: 'highest',
        limit: null,
      })
    ).toBeUndefined();
  });

  it('preserves enabled ranking options', () => {
    expect(
      normalizeRankingPayload({
        enabled: true,
        direction: 'asc',
        limit: 10,
      })
    ).toEqual({
      enabled: true,
      direction: 'asc',
      limit: 10,
    });
  });
});
