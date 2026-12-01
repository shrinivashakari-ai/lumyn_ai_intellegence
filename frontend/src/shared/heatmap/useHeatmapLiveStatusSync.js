import { useEffect, useRef } from "react";
import {
  applyHeatmapAreaStatusLive,
  applyHeatmapFloorLightLive,
  applyHeatmapFloorOccupancyLive,
} from "./heatmapLiveActions";
import createHeatmapLiveSocket from "./heatmapLiveSocket";

const isLiveDisplayMode = (mode) => mode === "Light" || mode === "Occupancy";

/**
 * Heatmap live status (all 3 variants via this hook only).
 *
 * The server pushes live processor reads (null when the processor cannot
 * answer) after listener changes, on a periodic resync, and once when the
 * socket (re)connects. Floor, area and mode changes are fetched by HeatMap.jsx.
 */
export function useHeatmapLiveStatusSync({
  dispatch,
  selectedFloorId,
  displayMode,
  selectedAreaId,
}) {
  const latestRef = useRef({
    selectedFloorId,
    displayMode,
    selectedAreaId,
  });
  const socketRef = useRef(null);
  const latestSequenceByStreamRef = useRef(new Map());
  const liveEnabled = isLiveDisplayMode(displayMode);

  useEffect(() => {
    latestRef.current = {
      selectedFloorId,
      displayMode,
      selectedAreaId,
    };
  }, [selectedFloorId, displayMode, selectedAreaId]);

  useEffect(() => {
    if (!liveEnabled) {
      socketRef.current?.close();
      socketRef.current = null;
      return undefined;
    }

    const socket = createHeatmapLiveSocket({
      onOpen: () => {
        latestSequenceByStreamRef.current.clear();
      },
      onFloorLight: (payload, envelope) => {
        if (!isCurrentFloorMessage(payload, latestRef.current)) return;
        if (!isNewerLiveMessage(payload, envelope, latestSequenceByStreamRef.current)) return;
        dispatch(applyHeatmapFloorLightLive(payload));
      },
      onFloorOccupancy: (payload, envelope) => {
        if (!isCurrentFloorMessage(payload, latestRef.current)) return;
        if (!isNewerLiveMessage(payload, envelope, latestSequenceByStreamRef.current)) return;
        dispatch(applyHeatmapFloorOccupancyLive(payload));
      },
      onAreaStatus: (payload, envelope) => {
        if (!isCurrentFloorMessage(payload, latestRef.current)) return;
        if (
          latestRef.current.selectedAreaId == null ||
          String(payload.area_id) !== String(latestRef.current.selectedAreaId)
        ) return;
        if (!isNewerLiveMessage(payload, envelope, latestSequenceByStreamRef.current)) return;
        dispatch(applyHeatmapAreaStatusLive(payload));
      },
    });

    socketRef.current = socket;
    socket.subscribe({
      floorId: latestRef.current.selectedFloorId,
      areaId: latestRef.current.selectedAreaId,
      displayMode: latestRef.current.displayMode,
    });
    socket.start();

    return () => {
      socket.close();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [dispatch, liveEnabled]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;
    if (!selectedFloorId) return;
    if (!isLiveDisplayMode(displayMode)) return;

    socket.subscribe({
      floorId: selectedFloorId,
      areaId: selectedAreaId,
      displayMode,
    });
  }, [selectedFloorId, selectedAreaId, displayMode]);
}

export default useHeatmapLiveStatusSync;

export function isCurrentFloorMessage(payload, selection) {
  const messageFloorId =
    payload?.floor_id ?? payload?.areas?.find((area) => area?.floor_id != null)?.floor_id;
  return (
    selection.selectedFloorId != null &&
    messageFloorId != null &&
    String(messageFloorId) === String(selection.selectedFloorId)
  );
}

export function isNewerLiveMessage(payload, envelope, lastSeen) {
  const floorId =
    payload?.floor_id ?? payload?.areas?.find((area) => area?.floor_id != null)?.floor_id;
  const streamId = payload?.area_id ?? floorId;
  const key = `${envelope?.type ?? ""}:${streamId ?? ""}`;
  const seq = envelope?.seq;
  if (typeof seq === "number" && Number.isFinite(seq)) {
    const previous = lastSeen.get(key);
    if (previous?.kind === "sequence" && seq <= previous.value) return false;
    lastSeen.set(key, { kind: "sequence", value: seq });
    return true;
  }
  const capturedAt = Date.parse(envelope?.captured_at ?? "");
  if (!Number.isFinite(capturedAt)) return true;
  const previous = lastSeen.get(key);
  if (previous?.kind === "timestamp" && capturedAt < previous.value) return false;
  lastSeen.set(key, { kind: "timestamp", value: capturedAt });
  return true;
}
