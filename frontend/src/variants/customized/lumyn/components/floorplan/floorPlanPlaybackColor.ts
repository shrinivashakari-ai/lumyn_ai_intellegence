const PLAYBACK_SATURATION = 78
const PLAYBACK_LIGHT_MIN = 42
const PLAYBACK_LIGHT_MAX = 92

export type FloorPlanPlaybackMetric = "consumption" | "savings" | "average_power"

const PLAYBACK_METRIC_HUES: Record<FloorPlanPlaybackMetric, number> = {
  consumption: 210,
  savings: 145,
  average_power: 32,
}

export function getFloorPlanPlaybackGradient(metric: FloorPlanPlaybackMetric): string {
  const hue = PLAYBACK_METRIC_HUES[metric]
  return `linear-gradient(90deg, hsl(${hue} ${PLAYBACK_SATURATION}% ${PLAYBACK_LIGHT_MAX}%), hsl(${hue} ${PLAYBACK_SATURATION}% ${PLAYBACK_LIGHT_MIN}%))`
}

const PLAYBACK_STROKE_DARKEN = 30
const PLAYBACK_STROKE_LIGHT_MIN = 22

function playbackLightness(value: number, min: number, max: number): number {
  const ratio = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0
  return PLAYBACK_LIGHT_MAX - ratio * (PLAYBACK_LIGHT_MAX - PLAYBACK_LIGHT_MIN)
}

export function getFloorPlanPlaybackColor(
  value: number,
  min: number,
  max: number,
  metric: FloorPlanPlaybackMetric,
): string {
  return `hsl(${PLAYBACK_METRIC_HUES[metric]} ${PLAYBACK_SATURATION}% ${playbackLightness(value, min, max)}%)`
}

/** A darker shade of the fill so neighbouring areas with similar values stay distinguishable. */
export function getFloorPlanPlaybackStroke(
  value: number,
  min: number,
  max: number,
  metric: FloorPlanPlaybackMetric,
): string {
  const lightness = Math.max(
    PLAYBACK_STROKE_LIGHT_MIN,
    playbackLightness(value, min, max) - PLAYBACK_STROKE_DARKEN,
  )
  return `hsl(${PLAYBACK_METRIC_HUES[metric]} ${PLAYBACK_SATURATION}% ${lightness}%)`
}
