/**
 * Timeline / scrubber UI — media-player style (Phase 7 polish).
 * No API coupling.
 */

import React from 'react';
import { Box, IconButton, MenuItem, Select, Slider, Typography } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import { PLAYBACK_SPEED_OPTIONS } from './constants';

/**
 * Format a frame timestamp (e.g. "16 Jul 2026 • 5:15 PM").
 * @param {string|Date|null|undefined} ts
 */
export function formatPlaybackTimestamp(ts) {
  if (!ts) return '—';
  try {
    const d = ts instanceof Date ? ts : new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const datePart = d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const timePart = d.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return `${datePart} • ${timePart}`;
  } catch {
    return String(ts);
  }
}

/**
 * Human label for playback type (kept for tests / legacy callers).
 * @param {string} playbackType
 */
export function formatPlaybackTypeLabel(playbackType) {
  const t = String(playbackType || '').toLowerCase();
  if (t === 'occupancy') return 'Occupancy Playback';
  return 'Energy Playback';
}

/**
 * @param {object} props
 * @param {object} props.state — playback controller state
 * @param {string[]} [props.timestamps]
 * @param {string} [props.floorName]
 * @param {() => void} props.onPlay
 * @param {() => void} props.onPause
 * @param {(index: number) => void} props.onSeek
 * @param {(speed: number) => void} [props.onSpeedChange]
 * @param {React.ReactNode} [props.endAdornment] — e.g. fullscreen close
 * @param {boolean} [props.compact]
 * @param {boolean} [props.fullscreen]
 */
export default function TimelineControls({
  state,
  timestamps = [],
  floorName = '',
  onPlay,
  onPause,
  onSeek,
  onSpeedChange,
  endAdornment = null,
  compact = false,
  fullscreen = false,
}) {
  const count = state?.frameCount || 0;
  const index = state?.index || 0;
  const playing = Boolean(state?.playing);
  const speed = Number(state?.speed) > 0 ? Number(state.speed) : 1;
  const currentTs = timestamps[index] || null;
  const disabled = count <= 0;
  const timestampLabel = formatPlaybackTimestamp(currentTs);
  const dense = compact && !fullscreen;
  const speedOptions = PLAYBACK_SPEED_OPTIONS.some((o) => o.value === speed)
    ? PLAYBACK_SPEED_OPTIONS
    : [...PLAYBACK_SPEED_OPTIONS, { value: speed, label: `${speed}×` }];

  const floorChip = floorName ? (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75,
        minWidth: 0,
        flexShrink: 1,
      }}
    >
      <Box
        aria-hidden
        sx={{
          width: fullscreen ? 10 : 8,
          height: fullscreen ? 10 : 8,
          borderRadius: '50%',
          bgcolor: '#4caf50',
          flexShrink: 0,
          boxShadow: fullscreen ? '0 0 0 3px rgba(76,175,80,0.25)' : 'none',
        }}
      />
      <Typography
        data-testid="floor-playback-floor-name"
        sx={{
          fontSize: dense ? 12 : fullscreen ? 15 : 14,
          fontWeight: 600,
          lineHeight: 1.2,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {floorName}
      </Typography>
    </Box>
  ) : null;

  const speedSelect = (
    <Select
      size="small"
      value={speed}
      disabled={disabled || typeof onSpeedChange !== 'function'}
      onChange={(e) => onSpeedChange?.(Number(e.target.value))}
      aria-label="Playback speed"
      data-testid="floor-playback-speed"
      MenuProps={{
        // Portal to body so Popper can read real viewport coords (disablePortal
        // inside Dialog breaks anchoring — menu jumps to bottom-right).
        // z-index must beat fullscreen Dialog (11000).
        disablePortal: false,
        sx: { zIndex: 12000 },
        ModalProps: {
          disableScrollLock: true,
        },
        PaperProps: {
          sx: {
            maxHeight: 320,
            bgcolor: fullscreen ? '#1c2330' : undefined,
            color: fullscreen ? '#fff' : undefined,
          },
        },
      }}
      sx={{
        minWidth: dense ? 68 : fullscreen ? 88 : 76,
        fontSize: dense ? 12 : fullscreen ? 14 : 13,
        height: dense ? 28 : fullscreen ? 40 : 32,
        fontWeight: 600,
        bgcolor: fullscreen ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.9)',
        color: fullscreen ? '#fff' : '#111',
        '& .MuiSelect-icon': {
          color: fullscreen ? 'rgba(255,255,255,0.8)' : undefined,
        },
        '& .MuiSelect-select': {
          py: fullscreen ? 1 : 0.5,
          px: 1.25,
        },
        '& .MuiOutlinedInput-notchedOutline': {
          borderColor: fullscreen ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.2)',
        },
        '&:hover .MuiOutlinedInput-notchedOutline': {
          borderColor: fullscreen ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.35)',
        },
      }}
    >
      {speedOptions.map((opt) => (
        <MenuItem key={opt.value} value={opt.value} sx={{ fontSize: 14 }}>
          {opt.label}
        </MenuItem>
      ))}
    </Select>
  );

  if (fullscreen) {
    return (
      <Box
        data-testid="floor-playback-timeline"
        data-layout="fullscreen"
        sx={{
          flexShrink: 0,
          px: { xs: 2, md: 3 },
          py: 1.75,
          bgcolor: 'rgba(10,12,18,0.92)',
          borderTop: '1px solid rgba(255,255,255,0.1)',
          backdropFilter: 'blur(10px)',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            maxWidth: 1400,
            mx: 'auto',
            width: '100%',
          }}
        >
          {floorChip}
          <IconButton
            size="large"
            aria-label={playing ? 'Pause' : 'Play'}
            disabled={disabled}
            onClick={playing ? onPause : onPlay}
            data-testid="floor-playback-play-toggle"
            sx={{
              width: 48,
              height: 48,
              bgcolor: playing ? 'rgba(76,175,80,0.28)' : 'rgba(255,255,255,0.1)',
              color: '#fff',
              '&:hover': {
                bgcolor: playing ? 'rgba(76,175,80,0.4)' : 'rgba(255,255,255,0.16)',
              },
            }}
          >
            {playing ? <PauseIcon /> : <PlayArrowIcon fontSize="large" />}
          </IconButton>
          <Slider
            size="medium"
            min={0}
            max={Math.max(0, count - 1)}
            step={1}
            value={disabled ? 0 : index}
            disabled={disabled}
            onChange={(_, value) => onSeek?.(Array.isArray(value) ? value[0] : value)}
            aria-label="Playback scrubber"
            sx={{
              flex: 1,
              color: '#4caf50',
              height: 6,
              '& .MuiSlider-thumb': {
                width: 16,
                height: 16,
              },
              '& .MuiSlider-rail': {
                opacity: 0.35,
              },
            }}
          />
          <Typography
            data-testid="floor-playback-timestamp"
            sx={{
              fontSize: 14,
              fontWeight: 500,
              whiteSpace: 'nowrap',
              minWidth: 160,
              textAlign: 'right',
              opacity: 0.95,
            }}
          >
            {timestampLabel}
          </Typography>
          {speedSelect}
          {endAdornment}
        </Box>
      </Box>
    );
  }

  return (
    <Box
      data-testid="floor-playback-timeline"
      sx={{
        mt: dense ? 0.25 : 0.75,
        px: dense ? 0.5 : 1.5,
        py: dense ? 0.5 : 1,
        bgcolor: 'rgba(0,0,0,0.04)',
        borderRadius: 1,
        flexShrink: 0,
      }}
    >
      <Box
        data-testid="floor-playback-info"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 0.25,
          mb: dense ? 0.35 : 0.75,
          minWidth: 0,
        }}
      >
        {floorChip}
        <Typography
          data-testid="floor-playback-timestamp"
          sx={{
            fontSize: dense ? 12 : 14,
            fontWeight: 500,
            lineHeight: 1.2,
            opacity: 0.9,
            ml: 'auto',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {timestampLabel}
        </Typography>
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: dense ? 0.5 : 1.25 }}>
        <IconButton
          size={dense ? 'small' : 'medium'}
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={disabled}
          onClick={playing ? onPause : onPlay}
          data-testid="floor-playback-play-toggle"
          sx={{
            bgcolor: playing ? 'rgba(76,175,80,0.18)' : 'rgba(0,0,0,0.06)',
            '&:hover': { bgcolor: playing ? 'rgba(76,175,80,0.28)' : 'rgba(0,0,0,0.1)' },
          }}
        >
          {playing ? (
            <PauseIcon fontSize={dense ? 'small' : 'medium'} />
          ) : (
            <PlayArrowIcon fontSize={dense ? 'small' : 'medium'} />
          )}
        </IconButton>
        <Slider
          size="small"
          min={0}
          max={Math.max(0, count - 1)}
          step={1}
          value={disabled ? 0 : index}
          disabled={disabled}
          onChange={(_, value) => onSeek?.(Array.isArray(value) ? value[0] : value)}
          aria-label="Playback scrubber"
          sx={{
            flex: 1,
            mx: 0.5,
            py: 0.5,
            color: '#4caf50',
            '& .MuiSlider-thumb': {
              width: dense ? 12 : 14,
              height: dense ? 12 : 14,
            },
          }}
        />
        {speedSelect}
      </Box>
    </Box>
  );
}
