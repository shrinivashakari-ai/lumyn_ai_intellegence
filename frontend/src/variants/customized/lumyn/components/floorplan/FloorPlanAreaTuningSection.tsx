import { useEffect, useState } from "react"
import {
  fetchTuningSettings,
  isValidHighEndTrim,
  updateZoneTuning,
} from "../../api/areaTuning"
import type { TuningZone } from "../../types/areaTuning"

interface FloorPlanAreaTuningSectionProps {
  areaId: number
  active: boolean
}

export function FloorPlanAreaTuningSection({
  areaId,
  active,
}: FloorPlanAreaTuningSectionProps) {
  const [zones, setZones] = useState<TuningZone[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isZoneTuningUpdateLoading, setIsZoneTuningUpdateLoading] = useState(false)
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null)
  const [draftHighEndTrim, setDraftHighEndTrim] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const loadTuning = async () => {
    setIsLoading(true)
    setError(null)
    setStatusMessage(null)
    try {
      const data = await fetchTuningSettings(areaId)
      const nextZones = data.zones ?? []
      setZones(nextZones)
      if (nextZones.length > 0) {
        setSelectedZoneId((current) => {
          if (current != null && nextZones.some((zone) => zone.zone_id === current)) {
            return current
          }
          return nextZones[0].zone_id
        })
      } else {
        setSelectedZoneId(null)
        setDraftHighEndTrim("")
      }
    } catch (loadError) {
      setZones([])
      setSelectedZoneId(null)
      setDraftHighEndTrim("")
      setError(loadError instanceof Error ? loadError.message : "Failed to load tuning settings")
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    if (!active) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError(null)
      setStatusMessage(null)
      return
    }
    void loadTuning()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, areaId])

  useEffect(() => {
    const zone = zones.find((item) => item.zone_id === selectedZoneId)
    if (!zone) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraftHighEndTrim("")
      return
    }
    setDraftHighEndTrim(
      zone.high_end_trim != null ? String(zone.high_end_trim) : "",
    )
  }, [selectedZoneId, zones])

  const showRangeWarning =
    draftHighEndTrim.trim().length >= 2 && !isValidHighEndTrim(draftHighEndTrim)

  const canSave =
    selectedZoneId != null &&
    isValidHighEndTrim(draftHighEndTrim) &&
    !isLoading &&
    !isZoneTuningUpdateLoading

  const handleSave = async () => {
    if (!selectedZoneId || !isValidHighEndTrim(draftHighEndTrim)) return

    setIsZoneTuningUpdateLoading(true)
    setError(null)
    setStatusMessage(null)
    try {
      await updateZoneTuning({
        zone_id: selectedZoneId,
        HighEndTrim: Number(draftHighEndTrim.trim()),
      })
      const refreshed = await fetchTuningSettings(areaId)
      setZones(refreshed.zones ?? [])
      setStatusMessage("Tuning settings saved.")
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save tuning settings")
    } finally {
      setIsZoneTuningUpdateLoading(false)
    }
  }

  return (
    <section className="floor-plan-area-config-dialog__section floor-plan-area-config-dialog__section--tuning">
      <h3 className="floor-plan-area-config-dialog__label">TUNING SETTINGS</h3>

      {isLoading ? (
        <p className="floor-plan-area-config-dialog__loading">Loading tuning settings...</p>
      ) : zones.length === 0 ? (
        <p className="floor-plan-area-config-dialog__empty">
          No dimmed zones available for tuning.
        </p>
      ) : (
        <div className="floor-plan-area-config-dialog__tuning">
          <label className="floor-plan-area-config-dialog__tuning-field">
            <span className="floor-plan-area-config-dialog__tuning-field-label">Zone</span>
            <select
              className="floor-plan-area-config-dialog__tuning-select"
              value={selectedZoneId ?? ""}
              disabled={isZoneTuningUpdateLoading}
              onChange={(event) => {
                const parsed = Number(event.target.value)
                setSelectedZoneId(Number.isFinite(parsed) ? parsed : null)
                setStatusMessage(null)
              }}
            >
              {zones.map((zone) => (
                <option key={zone.zone_id} value={zone.zone_id}>
                  {zone.zone_name}
                </option>
              ))}
            </select>
          </label>

          <label className="floor-plan-area-config-dialog__tuning-field">
            <span className="floor-plan-area-config-dialog__tuning-field-label">
              High End Trim
            </span>
            <input
              type="number"
              min={56}
              max={100}
              step={1}
              className="floor-plan-area-config-dialog__tuning-input"
              placeholder="56–100"
              value={draftHighEndTrim}
              disabled={isZoneTuningUpdateLoading || selectedZoneId == null}
              onChange={(event) => {
                setDraftHighEndTrim(event.target.value)
                setStatusMessage(null)
              }}
            />
            {showRangeWarning ? (
              <span className="floor-plan-area-config-dialog__tuning-warning">
                High End Trim must be between 56 and 100.
              </span>
            ) : (
              <span className="floor-plan-area-config-dialog__tuning-hint">
                Valid range: 56–100 (processor load controller trim).
              </span>
            )}
          </label>

        </div>
      )}

      <div className="floor-plan-area-config-dialog__tuning-actions">
        <button
          type="button"
          className="floor-plan-area-config-dialog__tuning-save"
          disabled={!canSave}
          onClick={() => void handleSave()}
        >
          {isZoneTuningUpdateLoading ? "Applying…" : "Apply Tuning"}
        </button>
      </div>

      {error ? <p className="floor-plan-area-config-dialog__error">{error}</p> : null}
      {statusMessage ? (
        <p className="floor-plan-area-config-dialog__tuning-success">{statusMessage}</p>
      ) : null}
    </section>
  )
}
