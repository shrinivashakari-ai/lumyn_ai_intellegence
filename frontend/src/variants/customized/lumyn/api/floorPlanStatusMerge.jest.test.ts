import type { FloorPlanArea } from "../types/floorPlan"
import { mergeLightStatusIntoAreas, mergeOccupancyStatusIntoAreas } from "./floorPlan"

const area = (overrides: Partial<FloorPlanArea> = {}): FloorPlanArea => ({
  id: 11,
  name: "Meeting Room",
  code: "M1",
  coordinates: [[{ x: 0, y: 0 }]],
  lightStatus: "on",
  lightLevel: 70,
  occupancyStatus: "Occupied",
  loadPercentage: 55,
  processorReachable: true,
  ...overrides,
})

describe("floor status merge", () => {
  it("clears retained light values when the current live response has no area rows", () => {
    const [merged] = mergeLightStatusIntoAreas([area()], [])

    expect(merged).toMatchObject({
      lightStatus: null,
      lightLevel: null,
      processorReachable: null,
      coordinates: [[{ x: 0, y: 0 }]],
    })
  })

  it("clears retained occupancy values when the current response has no area rows", () => {
    const [merged] = mergeOccupancyStatusIntoAreas([area()], [])

    expect(merged).toMatchObject({
      occupancyStatus: null,
      processorReachable: null,
      coordinates: [[{ x: 0, y: 0 }]],
    })
  })

  it("keeps explicit unknown values instead of restoring prior status", () => {
    const [merged] = mergeLightStatusIntoAreas(
      [area()],
      [area({ lightStatus: null, lightLevel: null, processorReachable: false })],
    )

    expect(merged.lightStatus).toBeNull()
    expect(merged.lightLevel).toBeNull()
    expect(merged.processorReachable).toBe(false)
  })
})