import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition } from '../createDefinition';
import { ENERGY_SPACE_DATASETS } from './_shared';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import {
  chartCommonFields,
  chartPersistence,
  createChartValidator,
} from './chartDefinitionHelpers';

export const lineDefinition = createVisualizationDefinition({
  id: VisualizationTypes.LINE,
  family: VisualizationFamilies.CHART,
  label: 'Line chart',
  description: 'Trends over time',
  icon: 'line',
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
    dimensions: ['time', 'floor', 'area'],
    filterSources: { time: true, area: true },
    preview: true,
    runtime: true,
    persistence: true,
  },
  builder: {
    schema: {
      fields: [
        ...chartCommonFields(),
        // Compare-along for line is typically time; keep field for schema completeness
      ],
      defaults: {
        visualization: VisualizationTypes.LINE,
        filterSources: { time: 'custom', area: 'custom' },
      },
      order: [
        BuilderFieldIds.TIME_SOURCE,
        BuilderFieldIds.AREA_SOURCE,
        BuilderFieldIds.METRICS,
        BuilderFieldIds.AGGREGATIONS,
        BuilderFieldIds.COMPARE_ALONG,
        BuilderFieldIds.TIME_RANGE,
        BuilderFieldIds.AREA_SCOPE,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.LINE,
      filterSources: { time: 'custom', area: 'custom' },
    }),
  },
  validator: createChartValidator(VisualizationTypes.LINE),
  preview: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  runtime: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  persistence: chartPersistence(VisualizationTypes.LINE),
  backend: 'semantic_query',
});
