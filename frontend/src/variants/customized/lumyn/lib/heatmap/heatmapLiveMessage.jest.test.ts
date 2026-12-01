import {
  createLiveOrderGuard,
  isLastKnownMessage,
  normalizeHeatmapLiveMessage,
  resolveLiveFreshness,
  LIVE_STALE_AFTER_MS,
  type HeatmapLiveMessage,
} from "./heatmapLiveMessage"

describe("normalizeHeatmapLiveMessage", () => {
  const meta = { source: "live", live: true, seq: 5, captured_at: "2025-01-01T00:00:00Z" }

  it("flattens the backend's nested payload (floor_light) and keeps metadata", () => {
    const msg = normalizeHeatmapLiveMessage({
      type: "floor_light",
      payload: { status: "success", floor_id: 3, areas: [{ id: 1, light_status: true }] },
      ...meta,
      processor_reachable: true,
    }) as Extract<HeatmapLiveMessage, { type: "floor_light" }>

    expect(msg.areas).toEqual([{ id: 1, light_status: true }])
    expect(msg.floor_id).toBe(3)
    expect(msg.seq).toBe(5)
    expect(msg.source).toBe("live")
    expect(msg.processor_reachable).toBe(true)
  })

  it("still accepts the legacy flat shape", () => {
    const msg = normalizeHeatmapLiveMessage({
      type: "floor_light",
      floor_id: 3,
      areas: [{ id: 1, light_status: false, light_level: 0 }],
    }) as Extract<HeatmapLiveMessage, { type: "floor_light" }>
    expect(msg.areas).toHaveLength(1)
  })

  it("handles nested and flat area_status", () => {
    const nested = normalizeHeatmapLiveMessage({
      type: "area_status",
      payload: { area_id: 9, light_status: "On" },
    }) as Extract<HeatmapLiveMessage, { type: "area_status" }>
    expect(nested.area_id).toBe(9)

    const flat = normalizeHeatmapLiveMessage({ type: "area_status", area_id: 4 }) as Extract<
      HeatmapLiveMessage,
      { type: "area_status" }
    >
    expect(flat.area_id).toBe(4)
  })

  it("rejects malformed or unknown messages", () => {
    expect(normalizeHeatmapLiveMessage(null)).toBeNull()
    expect(normalizeHeatmapLiveMessage({ type: "nope" })).toBeNull()
    expect(normalizeHeatmapLiveMessage({ type: "floor_light", payload: {} })).toBeNull()
    expect(normalizeHeatmapLiveMessage({ type: "area_status", payload: {} })).toBeNull()
  })

  it("passes control messages through", () => {
    expect(normalizeHeatmapLiveMessage({ type: "ping" })).toEqual({ type: "ping" })
  })
})

describe("isLastKnownMessage", () => {
  it("labels cache as last-known, never live", () => {
    expect(isLastKnownMessage({ source: "last_known" })).toBe(true)
    expect(isLastKnownMessage({ live: false })).toBe(true)
    expect(isLastKnownMessage({ source: "live", live: true })).toBe(false)
  })
})

describe("createLiveOrderGuard", () => {
  const msg = (extra: Record<string, unknown>): HeatmapLiveMessage =>
    ({ type: "floor_light", floor_id: 1, areas: [], ...extra }) as HeatmapLiveMessage

  it("drops older and duplicate sequence numbers per stream", () => {
    const guard = createLiveOrderGuard()
    expect(guard.accept(msg({ seq: 10 }))).toBe(true)
    expect(guard.accept(msg({ seq: 9 }))).toBe(false)
    expect(guard.accept(msg({ seq: 10 }))).toBe(false)
    expect(guard.accept(msg({ seq: 11 }))).toBe(true)
  })

  it("tracks streams independently (floor / type)", () => {
    const guard = createLiveOrderGuard()
    expect(guard.accept(msg({ seq: 10 }))).toBe(true)
    expect(guard.accept({ ...msg({ seq: 3 }), floor_id: 2 } as HeatmapLiveMessage)).toBe(true)
    expect(guard.accept({ ...msg({ seq: 3 }), type: "floor_occupancy" } as HeatmapLiveMessage)).toBe(true)
  })

  it("falls back to captured_at when seq is missing", () => {
    const guard = createLiveOrderGuard()
    expect(guard.accept(msg({ captured_at: "2025-01-01T00:00:10Z" }))).toBe(true)
    expect(guard.accept(msg({ captured_at: "2025-01-01T00:00:05Z" }))).toBe(false)
    expect(guard.accept(msg({ captured_at: "2025-01-01T00:00:20Z" }))).toBe(true)
  })

  it("accepts messages that cannot be ordered", () => {
    const guard = createLiveOrderGuard()
    expect(guard.accept(msg({}))).toBe(true)
    expect(guard.accept(msg({}))).toBe(true)
  })

  it("reset allows a restarted backend's lower sequence", () => {
    const guard = createLiveOrderGuard()
    guard.accept(msg({ seq: 50 }))
    guard.reset()
    expect(guard.accept(msg({ seq: 1 }))).toBe(true)
  })
})

describe("resolveLiveFreshness", () => {
  const base = {
    connected: true,
    everConnected: true,
    lastLiveAt: 1_000_000,
    lastMessageWasLastKnown: false,
    processorReachable: true as boolean | null,
    now: 1_000_000 + 1000,
  }

  it("is live only with a connected socket and a fresh live message", () => {
    expect(resolveLiveFreshness(base)).toBe("live")
  })

  it("is stale when no message arrived within the threshold", () => {
    expect(resolveLiveFreshness({ ...base, now: base.lastLiveAt + LIVE_STALE_AFTER_MS + 1 })).toBe("stale")
  })

  it("is disconnected when the socket is down or the processor unreachable", () => {
    expect(resolveLiveFreshness({ ...base, connected: false })).toBe("disconnected")
    expect(resolveLiveFreshness({ ...base, processorReachable: false })).toBe("disconnected")
  })

  it("never reports live for last-known data", () => {
    expect(resolveLiveFreshness({ ...base, lastMessageWasLastKnown: true })).toBe("last_known")
    expect(
      resolveLiveFreshness({
        ...base,
        connected: false,
        lastMessageWasLastKnown: true,
      }),
    ).toBe("last_known")
  })

  it("is connecting before any evidence", () => {
    expect(resolveLiveFreshness({ ...base, connected: false, everConnected: false })).toBe("connecting")
    expect(resolveLiveFreshness({ ...base, lastLiveAt: null })).toBe("connecting")
  })

  it("unknown processor reachability does not force disconnected", () => {
    expect(resolveLiveFreshness({ ...base, processorReachable: null })).toBe("live")
  })
})
