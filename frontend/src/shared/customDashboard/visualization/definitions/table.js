import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition } from '../createDefinition';
import { ENERGY_SPACE_DATASETS } from './_shared';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import {
  chartCommonFields,
  chartPersistence,
  createChartValidator,
} from './chartDefinitionHelpers';

export const tableDefinition = createVisualizationDefinition({
  id: VisualizationTypes.TABLE,
  family: VisualizationFamilies.CHART,
  label: 'Table',
  description: 'Full data grid',
  icon: 'table',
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
    dimensions: ['time', 'floor', 'area', 'processor'],
    filterSources: { time: true, area: true },
    preview: true,
    runtime: true,
    persistence: true,
  },
  builder: {
    schema: {
      fields: [
        ...chartCommonFields(),
      ],
      defaults: {
        visualization: VisualizationTypes.TABLE,
        filterSources: { time: 'custom', area: 'custom' },
      },
      order: [
        BuilderFieldIds.TIME_SOURCE,
        BuilderFieldIds.AREA_SOURCE,
        BuilderFieldIds.METRICS,
        BuilderFieldIds.AGGREGATIONS,
        BuilderFieldIds.DIMENSION,
        BuilderFieldIds.TIME_RANGE,
        BuilderFieldIds.AREA_SCOPE,
        BuilderFieldIds.RANKING_ENABLED,
        BuilderFieldIds.RANKING_DIRECTION,
        BuilderFieldIds.RANKING_LIMIT,
        BuilderFieldIds.RANKING_METRIC,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.TABLE,
      filterSources: { time: 'custom', area: 'custom' },
    }),
  },
  validator: createChartValidator(VisualizationTypes.TABLE),
  preview: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  runtime: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  persistence: chartPersistence(VisualizationTypes.TABLE),
  backend: 'semantic_query',
});
