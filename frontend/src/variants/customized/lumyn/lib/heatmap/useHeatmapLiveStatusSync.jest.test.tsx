import { renderHook, act } from "@testing-library/react"
import type { FloorPlanArea } from "../../types/floorPlan"
import { normalizeHeatmapLiveMessage } from "./heatmapLiveMessage"

type Handlers = {
  onMessage: (msg: unknown) => void
  onOpen?: () => void
  onClose?: () => void
}
let handlers: Handlers | null = null
let socket: { readyState: number; close: jest.Mock; send: jest.Mock } | null = null

// The esbuild transform does not hoist jest.mock, so mock before requiring the hook.
jest.doMock("./heatmapLiveSocket", () => ({
  buildHeatmapLiveSocketUrl: () => "ws://test/ws/heatmap/live?floor_id=1",
  connectHeatmapLiveSocket: (_url: string, h: Handlers) => {
    handlers = h
    socket = { readyState: 1, close: jest.fn(), send: jest.fn() }
    return socket
  },
}))
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useHeatmapLiveStatusSync, resetHeatmapLiveUnavailable } = require("./useHeatmapLiveStatusSync")

// The real socket normalizes before dispatching; mimic that so the hook sees flat messages.
const deliver = (raw: unknown) => {
  const msg = normalizeHeatmapLiveMessage(raw)
  act(() => handlers?.onMessage(msg))
}

const area = (id: number, lightStatus: "on" | "off" | null, lightLevel: number | null): FloorPlanArea => ({
  id,
  name: `A${id}`,
  code: `A${id}`,
  coordinates: [],
  lightStatus,
  lightLevel,
  occupancyStatus: null,
  loadPercentage: null,
})

function setup(opts: {
  canApplyFullFloorCachePush?: () => boolean
  selectedAreaId?: number | null
  floorId?: number
  viewMode?: "light" | "occupancy"
} = {}) {
  resetHeatmapLiveUnavailable()
  let areas: FloorPlanArea[] = [area(1, "off", 0), area(2, "off", 0), area(3, "on", 50)]
  const setAreas = (updater: (p: FloorPlanArea[]) => FloorPlanArea[]) => {
    areas = updater(areas)
  }
  const onLiveMessage = jest.fn()
  const hook = renderHook(({ floorId, selectedAreaId, viewMode }) =>
    useHeatmapLiveStatusSync({
      enabled: true,
      floorId,
      selectedAreaId,
      viewMode,
      setAreas,
      onLiveMessage,
      canApplyFullFloorCachePush: opts.canApplyFullFloorCachePush ?? (() => false),
    }),
    {
      initialProps: {
        floorId: opts.floorId ?? 1,
        selectedAreaId: opts.selectedAreaId ?? null,
        viewMode: opts.viewMode ?? "light",
      },
    },
  )
  return { get: () => areas, onLiveMessage, hook }
}

const floorLight = (seq: number, areas: unknown[], extra: Record<string, unknown> = {}) => ({
  type: "floor_light",
  payload: { status: "success", floor_id: 1, areas },
  source: "live",
  live: true,
  seq,
  captured_at: "2025-01-01T00:00:00Z",
  ...extra,
})

describe("useHeatmapLiveStatusSync (customized Lumyn)", () => {
  beforeEach(() => {
    handlers = null
    socket = null
  })

  it("subscribes on open and updates the subscription when floor, area, or mode changes", () => {
    const s = setup({ selectedAreaId: 1 })
    act(() => handlers?.onOpen?.())
    expect(socket?.send).toHaveBeenLastCalledWith(
      JSON.stringify({
        action: "subscribe",
        floor_id: 1,
        area_id: 1,
        display_mode: "Light",
      }),
    )

    act(() => s.hook.rerender({ floorId: 1, selectedAreaId: 2, viewMode: "light" }))
    expect(socket?.send).toHaveBeenLastCalledWith(
      JSON.stringify({
        action: "subscribe",
        floor_id: 1,
        area_id: 2,
        display_mode: "Light",
      }),
    )

    act(() => s.hook.rerender({ floorId: 2, selectedAreaId: 3, viewMode: "occupancy" }))
    act(() => handlers?.onOpen?.())
    expect(socket?.send).toHaveBeenLastCalledWith(
      JSON.stringify({
        action: "subscribe",
        floor_id: 2,
        area_id: 3,
        display_mode: "Occupancy",
      }),
    )
  })

  it("ignores an old-floor message immediately after switching floors", () => {
    const s = setup()
    act(() => s.hook.rerender({ floorId: 2, selectedAreaId: null, viewMode: "light" }))
    deliver({
      type: "floor_light",
      floor_id: 1,
      areas: [{ id: 1, light_status: true, light_level: 90 }],
      source: "live",
      live: true,
      seq: 1,
    })
    expect(s.get()[0].lightStatus).toBe("off")
    expect(s.onLiveMessage).not.toHaveBeenCalled()
  })

  it("applies nested-payload full-floor live snapshots even when full-floor cache pushes are disallowed", () => {
    const s = setup()
    deliver(
      floorLight(1, [
        { id: 1, light_status: true, light_level: 90 },
        { id: 2, light_status: true, light_level: 40 },
        { id: 3, light_status: false, light_level: 0 },
      ]),
    )
    expect(s.get().map((a) => a.lightStatus)).toEqual(["on", "on", "off"])
    expect(s.onLiveMessage).toHaveBeenCalledWith(
      expect.objectContaining({ lastKnown: false, capturedAt: "2025-01-01T00:00:00Z" }),
    )
  })

  it("applies incremental single-area updates", () => {
    const s = setup()
    deliver(floorLight(1, [{ id: 2, light_status: true, light_level: 70 }]))
    expect(s.get()[1].lightStatus).toBe("on")
    expect(s.get()[0].lightStatus).toBe("off")
  })

  it("drops older / out-of-order messages", () => {
    const s = setup()
    deliver(floorLight(5, [{ id: 1, light_status: true, light_level: 90 }]))
    deliver(floorLight(4, [{ id: 1, light_status: false, light_level: 0 }]))
    expect(s.get()[0].lightStatus).toBe("on")
  })

  it("ignores snapshots for floors other than the selected floor", () => {
    const s = setup()
    deliver({
      ...floorLight(1, [{ id: 1, floor_id: 2, light_status: true, light_level: 90 }]),
      payload: {
        status: "success",
        floor_id: 2,
        areas: [{ id: 1, floor_id: 2, light_status: true, light_level: 90 }],
      },
    })
    expect(s.get()[0].lightStatus).toBe("off")
    expect(s.onLiveMessage).not.toHaveBeenCalled()
  })

  it("accepts a restarted backend's lower sequence after the socket reconnects", () => {
    const s = setup()
    act(() => handlers?.onOpen?.())
    deliver(floorLight(500, [{ id: 1, light_status: true, light_level: 90 }]))
    deliver(floorLight(499, [{ id: 1, light_status: false, light_level: 0 }]))
    expect(s.get()[0].lightStatus).toBe("on")

    act(() => handlers?.onClose?.())
    act(() => handlers?.onOpen?.())
    deliver(floorLight(1, [{ id: 1, light_status: false, light_level: 0 }]))
    expect(s.get()[0].lightStatus).toBe("off")
  })

  it("keeps missing readings unknown instead of OFF", () => {
    const s = setup()
    deliver(floorLight(1, [{ id: 3, light_status: null, light_level: null }]))
    expect(s.get()[2].lightStatus).toBeNull()
    expect(s.get()[2].lightLevel).toBeNull()
  })

  it("keeps an actual OFF with level 0 as OFF", () => {
    const s = setup()
    deliver(floorLight(1, [{ id: 3, light_status: false, light_level: 0 }]))
    expect(s.get()[2].lightStatus).toBe("off")
  })

  it("suppresses last-known full-floor dumps when not allowed and reports nothing as live", () => {
    const s = setup()
    deliver(
      floorLight(
        1,
        [
          { id: 1, light_status: true, light_level: 90 },
          { id: 2, light_status: true, light_level: 90 },
        ],
        { source: "last_known", live: false },
      ),
    )
    expect(s.get()[0].lightStatus).toBe("off")
    expect(s.onLiveMessage).not.toHaveBeenCalled()
  })

  it("accepts the legacy flat shape too", () => {
    const s = setup()
    deliver({
      type: "floor_light",
      floor_id: 1,
      areas: [{ id: 1, light_status: true, light_level: 50 }],
    })
    expect(s.get()[0].lightStatus).toBe("on")
  })

  it("reports processor_reachable=false so the UI can show Disconnected", () => {
    const s = setup()
    deliver(floorLight(1, [{ id: 1, light_status: null, light_level: null }], { processor_reachable: false }))
    expect(s.onLiveMessage).toHaveBeenCalledWith(expect.objectContaining({ processorReachable: false }))
  })

  it("applies nested area_status", () => {
    const s = setup({ selectedAreaId: 2 })
    deliver({
      type: "area_status",
      payload: {
        area_id: 2,
        floor_id: 1,
        light_status: true,
        light_level: 100,
      },
      source: "live",
      seq: 1,
    })
    expect(s.get()[1].lightStatus).toBe("on")
  })

  it("does not apply a live area status for a different selected area", () => {
    const s = setup({ selectedAreaId: 1 })
    deliver({
      type: "area_status",
      payload: { area_id: 2, floor_id: 1, light_status: true, light_level: 100 },
      source: "live",
      seq: 1,
    })
    expect(s.get()[1].lightStatus).toBe("off")
    expect(s.onLiveMessage).not.toHaveBeenCalled()
  })
})
