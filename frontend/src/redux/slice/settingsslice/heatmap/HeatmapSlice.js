// src/redux/slice/settingsslice/heatmap/HeatmapSlice.js

import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import { BaseUrl } from "../../../../BaseUrl";
import { resolveApiAssetUrl } from "../../../../shared/utils/resolveMediaUrl";

const getAreaStatusRequestContext = (arg, rootState) => {
  const state = rootState?.heatmap || rootState;
  const request = arg && typeof arg === "object" ? arg : { areaId: arg };
  return {
    ...request,
    floorId: request.floorId ?? state?.selectedFloorId,
    generation: request.generation ?? state?.areaStatusGeneration,
    live: request.live ?? 1,
  };
};

// Async Thunks
export const fetchFloorMapData = createAsyncThunk(
  "heatmap/fetchFloorMapData",
  async ({ floorId }, { signal }) => {
    const response = await BaseUrl.get(`/floor/light_status?floor_id=${floorId}&live=1`, { signal });
    return response.data;
  }
);

export const fetchAreaOccupancyStatus = createAsyncThunk(
  "heatmap/fetchAreaOccupancyStatus",
  async ({ floorId }) => {
    const response = await BaseUrl.get(`/floor/occupancy_status?floor_id=${floorId}`);
    return response.data;
  }
);

export const fetchAreaEnergyConsumption = createAsyncThunk(
  "heatmap/fetchAreaEnergyConsumption",
  async ({ floorId }) => {
    const response = await BaseUrl.get(`/floor/energy_status?floor_id=${floorId}`);
    return response.data;
  }
);

export const fetchAreaStatus = createAsyncThunk(
  "heatmap/fetchAreaStatus",
  async (arg, { getState, signal }) => {
    const { areaId, live } = getAreaStatusRequestContext(arg, getState());
    const response = await BaseUrl.get(`/area/full_area_status?area_id=${areaId}&live=${live}`, { signal });
    return response.data;
  },
  {
    condition: (arg, { getState }) => {
      const state = getState().heatmap;
      const request = getAreaStatusRequestContext(arg, getState());
      return (
        request.areaId != null &&
        request.floorId != null &&
        String(request.floorId) === String(state.selectedFloorId) &&
        request.generation === state.areaStatusGeneration
      );
    },
  }
);

export const updateAreaLightStatus = createAsyncThunk(
  "heatmap/updateAreaLightStatus",
  async ({ areaId, lightStatus }, { rejectWithValue }) => {
    try {
      const response = await BaseUrl.patch(`/area/light_status`, {
        area_id: areaId,
        light_status: lightStatus,
      });
      return response.data;
    } catch (err) {
      return rejectWithValue(err.response?.data?.detail || 'Failed to update area light status');
    }
  }
);

// Thunk to turn ON/OFF all zones in an area
export const toggleAllZonesInArea = createAsyncThunk(
  'heatmap/toggleAllZonesInArea',
  async ({ areaId, action }, { rejectWithValue }) => {
    try {
      const response = await BaseUrl.post('/area/zone_on-off', {
        area_id: areaId,
        action,
      });
      return response.data;
    } catch (err) {
      return rejectWithValue(err.response?.data?.detail || 'Failed to toggle zones');
    }
  }
);

// // Update Zone Settings Thunk
// export const updateZoneSettings = createAsyncThunk(
//   "heatmap/updateZoneSettings",
//   async ({ zoneId, brightness, fadeTime, delayTime }) => {
//     const response = await BaseUrl.patch(`/area/zone_update`, {
//       zone_id: zoneId,
//       brightness,
//       fade_time: fadeTime,
//       delay_time: delayTime,
//     });
//     return response.data;
//   }
// );

export const updateZonesByArea = createAsyncThunk(
  "heatmap/updateZonesByArea",
  async ({ areaId, zones }, { rejectWithValue }) => {
    try {
      const response = await BaseUrl.post(`/area/zone_update`, {

        area_id: areaId,
        zones,
      });
      return response.data;
    } catch (err) {
      return rejectWithValue(err.response?.data?.detail || 'Failed to update zones');
    }
  }
);

// --- SCENE ACTIVATION THUNK (CORRECT ENDPOINT) ---
export const updateAreaScene = createAsyncThunk(
  'heatmap/updateAreaScene',
  async ({ area_id, scene_code }, { rejectWithValue }) => {
    try {
      const response = await BaseUrl.post(`/area/scene_activate`, {
        area_id,
        scene_code,
      });
      return response.data;
    } catch (err) {
      return rejectWithValue(err.response?.data?.detail || 'Failed to update area scene');
    }
  }
);

// Add a new thunk for base floor data (without light status)
export const fetchBaseFloorData = createAsyncThunk(
  "heatmap/fetchBaseFloorData",
  async ({ floorId }) => {
    // This should call a different endpoint that only returns floor plan and area coordinates
    // without light status data
    const response = await BaseUrl.get(`/floor/get/${floorId}`);
    return response.data;
  }
);

// Thunk to refresh heatmap data for a floor (current display mode only by default)
export const refreshAllHeatmapData = createAsyncThunk(
  'heatmap/refreshAllHeatmapData',
  async ({ floorId, areaId = null, displayMode = 'Light' }, { dispatch, getState, rejectWithValue }) => {
    try {
      if (displayMode === 'Occupancy') {
        await dispatch(fetchAreaOccupancyStatus({ floorId })).unwrap();
      } else if (displayMode === 'Energy') {
        await dispatch(fetchAreaEnergyConsumption({ floorId })).unwrap();
      } else {
        // Light (default): floor map / light_status only
        await dispatch(fetchFloorMapData({ floorId })).unwrap();
      }

      // If areaId is provided, also fetch area status
      if (areaId) {
        const state = getState().heatmap;
        await dispatch(fetchAreaStatus({
          areaId,
          floorId,
          generation: state.areaStatusGeneration,
        }));
      }

      return { success: true };
    } catch (err) {
      return rejectWithValue(err.response?.data?.detail || 'Failed to refresh heatmap data');
    }
  }
);

// Initial State
const initialState = {
  selectedFloorId: null,
  displayMode: "Light",
  searchTerm: "",
  heatmapData: { areas: [] },
  pdfUrl: null,
  loading: false,
  error: null,
  areaStatus: null,
  areaStatusLoading: false,
  areaStatusError: null,
  areaStatusRequestId: null,
  areaStatusRequestFloorId: null,
  areaStatusRequestAreaId: null,
  areaStatusGeneration: 0,
  floorMapRequestId: null,
  toggleAllZonesLoading: false,
  toggleAllZonesError: null,
};

// Slice
const heatmapSlice = createSlice({
  name: "heatmap",
  initialState,
  reducers: {
    setSelectedFloorId: (state, action) => {
      if (String(state.selectedFloorId) !== String(action.payload)) {
        state.heatmapData = { areas: [] };
        state.pdfUrl = null;
        state.loading = false;
        state.error = null;
        state.floorMapRequestId = null;
        state.areaStatus = null;
        state.areaStatusLoading = false;
        state.areaStatusError = null;
        state.areaStatusRequestId = null;
        state.areaStatusRequestFloorId = null;
        state.areaStatusRequestAreaId = null;
      }
      state.selectedFloorId = action.payload;
    },
    clearAreaStatus: (state, action) => {
      state.areaStatus = null;
      state.areaStatusLoading = false;
      state.areaStatusError = null;
      state.areaStatusRequestId = null;
      state.areaStatusRequestFloorId = null;
      state.areaStatusRequestAreaId = null;
      state.areaStatusGeneration =
        action.payload?.generation ?? state.areaStatusGeneration + 1;
    },
    setDisplayMode: (state, action) => {
      state.displayMode = action.payload;
    },
    setHeatmapSearchTerm: (state, action) => { // added
      state.searchTerm = (action.payload ?? "").toString();
    },
    clearHeatmapData: (state) => {
      state.heatmapData = { areas: [] };
      state.pdfUrl = null;
      state.loading = false;
      state.error = null;
      state.floorMapRequestId = null;
    },
    clearUserData: (state) => {
      // Clear all user-specific data when user logs out
      state.selectedFloorId = null;
      state.displayMode = "Light";
      state.searchTerm = "";
      state.heatmapData = { areas: [] };
      state.pdfUrl = null;
      state.areaStatus = null;
      state.areaStatusLoading = false;
      state.areaStatusError = null;
      state.areaStatusRequestId = null;
      state.areaStatusRequestFloorId = null;
      state.areaStatusRequestAreaId = null;
      state.areaStatusGeneration += 1;
      state.floorMapRequestId = null;
      state.toggleAllZonesLoading = false;
      state.toggleAllZonesError = null;
      state.loading = false;
      state.error = null;
    },
    optimisticallyUpdateAreaStatus(state, action) {
      const { areaId, updatedZones } = action.payload;
      if (state.areaStatus && state.areaStatus.area_id === areaId) {
        state.areaStatus.zones = updatedZones;
      }
      if (state.heatmapData && Array.isArray(state.heatmapData.areas)) {
        const area = state.heatmapData.areas.find(a => (a.area_id || a.id) === areaId);
        if (area) {
          // optional: update area fields
        }
      }
    }
  },
  extraReducers: (builder) => {
    // LIGHT STATUS
    builder
      .addCase(fetchFloorMapData.pending, (state, action) => {
        if (String(action.meta.arg?.floorId) !== String(state.selectedFloorId)) return;
        state.floorMapRequestId = action.meta.requestId;
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchFloorMapData.fulfilled, (state, action) => {
        if (
          state.floorMapRequestId !== action.meta.requestId ||
          String(action.meta.arg?.floorId) !== String(state.selectedFloorId) ||
          (action.payload?.floor_id != null &&
            String(action.payload.floor_id) !== String(state.selectedFloorId))
        ) return;
        const areas = (action.payload.areas || []).map((area) => ({
          ...area,
          coordinates: area["co-ordinates"] || area.coordinates || [],
          area_id: area.id, // Always set area_id
          id: area.id,      // Always set id
          light_status: (area.light_status || '').toLowerCase().trim(),
        }));
        
        state.heatmapData = { ...action.payload, areas };
      
        const rawPath = action.payload.floor_plan || action.payload.floor_image || "";
        state.pdfUrl = resolveApiAssetUrl(rawPath) || rawPath || null;
      
        state.loading = false;
        state.floorMapRequestId = null;
      })
      .addCase(fetchFloorMapData.rejected, (state, action) => {
        if (state.floorMapRequestId !== action.meta.requestId) return;
        state.loading = false;
        state.error = action.error?.message || "Failed to load floor map";
        state.floorMapRequestId = null;
      });

    // OCCUPANCY STATUS
    builder.addCase(fetchAreaOccupancyStatus.fulfilled, (state, action) => {
      const updatedAreas = (action.payload.areas || []).map(a => ({
        ...a,
        area_id: a.area_id || a.id // fallback to id if area_id is missing
      }));
      if (state.heatmapData && state.heatmapData.areas && updatedAreas.length) {
        state.heatmapData.areas = state.heatmapData.areas.map(area => {
          const updated = updatedAreas.find(
            a => (a.area_id === (area.area_id || area.id) || a.id === (area.area_id || area.id))
          );
          return updated
            ? { ...area, occupancy_status: updated.occupancy_status }
            : area;
        });
      }
    });

    // Update the ENERGY STATUS handler to include the new fields
    builder.addCase(fetchAreaEnergyConsumption.fulfilled, (state, action) => {
      const energyAreas = action.payload.areas || [];
      
      
      // The energy API returns areas with instantaneous_power, instantaneous_max_power, and load_percentage
      // Update existing areas with energy status by matching area codes
      if (state.heatmapData && state.heatmapData.areas) {
        state.heatmapData.areas = state.heatmapData.areas.map((area) => {
          // Find matching energy area by code or name
          const matchingEnergyArea = energyAreas.find(energyArea => 
            energyArea.code === area.code || 
            energyArea.name === area.name ||
            energyArea.id === (area.area_id || area.id)
          );
          
          
          if (matchingEnergyArea) {
            const updatedArea = {
              ...area,
              // Update with new energy fields
              instantaneous_power: matchingEnergyArea.instantaneous_power,
              instantaneous_max_power: matchingEnergyArea.instantaneous_max_power,
              load_percentage: matchingEnergyArea.load_percentage,
              // Keep backward compatibility
              energy_status: matchingEnergyArea.instantaneous_power,
              area_id: area.area_id || area.id,
              id: area.id,
            };
            
            return updatedArea;
          }
          
          return area;
        });
        
      }
    });

    // FULL AREA STATUS
    builder
      .addCase(fetchAreaStatus.pending, (state, action) => {
        const request = getAreaStatusRequestContext(action.meta.arg, { heatmap: state });
        if (
          String(request.floorId) !== String(state.selectedFloorId) ||
          request.generation !== state.areaStatusGeneration
        ) return;
        state.areaStatusRequestId = action.meta.requestId;
        state.areaStatusRequestFloorId = request.floorId;
        state.areaStatusRequestAreaId = request.areaId;
        state.areaStatusLoading = true;
        state.areaStatusError = null;
        state.areaStatus = null;
      })
      .addCase(fetchAreaStatus.fulfilled, (state, action) => {
        const request = getAreaStatusRequestContext(action.meta.arg, { heatmap: state });
        if (
          state.areaStatusRequestId !== action.meta.requestId ||
          String(request.floorId) !== String(state.selectedFloorId) ||
          request.generation !== state.areaStatusGeneration ||
          String(request.areaId) !== String(state.areaStatusRequestAreaId)
        ) return;
        if (
          action.payload?.floor_id != null &&
          String(action.payload.floor_id) !== String(state.selectedFloorId)
        ) {
          state.areaStatusLoading = false;
          state.areaStatusError = "Area status response did not match the selected floor.";
          state.areaStatusRequestId = null;
          return;
        }
        state.areaStatusLoading = false;
        state.areaStatus = action.payload;
        state.areaStatusRequestId = null;

        // Update all relevant fields for the area in the map
        if (action.payload && action.payload.area_id && state.heatmapData.areas) {
          state.heatmapData.areas = state.heatmapData.areas.map(area =>
            String(area.area_id) === String(action.payload.area_id)
              ? {
                  ...area,
                  occupancy_status: (action.payload.occupancy_status || '').toLowerCase().trim(),
                  light_status: action.payload.light_status,
                  // Only update energy_status if it's not already set from energy API
                  energy_status: area.energy_status !== undefined ? area.energy_status : action.payload.energy_status,
                  energy_consumption: action.payload.consumption,
                  energy_savings: action.payload.savings,
                }
              : area
          );
        }
      })
      .addCase(fetchAreaStatus.rejected, (state, action) => {
        if (state.areaStatusRequestId !== action.meta.requestId) return;
        state.areaStatusLoading = false;
        state.areaStatusError = action.error.message || "Failed to fetch area status";
        state.areaStatusRequestId = null;
      });

    // Toggle all zones in area
    builder
      .addCase(toggleAllZonesInArea.pending, (state) => {
        state.toggleAllZonesLoading = true;
        state.toggleAllZonesError = null;
      })
      .addCase(toggleAllZonesInArea.fulfilled, (state, action) => {
        state.toggleAllZonesLoading = false;
        // Update areaStatus if it exists and matches the updated area
        if (state.areaStatus && action.payload && action.payload.area_id === state.areaStatus.area_id) {
          state.areaStatus.light_status = action.payload.light_status || state.areaStatus.light_status;
        }
        // Update heatmapData areas if they exist
        if (state.heatmapData && state.heatmapData.areas) {
          state.heatmapData.areas = state.heatmapData.areas.map(area => {
            if (action.payload && action.payload.area_id === (area.area_id || area.id)) {
              return {
                ...area,
                light_status: action.payload.light_status || area.light_status,
              };
            }
            return area;
          });
        }
      })
      .addCase(toggleAllZonesInArea.rejected, (state, action) => {
        state.toggleAllZonesLoading = false;
        state.toggleAllZonesError = action.payload || action.error.message;
      });

    // Update area light status
    builder
      .addCase(updateAreaLightStatus.pending, (state) => {
        // Set loading state if needed
      })
      .addCase(updateAreaLightStatus.fulfilled, (state, action) => {
        // Update areaStatus if it exists and matches the updated area
        if (state.areaStatus && action.payload && action.payload.area_id === state.areaStatus.area_id) {
          state.areaStatus.light_status = action.payload.light_status || state.areaStatus.light_status;
        }
        // Update heatmapData areas if they exist
        if (state.heatmapData && state.heatmapData.areas) {
          state.heatmapData.areas = state.heatmapData.areas.map(area => {
            if (action.payload && action.payload.area_id === (area.area_id || area.id)) {
              return {
                ...area,
                light_status: action.payload.light_status || area.light_status,
              };
            }
            return area;
          });
        }
      })
      .addCase(updateAreaLightStatus.rejected, (state, action) => {
        // Handle error if needed
      });

    // Update area scene
    builder
      .addCase(updateAreaScene.pending, (state) => {
        // Set loading state if needed
      })
      .addCase(updateAreaScene.fulfilled, (state, action) => {
        // Update areaStatus if it exists and matches the updated area
        if (state.areaStatus && action.payload && action.payload.area_id === state.areaStatus.area_id) {
          state.areaStatus.active_scene = action.payload.active_scene || state.areaStatus.active_scene;
        }
        // Update heatmapData areas if they exist
        if (state.heatmapData && state.heatmapData.areas) {
          state.heatmapData.areas = state.heatmapData.areas.map(area => {
            if (action.payload && action.payload.area_id === (area.area_id || area.id)) {
              return {
                ...area,
                active_scene: action.payload.active_scene || area.active_scene,
              };
            }
            return area;
          });
        }
      })
      .addCase(updateAreaScene.rejected, (state, action) => {
        // Handle error if needed
      });

    // Update zones by area
    builder
      .addCase(updateZonesByArea.pending, (state) => {
        // Set loading state if needed
      })
      .addCase(updateZonesByArea.fulfilled, (state, action) => {
        // Update areaStatus if it exists and matches the updated area
        if (state.areaStatus && action.payload && action.payload.area_id === state.areaStatus.area_id) {
          // Update zones in areaStatus if the response includes updated zones
          if (action.payload.zones) {
            state.areaStatus.zones = action.payload.zones;
          }
        }
        // Update heatmapData areas if they exist
        if (state.heatmapData && state.heatmapData.areas) {
          state.heatmapData.areas = state.heatmapData.areas.map(area => {
            if (action.payload && action.payload.area_id === (area.area_id || area.id)) {
              return {
                ...area,
                // Update any relevant fields from the response
                ...action.payload,
              };
            }
            return area;
          });
        }
      })
      .addCase(updateZonesByArea.rejected, (state, action) => {
        // Handle error if needed
      });

    // Refresh all heatmap data
    builder
      .addCase(refreshAllHeatmapData.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(refreshAllHeatmapData.fulfilled, (state) => {
        state.loading = false;
      })
      .addCase(refreshAllHeatmapData.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload || action.error.message;
      });
  },
});

// Actions
export const {
  setSelectedFloorId,
  setDisplayMode,
  setHeatmapSearchTerm, // added
  clearHeatmapData,
  clearAreaStatus,
  clearUserData,
  optimisticallyUpdateAreaStatus,
} = heatmapSlice.actions;

// Selectors
export const selectSelectedFloorId = (state) => state.heatmap.selectedFloorId;
export const selectDisplayMode = (state) => state.heatmap.displayMode;
export const selectHeatmapData = (state) => state.heatmap.heatmapData;
export const selectPdfUrl = (state) => state.heatmap.pdfUrl;
export const selectHeatmapLoading = (state) => state.heatmap.loading;
export const selectHeatmapError = (state) => state.heatmap.error;
export const selectAreaStatus = (state) => state.heatmap.areaStatus;
export const selectAreaStatusLoading = (state) => state.heatmap.areaStatusLoading;
export const selectAreaStatusError = (state) => state.heatmap.areaStatusError;
export const selectToggleAllZonesLoading = (state) => state.heatmap.toggleAllZonesLoading;
export const selectToggleAllZonesError = (state) => state.heatmap.toggleAllZonesError;
export const selectHeatmapSearchTerm = (state) => state.heatmap.searchTerm; // added

// Reducer
export default heatmapSlice.reducer;
