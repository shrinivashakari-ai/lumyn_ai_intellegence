import type { AlertTypeOption } from "../types/alert"

export const CANONICAL_ALERT_TYPE_ORDER: AlertTypeOption[] = [
  "Device Not Responding",
  "Ballast Failure",
  "Lamp Failure",
  "Processor Not Responding",
  "Other Warnings",
]

function normalizeType(value: string): string {
  return value.trim().toLowerCase()
}

export function resolveAlertFilterOptions(
  alerts: ReadonlyArray<{ alertType: string }>,
  settingsOnTypes: ReadonlyArray<AlertTypeOption>,
): AlertTypeOption[] {
  const present = new Set<string>()
  for (const alert of alerts) {
    present.add(normalizeType(alert.alertType))
  }

  return settingsOnTypes.filter((type) => present.has(normalizeType(type)))
}

export function resolveAlertFilterTriggerLabel(
  selectedTypes: ReadonlyArray<AlertTypeOption>,
): string {
  if (selectedTypes.length === 0) return "Alerts Type"
  if (selectedTypes.length === 1) return selectedTypes[0]
  return `${selectedTypes.length} types selected`
}

export function filterAlertsBySelectedTypes<T extends { alertType: string }>(
  rows: T[],
  selectedTypes: ReadonlyArray<AlertTypeOption>,
): T[] {
  if (selectedTypes.length === 0) return rows
  const allowed = new Set(selectedTypes.map(normalizeType))
  return rows.filter((row) => allowed.has(normalizeType(row.alertType)))
}

export function toggleAlertTypeSelection(
  selected: ReadonlyArray<AlertTypeOption>,
  type: AlertTypeOption,
  checked: boolean,
): AlertTypeOption[] {
  const set = new Set(selected)
  if (checked) set.add(type)
  else set.delete(type)
  return CANONICAL_ALERT_TYPE_ORDER.filter((option) => set.has(option))
}
