/**
 * Bubble chart — product definition (Phase 6).
 */
import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition, failValidation, okValidation } from '../createDefinition';
import { ENERGY_SPACE_DATASETS } from './_shared';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import { chartFilterSourceFields, chartPersistence } from './chartDefinitionHelpers';
import { isCustomArea, isCustomTime } from '../filterSources';
import { collectBubbleValidation } from '../validators/bubbleRules';
import { syncDraftFromBubble } from '../bubble/bubbleModel';

const locType = (d) => d?.comparison?.location?.type || d?.bubble?.bubbleCategory || 'floor';
const categoryIsTime = (d) =>
  (d?.bubble?.bubbleCategory || d?.comparison?.type) === 'time' ||
  d?.bubble?.bubbleCategory === 'time';
const categoryIsLocation = (d) => !categoryIsTime(d);

export const bubbleDefinition = createVisualizationDefinition({
  id: VisualizationTypes.BUBBLE,
  family: VisualizationFamilies.CHART,
  label: 'Bubble chart',
  description: 'Compare two metrics; optional size',
  icon: 'bubble',
  supportedDatasets: [...ENERGY_SPACE_DATASETS],
  capabilities: {
    multiMetric: true,
    supportsTimeFilterSource: true,
    supportsAreaFilterSource: true,
    supportsRanking: false,
    requiresFloor: false,
    playback: false,
    placeholder: false,
  },
  compatibility: {
    datasets: [...ENERGY_SPACE_DATASETS],
    dimensions: ['floor', 'area', 'time'],
    filterSources: { time: true, area: true },
    preview: true,
    runtime: true,
    persistence: true,
    metricsNote: 'Requires X and Y metrics; size optional',
  },
  builder: {
    schema: {
      fields: [
        ...chartFilterSourceFields({ time: true, area: true }),
        { fieldId: BuilderFieldIds.BUBBLE_X, required: true },
        { fieldId: BuilderFieldIds.BUBBLE_Y, required: true },
        { fieldId: BuilderFieldIds.BUBBLE_SIZE, required: false },
        { fieldId: BuilderFieldIds.BUBBLE_CATEGORY, required: true },
        { fieldId: BuilderFieldIds.AGGREGATIONS, required: true },
        {
          fieldId: BuilderFieldIds.TIME_RANGE,
          required: true,
          visibleWhen: (d) => isCustomTime(d) && categoryIsTime(d),
        },
        {
          fieldId: BuilderFieldIds.DURATION,
          required: false,
          visibleWhen: (d) => isCustomTime(d) && categoryIsLocation(d),
        },
        {
          fieldId: BuilderFieldIds.FLOOR_SCOPE,
          required: false,
          visibleWhen: (d) =>
            isCustomArea(d) && categoryIsLocation(d) && locType(d) === 'floor',
        },
        {
          fieldId: BuilderFieldIds.AREA_SCOPE,
          required: false,
          visibleWhen: (d) =>
            isCustomArea(d) && categoryIsLocation(d) && locType(d) === 'area',
        },
      ],
      defaults: {
        visualization: VisualizationTypes.BUBBLE,
        filterSources: { time: 'custom', area: 'custom' },
        bubble: {
          bubbleCategory: 'floor',
        },
        comparison: { type: 'location' },
      },
      order: [
        BuilderFieldIds.TIME_SOURCE,
        BuilderFieldIds.AREA_SOURCE,
        BuilderFieldIds.BUBBLE_X,
        BuilderFieldIds.BUBBLE_Y,
        BuilderFieldIds.BUBBLE_SIZE,
        BuilderFieldIds.BUBBLE_CATEGORY,
        BuilderFieldIds.AGGREGATIONS,
        BuilderFieldIds.TIME_RANGE,
        BuilderFieldIds.DURATION,
        BuilderFieldIds.FLOOR_SCOPE,
        BuilderFieldIds.AREA_SCOPE,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.BUBBLE,
      filterSources: { time: 'custom', area: 'custom' },
      bubble: { bubbleCategory: 'floor' },
      comparison: { type: 'location' },
    }),
  },
  validator: (draft, metadata = null) => {
    const synced = syncDraftFromBubble(draft || {}, metadata);
    const { errors, warnings } = collectBubbleValidation(synced, metadata);
    if (errors.length) return failValidation(errors, warnings);
    return okValidation(warnings);
  },
  preview: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  runtime: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  persistence: chartPersistence(VisualizationTypes.BUBBLE),
  backend: 'semantic_query',
});
