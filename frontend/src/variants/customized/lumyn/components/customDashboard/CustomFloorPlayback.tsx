import { useEffect, useMemo, useState } from "react"
import { fetchFloorPlanData } from "../../api/floorPlan"
import type {
  CustomPlaybackConfig,
  CustomPlaybackFrames,
  CustomPlaybackSpeed,
} from "../../api/customDashboard"
import {
  getFloorPlanPlaybackGradient,
  type FloorPlanPlaybackMetric,
} from "../floorplan/floorPlanPlaybackColor"
import type { FloorPlanData } from "../../types/floorPlan"
import { FloorPlanMap } from "../floorplan/FloorPlanMap"
import { CustomWidgetSelect } from "./CustomWidgetSelect"

export function CustomFloorPlayback({
  config,
  playback,
}: {
  config: CustomPlaybackConfig
  playback: CustomPlaybackFrames
}) {
  const [floorPlanState, setFloorPlanState] = useState<{
    floorId: number
    data: FloorPlanData
  } | null>(null)
  const [floorPlanError, setFloorPlanError] = useState<{
    floorId: number
    message: string
  } | null>(null)
  const [selectedFrame, setSelectedFrame] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackSpeed, setPlaybackSpeed] = useState<CustomPlaybackSpeed>(config.speed)
  const frames = playback.frames
  const floorId = playback.floor_id
  const floorPlan = floorPlanState?.floorId === floorId ? floorPlanState.data : null
  const currentFloorError = floorPlanError?.floorId === floorId
    ? floorPlanError.message
    : null

  useEffect(() => {
    let cancelled = false
    void fetchFloorPlanData(floorId, "occupancy").then((data) => {
      if (!cancelled) setFloorPlanState({ floorId, data })
    }).catch((error: unknown) => {
      if (!cancelled) {
        setFloorPlanError({
          floorId,
          message: error instanceof Error ? error.message : "Floor plan could not be loaded.",
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [floorId])

  useEffect(() => {
    if (!isPlaying || frames.length < 2) return undefined
    const timer = window.setTimeout(() => {
      if (selectedFrame + 1 >= frames.length) {
        setIsPlaying(false)
      } else {
        setSelectedFrame(selectedFrame + 1)
      }
    }, 1000 / playbackSpeed)
    return () => window.clearTimeout(timer)
  }, [frames.length, isPlaying, playbackSpeed, selectedFrame])

  const frameValues = useMemo(() => new Map(
    (frames[selectedFrame]?.areas ?? []).flatMap((area) =>
      typeof area.value === "number" ? [[area.area_id, area.value] as const] : [],
    ),
  ), [frames, selectedFrame])
  const occupancyStatuses = useMemo(() => new Map(
    (frames[selectedFrame]?.areas ?? []).flatMap((area) =>
      area.status
        ? [[area.area_id, area.status] as const]
        : [],
    ),
  ), [frames, selectedFrame])
  const allValues = useMemo(
    () => frames.flatMap((frame) => frame.areas.flatMap((area) =>
      typeof area.value === "number" ? [area.value] : [],
    )),
    [frames],
  )
  const minValue = allValues.length > 0 ? Math.min(...allValues) : 0
  const maxValue = allValues.length > 0 ? Math.max(...allValues) : 0
  const currentFrame = frames[selectedFrame]
  const category = config.category ?? (config.metric === "occupancy" ? "space" : "energy")
  const convertsWattHours =
    (config.metric === "consumption" || config.metric === "savings") &&
    playback.meta.unit.toLowerCase() === "wh"
  const displayUnit = convertsWattHours ? "kWh" : playback.meta.unit
  const displayScale = convertsWattHours ? 1 / 1000 : 1
  const displayFrameValues = useMemo(
    () => new Map([...frameValues].map(([areaId, value]) => [areaId, value * displayScale])),
    [frameValues, displayScale],
  )
  const formatPlaybackValue = (value: number) =>
    new Intl.NumberFormat(undefined, {
      maximumFractionDigits: convertsWattHours ? 3 : 2,
    }).format(value * displayScale)
  const energyMetric: FloorPlanPlaybackMetric = config.metric === "savings" || config.metric === "average_power"
    ? config.metric
    : "consumption"
  const metricLabel = config.metric === "consumption"
    ? "Energy Consumption"
    : config.metric === "savings"
      ? "Energy Saved"
      : config.metric === "average_power"
        ? "Average Power"
        : "Occupancy"

  return (
    <section
      className="custom-dashboard-playback"
      aria-label={`${playback.floor_name ? `${playback.floor_name} ` : ""}${category === "space" ? "occupancy" : "energy"} playback`}
    >
      <div className="custom-dashboard-playback__heading">
        {playback.floor_name ? <strong>{playback.floor_name}</strong> : null}
        <span>
          {currentFrame
            ? `${new Date(currentFrame.timestamp).toLocaleString()} · ${category === "space" ? "Occupancy status" : metricLabel} (${displayUnit})`
            : "No playback samples"}
        </span>
      </div>
      <div className="custom-dashboard-playback__map">
        {currentFloorError ? (
          <p className="custom-dashboard-error" role="alert">{currentFloorError}</p>
        ) : floorPlan ? (
          <FloorPlanMap
            imagePath={floorPlan.floorPlanPath}
            boundary={floorPlan.boundary}
            areas={floorPlan.areas}
            viewMode="energy"
            searchQuery=""
            floorName={playback.floor_name}
            playback={category === "space"
              ? { kind: "occupancy", statuses: occupancyStatuses }
              : {
                  kind: "energy",
                  values: displayFrameValues,
                  min: minValue * displayScale,
                  max: maxValue * displayScale,
                  unit: displayUnit,
                  metric: energyMetric,
                }}
          />
        ) : (
          <p className="custom-dashboard-manager__status">Loading floor plan...</p>
        )}
      </div>
      {frames.length > 0 ? (
        <>
          {category === "energy" ? (
            <div className="custom-dashboard-playback__legend" aria-label={`${config.metric} ${displayUnit} color scale`}>
              <span>{formatPlaybackValue(minValue)} {displayUnit}</span>
              <span
                className="custom-dashboard-playback__gradient"
                style={{ background: getFloorPlanPlaybackGradient(energyMetric) }}
              />
              <span>{formatPlaybackValue(maxValue)} {displayUnit}</span>
            </div>
          ) : (
            <div className="custom-dashboard-playback__occupancy-legend" aria-label="Occupancy status legend">
              <span><i className="is-occupied" />Occupied</span>
              <span><i className="is-unoccupied" />Unoccupied</span>
              <span><i className="is-no-data" />Unknown / no sample</span>
            </div>
          )}
          <div className="custom-dashboard-playback__controls">
            <button
              type="button"
              className="custom-dashboard-link"
              disabled={frames.length < 2}
              onClick={() => {
                if (selectedFrame >= frames.length - 1) setSelectedFrame(0)
                setIsPlaying((playing) => !playing)
              }}
            >
              {isPlaying ? "Pause" : "Play"}
            </button>
            <input
              type="range"
              min={0}
              max={frames.length - 1}
              value={selectedFrame}
              aria-label={`${category === "space" ? "Occupancy" : "Energy"} playback timeline`}
              onChange={(event) => {
                setIsPlaying(false)
                setSelectedFrame(Number(event.target.value))
              }}
            />
            <span>{selectedFrame + 1} / {frames.length}</span>
            <label className="custom-dashboard-playback__speed">
              Speed
              <CustomWidgetSelect
                value={String(playbackSpeed)}
                ariaLabel="Playback speed"
                onChange={(value) => setPlaybackSpeed(Number(value) as CustomPlaybackSpeed)}
                options={[0.5, 1, 2, 4, 6, 8, 10, 12, 14, 16].map((speed) => ({
                  value: String(speed),
                  label: `${speed}×`,
                }))}
              />
            </label>
          </div>
          <p className="custom-dashboard-playback__note">{playback.meta.missing_values}</p>
        </>
      ) : (
        <p className="custom-dashboard-empty">
          No historical {category === "space" ? "occupancy" : "Energy"} samples were found for this floor and date range.
        </p>
      )}
    </section>
  )
}
