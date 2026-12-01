/**
 * Dashboard widget for Floor Plan Playback (Phase 7 / 8.5).
 * Presentation polish: compact chrome, single play control, fullscreen dialog.
 * Reuses FloorPlaybackHost in both compact and fullscreen modes.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Box, Dialog, IconButton } from '@mui/material';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import CustomGraphCardShell from '../../../dashboard/customGraphs/CustomGraphCardShell';
import CustomGraphExportHeaderActions from '../../../dashboard/customGraphs/CustomGraphExportHeaderActions';
import { BUILTIN_CUSTOM_GRAPH_PLOT_HEIGHT } from '../../../../variants/customized/utils/advancedBuiltinChartStyles';
import FloorPlaybackHost from './FloorPlaybackHost';
import { readPlaybackConfig } from './playbackConfig';

function formatCardTitle(g) {
  const raw = g?.title || g?.name || 'Floor Plan Playback';
  const s = String(raw);
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Floor Plan Playback';
}

function PlaybackHeaderActions({
  onFullscreen,
  fullscreenOpen,
  onExport,
  g,
  exportFrame,
  shellVariant,
  advancedSurface,
  headerStyle,
  chartSurface,
}) {
  const chromeColor = headerStyle?.color || '#fff';
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
      <IconButton
        size="small"
        aria-label={fullscreenOpen ? 'Exit fullscreen' : 'Fullscreen'}
        title={fullscreenOpen ? 'Exit fullscreen' : 'Fullscreen'}
        onClick={onFullscreen}
        data-testid="floor-playback-fullscreen-toggle"
        sx={{
          color: chromeColor,
          border: '1px solid rgba(255,255,255,0.28)',
          borderRadius: '10px',
          padding: '6px',
        }}
      >
        {fullscreenOpen ? (
          <CloseFullscreenIcon fontSize="small" />
        ) : (
          <OpenInFullIcon fontSize="small" />
        )}
      </IconButton>
      {typeof onExport === 'function' ? (
        <CustomGraphExportHeaderActions
          onExport={onExport}
          graph={g}
          exportContext={exportFrame ? { frame: exportFrame } : null}
          shellVariant={shellVariant}
          advancedSurface={advancedSurface}
          chartHeaderStyle={headerStyle}
          chartSurface={chartSurface}
        />
      ) : null}
    </Box>
  );
}

export default function FloorPlaybackWidget({
  g,
  baseUrlClient,
  chartHeaderStyle,
  shellVariant = 'customized',
  advancedSurface = null,
  chartSurface = 'dark',
  dashboardApiParams = null,
  onExport,
}) {
  const title = formatCardTitle(g);
  const playbackConfig = useMemo(() => readPlaybackConfig(g), [g]);
  const plotHeightPx = Number.parseInt(String(BUILTIN_CUSTOM_GRAPH_PLOT_HEIGHT), 10) || 360;
  const hostHeight = Math.max(240, plotHeightPx);
  const [exportFrame, setExportFrame] = useState(null);
  const [cursorIndex, setCursorIndex] = useState(0);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const headerStyle = useMemo(
    () =>
      chartHeaderStyle || {
        fontSize: 16,
        fontWeight: 600,
        color: '#fff',
      },
    [chartHeaderStyle]
  );

  const handleFrameChange = useCallback((frame) => {
    setExportFrame(frame || null);
    if (frame && typeof frame.index === 'number') {
      setCursorIndex(frame.index);
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    setFullscreenOpen((v) => !v);
  }, []);

  const headerActions = (
    <PlaybackHeaderActions
      onFullscreen={toggleFullscreen}
      fullscreenOpen={fullscreenOpen}
      onExport={onExport}
      g={g}
      exportFrame={exportFrame}
      shellVariant={shellVariant}
      advancedSurface={advancedSurface}
      headerStyle={headerStyle}
      chartSurface={chartSurface}
    />
  );

  const hostProps = {
    playbackConfig,
    client: baseUrlClient,
    dashboardApiParams,
    onFrameChange: handleFrameChange,
    initialIndex: cursorIndex,
  };

  if (!baseUrlClient) {
    return (
      <CustomGraphCardShell
        title={title}
        chartHeaderStyle={headerStyle}
        shellVariant={shellVariant}
        advancedSurface={advancedSurface}
        chartSurface={chartSurface}
        headerActions={headerActions}
        status="error"
        statusTitle="Unavailable"
        statusSubtitle="API client required for floor playback"
        widgetId={g?.id ?? null}
        graphId="floor_plan_playback"
      />
    );
  }

  const fullscreenClose = (
    <IconButton
      aria-label="Exit fullscreen"
      onClick={toggleFullscreen}
      sx={{
        color: '#fff',
        border: '1px solid rgba(255,255,255,0.28)',
        borderRadius: '10px',
        width: 40,
        height: 40,
      }}
      data-testid="floor-playback-fullscreen-close"
    >
      <CloseFullscreenIcon fontSize="small" />
    </IconButton>
  );

  return (
    <>
      <CustomGraphCardShell
        title={title}
        chartHeaderStyle={headerStyle}
        shellVariant={shellVariant}
        advancedSurface={advancedSurface}
        chartSurface={chartSurface}
        plotHeight={hostHeight}
        plotPadding={4}
        headerActions={headerActions}
        widgetId={g?.id ?? null}
        graphId="floor_plan_playback"
      >
        {!fullscreenOpen ? (
          <FloorPlaybackHost {...hostProps} height={hostHeight - 8} compact />
        ) : (
          <Box
            sx={{
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: 0.55,
              fontSize: 13,
            }}
          >
            Playing in fullscreen…
          </Box>
        )}
      </CustomGraphCardShell>

      <Dialog
        fullScreen
        open={fullscreenOpen}
        onClose={toggleFullscreen}
        data-testid="floor-playback-fullscreen-dialog"
        // Topbar/sidebar use ~10001–10003; Dialog default (1300) sits under them and looks cropped.
        sx={{ zIndex: 11000 }}
        // Let the speed Select menu (ported to body) take focus without fighting the Dialog trap.
        disableEnforceFocus
        PaperProps={{
          sx: {
            bgcolor: '#0d1117',
            color: '#fff',
            backgroundImage: 'none',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            m: 0,
            borderRadius: 0,
            maxWidth: '100%',
            width: '100%',
            height: '100%',
          },
        }}
      >
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            width: '100%',
          }}
        >
          {fullscreenOpen ? (
            <FloorPlaybackHost
              {...hostProps}
              height="100%"
              compact={false}
              fullscreen
              timelineEndAdornment={fullscreenClose}
            />
          ) : null}
        </Box>
      </Dialog>
    </>
  );
}
