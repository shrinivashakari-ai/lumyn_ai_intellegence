import React, { useMemo, useState } from 'react';
import DynamicChartAdapter from './DynamicChartAdapter';
import {
  isSemanticQueryResult,
  resolveWidgetVisualization,
} from './queryWidgetModel';
import { groupSeriesChartExtras } from './groupTimeSeries';
import { resolveFilterSources } from './visualization/filterSources';
import CustomGraphCardShell from '../dashboard/customGraphs/CustomGraphCardShell';
import CustomGraphExportHeaderActions from '../dashboard/customGraphs/CustomGraphExportHeaderActions';
import { BUILTIN_CUSTOM_GRAPH_PLOT_HEIGHT } from '../../variants/customized/utils/advancedBuiltinChartStyles';

function formatCardTitle(g) {
  const raw = g?.title || g?.name || 'Custom Chart';
  const s = String(raw);
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Custom Chart';
}

export default function CustomAnalyticsWidget({
  g,
  customGraphData = {},
  customGraphLoading = {},
  customGraphError = {},
  chartHeaderStyle,
  shellVariant = 'customized',
  advancedSurface = null,
  chartSurface = 'dark',
  refetchCustomGraph,
  dashboardApiParams,
  onExport,
}) {
  const graphId = String(g?.id ?? g?.name ?? '');
  const title = formatCardTitle(g);
  const loading = Boolean(customGraphLoading[graphId]);
  const error = customGraphError[graphId];
  const raw = customGraphData[graphId];
  const result = isSemanticQueryResult(raw) ? raw : null;

  const visualization = resolveWidgetVisualization(g);
  const chartConfig = useMemo(
    () => ({
      ...(g?.chart_config || {}),
      ...groupSeriesChartExtras(g?.query_config, raw?._groupSeriesMeta),
    }),
    [g?.chart_config, g?.query_config, raw]
  );
  const filterSources = resolveFilterSources(g);
  const timeGranularity = g?.query_config?.granularity || null;
  // Only follow live dashboard duration labels when Time Source = Dashboard.
  const dashboardTimeRange =
    filterSources.time === 'dashboard'
      ? dashboardApiParams?.timeRange || null
      : chartConfig.timeRange || g?.query_config?.time_range?.preset || null;

  const headerStyle = useMemo(
    () =>
      chartHeaderStyle || {
        fontSize: 16,
        fontWeight: 600,
        color: '#fff',
      },
    [chartHeaderStyle]
  );

  const handleRetry = () => {
    if (!refetchCustomGraph || !dashboardApiParams) return;
    refetchCustomGraph(g, dashboardApiParams, { forceRefresh: true });
  };

  const plotHeightPx = Number.parseInt(String(BUILTIN_CUSTOM_GRAPH_PLOT_HEIGHT), 10) || 360;
  const adapterHeight = Math.max(200, plotHeightPx - 24);

  let status = null;
  let statusTitle = null;
  let statusSubtitle = null;
  let statusAction = null;
  let plotChildren = null;

  if (loading) {
    status = 'loading';
  } else if (error) {
    status = 'error';
    statusTitle = 'Error';
    statusSubtitle = String(error);
    if (refetchCustomGraph && dashboardApiParams) {
      statusAction = (
        <button
          type="button"
          onClick={handleRetry}
          data-testid="cg-widget-retry"
          style={{
            background: 'none',
            color: '#fff',
            border: '1px solid rgba(255,255,255,0.35)',
            borderRadius: 8,
            padding: '6px 12px',
            fontWeight: 700,
            cursor: 'pointer',
            fontSize: 13,
          }}
        >
          Retry
        </button>
      );
    }
  } else if (raw == null || result == null) {
    status = 'waiting';
    statusTitle = 'Waiting for data';
    statusSubtitle = 'Chart will appear when results are ready';
  } else if (!Array.isArray(result.rows) || result.rows.length === 0) {
    status = 'empty';
    statusTitle = 'No data';
    statusSubtitle = 'No data for the selected configuration';
  } else {
    plotChildren = (
      <DynamicChartAdapter
        visualization={visualization}
        columns={result.columns}
        rows={result.rows}
        chartConfig={chartConfig}
        height={adapterHeight}
        shellVariant={shellVariant}
        chartSurface={chartSurface}
        dashboardTimeRange={dashboardTimeRange}
        timeGranularity={timeGranularity}
      />
    );
  }

  const headerActions =
    typeof onExport === 'function' ? (
      <CustomGraphExportHeaderActions
        onExport={onExport}
        graph={g}
        exportContext={result ? { result } : null}
        shellVariant={shellVariant}
        advancedSurface={advancedSurface}
        chartHeaderStyle={headerStyle}
        chartSurface={chartSurface}
      />
    ) : null;

  return (
    <CustomGraphCardShell
      shellVariant={shellVariant}
      advancedSurface={advancedSurface}
      chartSurface={chartSurface}
      chartHeaderStyle={headerStyle}
      title={title}
      headerActions={headerActions}
      status={status}
      statusTitle={statusTitle}
      statusSubtitle={statusSubtitle}
      statusAction={statusAction}
      widgetId={g?.id ?? null}
      graphId={visualization || null}
    >
      {plotChildren}
    </CustomGraphCardShell>
  );
}
