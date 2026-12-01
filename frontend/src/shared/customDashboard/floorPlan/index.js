/**
 * Floor Visualization Platform — public API (Phase 5–7).
 */

export { FloorDisplayModes, FloorMetricKeys, DEFAULT_FLOOR_THEME } from './constants';

export {
  loadFloorGeometry,
  normalizeAreaGeometry,
  getPolygonBoundingBox,
  getRingCentroid,
  getPolygonRings,
  flattenAreaCoords,
  prepareFloorDocument,
  resolveFloorPlanMediaUrl,
  buildPdfDocumentFile,
} from './geometry/floorGeometry';

export {
  normalizeValue,
  valueToColor,
  getEnergyColor,
  getOccupancyFill,
  resolveAreaFill,
  resolveEnergySavingsPercent,
  createFillResolver,
  interpolateHexColor,
  hexToRgb,
  clampLightLevel,
  getLightLevelFillColor,
  resolveLightModeFill,
} from './color/colorEngine';

export { buildOverlayItems } from './overlay/overlayModel';
export { default as AreaOverlayEngine } from './overlay/AreaOverlayEngine';

export { default as FloorRuntime, createFloorRuntime } from './FloorRuntime';
export { default as FloorPreviewHost, ensureFloorRuntimePath } from './FloorPreviewHost';

export {
  PlaybackTypes,
  PlaybackIntervals,
  PLAYBACK_INTERVAL_OPTIONS,
  PLAYBACK_SPEED_OPTIONS,
  PLAYBACK_METRICS_BY_TYPE,
  DEFAULT_PLAYBACK_CONFIG,
} from './playback/constants';
export {
  normalizePlaybackConfig,
  buildPlaybackConfigFromDraft,
  hydratePlaybackDraft,
  persistPlaybackWidget,
  isFloorPlaybackWidget,
  readPlaybackConfig,
} from './playback/playbackConfig';
export {
  normalizeFrame,
  normalizeFramesPayload,
  resolveFrameAreaFill,
  createFrameFillResolver,
} from './playback/frameModel';
export {
  loadPlaybackFrames,
  loadFramesForWidget,
  loadFloorGeometryPayload,
  resolvePlaybackTimeWindow,
  clearPlaybackFramesCache,
} from './playback/framesLoader';
export { createPlaybackController } from './playback/playbackController';
export { usePlaybackController } from './playback/usePlaybackController';
export { default as TimelineControls } from './playback/TimelineControls';
export { default as FloorPlaybackHost } from './playback/FloorPlaybackHost';
export { default as FloorPlaybackWidget } from './playback/FloorPlaybackWidget';
