/**
 * Floor Plan Playback — registry definition (Phase 7 — product-ready).
 */
import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition, failValidation, okValidation } from '../createDefinition';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import { isCustomTime } from '../filterSources';
import {
  floorPreviewAdapter,
  floorRuntimeAdapter,
} from '../runtime/createFloorRuntime';
import {
  collectPlaybackValidation,
  syncDraftFromPlayback,
} from '../validators/playbackRules';
import {
  hydratePlaybackDraft,
  persistPlaybackWidget,
} from '../../floorPlan/playback/playbackConfig';
import { PlaybackIntervals, PlaybackTypes } from '../../floorPlan/playback/constants';

export const floorPlanPlaybackDefinition = createVisualizationDefinition({
  id: VisualizationTypes.FLOOR_PLAN_PLAYBACK,
  family: VisualizationFamilies.FLOOR,
  label: 'Floor Plan Playback',
  description: 'Floor plan colors over time (heat map playback)',
  icon: 'floor_plan_playback',
  supportedDatasets: [],
  capabilities: {
    multiMetric: false,
    supportsTimeFilterSource: true,
    supportsAreaFilterSource: false,
    supportsRanking: false,
    requiresFloor: true,
    playback: true,
    placeholder: false,
  },
  compatibility: {
    datasets: [],
    dimensions: [],
    filterSources: { time: true, area: false },
    preview: true,
    runtime: true,
    persistence: true,
    metricsNote: 'Energy uses Floorplan Energy (savings %); occupancy uses status',
  },
  builder: {
    schema: {
      fields: [
        { fieldId: BuilderFieldIds.TIME_SOURCE, required: true },
        { fieldId: BuilderFieldIds.PLAYBACK_FLOOR, required: true },
        { fieldId: BuilderFieldIds.PLAYBACK_TYPE, required: true },
        {
          fieldId: BuilderFieldIds.TIME_RANGE,
          required: true,
          visibleWhen: (d) => isCustomTime(d),
          label: 'Duration / Date Range',
        },
        { fieldId: BuilderFieldIds.PLAYBACK_INTERVAL, required: true },
        { fieldId: BuilderFieldIds.PLAYBACK_SPEED, required: false },
      ],
      defaults: {
        visualization: VisualizationTypes.FLOOR_PLAN_PLAYBACK,
        filterSources: { time: 'custom' },
        playback: {
          playbackType: PlaybackTypes.ENERGY,
          metric: 'energy_savings',
          interval: PlaybackIntervals.FIFTEEN_MIN,
          speed: 2,
        },
        interval: PlaybackIntervals.FIFTEEN_MIN,
      },
      order: [
        BuilderFieldIds.TIME_SOURCE,
        BuilderFieldIds.PLAYBACK_FLOOR,
        BuilderFieldIds.PLAYBACK_TYPE,
        BuilderFieldIds.TIME_RANGE,
        BuilderFieldIds.PLAYBACK_INTERVAL,
        BuilderFieldIds.PLAYBACK_SPEED,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.FLOOR_PLAN_PLAYBACK,
      filterSources: { time: 'custom' },
      playback: {
        playbackType: PlaybackTypes.ENERGY,
        metric: 'energy_savings',
        interval: PlaybackIntervals.FIFTEEN_MIN,
        speed: 2,
      },
      interval: PlaybackIntervals.FIFTEEN_MIN,
    }),
  },
  validator: (draft) => {
    const synced = syncDraftFromPlayback(draft || {});
    const { errors, warnings } = collectPlaybackValidation(synced);
    if (errors.length) return failValidation(errors, warnings);
    return okValidation(warnings);
  },
  preview: floorPreviewAdapter(),
  runtime: floorRuntimeAdapter({ loaderKey: 'floorPlaybackFrames' }),
  backend: 'floor_playback_frames',
  persistence: {
    toPersist(draft) {
      return persistPlaybackWidget(syncDraftFromPlayback(draft || {}));
    },
    fromPersist(widget) {
      return hydratePlaybackDraft(widget || {});
    },
  },
});
