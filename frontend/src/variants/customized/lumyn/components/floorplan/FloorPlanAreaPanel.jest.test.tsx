import { act, render, waitFor } from "@testing-library/react"
import type { AreaFullStatus } from "../../types/areaControl"
import type { FloorPlanArea } from "../../types/floorPlan"

const mockFetchAreaPanelData = jest.fn()

jest.doMock("../../api/areaControl", () => ({
  fetchAreaPanelData: mockFetchAreaPanelData,
  createInitialPanelStatus: (area: FloorPlanArea) => ({
    status: "success",
    floor_id: 0,
    area_id: area.id,
    area_name: area.name,
    area_code: area.code,
    light_status: "Unknown",
    occupancy_status: "Unknown",
    active_scene: null,
    area_scenes: [],
    zones: [],
    consumption: "Unknown",
    savings: "Unknown",
    energy_source: "unknown",
    energy_captured_at: null,
  }),
  formatAreaCode: (code: string) => code,
  mapPanelDetailToFloorLight: () => ({ lightStatus: "on", lightLevel: 75 }),
}))

jest.doMock("../../contexts/AuthProfileContext", () => ({
  usePermissions: () => ({ role: "user", session: null }),
}))

jest.doMock("../../lib/permissions", () => ({
  canControlFloor: () => false,
  canEditFloor: () => false,
  isAdminOrAbove: () => false,
  isSuperadmin: () => false,
}))

jest.doMock("../../lib/heatmap/heatmapSceneStatusDedupe", () => ({
  clearSceneStatusDedupeForArea: jest.fn(),
  fetchSceneStatusDeduped: jest.fn(),
}))

for (const component of [
  "FloorPlanAreaApplyConfirmDialog",
  "FloorPlanAreaApplySuccessToast",
  "FloorPlanAreaConfigurationConfirmDialog",
  "FloorPlanAreaConfigurationDialog",
  "FloorPlanAreaRenameDialog",
  "FloorPlanShadesPanel",
]) {
  jest.doMock(`./${component}`, () => ({ [component]: () => null }))
}

jest.doMock("./FloorPlanIconTooltip", () => ({
  FloorPlanIconTooltip: ({ children }: { children: unknown }) => children,
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { FloorPlanAreaPanel } = require("./FloorPlanAreaPanel") as typeof import("./FloorPlanAreaPanel")

function area(id: number, name: string): FloorPlanArea {
  return {
    id,
    name,
    code: `A${id}`,
    coordinates: [],
    lightStatus: null,
    lightLevel: null,
    occupancyStatus: null,
    loadPercentage: null,
  }
}

function details(areaId: number, floorId: number): AreaFullStatus {
  return {
    status: "success",
    area_id: areaId,
    floor_id: floorId,
    area_name: `Area ${areaId}`,
    area_code: `A${areaId}`,
    light_status: "On",
    occupancy_status: "Unknown",
    active_scene: null,
    area_scenes: [],
    zones: [],
    consumption: "Unknown",
    savings: "Unknown",
    energy_source: "unknown",
    energy_captured_at: null,
  }
}

describe("FloorPlanAreaPanel request identity", () => {
  beforeEach(() => {
    mockFetchAreaPanelData.mockReset()
  })

  it("aborts and ignores a late result from the previously selected floor", async () => {
    const pending: Array<{ resolve: (value: AreaFullStatus) => void }> = []
    mockFetchAreaPanelData.mockImplementation(
      () => new Promise<AreaFullStatus>((resolve) => pending.push({ resolve })),
    )
    const onMapStatusSync = jest.fn()

    const panel = render(
      <FloorPlanAreaPanel
        area={area(11, "Floor A area")}
        floorId={1}
        generation={1}
        onClose={jest.fn()}
        onMapStatusSync={onMapStatusSync}
      />,
    )
    await waitFor(() => expect(pending).toHaveLength(1))
    const oldSignal = mockFetchAreaPanelData.mock.calls[0][3] as AbortSignal

    panel.rerender(
      <FloorPlanAreaPanel
        area={area(21, "Floor B area")}
        floorId={2}
        generation={2}
        onClose={jest.fn()}
        onMapStatusSync={onMapStatusSync}
      />,
    )
    await waitFor(() => expect(pending).toHaveLength(2))
    expect(oldSignal.aborted).toBe(true)

    await act(async () => {
      pending[0].resolve(details(11, 1))
      await Promise.resolve()
    })
    expect(onMapStatusSync).not.toHaveBeenCalled()

    await act(async () => {
      pending[1].resolve(details(21, 2))
      await Promise.resolve()
    })
    await waitFor(() =>
      expect(onMapStatusSync).toHaveBeenCalledWith(
        expect.objectContaining({ areaId: 21, floorId: 2, generation: 2 }),
      ),
    )
    expect(onMapStatusSync).toHaveBeenCalledTimes(1)
  })
})
