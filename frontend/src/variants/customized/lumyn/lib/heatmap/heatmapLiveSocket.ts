import { getStoredToken } from "../authSession"
import { getApiBaseUrl } from "../../api/config"
import { normalizeHeatmapLiveMessage, type HeatmapLiveMessage } from "./heatmapLiveMessage"

export type { HeatmapLiveMessage }

/**
 * Resolve WS host.
 * In Vite DEV with empty VITE_API_BASE_URL, talk to the API on :8000 directly so
 * live sync does not depend on a restarted Vite /ws proxy.
 */
function wsBaseUrl(): string {
  const base = getApiBaseUrl().trim()
  if (base.startsWith("https://")) return `wss://${base.slice("https://".length).replace(/\/$/, "")}`
  if (base.startsWith("http://")) return `ws://${base.slice("http://".length).replace(/\/$/, "")}`
  if (import.meta.env.DEV) {
    return `ws://${window.location.hostname}:8000`
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:"
  return `${proto}//${window.location.host}`
}

export function buildHeatmapLiveSocketUrl(options: {
  floorId: number
  areaId?: number | null
}): string | null {
  const token = getStoredToken()
  if (!token) return null
  const params = new URLSearchParams({
    floor_id: String(options.floorId),
  })
  if (options.areaId != null) {
    params.set("area_id", String(options.areaId))
  }
  return `${wsBaseUrl()}/ws/heatmap/live?${params.toString()}`
}

export function connectHeatmapLiveSocket(
  url: string,
  handlers: {
    onMessage: (msg: HeatmapLiveMessage) => void
    onOpen?: () => void
    onClose?: (event: CloseEvent) => void
    onError?: () => void
  },
): WebSocket {
  const socket = new WebSocket(url)
  socket.onopen = () => handlers.onOpen?.()
  socket.onclose = (event) => handlers.onClose?.(event)
  socket.onerror = () => handlers.onError?.()
  socket.onmessage = (event) => {
    try {
      const data = normalizeHeatmapLiveMessage(JSON.parse(String(event.data)))
      if (!data) return
      if (data.type === "ping") {
        try {
          socket.send("ping")
        } catch {
          // ignore
        }
        return
      }
      handlers.onMessage(data)
    } catch {
      // ignore malformed
    }
  }
  return socket
}
