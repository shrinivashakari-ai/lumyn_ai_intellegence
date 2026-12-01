/** Case-insensitive substring of the floor-plan display name only. */
export function areaNameMatchesQuery(
  displayName: string | null | undefined,
  query: string | null | undefined,
): boolean {
  const needle = String(query ?? "").trim().toLowerCase()
  if (!needle) return true
  return String(displayName ?? "").toLowerCase().includes(needle)
}
