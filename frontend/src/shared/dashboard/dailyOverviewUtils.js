export function getDailyOverviewKind(date) {
  const hour = date.getHours()
  if (hour >= 6 && hour < 12) return 'morning'
  if (hour >= 18) return 'evening'
  return null
}

export function getDailyOverviewStorageKey(userId, kind, date) {
  const dateKey = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
  const userKey = encodeURIComponent(userId || 'default')
  return `dashboard-daily-overview:${userKey}:${dateKey}:${kind}`
}
