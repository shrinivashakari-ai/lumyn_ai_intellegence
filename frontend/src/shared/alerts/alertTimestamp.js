export function formatAlertReportedTimestamp(alert) {
  const value = alert?.reported_at || alert?.reported_time;
  if (!value) return 'Reported time unavailable';

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}
