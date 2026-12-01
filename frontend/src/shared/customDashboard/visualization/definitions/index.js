/**
 * Registers all Phase-1 visualization definitions.
 * Importing this module populates the registry (side effect).
 */

import { register, markRegistryBootstrapped } from '../registry';
import { kpiDefinition } from './kpi';
import { lineDefinition } from './line';
import { barDefinition } from './bar';
import { pieDefinition } from './pie';
import { tableDefinition } from './table';
import { bubbleDefinition } from './bubble';
import { heatmapDefinition } from './heatmap';
import { floorPlanPlaybackDefinition } from './floorPlanPlayback';

const ALL_DEFINITIONS = [
  kpiDefinition,
  lineDefinition,
  barDefinition,
  pieDefinition,
  tableDefinition,
  bubbleDefinition,
  heatmapDefinition,
  floorPlanPlaybackDefinition,
];

let registered = false;

export function bootstrapVisualizationRegistry(options = {}) {
  const force = Boolean(options?.force);
  if (registered && !force) return;
  ALL_DEFINITIONS.forEach((def) => register(def));
  markRegistryBootstrapped();
  registered = true;
}

/** Test helper — allows re-registration after registry clear. */
export function __resetDefinitionsBootstrapForTests() {
  registered = false;
}

// Auto-bootstrap on import so registry.get/list work without an explicit call.
bootstrapVisualizationRegistry();

export {
  kpiDefinition,
  lineDefinition,
  barDefinition,
  pieDefinition,
  tableDefinition,
  bubbleDefinition,
  heatmapDefinition,
  floorPlanPlaybackDefinition,
  ALL_DEFINITIONS,
};
