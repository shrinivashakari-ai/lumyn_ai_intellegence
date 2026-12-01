/**
 * Registry-driven edit eligibility (Phase 8.5).
 * Editable visualizations are resolved from the registry + persisted config,
 * not from query_config alone (Floor Playback has playback_config only).
 */

import { isFloorPlaybackWidget } from './floorPlan/playback/playbackConfig';
import { isQueryConfigWidget } from './queryWidgetModel';
import { has, get, resolveVisualizationId } from './visualization/registry';

/**
 * True when the widget can open Visualization Builder (V2) / semantic edit path.
 * @param {object|null} widget
 * @returns {boolean}
 */
export function isVisualizationBuilderEditableWidget(widget) {
  if (!widget || typeof widget !== 'object') return false;

  if (isFloorPlaybackWidget(widget)) {
    return true;
  }

  if (isQueryConfigWidget(widget)) {
    return true;
  }

  const id = resolveVisualizationId(widget);
  if (!id || !has(id)) return false;

  try {
    const def = get(id);
    if (def?.capabilities?.placeholder) return false;
    if (def?.family === 'floor') {
      return isFloorPlaybackWidget(widget);
    }
    // Chart family without query_config cannot hydrate meaningfully
    return isQueryConfigWidget(widget);
  } catch {
    return false;
  }
}
