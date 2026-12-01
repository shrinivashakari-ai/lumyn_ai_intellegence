import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { findAlertForArea } from "./floorPlanAlerts.ts"
import type { ActiveAlertApiItem } from "../types/alert"

function makeAlert(
  location: string,
  areaId?: number,
): ActiveAlertApiItem {
  return {
    location,
    area_id: areaId,
    alert_type: "Device Not Responding",
    device_name: "Controller",
    serial_no: null,
    model_number: null,
    description: "",
    time: null,
    reported_time: null,
    solved_time: null,
    last_updated_time: null,
  }
}

describe("findAlertForArea", () => {
  it("matches alerts with processor, floor, and area path segments", () => {
    const alert = makeAlert("Aivara / 1st Floor / OPEN OFFICE")

    assert.equal(findAlertForArea("OPEN OFFICE", [alert], "1st Floor"), alert)
  })

  it("continues to match floor and area paths", () => {
    const alert = makeAlert("1st Floor / OPEN OFFICE")

    assert.equal(findAlertForArea("OPEN OFFICE", [alert], "1st Floor"), alert)
  })

  it("does not match an alert belonging to another floor", () => {
    const alert = makeAlert("Aivara / 2nd Floor / OPEN OFFICE")

    assert.equal(findAlertForArea("OPEN OFFICE", [alert], "1st Floor"), null)
  })

  it("matches by area ID when alert location is missing", () => {
    const alert = makeAlert("", 42)

    assert.equal(findAlertForArea("OPEN OFFICE", [alert], "3rd Floor", 42), alert)
  })

  it("does not match a same-named area with a different ID", () => {
    const alert = makeAlert("Aivara / 3rd Floor / OPEN OFFICE", 42)

    assert.equal(findAlertForArea("OPEN OFFICE", [alert], "3rd Floor", 43), null)
  })
})
