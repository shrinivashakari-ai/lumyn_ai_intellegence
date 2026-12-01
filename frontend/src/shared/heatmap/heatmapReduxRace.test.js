jest.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
}))

import basicReducer, {
  fetchAreaStatus as basicFetchAreaStatus,
  fetchFloorMapData as basicFetchFloorMapData,
  setSelectedFloorId as basicSetSelectedFloorId,
} from "../../variants/basic/redux/slice/settingsslice/heatmap/HeatmapSlice"
import advancedReducer, {
  fetchAreaStatus as advancedFetchAreaStatus,
  fetchFloorMapData as advancedFetchFloorMapData,
  setSelectedFloorId as advancedSetSelectedFloorId,
} from "../../variants/advanced/redux/slice/settingsslice/heatmap/HeatmapSlice"
import customizedReducer, {
  fetchAreaStatus as customizedFetchAreaStatus,
  fetchFloorMapData as customizedFetchFloorMapData,
  setSelectedFloorId as customizedSetSelectedFloorId,
} from "../../variants/customized/redux/slice/settingsslice/heatmap/HeatmapSlice"

const variants = [
  {
    name: "Basic",
    reducer: basicReducer,
    setFloor: basicSetSelectedFloorId,
    fetchFloor: basicFetchFloorMapData,
    fetchArea: basicFetchAreaStatus,
  },
  {
    name: "Advanced",
    reducer: advancedReducer,
    setFloor: advancedSetSelectedFloorId,
    fetchFloor: advancedFetchFloorMapData,
    fetchArea: advancedFetchAreaStatus,
  },
  {
    name: "Customized",
    reducer: customizedReducer,
    setFloor: customizedSetSelectedFloorId,
    fetchFloor: customizedFetchFloorMapData,
    fetchArea: customizedFetchAreaStatus,
  },
]

describe.each(variants)("$name heatmap response ordering", (variant) => {
  it("does not apply an old floor response after switching floors", () => {
    let state = variant.reducer(undefined, { type: "test/init" })
    state = variant.reducer(state, variant.setFloor(1))
    state = variant.reducer(
      state,
      variant.fetchFloor.pending("floor-1", { floorId: 1 }),
    )
    state = variant.reducer(state, variant.setFloor(2))
    state = variant.reducer(
      state,
      variant.fetchFloor.fulfilled(
        { status: "success", areas: [{ id: 1, floor_id: 1 }] },
        "floor-1",
        { floorId: 1 },
      ),
    )

    expect(state.selectedFloorId).toBe(2)
    expect(state.heatmapData.areas).toEqual([])
  })

  it("keeps the newest area-detail response selected", () => {
    let state = variant.reducer(undefined, { type: "test/init" })
    state = variant.reducer(state, variant.setFloor(1))
    state = variant.reducer(
      state,
      variant.fetchArea.pending("area-10", { areaId: 10 }),
    )
    state = variant.reducer(
      state,
      variant.fetchArea.pending("area-20", { areaId: 20 }),
    )
    state = variant.reducer(
      state,
      variant.fetchArea.fulfilled(
        { status: "success", floor_id: 1, area_id: 10, zones: [] },
        "area-10",
        { areaId: 10 },
      ),
    )
    expect(state.areaStatus).toBeNull()

    state = variant.reducer(
      state,
      variant.fetchArea.fulfilled(
        { status: "success", floor_id: 1, area_id: 20, zones: [] },
        "area-20",
        { areaId: 20 },
      ),
    )
    expect(state.areaStatus.area_id).toBe(20)
  })
})
