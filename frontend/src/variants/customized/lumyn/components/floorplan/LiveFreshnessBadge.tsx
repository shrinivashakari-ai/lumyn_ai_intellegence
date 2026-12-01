import { LIVE_FRESHNESS_LABEL, type LiveFreshness } from "../../lib/heatmap/heatmapLiveMessage"

interface LiveFreshnessBadgeProps {
  freshness: LiveFreshness
  capturedAt?: string | null
}

export function LiveFreshnessBadge({ freshness, capturedAt }: LiveFreshnessBadgeProps) {
  const parsed = capturedAt ? new Date(capturedAt) : null
  const updated =
    parsed && !Number.isNaN(parsed.getTime()) ? ` · updated ${parsed.toLocaleTimeString()}` : ""
  return (
    <span
      className={`floor-plan-page__live-badge floor-plan-page__live-badge--${freshness}`}
      role="status"
      data-freshness={freshness}
    >
      ● {LIVE_FRESHNESS_LABEL[freshness]}
      {freshness === "live" || freshness === "stale" || freshness === "last_known" ? updated : ""}
    </span>
  )
}
