/**
 * Registry runtime helper for floor family (Phase 5).
 * Avoid eager FloorRuntime import so chart registry tests stay light.
 */

/**
 * @param {object} [options]
 */
export function createFloorRuntime(options = {}) {
  return {
    ready: true,
    rendererKey: 'FloorRuntime',
    loaderKey: options.loaderKey || 'floorGeometry',
    get Component() {
      // Lazy — FloorRuntime pulls react-pdf
      // eslint-disable-next-line global-require
      return require('../../floorPlan/FloorRuntime').default;
    },
    get createFillResolver() {
      // eslint-disable-next-line global-require
      return require('../../floorPlan/color/colorEngine').createFillResolver;
    },
    get loadFloorGeometry() {
      // eslint-disable-next-line global-require
      return require('../../floorPlan/geometry/floorGeometry').loadFloorGeometry;
    },
  };
}

/**
 * Adapter object stored on VisualizationDefinition.runtime.
 */
export function floorRuntimeAdapter(options = {}) {
  const runtime = createFloorRuntime(options);
  return {
    ready: true,
    rendererKey: runtime.rendererKey,
    loaderKey: runtime.loaderKey,
  };
}

export function floorPreviewAdapter() {
  return {
    ready: true,
    rendererKey: 'FloorPreviewHost',
    loaderKey: null,
  };
}
