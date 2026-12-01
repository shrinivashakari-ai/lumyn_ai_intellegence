jest.mock("../../../../BaseUrl", () => ({
  BaseUrl: { get: jest.fn() },
}));

import { configureStore } from "@reduxjs/toolkit";
import { BaseUrl } from "../../../../BaseUrl";
import heatmapReducer, {
  clearAreaStatus,
  fetchAreaStatus,
  fetchFloorMapData,
  setSelectedFloorId,
} from "./HeatmapSlice";

describe("root heatmap request scoping", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("requests live area status with a cancellable signal", async () => {
    BaseUrl.get.mockResolvedValue({
      data: { floor_id: 1, area_id: 10, light_status: "On" },
    });
    const store = configureStore({ reducer: { heatmap: heatmapReducer } });
    store.dispatch(setSelectedFloorId(1));
    store.dispatch(clearAreaStatus({ generation: 1 }));

    await store.dispatch(fetchAreaStatus({
      areaId: 10,
      floorId: 1,
      generation: 1,
    })).unwrap();

    expect(BaseUrl.get).toHaveBeenCalledWith(
      "/area/full_area_status?area_id=10&live=1",
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(store.getState().heatmap.areaStatus.area_id).toBe(10);
  });

  it("ignores an area response after the selected floor changes", () => {
    let state = heatmapReducer(undefined, { type: "test/init" });
    state = heatmapReducer(state, setSelectedFloorId(1));
    const request = { areaId: 10, floorId: 1, generation: 0 };
    state = heatmapReducer(state, fetchAreaStatus.pending("area-old", request));
    state = heatmapReducer(state, setSelectedFloorId(2));
    state = heatmapReducer(
      state,
      fetchAreaStatus.fulfilled(
        { floor_id: 1, area_id: 10, light_status: "On" },
        "area-old",
        request,
      ),
    );

    expect(state.selectedFloorId).toBe(2);
    expect(state.areaStatus).toBeNull();
    expect(state.areaStatusLoading).toBe(false);
  });

  it("keeps the newest area selection when requests finish out of order", () => {
    let state = heatmapReducer(undefined, { type: "test/init" });
    state = heatmapReducer(state, setSelectedFloorId(1));
    state = heatmapReducer(state, clearAreaStatus({ generation: 1 }));
    const oldRequest = { areaId: 10, floorId: 1, generation: 1 };
    state = heatmapReducer(state, fetchAreaStatus.pending("area-old", oldRequest));
    state = heatmapReducer(state, clearAreaStatus({ generation: 2 }));
    const currentRequest = { areaId: 20, floorId: 1, generation: 2 };
    state = heatmapReducer(state, fetchAreaStatus.pending("area-current", currentRequest));

    state = heatmapReducer(
      state,
      fetchAreaStatus.fulfilled(
        { floor_id: 1, area_id: 10, light_status: "On" },
        "area-old",
        oldRequest,
      ),
    );
    expect(state.areaStatus).toBeNull();
    expect(state.areaStatusLoading).toBe(true);

    state = heatmapReducer(
      state,
      fetchAreaStatus.fulfilled(
        { floor_id: 1, area_id: 20, light_status: "Off" },
        "area-current",
        currentRequest,
      ),
    );
    expect(state.areaStatus.area_id).toBe(20);
    expect(state.areaStatusLoading).toBe(false);
  });

  it("ignores a floor-map response from a previous floor", () => {
    let state = heatmapReducer(undefined, { type: "test/init" });
    state = heatmapReducer(state, setSelectedFloorId(1));
    state = heatmapReducer(state, fetchFloorMapData.pending("floor-old", { floorId: 1 }));
    state = heatmapReducer(state, setSelectedFloorId(2));
    state = heatmapReducer(
      state,
      fetchFloorMapData.fulfilled(
        { floor_id: 1, areas: [{ id: 10, light_status: "On" }] },
        "floor-old",
        { floorId: 1 },
      ),
    );

    expect(state.selectedFloorId).toBe(2);
    expect(state.heatmapData.areas).toEqual([]);
  });
});
