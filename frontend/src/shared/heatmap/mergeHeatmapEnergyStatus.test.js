import { mergeHeatmapEnergyStatus } from "./mergeHeatmapEnergyStatus"

describe("mergeHeatmapEnergyStatus", () => {
  it("matches by unique area ID, not duplicate display names or LEAP codes", () => {
    const state = {
      heatmapData: {
        areas: [
          { id: 11, area_id: 11, name: "Conference", code: "1" },
          { id: 22, area_id: 22, name: "Conference", code: "1" },
        ],
      },
      areaStatus: { area_id: 22, consumption: 3, savings: 4 },
    }

    mergeHeatmapEnergyStatus(state, [
      { id: 22, name: "Conference", code: "1", instantaneous_power: 8, instantaneous_max_power: 20 },
    ])

    expect(state.heatmapData.areas[0].instantaneous_power).toBeUndefined()
    expect(state.heatmapData.areas[1].instantaneous_power).toBe(8)
    expect(state.areaStatus).toMatchObject({ consumption: 8, savings: 12 })
  })

  it("preserves missing energy as unknown rather than zero", () => {
    const state = {
      heatmapData: { areas: [{ id: 11, area_id: 11, instantaneous_power: 6 }] },
      areaStatus: { area_id: 11, consumption: 6, savings: 3 },
    }

    mergeHeatmapEnergyStatus(state, [
      { id: 11, instantaneous_power: null, instantaneous_max_power: null },
    ])

    expect(state.heatmapData.areas[0].instantaneous_power).toBeNull()
    expect(state.heatmapData.areas[0].load_percentage).toBeNull()
    expect(state.areaStatus.consumption).toBe("Unknown")
    expect(state.areaStatus.savings).toBe("Unknown")
  })
})
