import { useCallback, useEffect, useRef } from "react"
import type { FloorPlanArea, FloorPlanViewMode } from "../../types/floorPlan"
import {
  mergeLiveLightIntoAreas,
  mergeLiveOccupancyIntoAreas,
  patchAreaLiveFields,
} from "./heatmapLiveStateMerge"
import { shouldDropLiveAreaStatusPush } from "./liveCachePushGuard"
import { isCacheLightStaleVsPreferred } from "./isCacheLightStaleVsPreferred"
import {
  clearPreferredLight,
  getActivePreferredLight,
  type PreferredLightEntry,
} from "./preferredLight"
import {
  buildHeatmapLiveSocketUrl,
  connectHeatmapLiveSocket,
} from "./heatmapLiveSocket"
import {
  createLiveOrderGuard,
  isLastKnownMessage,
  type HeatmapLiveMessage,
} from "./heatmapLiveMessage"

type SetAreas = (updater: (previous: FloorPlanArea[]) => FloorPlanArea[]) => void

const RECONNECT_BASE_MS = 2500
const RECONNECT_MAX_MS = 30000

/** Session flag: if the API has no /ws/heatmap/live yet, stop spamming the console. */
let heatmapLiveUnavailable = false

/** Clear after backend restart / floor change so LIVE can recover without a full page reload. */
export function resetHeatmapLiveUnavailable(): void {
  heatmapLiveUnavailable = false
}

function cacheLightStatusFromPatch(
  lightStatus: boolean | string | null | undefined,
): "on" | "off" | null {
  if (lightStatus === true) return "on"
  if (lightStatus === false) return "off"
  if (typeof lightStatus === "string") {
    const lower = lightStatus.toLowerCase()
    if (lower === "on") return "on"
    if (lower === "off") return "off"
  }
  return null
}

/**
 * Light/Occupancy: WebSocket pushes. The backend sends live processor reads
 * (source "live"); full-floor live snapshots are applied when newer. Only
 * last-known (cache) full-floor dumps are suppressed after the live=1 load, and
 * older/out-of-order messages are dropped (see heatmapLiveMessage.ts).
 * Energy: socket closed.
 * On repeated WS failures, disable for this page session and leave REST polling on.
 */
export function useHeatmapLiveStatusSync(options: {
  enabled: boolean
  floorId: number | null
  selectedAreaId: number | null
  viewMode: FloorPlanViewMode
  preferredLightByAreaId?: Map<number, PreferredLightEntry>
  onConnectedChange?: (connected: boolean) => void
  /** Reports freshness metadata of every accepted message (for the Live/Stale indicator). */
  onLiveMessage?: (info: {
    lastKnown: boolean
    processorReachable: boolean | null
    capturedAt: string | null
  }) => void
  onAreaStatus?: (status: Extract<HeatmapLiveMessage, { type: "area_status" }>) => void
  /** One-shot live=0 REST when WS is unavailable (reconnect fallback). */
  onFallbackToCache?: () => void
  /** When false, ignore cache WS pushes until live=1 floor load finishes. */
  canApplyCachePush?: () => boolean
  /**
   * When false, ignore full-floor cache snapshots (WS subscribe dump).
   * Keep false after live=1 so only incremental area patches update the map.
   */
  canApplyFullFloorCachePush?: () => boolean
  setAreas: SetAreas
}): void {
  const {
    enabled,
    floorId,
    selectedAreaId,
    viewMode,
    preferredLightByAreaId,
    onConnectedChange,
    onLiveMessage,
    onAreaStatus,
    onFallbackToCache,
    canApplyCachePush,
    canApplyFullFloorCachePush,
    setAreas,
  } = options

  const onLiveMessageRef = useRef(onLiveMessage)
  // eslint-disable-next-line react-hooks/refs
  onLiveMessageRef.current = onLiveMessage
  const onAreaStatusRef = useRef(onAreaStatus)
  // eslint-disable-next-line react-hooks/refs
  onAreaStatusRef.current = onAreaStatus

  const preferredRef = useRef(preferredLightByAreaId)
  // eslint-disable-next-line react-hooks/refs
  preferredRef.current = preferredLightByAreaId
  const onConnectedChangeRef = useRef(onConnectedChange)
  // eslint-disable-next-line react-hooks/refs
  onConnectedChangeRef.current = onConnectedChange
  const onFallbackToCacheRef = useRef(onFallbackToCache)
  // eslint-disable-next-line react-hooks/refs
  onFallbackToCacheRef.current = onFallbackToCache
  const canApplyCachePushRef = useRef(canApplyCachePush)
  // eslint-disable-next-line react-hooks/refs
  canApplyCachePushRef.current = canApplyCachePush
  const canApplyFullFloorCachePushRef = useRef(canApplyFullFloorCachePush)
  // eslint-disable-next-line react-hooks/refs
  canApplyFullFloorCachePushRef.current = canApplyFullFloorCachePush
  const setAreasRef = useRef(setAreas)
  // eslint-disable-next-line react-hooks/refs
  setAreasRef.current = setAreas
  const selectedAreaIdRef = useRef(selectedAreaId)
  // eslint-disable-next-line react-hooks/refs
  selectedAreaIdRef.current = selectedAreaId
  const subscriptionRef = useRef({ floorId, selectedAreaId, viewMode })
  // eslint-disable-next-line react-hooks/refs
  subscriptionRef.current = { floorId, selectedAreaId, viewMode }
  const socketRef = useRef<WebSocket | null>(null)

  const sendSubscription = useCallback(() => {
    const socket = socketRef.current
    const subscription = subscriptionRef.current
    if (!socket || socket.readyState !== 1 || subscription.floorId == null) return
    socket.send(
      JSON.stringify({
        action: "subscribe",
        floor_id: subscription.floorId,
        area_id: subscription.selectedAreaId,
        display_mode: subscription.viewMode === "occupancy" ? "Occupancy" : "Light",
      }),
    )
  }, [])

  useEffect(() => {
    // Floor/mode remount: allow another WS attempt (e.g. API restarted after earlier 404s).
    if (enabled && floorId != null && viewMode !== "energy") {
      heatmapLiveUnavailable = false
    }

    if (!enabled || floorId == null || viewMode === "energy" || heatmapLiveUnavailable) {
      onConnectedChangeRef.current?.(false)
      return
    }

    const url = buildHeatmapLiveSocketUrl({ floorId })
    if (!url) {
      onConnectedChangeRef.current?.(false)
      return
    }

    let closed = false
    let socket: WebSocket | null = null
    let reconnectTimer: number | undefined
    let attempts = 0
    let sawOpen = false

    const markUnavailable = () => {
      if (heatmapLiveUnavailable) return
      heatmapLiveUnavailable = true
      onConnectedChangeRef.current?.(false)
      onFallbackToCacheRef.current?.()
    }

    const allowFullFloorCache = () =>
      canApplyFullFloorCachePushRef.current == null
        ? true
        : Boolean(canApplyFullFloorCachePushRef.current())

    const orderGuard = createLiveOrderGuard()

    const handleMessage = (msg: HeatmapLiveMessage) => {
      if (msg.type === "ping" || msg.type === "pong" || msg.type === "error") return
      if (
        msg.floor_id == null ||
        String(msg.floor_id) !== String(subscriptionRef.current.floorId)
      ) return
      if (
        msg.type === "area_status" &&
        (selectedAreaIdRef.current == null ||
          String(msg.area_id) !== String(selectedAreaIdRef.current))
      ) return
      const lastKnown = isLastKnownMessage(msg)

      // Cached pushes are held back until the live=1 floor load finished.
      if (lastKnown && canApplyCachePushRef.current && !canApplyCachePushRef.current()) {
        return
      }
      // Older / out-of-order messages (by seq, else captured_at) never overwrite newer state.
      if (!orderGuard.accept(msg)) return

      const report = () =>
        onLiveMessageRef.current?.({
          lastKnown,
          processorReachable: msg.processor_reachable ?? null,
          capturedAt: msg.captured_at ?? null,
        })

      if (
        msg.type === "floor_light" &&
        (subscriptionRef.current.viewMode === "light" || subscriptionRef.current.viewMode === "occupancy")
      ) {
        const patches = msg.areas ?? []
        // Only last-known (cache) full-floor dumps are suppressed; live snapshots always apply.
        if (lastKnown && patches.length > 1 && !allowFullFloorCache()) {
          return
        }
        report()
        setAreasRef.current((previous) => {
          const preferred = preferredRef.current
          // A live processor read is authoritative; only cached values yield to a recent
          // confirmed preference.
          const filtered = patches.filter((patch) => {
            if (!lastKnown) return true
            const want = getActivePreferredLight(preferred, patch.id)
            if (want == null) return true
            const cacheStatus = cacheLightStatusFromPatch(patch.light_status)
            return !isCacheLightStaleVsPreferred({
              preferredLightStatus: want,
              cacheLightStatus: cacheStatus,
            })
          })
          if (preferred) {
            for (const patch of filtered) {
              clearPreferredLight(preferred, patch.id)
            }
          }
          return mergeLiveLightIntoAreas(previous, filtered)
        })
        return
      }

      if (msg.type === "floor_occupancy" && subscriptionRef.current.viewMode === "occupancy") {
        const patches = msg.areas ?? []
        if (lastKnown && patches.length > 1 && !allowFullFloorCache()) {
          return
        }
        report()
        setAreasRef.current((previous) => mergeLiveOccupancyIntoAreas(previous, patches))
        return
      }

      if (msg.type === "area_status") {
        if (shouldDropLiveAreaStatusPush()) return
        const openAreaId = selectedAreaIdRef.current
        if (openAreaId != null && msg.area_id !== openAreaId) return
        report()
        onAreaStatusRef.current?.(msg)
        setAreasRef.current((previous) =>
          previous.map((area) => {
            if (area.id !== msg.area_id) return area
            const preferred = preferredRef.current
            const want = lastKnown ? getActivePreferredLight(preferred, area.id) : null
            const cacheStatus = cacheLightStatusFromPatch(msg.light_status)
            if (
              want != null &&
              isCacheLightStaleVsPreferred({
                preferredLightStatus: want,
                cacheLightStatus: cacheStatus,
              })
            ) {
              return area
            }
            if (preferred) clearPreferredLight(preferred, area.id)
            return patchAreaLiveFields(area, {
              id: msg.area_id,
              light_status: msg.light_status,
              light_level: msg.light_level,
              occupancy_status: msg.occupancy_status,
              processor_reachable: msg.processor_reachable,
            })
          }),
        )
      }
    }

    const scheduleReconnect = () => {
      if (closed || heatmapLiveUnavailable) return
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempts)
      attempts += 1
      reconnectTimer = window.setTimeout(connect, delay)
    }

    const connect = () => {
      if (closed || heatmapLiveUnavailable) return
      try {
        socket = connectHeatmapLiveSocket(url, {
          onOpen: () => {
            sawOpen = true
            attempts = 0
            heatmapLiveUnavailable = false
            // The backend's sequence counter is process-local and restarts from
            // zero when the API restarts. A new socket is a new ordering epoch.
            orderGuard.reset()
            onConnectedChangeRef.current?.(true)
            sendSubscription()
          },
          onClose: () => {
            if (socketRef.current === socket) socketRef.current = null
            onConnectedChangeRef.current?.(false)
            if (!sawOpen && attempts >= 8) {
              markUnavailable()
              return
            }
            scheduleReconnect()
          },
          onError: () => {
            onConnectedChangeRef.current?.(false)
          },
          onMessage: handleMessage,
        })
        socketRef.current = socket
      } catch {
        onConnectedChangeRef.current?.(false)
        scheduleReconnect()
      }
    }

    connect()

    return () => {
      closed = true
      if (reconnectTimer != null) window.clearTimeout(reconnectTimer)
      try {
        socket?.close()
      } catch {
        // ignore
      }
      if (socketRef.current === socket) socketRef.current = null
      onConnectedChangeRef.current?.(false)
    }
  }, [enabled, floorId, sendSubscription, viewMode])

  useEffect(() => {
    sendSubscription()
  }, [floorId, selectedAreaId, sendSubscription, viewMode])
}
