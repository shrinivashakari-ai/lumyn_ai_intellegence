import {
  isCurrentFloorMessage,
  isNewerLiveMessage,
} from "./useHeatmapLiveStatusSync"

describe("shared heatmap live message guards", () => {
  it("accepts only floor snapshots that identify the selected floor", () => {
    expect(
      isCurrentFloorMessage(
        { areas: [{ floor_id: 7 }] },
        { selectedFloorId: 7 },
      ),
    ).toBe(true)
    expect(
      isCurrentFloorMessage(
        { floor_id: 8, areas: [{ floor_id: 8 }] },
        { selectedFloorId: 7 },
      ),
    ).toBe(false)
    expect(
      isCurrentFloorMessage({ areas: [{ id: 1 }] }, { selectedFloorId: 7 }),
    ).toBe(false)
  })

  it("rejects older sequences and timestamps while allowing newer messages", () => {
    const seen = new Map()
    const payload = { floor_id: 7 }
    const envelope = { type: "floor_light" }

    expect(isNewerLiveMessage(payload, { ...envelope, seq: 10 }, seen)).toBe(true)
    expect(isNewerLiveMessage(payload, { ...envelope, seq: 9 }, seen)).toBe(false)
    expect(isNewerLiveMessage(payload, { ...envelope, seq: 11 }, seen)).toBe(true)

    expect(
      isNewerLiveMessage(payload, {
        ...envelope,
        captured_at: "2025-01-02T00:00:00Z",
      }, seen),
    ).toBe(true)
    expect(
      isNewerLiveMessage(payload, {
        ...envelope,
        captured_at: "2025-01-01T00:00:00Z",
      }, seen),
    ).toBe(false)
  })
})
