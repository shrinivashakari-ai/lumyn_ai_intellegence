import { useEffect, useMemo, useState } from "react"
import { X } from "lucide-react"
import { createPortal } from "react-dom"
import {
  fetchAreaActionOptionsForSchedule,
  mapZoneTypeForApi,
  parseShadeLevel,
  parseZoneKelvin,
  parseZoneLevel,
} from "../../../api/areaControl"
import { ScheduleFormSelect } from "./ScheduleFormSelect"
import type {
  ScheduleActionKind,
  ScheduleFormAction,
  ScheduleFormLocation,
  ScheduleLightStatus,
  ScheduleOccupancySetting,
} from "../../../types/scheduleCreate"

interface AddScheduleActionModalProps {
  open: boolean
  location: ScheduleFormLocation | null
  initialAction?: ScheduleFormAction | null
  editAllMode?: boolean
  onClose: () => void
  onAdd: (action: ScheduleFormAction | ScheduleFormAction[]) => void
}

function percentNumber(value: string | undefined, fallback: string) {
  if (!value) return fallback
  const parsed = Number.parseInt(value.replace("%", ""), 10)
  return Number.isFinite(parsed) ? String(Math.max(0, Math.min(100, parsed))) : fallback
}

const ALL_ZONES_ID = -1
const OCCUPANCY_OPTIONS: ScheduleOccupancySetting[] = ["Disabled", "Auto", "Vacancy"]

export function AddScheduleActionModal({
  open,
  location,
  initialAction = null,
  editAllMode = false,
  onClose,
  onAdd,
}: AddScheduleActionModalProps) {
  const [actionKind, setActionKind] = useState<ScheduleActionKind | "">("")
  const [lightStatus, setLightStatus] = useState<ScheduleLightStatus>("On")
  const [occupancySetting, setOccupancySetting] = useState<ScheduleOccupancySetting>("Auto")
  const [sceneCode, setSceneCode] = useState<number | null>(null)
  const [zoneId, setZoneId] = useState<number | null>(null)
  const [zoneBrightness, setZoneBrightness] = useState("45")
  const [zoneCct, setZoneCct] = useState("4000")
  const [fadeTime, setFadeTime] = useState("02")
  const [delayTime, setDelayTime] = useState("02")
  const [scenes, setScenes] = useState<{ id: number; name: string }[]>([])
  const [zones, setZones] = useState<
    { id: number; name: string; type: string; brightness?: string; temperature?: string }[]
  >([])
  const [shadeGroups, setShadeGroups] = useState<{ id: number; name: string; level?: string }[]>([])
  const [shadeGroupId, setShadeGroupId] = useState<number | null>(null)
  const [shadeLevel, setShadeLevel] = useState("50")
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [allowZoneSync, setAllowZoneSync] = useState(false)
  const [allowShadeSync, setAllowShadeSync] = useState(false)
  const isEditing = initialAction != null
  const isEditAll = editAllMode && !isEditing
  const showAsUpdate = isEditing || isEditAll

  const lightZones = useMemo(
    () => zones.filter((zone) => zone.type !== "shade"),
    [zones],
  )

  useEffect(() => {
    if (!open || !location) return undefined

    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoading(true)
    setLoadError(null)
    setAllowZoneSync(false)
    setAllowShadeSync(false)

    fetchAreaActionOptionsForSchedule(location.areaId)
      .then((options) => {
        if (cancelled) return
        const mappedZones = options.zones
          .map((zone) => ({
            id: zone.id,
            name: zone.name,
            type: mapZoneTypeForApi(zone.type),
            brightness: zone.brightness,
            temperature: zone.temperature,
          }))
          .filter((zone) => zone.type !== "shade")
        setScenes(options.scenes)
        setZones(mappedZones)
        setShadeGroups(options.shadeGroups)

        if (initialAction) {
          setActionKind(initialAction.kind)
          setLightStatus(initialAction.lightStatus ?? "On")
          setOccupancySetting(initialAction.occupancySetting ?? "Auto")
          setSceneCode(initialAction.sceneCode ?? options.scenes[0]?.id ?? null)
          setZoneId(initialAction.zoneId ?? mappedZones[0]?.id ?? null)
          setZoneBrightness(percentNumber(initialAction.zoneBrightness, "45"))
          setZoneCct(percentNumber(initialAction.zoneTemperature, "4000"))
          setFadeTime((initialAction.fadeTime ?? "02").replace(/\D/g, "").slice(0, 2) || "02")
          setDelayTime((initialAction.delayTime ?? "02").replace(/\D/g, "").slice(0, 2) || "02")
          setShadeGroupId(initialAction.shadeGroupId ?? options.shadeGroups[0]?.id ?? null)
          setShadeLevel(percentNumber(initialAction.shadeLevel, "50"))
          return
        }

        setActionKind("")
        setLightStatus("On")
        setOccupancySetting("Auto")
        setSceneCode(options.scenes[0]?.id ?? null)
        const firstZone = mappedZones[0]
        setZoneId(firstZone?.id ?? null)
        setZoneBrightness(firstZone ? String(parseZoneLevel(firstZone)) : "45")
        setZoneCct(firstZone ? String(parseZoneKelvin(firstZone) ?? 4000) : "4000")
        setFadeTime("02")
        setDelayTime("02")
        const firstShade = options.shadeGroups[0]
        setShadeGroupId(firstShade?.id ?? null)
        setShadeLevel(firstShade ? String(parseShadeLevel(firstShade)) : "50")
      })
      .catch((error) => {
        if (!cancelled) {
          setScenes([])
          setZones([])
          setShadeGroups([])
          setLoadError(error instanceof Error ? error.message : "Failed to load area actions")
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [initialAction, location, open])

  const selectedZone = useMemo(() => {
    if (zoneId === ALL_ZONES_ID) return lightZones[0] ?? null
    return lightZones.find((zone) => zone.id === zoneId) ?? null
  }, [lightZones, zoneId])

  useEffect(() => {
    if (!selectedZone || !allowZoneSync) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setZoneBrightness(String(parseZoneLevel(selectedZone)))
    setZoneCct(String(parseZoneKelvin(selectedZone) ?? 4000))
  }, [allowZoneSync, selectedZone])

  const selectedShade = useMemo(
    () => shadeGroups.find((shade) => shade.id === shadeGroupId) ?? null,
    [shadeGroupId, shadeGroups],
  )

  useEffect(() => {
    if (!selectedShade || !allowShadeSync) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShadeLevel("0")
  }, [allowShadeSync, selectedShade])

  if (!open || !location) return null

  const hasScene = location.actions.some((action) => action.kind === "scene")
  const hasZone = location.actions.some((action) => action.kind === "zone")
  const hideSceneOption = !isEditing && !isEditAll && hasZone
  const hideZoneOption = !isEditing && !isEditAll && hasScene
  const actionOptions = [
    { value: "occupancy", label: "Occupancy" },
    ...(!hideSceneOption ? [{ value: "scene" as const, label: "Scene" }] : []),
    ...(!hideZoneOption ? [{ value: "zone" as const, label: "Zone" }] : []),
    { value: "shade", label: "Shade" },
  ] satisfies { value: ScheduleActionKind; label: string }[]

  const brightnessValue = Math.min(100, Math.max(0, Number(zoneBrightness) || 0))
  const shadeValue = Math.min(100, Math.max(0, Number(shadeLevel) || 0))
  const zoneType = (selectedZone?.type ?? "dimmed").toLowerCase()
  const showBrightness = zoneType === "dimmed" || zoneType === "whitetune"
  const showCct = zoneType === "whitetune"

  const buildZoneAction = (
    zone: { id: number; name: string; type: string },
    id: string,
  ): ScheduleFormAction => ({
    id,
    kind: "zone",
    zoneId: zone.id,
    zoneName: zone.name,
    zoneType: zone.type,
    lightStatus,
    zoneBrightness: showBrightness ? `${brightnessValue}%` : undefined,
    zoneTemperature: showCct ? `${Number(zoneCct) || 4000}K` : undefined,
    fadeTime: showBrightness ? `${fadeTime} s` : undefined,
    delayTime: showBrightness ? `${delayTime} s` : undefined,
  })

  const handleAdd = () => {
    if (!actionKind) return
    const id = initialAction?.id ?? `${location.areaId}-${actionKind}-${Date.now()}`
    if (actionKind === "occupancy") {
      onAdd({ id, kind: "occupancy", occupancySetting })
    } else if (actionKind === "scene") {
      const scene = scenes.find((item) => item.id === sceneCode)
      if (!scene) return
      onAdd({ id, kind: "scene", sceneCode: scene.id, sceneName: scene.name })
    } else if (actionKind === "zone") {
      if (zoneId === ALL_ZONES_ID) {
        if (lightZones.length === 0) return
        onAdd(
          lightZones.map((zone, index) =>
            buildZoneAction(zone, `${location.areaId}-zone-${zone.id}-${Date.now()}-${index}`),
          ),
        )
      } else {
        const zone = lightZones.find((item) => item.id === zoneId)
        if (!zone) return
        onAdd(buildZoneAction(zone, id))
      }
    } else if (actionKind === "shade") {
      const shade = shadeGroups.find((item) => item.id === shadeGroupId)
      if (!shade) return
      onAdd({
        id,
        kind: "shade",
        shadeGroupId: shade.id,
        shadeGroupName: shade.name,
        shadeLevel: `${shadeValue}%`,
      })
    }
    onClose()
  }

  const canAdd =
    actionKind === "occupancy" ||
    (actionKind === "scene" && sceneCode != null) ||
    (actionKind === "zone" && zoneId != null && (zoneId !== ALL_ZONES_ID || lightZones.length > 0)) ||
    (actionKind === "shade" && shadeGroupId != null)

  return createPortal(
    <div className="floor-dialog__backdrop" role="presentation" onClick={onClose}>
      <div
        className="floor-dialog schedule-create-modal schedule-create-modal--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-schedule-action-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="floor-dialog__header-row">
          <h2 id="add-schedule-action-title" className="floor-dialog__title">
            {showAsUpdate ? "Edit Action" : "Add Action"}
          </h2>
          <button
            type="button"
            className="processor-dialog__close"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} strokeWidth={2} />
          </button>
        </div>

        <label className="create-area-group__field">
          <span className="create-area-group__label">Select action to apply to this location *</span>
          <ScheduleFormSelect
            value={actionKind}
            onChange={(value) => setActionKind(value as ScheduleActionKind)}
            options={actionOptions.map((option) => ({
              value: option.value,
              label: option.label,
            }))}
            placeholder="Select action"
            ariaLabel="Select action to apply to this location"
          />
        </label>

        {loadError ? <p className="create-schedule__error">{loadError}</p> : null}

        {actionKind === "occupancy" && (
          <div className="schedule-create-modal__options">
            <p className="create-area-group__label">Select occupancy type</p>
            {OCCUPANCY_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                className="schedule-create-modal__option"
                data-selected={occupancySetting === option}
                onClick={() => setOccupancySetting(option)}
              >
                {option}
              </button>
            ))}
          </div>
        )}

        {actionKind === "scene" && (
          <label className="create-area-group__field">
            <span className="create-area-group__label">Select scene</span>
            <ScheduleFormSelect
              value={sceneCode != null ? String(sceneCode) : ""}
              onChange={(value) => setSceneCode(Number(value))}
              options={scenes.map((scene) => ({
                value: String(scene.id),
                label: scene.name,
              }))}
              placeholder={isLoading ? "Loading scenes..." : "No scenes available"}
              disabled={isLoading || scenes.length === 0}
              ariaLabel="Select scene"
            />
          </label>
        )}

        {actionKind === "zone" && (
          <>
            <label className="create-area-group__field">
              <span className="create-area-group__label">Select a zone</span>
              <ScheduleFormSelect
                value={zoneId != null ? String(zoneId) : ""}
                onChange={(value) => {
                  setAllowZoneSync(true)
                  setZoneId(Number(value))
                }}
                options={[
                  ...(lightZones.length >= 2
                    ? [{ value: String(ALL_ZONES_ID), label: "All Zones" }]
                    : []),
                  ...lightZones.map((zone) => ({
                    value: String(zone.id),
                    label: zone.name,
                  })),
                ]}
                placeholder={isLoading ? "Loading zones..." : "No zones available"}
                disabled={isLoading || lightZones.length === 0}
                ariaLabel="Select a zone"
              />
            </label>
            {selectedZone ? (
              <div className="schedule-create-modal__zone-config">
                <p className="schedule-create-modal__zone-name">
                  {zoneId === ALL_ZONES_ID ? "All Zones" : selectedZone.name}
                </p>

                <div className="schedule-create-modal__options">
                  <p className="create-area-group__label">Power</p>
                  {(["On", "Off"] as ScheduleLightStatus[]).map((status) => (
                    <button
                      key={status}
                      type="button"
                      className="schedule-create-modal__option"
                      data-selected={lightStatus === status}
                      onClick={() => setLightStatus(status)}
                    >
                      {status}
                    </button>
                  ))}
                </div>

                {showBrightness ? (
                  <>
                    <div className="schedule-create-modal__zone-brightness">
                      <span className="schedule-create-modal__zone-brightness-label">Brightness</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={brightnessValue}
                        className="schedule-create-modal__zone-slider"
                        onChange={(event) => setZoneBrightness(event.target.value)}
                        aria-label="Zone brightness"
                      />
                      <span className="schedule-create-modal__zone-brightness-value">
                        {brightnessValue}%
                      </span>
                    </div>
                    {showCct ? (
                      <label className="create-area-group__field">
                        <span className="create-area-group__label">Color temperature</span>
                        <input
                          type="number"
                          min={1800}
                          max={6500}
                          className="create-area-group__input"
                          value={zoneCct}
                          onChange={(event) => setZoneCct(event.target.value.replace(/\D/g, ""))}
                          aria-label="Zone color temperature"
                        />
                      </label>
                    ) : null}
                    <div className="schedule-create-modal__zone-meta">
                      <label className="schedule-create-modal__zone-meta-field">
                        <span>FADE</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          className="schedule-create-modal__zone-meta-input"
                          value={fadeTime}
                          onChange={(event) =>
                            setFadeTime(event.target.value.replace(/\D/g, "").slice(0, 2))
                          }
                          aria-label="Fade time in seconds"
                        />
                        <span className="schedule-create-modal__zone-meta-suffix">s</span>
                      </label>
                      <label className="schedule-create-modal__zone-meta-field">
                        <span>DELAY</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          className="schedule-create-modal__zone-meta-input"
                          value={delayTime}
                          onChange={(event) =>
                            setDelayTime(event.target.value.replace(/\D/g, "").slice(0, 2))
                          }
                          aria-label="Delay time in seconds"
                        />
                        <span className="schedule-create-modal__zone-meta-suffix">s</span>
                      </label>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        )}

        {actionKind === "shade" && (
          <>
            <label className="create-area-group__field">
              <span className="create-area-group__label">Select shade group</span>
              <ScheduleFormSelect
                value={shadeGroupId != null ? String(shadeGroupId) : ""}
                onChange={(value) => {
                  setAllowShadeSync(true)
                  setShadeGroupId(Number(value))
                }}
                options={shadeGroups.map((shade) => ({
                  value: String(shade.id),
                  label: shade.name,
                }))}
                placeholder={isLoading ? "Loading shade groups..." : "No shade groups available"}
                disabled={isLoading || shadeGroups.length === 0}
                ariaLabel="Select shade group"
              />
            </label>
            <div className="schedule-create-modal__zone-brightness">
              <span className="schedule-create-modal__zone-brightness-label">Shade level</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={shadeValue}
                className="schedule-create-modal__zone-slider"
                onChange={(event) => setShadeLevel(event.target.value)}
                aria-label="Shade level"
              />
              <span className="schedule-create-modal__zone-brightness-value">{shadeValue}%</span>
            </div>
          </>
        )}

        <div className="floor-dialog__footer">
          <button type="button" className="floor-dialog__cancel" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="floor-dialog__confirm"
            onClick={handleAdd}
            disabled={!canAdd || isLoading}
          >
            {showAsUpdate ? "Update Action" : "Add Action"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
