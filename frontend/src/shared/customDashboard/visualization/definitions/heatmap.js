import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition } from '../createDefinition';
import { ENERGY_SPACE_DATASETS } from './_shared';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import {
  chartCommonFields,
  chartPersistence,
  createChartValidator,
} from './chartDefinitionHelpers';

export const heatmapDefinition = createVisualizationDefinition({
  id: VisualizationTypes.HEATMAP,
  family: VisualizationFamilies.CHART,
  label: 'Heat map',
  description: 'Weekday x time-of-day intensity grid',
  icon: 'heatmap',
  supportedDatasets: [...ENERGY_SPACE_DATASETS],
  capabilities: {
    multiMetric: false,
    supportsTimeFilterSource: true,
    supportsAreaFilterSource: true,
    supportsRanking: false,
    requiresFloor: false,
    playback: false,
    placeholder: false,
  },
  compatibility: {
    datasets: [...ENERGY_SPACE_DATASETS],
    dimensions: ['time'],
    filterSources: { time: true, area: true },
    preview: true,
    runtime: true,
    persistence: true,
    metricsNote: 'One metric over time; hourly for This Day/Week, daily for longer ranges',
  },
  builder: {
    schema: {
      fields: chartCommonFields().filter(
        (f) =>
          f.fieldId !== BuilderFieldIds.COMPARE_ALONG &&
          f.fieldId !== BuilderFieldIds.DURATION &&
          !String(f.fieldId).startsWith('ranking')
      ),
      defaults: {
        visualization: VisualizationTypes.HEATMAP,
        filterSources: { time: 'custom', area: 'custom' },
        comparison: { type: 'time' },
      },
      order: [
        BuilderFieldIds.TIME_SOURCE,
        BuilderFieldIds.AREA_SOURCE,
        BuilderFieldIds.METRICS,
        BuilderFieldIds.AGGREGATIONS,
        BuilderFieldIds.TIME_RANGE,
        BuilderFieldIds.DIMENSION,
        BuilderFieldIds.FLOOR_SCOPE,
        BuilderFieldIds.AREA_SCOPE,
        BuilderFieldIds.GROUP_SCOPE,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.HEATMAP,
      filterSources: { time: 'custom', area: 'custom' },
    }),
  },
  validator: createChartValidator(VisualizationTypes.HEATMAP),
  preview: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  runtime: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  persistence: chartPersistence(VisualizationTypes.HEATMAP),
  backend: 'semantic_query',
});
