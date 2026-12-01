/**
 * Preview host — uses registry.resolvePreview(); never imports chart types in the shell.
 */

import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import DynamicChartAdapter from '../DynamicChartAdapter';
import FloorPreviewHost from '../floorPlan/FloorPreviewHost';
import { resolvePreview } from '../visualization';
import { VisualizationTypes } from '../visualization/constants';
import { builderMutedTextSx } from '../builderDialogChrome';

const RENDERERS = {
  DynamicChartAdapter,
  FloorPreviewHost,
  // Alias reserved by early registry keys
  FloorPlanAreaOverlay: FloorPreviewHost,
};

export default function PreviewHost({
  visualization,
  columns,
  rows,
  chartConfig,
  loading,
  error,
  onRefresh,
  height = 320,
  draft = null,
  client = null,
  dashboardApiParams = null,
}) {
  const preview = visualization ? resolvePreview(visualization) : null;
  const Renderer = preview?.rendererKey ? RENDERERS[preview.rendererKey] : null;
  const isFloor =
    visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK ||
    preview?.rendererKey === 'FloorPreviewHost' ||
    preview?.rendererKey === 'FloorPlanAreaOverlay';

  if (loading && !isFloor) {
    return (
      <Box data-testid="cg-preview-host" data-preview-status="loading">
        <Typography sx={{ py: 2 }} data-testid="cg-preview-loading">
          Running preview query…
        </Typography>
      </Box>
    );
  }

  if (error && !isFloor) {
    return (
      <Box data-testid="cg-preview-host" data-preview-status="error">
        <Typography color="error" sx={{ py: 1 }} data-testid="cg-preview-error">
          {error}
        </Typography>
        <Button size="small" onClick={onRefresh} data-testid="cg-preview-retry">
          Retry preview
        </Button>
      </Box>
    );
  }

  if (isFloor) {
    return (
      <Box data-testid="cg-preview-host" data-preview-status="floor">
        <FloorPreviewHost
          draft={draft}
          client={client}
          dashboardApiParams={dashboardApiParams}
          height={height}
        />
      </Box>
    );
  }

  if (!preview?.ready || !Renderer) {
    return (
      <Box data-testid="cg-preview-host" data-preview-status="unavailable" sx={{ py: 2 }}>
        <Typography sx={builderMutedTextSx} data-testid="cg-preview-empty">
          Preview is not available for this visualization yet.
        </Typography>
        <Button size="small" sx={{ mt: 1 }} onClick={onRefresh} data-testid="cg-preview-retry">
          Refresh preview
        </Button>
      </Box>
    );
  }

  if (!columns || !rows) {
    return (
      <Box data-testid="cg-preview-host" data-preview-status="empty">
        <Typography sx={{ mb: 1, ...builderMutedTextSx }} data-testid="cg-preview-empty">
          No preview data yet.
        </Typography>
        <Button size="small" onClick={onRefresh} data-testid="cg-preview-retry">
          Run preview
        </Button>
      </Box>
    );
  }

  const isEmptyRows = Array.isArray(rows) && rows.length === 0;

  if (isEmptyRows) {
    return (
      <Box data-testid="cg-preview-host" data-preview-status="empty">
        <Typography sx={{ py: 2, ...builderMutedTextSx }} data-testid="cg-preview-empty">
          No data
        </Typography>
        <Button size="small" onClick={onRefresh} data-testid="cg-preview-retry">
          Refresh preview
        </Button>
      </Box>
    );
  }

  return (
    <Box data-testid="cg-preview-host" data-preview-status="ready">
      <Box data-testid="cg-preview-plot">
        <Renderer
          visualization={visualization}
          columns={columns}
          rows={rows}
          chartConfig={chartConfig}
          height={height}
          chartSurface="light"
          dashboardTimeRange={dashboardApiParams?.timeRange || null}
          timeGranularity={
            draft?.comparison?.time?.granularity ||
            chartConfig?.granularity ||
            null
          }
        />
      </Box>
      <Button size="small" sx={{ mt: 1 }} onClick={onRefresh} data-testid="cg-preview-retry">
        Refresh preview
      </Button>
    </Box>
  );
}
