/**
 * Shared Floor Playback host — geometry once, overlay colors per frame (Phase 7 / 8.5).
 * Geometry reloads only when floor_id changes. Frames reload on config/time changes.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, CircularProgress, Typography } from '@mui/material';
import { useDispatch, useSelector } from 'react-redux';
import {
  fetchFloors,
  selectFloors,
} from '../../../../variants/customized/redux/slice/floor/floorSlice';
import { logBuilderRollout } from '../../builderRolloutLog';
import { FilterSource } from '../../visualization/constants';
import FloorRuntime from '../FloorRuntime';
import { loadFloorGeometry } from '../geometry/floorGeometry';
import TimelineControls from './TimelineControls';
import { createFrameFillResolver } from './frameModel';
import { loadFloorGeometryPayload, loadPlaybackFrames } from './framesLoader';
import { normalizePlaybackConfig } from './playbackConfig';
import { usePlaybackController } from './usePlaybackController';

const TIMELINE_RESERVE_PX = 96;
const TIMELINE_RESERVE_COMPACT_PX = 80;
const TIMELINE_RESERVE_FULLSCREEN_PX = 88;

/**
 * @param {object} props
 * @param {object} props.playbackConfig
 * @param {import('axios').AxiosInstance} props.client
 * @param {object|null} [props.dashboardApiParams]
 * @param {number} [props.height]
 * @param {boolean} [props.compact]
 * @param {boolean} [props.fullscreen]
 * @param {boolean} [props.showTimeline]
 * @param {number} [props.initialIndex]
 * @param {React.ReactNode} [props.timelineEndAdornment]
 * @param {(frame: object|null) => void} [props.onFrameChange]
 */
export default function FloorPlaybackHost({
  playbackConfig,
  client,
  dashboardApiParams = null,
  height = 360,
  compact = false,
  fullscreen = false,
  showTimeline = true,
  initialIndex = 0,
  timelineEndAdornment = null,
  onFrameChange,
}) {
  const dispatch = useDispatch();
  const floors = useSelector(selectFloors) || [];

  const cfg = useMemo(
    () => normalizePlaybackConfig(playbackConfig),
    [playbackConfig]
  );

  const [geometry, setGeometry] = useState(null);
  const [frames, setFrames] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [geometryLoading, setGeometryLoading] = useState(false);
  const [framesLoading, setFramesLoading] = useState(false);
  const [error, setError] = useState('');
  const geometryFloorIdRef = useRef(null);

  const timeRangeKey = useMemo(
    () => JSON.stringify(cfg.time_range || null),
    [cfg.time_range]
  );

  const usesDashboardTime = cfg.time_source === FilterSource.DASHBOARD;
  const dashboardStart = usesDashboardTime ? dashboardApiParams?.startDate : null;
  const dashboardEnd = usesDashboardTime ? dashboardApiParams?.endDate : null;

  useEffect(() => {
    dispatch(fetchFloors());
  }, [dispatch]);

  const floorName = useMemo(() => {
    if (cfg.floor_id == null) return '';
    const floor = floors.find((f) => Number(f.id) === Number(cfg.floor_id));
    return floor?.floor_name || floor?.name || `Floor ${cfg.floor_id}`;
  }, [floors, cfg.floor_id]);

  // Geometry: only when floor_id changes
  useEffect(() => {
    if (!client || !cfg.floor_id) {
      setGeometry(null);
      geometryFloorIdRef.current = null;
      return undefined;
    }

    if (geometryFloorIdRef.current === cfg.floor_id) {
      return undefined;
    }

    let cancelled = false;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;

    (async () => {
      setGeometryLoading(true);
      setError('');
      setGeometry(null);
      try {
        const geoPayload = await loadFloorGeometryPayload(client, cfg.floor_id, {
          signal: ac?.signal,
        });
        if (cancelled) return;
        const model = loadFloorGeometry({
          areas: geoPayload.areas || [],
          floor_plan: geoPayload.floor_plan,
          boundaryValues: geoPayload.boundary_values,
        });
        setGeometry(model);
        geometryFloorIdRef.current = cfg.floor_id;
      } catch (err) {
        if (cancelled) return;
        const message = err?.message || 'Failed to load floor geometry';
        logBuilderRollout('playback_geometry_error', {
          floor_id: cfg.floor_id,
          error: message,
        });
        setError(message);
        setGeometry(null);
        geometryFloorIdRef.current = null;
      } finally {
        if (!cancelled) setGeometryLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      ac?.abort?.();
    };
  }, [client, cfg.floor_id]);

  // Frames: metric / interval / time / playback type — never geometry
  useEffect(() => {
    if (!client || !cfg.floor_id) {
      setFrames([]);
      setWarnings([]);
      return undefined;
    }

    let cancelled = false;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;

    (async () => {
      setFramesLoading(true);
      setError('');
      try {
        const framesResult = await loadPlaybackFrames(client, cfg, {
          dashboardApiParams,
          signal: ac?.signal,
        });
        if (cancelled) return;
        setFrames(framesResult.frames || []);
        setWarnings(framesResult.warnings || []);
      } catch (err) {
        if (cancelled) return;
        const message = err?.message || 'Failed to load floor playback frames';
        logBuilderRollout('playback_frames_error', {
          floor_id: cfg.floor_id,
          playback_type: cfg.playback_type,
          error: message,
        });
        setError(message);
        setFrames([]);
      } finally {
        if (!cancelled) setFramesLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      ac?.abort?.();
    };
  }, [
    client,
    cfg.floor_id,
    cfg.playback_type,
    cfg.metric,
    cfg.interval,
    cfg.time_source,
    timeRangeKey,
    // Custom time ignores dashboard filter — do not reload on dashboard changes.
    dashboardStart,
    dashboardEnd,
  ]);

  const controller = usePlaybackController({
    frameCount: frames.length,
    speed: cfg.speed,
    loop: false,
    autoPlay: false,
    initialIndex,
  });

  const currentFrame = frames[controller.state.index] || null;
  const getFill = useMemo(
    () => createFrameFillResolver(currentFrame, cfg.playback_type),
    [currentFrame, cfg.playback_type]
  );
  const timestamps = useMemo(() => frames.map((f) => f.timestamp), [frames]);
  const overlayAreas = useMemo(
    () => geometry?.areas?.map((a) => a.source || a) || [],
    [geometry]
  );

  useEffect(() => {
    onFrameChange?.(currentFrame);
  }, [currentFrame, onFrameChange]);

  const loading = geometryLoading || framesLoading;

  if (!cfg.floor_id) {
    return (
      <Box
        data-testid="floor-playback-host"
        sx={{
          height,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: 'rgba(0,0,0,0.04)',
          borderRadius: 1,
        }}
      >
        <Typography sx={{ fontSize: 13, opacity: 0.7 }}>Select a floor to preview</Typography>
      </Box>
    );
  }

  if (loading && !geometry) {
    return (
      <Box
        data-testid="floor-playback-host"
        sx={{
          height,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: 1,
        }}
      >
        <CircularProgress size={28} />
        <Typography sx={{ fontSize: 13, opacity: 0.7 }}>Loading floor playback…</Typography>
      </Box>
    );
  }

  if (error && !geometry) {
    return (
      <Box data-testid="floor-playback-host" sx={{ p: 2 }}>
        <Typography color="error" sx={{ fontSize: 13 }}>
          {error}
        </Typography>
      </Box>
    );
  }

  const timelineReserve = !showTimeline
    ? 0
    : fullscreen
      ? TIMELINE_RESERVE_FULLSCREEN_PX
      : compact
        ? TIMELINE_RESERVE_COMPACT_PX
        : TIMELINE_RESERVE_PX;

  const hostHeightSx =
    typeof height === 'number' ? { height } : { height: height || '100%', flex: 1 };

  return (
    <Box
      data-testid="floor-playback-host"
      data-fullscreen={fullscreen ? 'true' : 'false'}
      sx={{
        ...hostHeightSx,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        width: '100%',
        overflow: 'hidden',
      }}
    >
      {error ? (
        <Typography color="error" sx={{ fontSize: 12, mb: 0.5, flexShrink: 0 }}>
          {error}
        </Typography>
      ) : null}
      {warnings.length
        ? warnings.map((w) => (
            <Typography key={w} sx={{ fontSize: 12, opacity: 0.75, mb: 0.5, flexShrink: 0 }}>
              {w}
            </Typography>
          ))
        : null}
      {framesLoading && geometry ? (
        <Typography sx={{ fontSize: 12, opacity: 0.7, mb: 0.5, flexShrink: 0 }}>
          Updating frames…
        </Typography>
      ) : null}
      <Box sx={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', flexDirection: 'column' }}>
        <FloorRuntime
          geometry={geometry}
          areas={overlayAreas}
          floorPlanUrl={geometry?.floorPlanUrl}
          getFill={getFill}
          height={fullscreen ? '100%' : Math.max(160, (typeof height === 'number' ? height : 360) - timelineReserve)}
          surfaceBg={fullscreen ? '#161b22' : '#f5f5f5'}
        />
      </Box>
      {showTimeline ? (
        <TimelineControls
          state={controller.state}
          timestamps={timestamps}
          floorName={floorName}
          onPlay={controller.play}
          onPause={controller.pause}
          onSeek={controller.seek}
          onSpeedChange={controller.setSpeed}
          endAdornment={timelineEndAdornment}
          compact={compact}
          fullscreen={fullscreen}
        />
      ) : null}
    </Box>
  );
}
