import {
  CANONICAL_ALERT_TYPE_ORDER,
  resolveAlertFilterOptions,
  resolveAlertFilterTriggerLabel,
  filterAlertsBySelectedTypes,
} from "./resolveAlertFilterTypes"
// eslint-disable-next-line 
import type { AlertTypeOption } from "../types/alert"

describe("resolveAlertFilterTypes", () => {
  it("returns empty options when no alerts", () => {
    expect(resolveAlertFilterOptions([], CANONICAL_ALERT_TYPE_ORDER)).toEqual([])
  })

  it("intersects loaded alert types with settings-on list", () => {
    const options = resolveAlertFilterOptions(
      [
        { alertType: "Ballast Failure" },
        { alertType: "Device Not Responding" },
      ],
      CANONICAL_ALERT_TYPE_ORDER,
    )
    expect(options).toEqual(["Device Not Responding", "Ballast Failure"])
  })

  it("empty selection shows all rows", () => {
    const rows = [
      { alertType: "Ballast Failure" },
      { alertType: "Lamp Failure" },
    ]
    expect(filterAlertsBySelectedTypes(rows, [])).toHaveLength(2)
  })

  it("trigger label follows spec", () => {
    expect(resolveAlertFilterTriggerLabel([])).toBe("Alerts Type")
    expect(resolveAlertFilterTriggerLabel(["Lamp Failure"])).toBe("Lamp Failure")
    expect(resolveAlertFilterTriggerLabel(["Lamp Failure", "Ballast Failure"])).toBe(
      "2 types selected",
    )
  })
})
