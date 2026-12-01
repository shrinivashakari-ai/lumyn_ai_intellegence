import { beforeEach, describe, expect, it } from '@jest/globals';
import {
  isCustomGraphVisible,
  setCustomGraphVisible,
} from '../src/shared/dashboard/customGraphs/customGraphVisibility';

describe('custom graph visibility across UI variants', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shares visibility changes across Basic, Advanced, and Customized', () => {
    setCustomGraphVisible('customized', 'energy', 'graph-1', false);

    expect(isCustomGraphVisible('customized', 'energy', 'graph-1')).toBe(false);
    expect(isCustomGraphVisible('basic', 'energy', 'graph-1')).toBe(false);
    expect(isCustomGraphVisible('advanced', 'energy', 'graph-1')).toBe(false);
  });

  it('migrates existing conflicting settings with Customized taking precedence', () => {
    localStorage.setItem(
      'customGraphVisibility_basic',
      JSON.stringify({ energy: { 'custom_graph:graph-1': true }, space: {} })
    );
    localStorage.setItem(
      'customGraphVisibility_advanced',
      JSON.stringify({ energy: { 'custom_graph:graph-1': true }, space: {} })
    );
    localStorage.setItem(
      'widgetVisibility_customized',
      JSON.stringify({ energy: { 'custom_graph:graph-1': false }, space: {} })
    );

    expect(isCustomGraphVisible('basic', 'energy', 'graph-1')).toBe(false);
    expect(isCustomGraphVisible('advanced', 'energy', 'graph-1')).toBe(false);
  });
});
