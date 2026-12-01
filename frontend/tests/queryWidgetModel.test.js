import { describe, expect, it } from '@jest/globals';
import {
  DEFAULT_WIDGET_TIME_RANGE,
  normalizeSemanticWidgetConfig,
  resolveSavedTimeRange,
} from '../src/shared/customDashboard/queryWidgetModel';
import { createInitialBuilderState } from '../src/shared/customDashboard/widgetBuilderState';

describe('custom widget default time range', () => {
  const now = new Date(2026, 9, 27, 12);

  it('defaults the builder and missing saved ranges to This Day', () => {
    expect(createInitialBuilderState().comparison.time.range).toBe('this-day');
    expect(DEFAULT_WIDGET_TIME_RANGE).toBe('this-day');
    expect(resolveSavedTimeRange(null, now)).toEqual({
      from: '2026-10-27',
      to: '2026-10-27',
    });
  });

  it('adds This Day to legacy widgets with no saved range', () => {
    const widget = {
      query_config: {
        dataset: 'energy_usage',
        filter_sources: { time: 'custom' },
      },
    };

    expect(normalizeSemanticWidgetConfig(widget).query_config.time_range).toEqual({
      preset: 'this-day',
    });
  });

  it('preserves an explicitly configured chart-specific range', () => {
    const widget = {
      query_config: {
        dataset: 'energy_usage',
        filter_sources: { time: 'custom' },
        time_range: { preset: 'this-month' },
      },
    };

    expect(normalizeSemanticWidgetConfig(widget)).toBe(widget);
    expect(resolveSavedTimeRange(widget.query_config.time_range, now)).toEqual({
      from: '2026-10-01',
      to: '2026-10-27',
    });
  });
});
