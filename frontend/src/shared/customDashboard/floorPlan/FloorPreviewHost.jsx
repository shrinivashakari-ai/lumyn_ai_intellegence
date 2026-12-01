/**
 * Floor Preview Host — same runtime as dashboard (Phase 7).
 * Loads first available frame; play / pause / scrub in preview.
 */

import React from 'react';
import { Box, Typography } from '@mui/material';
import { buildPlaybackConfigFromDraft } from './playback/playbackConfig';
import FloorPlaybackHost from './playback/FloorPlaybackHost';
import { createFloorRuntime } from './FloorRuntime';

/** Ensures FloorRuntime is constructible from preview host path. */
export function ensureFloorRuntimePath() {
  return createFloorRuntime();
}

/**
 * @param {object} props
 * @param {object} [props.draft]
 * @param {object} [props.playbackConfig]
 * @param {import('axios').AxiosInstance} [props.client]
 * @param {object|null} [props.dashboardApiParams]
 * @param {number} [props.height]
 */
export default function FloorPreviewHost({
  draft = null,
  playbackConfig = null,
  client = null,
  dashboardApiParams = null,
  height = 320,
}) {
  ensureFloorRuntimePath();

  const cfg =
    playbackConfig ||
    (draft ? buildPlaybackConfigFromDraft(draft) : null);

  if (!client || !cfg?.floor_id) {
    return (
      <Box
        data-testid="floor-preview-host"
        sx={{
          height,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: 0.5,
          bgcolor: 'rgba(0,0,0,0.04)',
          borderRadius: 1,
          border: '1px dashed rgba(0,0,0,0.2)',
        }}
      >
        <Typography sx={{ fontSize: 14, fontWeight: 600 }}>Floor Plan Preview</Typography>
        <Typography sx={{ fontSize: 12, opacity: 0.7, textAlign: 'center', px: 2 }}>
          {!cfg?.floor_id
            ? 'Select a floor to load playback preview.'
            : 'API client required for preview.'}
        </Typography>
      </Box>
    );
  }

  return (
    <Box data-testid="floor-preview-host">
      <FloorPlaybackHost
        playbackConfig={cfg}
        client={client}
        dashboardApiParams={dashboardApiParams}
        height={height}
        compact
      />
    </Box>
  );
}
