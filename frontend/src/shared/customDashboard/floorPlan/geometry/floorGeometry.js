/**
 * Floor geometry — reusable load/normalize helpers (Phase 5).
 * Reuses shared floorplanCoordinates; does not touch HeatMap.
 */

import {
  flattenAreaCoords,
  getPolygonRings,
} from '../../../utils/floorplanCoordinates';
import {
  configurePdfJsWorker,
  buildPdfDocumentFile,
  resolveFloorPlanMediaUrl,
} from '../../../pdf/floorPlanPdf';

export { flattenAreaCoords, getPolygonRings };
export { configurePdfJsWorker, buildPdfDocumentFile, resolveFloorPlanMediaUrl };

/**
 * @param {Array<{x:number,y:number}>} coords
 */
export function getPolygonBoundingBox(coords) {
  if (!coords?.length) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  const xs = coords.map((pt) => pt.x);
  const ys = coords.map((pt) => pt.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Centroid of a ring (same approach as HeatMap labels).
 * @param {Array<{x:number,y:number}>} pts
 */
export function getRingCentroid(pts) {
  if (!pts?.length) return { x: 0, y: 0 };
  const x = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
  const y = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
  return { x, y };
}

/**
 * Normalize a raw area record into platform geometry.
 * @param {object} area
 */
export function normalizeAreaGeometry(area) {
  if (!area || typeof area !== 'object') return null;
  const rings = getPolygonRings(area);
  if (!rings.length) return null;
  const flat = flattenAreaCoords(area);
  const id = area.area_id ?? area.id ?? null;
  return {
    id,
    name: area.name || area.area_name || '',
    rings,
    flat,
    bbox: getPolygonBoundingBox(flat),
    centroid: getRingCentroid(flat),
    source: area,
  };
}

/**
 * Build a floor geometry model from floor map payload (areas + floor_plan URL).
 * @param {object} input
 * @param {object[]} [input.areas]
 * @param {string} [input.floorPlanUrl]
 * @param {string} [input.floor_plan]
 * @param {object|null} [input.boundaryValues]
 */
export function loadFloorGeometry(input = {}) {
  const rawAreas = Array.isArray(input.areas) ? input.areas : [];
  const areas = rawAreas.map(normalizeAreaGeometry).filter(Boolean);
  const floorPlanUrl = resolveFloorPlanMediaUrl(
    input.floorPlanUrl || input.floor_plan || input.floorPlan || null
  );

  let contentBBox = { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  if (areas.length) {
    const all = areas.flatMap((a) => a.flat);
    contentBBox = getPolygonBoundingBox(all);
  }

  return {
    floorPlanUrl,
    pdfFile: buildPdfDocumentFile(floorPlanUrl),
    areas,
    contentBBox,
    boundaryValues: input.boundaryValues || input.boundary_values || null,
    areaCount: areas.length,
  };
}

/**
 * Ensure pdf.js worker is configured before rendering PDF.
 */
export function prepareFloorDocument() {
  configurePdfJsWorker();
}
