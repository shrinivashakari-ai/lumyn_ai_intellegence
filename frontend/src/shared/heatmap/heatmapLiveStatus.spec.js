jest.mock("../pdf/floorPlanPdf", () => ({
  resolveFloorPlanMediaUrl: jest.fn(),
}));

import {
  keepSidebarZonesIfIncomingEmpty,
  mergeHeatmapAreaStatusLive,
  mergeHeatmapFloorLightLive,
} from "./heatmapLiveStateMerge";
import { patchOpenAreaLiveLightOccupancy } from "./patchOpenAreaLiveStatus";
import {
  patchAreasLightFromSidebar as patchBasicAreasLightFromSidebar,
} from "../../variants/basic/redux/slice/settingsslice/heatmap/heatmapMapSync";
import {
  patchAreasLightFromSidebar as patchCustomizedAreasLightFromSidebar,
} from "../../variants/customized/redux/slice/settingsslice/heatmap/heatmapMapSync";
import {
  patchAreasLightFromSidebar as patchAdvancedAreasLightFromSidebar,
} from "../../variants/advanced/redux/slice/settingsslice/heatmap/heatmapMapSync";
import { getMarkerStyle as getBasicMarkerStyle } from "../../variants/basic/screens/heatmap/fofpStatusStyles";
import { getMarkerStyle as getCustomizedMarkerStyle } from "../../variants/customized/screens/heatmap/fofpStatusStyles";
import { getMarkerStyle as getAdvancedMarkerStyle } from "../../variants/advanced/screens/heatmap/fofpStatusStyles";
import {
  buildShadesUpdatePayload,
  parseShadeLevel,
} from "../../utils/heatmapSidebarUtils";

describe("heatmap live-status behavior", () => {
  test("live light null clears stale values and processor recovery is accepted", () => {
    const state = {
      heatmapData: {
        areas: [
          {
            id: 10,
            floor_id: 3,
            light_status: "on",
            light_level: 68,
            occupancy_status: "occupied",
            processor_reachable: false,
          },
        ],
      },
      areaStatus: {
        area_id: 10,
        light_status: "On",
        occupancy_status: "Occupied",
      },
    };

    mergeHeatmapFloorLightLive(state, {
      areas: [
        {
          id: 10,
          floor_id: 3,
          light_status: null,
          light_level: null,
          processor_reachable: false,
        },
      ],
    });

    expect(state.heatmapData.areas[0]).toMatchObject({
      light_status: "",
      light_level: null,
      processor_reachable: false,
      occupancy_status: "occupied",
    });
    expect(state.areaStatus.light_status).toBeNull();
    expect(state.areaStatus.occupancy_status).toBe("Occupied");

    mergeHeatmapFloorLightLive(state, {
      areas: [
        {
          id: 10,
          floor_id: 3,
          light_status: "on",
          light_level: 35,
          processor_reachable: true,
        },
      ],
    });

    expect(state.heatmapData.areas[0]).toMatchObject({
      light_status: "on",
      light_level: 35,
      processor_reachable: true,
    });
    expect(state.areaStatus.light_status).toBe("On");
  });

  test("light-only updates do not erase occupancy, while explicit null does", () => {
    const state = {
      areaStatus: { area_id: 10, light_status: "On", occupancy_status: "Occupied" },
    };

    patchOpenAreaLiveLightOccupancy(state, [
      { id: 10, light_status: null },
    ]);
    expect(state.areaStatus).toMatchObject({
      light_status: null,
      occupancy_status: "Occupied",
    });

    patchOpenAreaLiveLightOccupancy(state, [
      { id: 10, occupancy_status: null },
    ]);
    expect(state.areaStatus.occupancy_status).toBeNull();
  });

  test("area status nulls unavailable readings while preserving zone metadata", () => {
    const state = {
      heatmapData: {
        areas: [
          {
            id: 10,
            light_status: "on",
            light_level: 68,
            occupancy_status: "occupied",
          },
        ],
      },
      areaStatus: {
        area_id: 10,
        light_status: "On",
        occupancy_status: "Occupied",
        consumption: 14,
        savings: 5,
        zones: [
          {
            id: 21,
            name: "Kitchen",
            type: "dimmed",
            brightness: "68%",
            temperature: "3000K",
          },
        ],
      },
    };

    mergeHeatmapAreaStatusLive(state, {
      area_id: 10,
      light_status: null,
      light_level: null,
      occupancy_status: null,
      processor_reachable: false,
      consumption: null,
      savings: null,
      zones: [],
    });

    expect(state.areaStatus).toMatchObject({
      light_status: null,
      occupancy_status: null,
      processor_reachable: false,
      consumption: null,
      savings: null,
      zones: [
        {
          id: 21,
          name: "Kitchen",
          type: "dimmed",
          brightness: null,
          temperature: null,
        },
      ],
    });
    expect(state.heatmapData.areas[0]).toMatchObject({
      light_status: "",
      light_level: null,
      occupancy_status: "",
      processor_reachable: false,
    });
  });

  test("empty live area zones retain metadata only, never old readings", () => {
    expect(
      keepSidebarZonesIfIncomingEmpty(
        {
          area_id: 10,
          zones: [{ id: 21, name: "Kitchen", type: "dimmed", brightness: "68%" }],
        },
        { area_id: 10, zones: [] }
      ).zones
    ).toEqual([
      {
        id: 21,
        name: "Kitchen",
        type: "dimmed",
        brightness: null,
        level: null,
        status: null,
        temperature: null,
        color_temp: null,
        cct: null,
        on_off: null,
        switched_state: null,
      },
    ]);
  });

  test("sidebar live null clears map light instead of retaining the previous level", () => {
    const areas = [
      { id: 10, light_status: "on", light_level: 68 },
      { id: 11, light_status: "off", light_level: 0 },
    ];

    expect(
      patchBasicAreasLightFromSidebar(areas, 10, {
        light_status: null,
        light_level: null,
        zones: [{ type: "dimmed", brightness: null }],
      })
    ).toEqual([
      { id: 10, light_status: null, light_level: null },
      { id: 11, light_status: "off", light_level: 0 },
    ]);
  });

  test("unavailable FOFP readings render transparent and driver alerts stay visible", () => {
    expect(getBasicMarkerStyle({ lightLevel: null, lightStatus: null })).toMatchObject({
      fill: "transparent",
      stroke: "transparent",
      glowFilterId: null,
    });
    expect(
      getBasicMarkerStyle({
        driverAlert: true,
        lightLevel: null,
        lightStatus: null,
      }).fill
    ).not.toBe("transparent");

    for (const style of [
      getCustomizedMarkerStyle({ lightLevel: null, lightStatus: null }),
      getAdvancedMarkerStyle({ lightLevel: null, lightStatus: null }),
    ]) {
      expect(style).toMatchObject({
        fill: "transparent",
        stroke: "transparent",
        glowFilterId: null,
      });
    }
  });

  test.each([
    ["customized", patchCustomizedAreasLightFromSidebar],
    ["advanced", patchAdvancedAreasLightFromSidebar],
  ])("%s sidebar null clears stale map light", (_variant, patchAreas) => {
    expect(
      patchAreas(
        [{ id: 10, light_status: "on", light_level: 68 }],
        10,
        { light_status: null, light_level: null, zones: [] }
      )
    ).toEqual([{ id: 10, light_status: null, light_level: null }]);
  });

  test("shade zones without live levels can still be applied", () => {
    expect(parseShadeLevel(null)).toBeNull();
    expect(
      buildShadesUpdatePayload(
        [{ id: 31, type: "shade", level: null }],
        { 31: 50 }
      )
    ).toEqual([{ zone_id: 31, zone_type: "Shade", level: 50 }]);
  });
});
