import { formatAlertReportedTimestamp } from './alertTimestamp';

describe('formatAlertReportedTimestamp', () => {
  it('formats the canonical ISO report time in the browser local timezone', () => {
    const alert = {
      reported_at: '2026-11-26T11:27:47+00:00',
      reported_time: '26-11-2026 11.27',
    };

    expect(formatAlertReportedTimestamp(alert)).toBe(
      new Date(alert.reported_at).toLocaleString(),
    );
  });

  it('preserves the legacy formatted report time when no ISO value is available', () => {
    expect(
      formatAlertReportedTimestamp({ reported_time: '26-11-2026 11.27' }),
    ).toBe('26-11-2026 11.27');
  });

  it('does not substitute the alert update time for a missing report time', () => {
    expect(
      formatAlertReportedTimestamp({ time: '26-11-2026 11.27' }),
    ).toBe('Reported time unavailable');
  });
});
