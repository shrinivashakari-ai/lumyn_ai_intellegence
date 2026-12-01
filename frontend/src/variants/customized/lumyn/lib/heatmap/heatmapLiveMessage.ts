/**
 * Live heatmap WebSocket contract (pure, no browser/Vite dependencies).
 *
 * Wire format sent by the backend (app/heatmap/live_payload.py):
 *   { type, payload: {...data}, source: "live", live: true, captured_at, seq,
 *     processor_reachable }
 * The shared (basic/advanced) clients read `message.payload`. The customized Lumyn
 * client historically read flat fields, so it normalizes BOTH shapes here and
 * always works with the flat form internally.
 */

export interface LiveMessageMeta {
  /** "live" = read from the processor now; "last_known" = cached value. */
  source?: "live" | "last_known"
  live?: boolean
  captured_at?: string | null
  /** Increasing per backend process; used to drop older / out-of-order messages. */
  seq?: number
  processor_reachable?: boolean | null
}

export type HeatmapLiveMessage = LiveMessageMeta &
  (
    | {
        type: "floor_light"
        floor_id: number
        areas: Array<{
          id: number
          light_status?: boolean | string | null
          light_level?: number | null
          has_light_zones?: boolean | null
          processor_reachable?: boolean | null
        }>
      }
    | {
        type: "floor_occupancy"
        floor_id: number
        areas: Array<{
          id: number
          occupancy_status?: string | null
          processor_reachable?: boolean | null
        }>
      }
    | {
        type: "area_status"
        area_id: number
        floor_id?: number
        light_status?: boolean | string | null
        light_level?: number | null
        has_light_zones?: boolean | null
        occupancy_status?: string | null
        consumption?: number | string | null
        savings?: number | string | null
        energy_source?: "live" | "last_known" | "unknown"
        energy_captured_at?: string | null
      }
    | { type: "ping" | "pong" | "error"; message?: string }
  )

const DATA_TYPES = new Set(["floor_light", "floor_occupancy", "area_status"])
const CONTROL_TYPES = new Set(["ping", "pong", "error"])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Accepts nested ({type,payload}) and flat messages; returns null for unknown shapes. */
export function normalizeHeatmapLiveMessage(raw: unknown): HeatmapLiveMessage | null {
  if (!isRecord(raw)) return null
  const type = raw.type
  if (typeof type !== "string") return null
  if (CONTROL_TYPES.has(type)) return raw as unknown as HeatmapLiveMessage
  if (!DATA_TYPES.has(type)) return null

  const { payload, ...envelope } = raw
  const body = isRecord(payload) ? { ...payload, ...envelope } : { ...envelope }

  if (type === "area_status") {
    const areaId = body.area_id ?? body.id
    if (typeof areaId !== "number") return null
    return { ...body, area_id: areaId } as unknown as HeatmapLiveMessage
  }
  if (!Array.isArray(body.areas)) return null
  const floorId =
    body.floor_id ??
    body.areas.find(
      (area: unknown) =>
        isRecord(area) && area.floor_id != null,
    )?.floor_id
  return {
    ...body,
    ...(floorId != null ? { floor_id: Number(floorId) } : {}),
  } as unknown as HeatmapLiveMessage
}

/** True for cached/last-known data that must never be labelled live. */
export function isLastKnownMessage(msg: LiveMessageMeta): boolean {
  return msg.source === "last_known" || msg.live === false
}

function parseCapturedAt(value: unknown): number | null {
  if (typeof value !== "string") return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/**
 * Drops older / out-of-order messages per stream (type + floor/area).
 * Uses `seq` when present, otherwise `captured_at`. Messages without either
 * cannot be ordered and are always accepted.
 */
export function createLiveOrderGuard(): {
  accept: (msg: HeatmapLiveMessage) => boolean
  reset: () => void
} {
  const lastSeq = new Map<string, number>()
  const lastCapturedAt = new Map<string, number>()

  return {
    accept(msg) {
      if (!DATA_TYPES.has(msg.type)) return true
      const data = msg as LiveMessageMeta & { floor_id?: number; area_id?: number }
      const key = `${msg.type}:${data.area_id ?? data.floor_id ?? ""}`

      if (typeof data.seq === "number" && Number.isFinite(data.seq)) {
        const previous = lastSeq.get(key)
        if (previous != null && data.seq <= previous) return false
        lastSeq.set(key, data.seq)
        return true
      }

      const capturedAt = parseCapturedAt(data.captured_at)
      if (capturedAt != null) {
        const previous = lastCapturedAt.get(key)
        if (previous != null && capturedAt < previous) return false
        lastCapturedAt.set(key, capturedAt)
      }
      return true
    },
    reset() {
      lastSeq.clear()
      lastCapturedAt.clear()
    },
  }
}

export type LiveFreshness = "live" | "connecting" | "stale" | "last_known" | "disconnected"

export const LIVE_STALE_AFTER_MS = 90_000

export function resolveLiveFreshness(input: {
  connected: boolean
  /** Whether a socket was ever attempted for this floor/view. */
  everConnected: boolean
  lastLiveAt: number | null
  lastMessageWasLastKnown: boolean
  processorReachable: boolean | null
  now: number
  staleAfterMs?: number
}): LiveFreshness {
  const staleAfter = input.staleAfterMs ?? LIVE_STALE_AFTER_MS
  if (input.lastMessageWasLastKnown && input.lastLiveAt != null) return "last_known"
  if (!input.connected) return input.everConnected ? "disconnected" : "connecting"
  if (input.processorReachable === false) return "disconnected"
  if (input.lastLiveAt == null) return "connecting"
  if (input.now - input.lastLiveAt > staleAfter) return "stale"
  return "live"
}

export const LIVE_FRESHNESS_LABEL: Record<LiveFreshness, string> = {
  live: "Live",
  connecting: "Connecting…",
  stale: "Stale — not real-time",
  last_known: "Last known — not live",
  disconnected: "Disconnected — current status unavailable",
}
