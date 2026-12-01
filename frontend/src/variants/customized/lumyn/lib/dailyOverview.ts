import { toISODate } from "./energyPeriod"

export type DailyOverviewKind = "morning" | "evening"

export function getDailyOverviewKind(now: Date): DailyOverviewKind | null {
  const hour = now.getHours()
  if (hour >= 6 && hour < 12) return "morning"
  if (hour >= 18) return "evening"
  return null
}

export function getDailyOverviewStorageKey(
  userName: string | null | undefined,
  kind: DailyOverviewKind,
  now: Date,
): string {
  const user = userName?.trim().toLowerCase() || "default"
  return `dashboard-daily-overview:${encodeURIComponent(user)}:${toISODate(now)}:${kind}`
}

export function isSameLocalDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  )
}
