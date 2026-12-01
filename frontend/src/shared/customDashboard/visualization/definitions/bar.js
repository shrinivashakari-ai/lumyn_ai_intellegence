import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition } from '../createDefinition';
import { ENERGY_SPACE_DATASETS } from './_shared';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import {
  chartCommonFields,
  chartPersistence,
  createChartValidator,
} from './chartDefinitionHelpers';

export const barDefinition = createVisualizationDefinition({
  id: VisualizationTypes.BAR,
  family: VisualizationFamilies.CHART,
  label: 'Bar chart',
  description: 'Compare categories or time',
  icon: 'bar',
  supportedDatasets: [...ENERGY_SPACE_DATASETS],
  capabilities: {
    multiMetric: true,
    supportsTimeFilterSource: true,
    supportsAreaFilterSource: true,
    supportsRanking: true,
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
      fields: chartCommonFields(),
      defaults: {
        visualization: VisualizationTypes.BAR,
        filterSources: { time: 'custom', area: 'custom' },
      },
      order: [
        BuilderFieldIds.TIME_SOURCE,
        BuilderFieldIds.AREA_SOURCE,
        BuilderFieldIds.METRICS,
        BuilderFieldIds.AGGREGATIONS,
        BuilderFieldIds.COMPARE_ALONG,
        BuilderFieldIds.TIME_RANGE,
        BuilderFieldIds.DURATION,
        BuilderFieldIds.DIMENSION,
        BuilderFieldIds.FLOOR_SCOPE,
        BuilderFieldIds.AREA_SCOPE,
        BuilderFieldIds.GROUP_SCOPE,
        BuilderFieldIds.RANKING_ENABLED,
        BuilderFieldIds.RANKING_DIRECTION,
        BuilderFieldIds.RANKING_LIMIT,
        BuilderFieldIds.RANKING_METRIC,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.BAR,
      filterSources: { time: 'custom', area: 'custom' },
    }),
  },
  validator: createChartValidator(VisualizationTypes.BAR),
  preview: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  runtime: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  persistence: chartPersistence(VisualizationTypes.BAR),
  backend: 'semantic_query',
});
