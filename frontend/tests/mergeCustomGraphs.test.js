import { describe, expect, it } from '@jest/globals';
import { mergeCustomGraphsAcrossVariants } from '../src/shared/dashboard/customGraphs/mergeCustomGraphs';

describe('mergeCustomGraphsAcrossVariants', () => {
  it('prefers Customized when stale variants have a different ID and title casing', () => {
    const customized = {
      id: 'canonical-id',
      name: 'energy00',
      page: 'energy',
      query_config: { dataset: 'energy_usage', metrics: [{ key: 'consumption_wh' }] },
    };
    const basic = {
      id: 'legacy-basic-id',
      name: 'Energy00',
      page: 'energy',
      api_path: '/dashboard/energy_consumption',
    };
    const advanced = { ...basic, id: 'legacy-advanced-id' };

    expect(mergeCustomGraphsAcrossVariants([[customized], [basic], [advanced]])).toEqual([
      customized,
    ]);
  });

  it('keeps same-title graphs on different dashboard pages', () => {
    const energy = { id: 'energy-id', name: 'Energy00', page: 'energy' };
    const space = { id: 'space-id', name: 'Energy00', page: 'space' };

    expect(mergeCustomGraphsAcrossVariants([[energy], [space]])).toEqual([energy, space]);
  });

  it('does not merge system widgets solely because their titles match', () => {
    const basic = { id: 'system-basic', name: 'Energy', page: 'energy', is_system: true };
    const customized = {
      id: 'system-customized',
      name: 'Energy',
      page: 'energy',
      is_system: true,
    };

    expect(mergeCustomGraphsAcrossVariants([[customized], [basic]])).toEqual([
      customized,
      basic,
    ]);
  });
});
