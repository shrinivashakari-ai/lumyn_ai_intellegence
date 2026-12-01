import type { EnergyScopeSelection } from "../types/floor"

export function formatScopeSqftLabel(
  value: number | string | null | undefined,
): string | null {
  const amount = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(amount) || amount <= 0) return null
  return Math.round(amount).toLocaleString("en-US")
}

export function getDashboardScopeSubtitle(
  scope: EnergyScopeSelection,
  floorCount: number,
  sqftLabel: string | null,
): string | null {
  if (floorCount <= 0) return null

  const sqftPart = sqftLabel && sqftLabel !== "—" ? ` · ${sqftLabel} sqft` : ""

  if (scope.type === "all") {
    return `${floorCount} floors${sqftPart} · viewing all areas combined`
  }
  if (scope.type === "floor") {
    return `${floorCount} floors${sqftPart} · viewing ${scope.floorName}`
  }
  if (scope.type === "area") {
    return `${floorCount} floors${sqftPart} · viewing ${scope.areaName} · ${scope.floorName}`
  }
  if (scope.floorIds.length > 0 && scope.areaIds.length === 0) {
    return `${floorCount} floors${sqftPart} · viewing ${scope.floorIds.length} selected floors`
  }
  return `${floorCount} floors${sqftPart} · viewing selected areas`
}
