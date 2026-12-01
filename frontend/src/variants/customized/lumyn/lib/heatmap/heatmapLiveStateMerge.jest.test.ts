import type { FloorPlanArea } from "../../types/floorPlan"
import {
  mergeLiveLightIntoAreas,
  mergeLiveOccupancyIntoAreas,
  patchAreaLiveFields,
} from "./heatmapLiveStateMerge"

const area = (overrides: Partial<FloorPlanArea> = {}): FloorPlanArea => ({
  id: 1,
  name: "A",
  code: "A1",
  coordinates: [],
  lightStatus: "on",
  lightLevel: 80,
  occupancyStatus: "Occupied",
  loadPercentage: null,
  ...overrides,
})

describe("heatmapLiveStateMerge", () => {
  it("applies a confirmed ON reading", () => {
    const [next] = mergeLiveLightIntoAreas(
      [area({ lightStatus: "off", lightLevel: 0 })],
      [{ id: 1, light_status: true, light_level: 60 }],
    )
    expect(next.lightStatus).toBe("on")
    expect(next.lightLevel).toBe(60)
  })

  it("keeps an actual OFF with level 0 as OFF", () => {
    const [next] = mergeLiveLightIntoAreas(
      [area()],
      [{ id: 1, light_status: false, light_level: 0 }],
    )
    expect(next.lightStatus).toBe("off")
    expect(next.lightLevel).toBe(0)
  })

  it("renders null light_status/light_level as unknown, not OFF and not the previous ON", () => {
    const [next] = mergeLiveLightIntoAreas(
      [area({ lightStatus: "on", lightLevel: 80 })],
      [{ id: 1, light_status: null, light_level: null }],
    )
    expect(next.lightStatus).toBeNull()
    expect(next.lightLevel).toBeNull()
  })

  it("leaves areas without a patch untouched (full-floor and incremental)", () => {
    const areas = [area({ id: 1 }), area({ id: 2, lightStatus: "off", lightLevel: 0 })]
    const merged = mergeLiveLightIntoAreas(areas, [{ id: 2, light_status: true, light_level: 100 }])
    expect(merged[0]).toBe(areas[0])
    expect(merged[1].lightStatus).toBe("on")
  })

  it("clears readings when a full-floor live snapshot has no area rows", () => {
    const merged = mergeLiveLightIntoAreas(
      [area(), area({ id: 2, lightStatus: "off", lightLevel: 0 })],
      [],
    )
    expect(merged.map(({ lightStatus, lightLevel, processorReachable }) => ({
      lightStatus,
      lightLevel,
      processorReachable,
    }))).toEqual([
      { lightStatus: null, lightLevel: null, processorReachable: null },
      { lightStatus: null, lightLevel: null, processorReachable: null },
    ])
  })

  it("does not change light fields when the patch has no light_status", () => {
    const next = patchAreaLiveFields(area(), { id: 1, occupancy_status: "Unoccupied" })
    expect(next.lightStatus).toBe("on")
    expect(next.lightLevel).toBe(80)
    expect(next.occupancyStatus).toBe("Unoccupied")
  })

  it("keeps unknown occupancy as null and never converts it to Unoccupied", () => {
    const [next] = mergeLiveOccupancyIntoAreas(
      [area({ occupancyStatus: null })],
      [{ id: 1, occupancy_status: "Unknown" }],
    )
    expect(next.occupancyStatus).toBeNull()
  })

  it("clears stale occupancy when an empty floor snapshot arrives", () => {
    const [next] = mergeLiveOccupancyIntoAreas(
      [area({ occupancyStatus: "Occupied" })],
      [],
    )
    expect(next.occupancyStatus).toBeNull()
  })

  it("propagates processor_reachable=false without turning light off", () => {
    const next = patchAreaLiveFields(area(), { id: 1, processor_reachable: false })
    expect(next.processorReachable).toBe(false)
    expect(next.lightStatus).toBe("on")
  })
})
