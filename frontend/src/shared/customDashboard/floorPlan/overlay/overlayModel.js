/**
 * Overlay model helpers (Phase 5) — polygon descriptors for the overlay engine.
 */

import { getPolygonBoundingBox, getRingCentroid, normalizeAreaGeometry } from '../geometry/floorGeometry';

/**
 * Build overlay items from areas + fill resolver.
 * @param {object[]} areas — raw or normalized
 * @param {(area: object) => string} getFill
 * @returns {object[]}
 */
export function buildOverlayItems(areas, getFill) {
  const list = Array.isArray(areas) ? areas : [];
  return list
    .map((area, index) => {
      const geom = area.rings ? area : normalizeAreaGeometry(area);
      if (!geom) return null;
      const source = geom.source || area;
      const points = geom.flat.map((p) => `${p.x},${p.y}`).join(' ');
      const fill = typeof getFill === 'function' ? getFill(source) : 'transparent';
      return {
        key: String(geom.id ?? index),
        id: geom.id,
        name: geom.name || '',
        points,
        rings: geom.rings,
        flat: geom.flat,
        bbox: geom.bbox || getPolygonBoundingBox(geom.flat),
        centroid: geom.centroid || getRingCentroid(geom.flat),
        fill,
        source,
      };
    })
    .filter(Boolean);
}
