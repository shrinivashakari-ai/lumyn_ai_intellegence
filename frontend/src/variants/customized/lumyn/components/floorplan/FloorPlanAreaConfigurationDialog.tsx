import { ChevronDown, Lock, Unlock, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { OccupancyMode, OccupancySettingStatus, SceneZoneDraft } from "../../types/areaConfiguration"
import type { AreaScene } from "../../types/areaControl"
import { FloorPlanAreaTuningSection } from "./FloorPlanAreaTuningSection"

interface FloorPlanAreaConfigurationDialogProps {
  open: boolean
  areaId: number
  showTuningSettings: boolean
  isLoading: boolean
  isApplyingAreaSettings: boolean
  error: string | null
  occupancyMode: OccupancySettingStatus
  canModifyDeviceSettings: boolean
  canEditScene: boolean
  deviceUnlocked: boolean
  hasDeviceLock: boolean
  selectedSceneId: number | null
  scenes: AreaScene[]
  sceneZones: SceneZoneDraft[]
  isSceneLoading: boolean
  hasPendingConfigurationChanges: boolean
  onClose: () => void
  onOccupancyModeChange: (mode: OccupancyMode) => void
  onDeviceUnlockedChange: (unlocked: boolean) => void
  onSceneChange: (sceneId: number | null) => void
  onSceneZoneLevelChange: (zoneId: number, level: number) => void
  onSceneZoneKelvinChange: (zoneId: number, kelvin: number) => void
  onSceneZoneTimingChange: (
    zoneId: number,
    field: "fadeTime" | "delayTime",
    value: string,
  ) => void
  onApply: () => void
}

const OCCUPANCY_OPTIONS: { id: OccupancyMode; label: string }[] = [
  { id: "Disabled", label: "DISABLED" },
  { id: "Auto", label: "AUTO" },
  { id: "Vacancy", label: "VACANCY" },
]

function getSceneMenuPosition(trigger: HTMLButtonElement) {
  const rect = trigger.getBoundingClientRect()
  const gap = 4
  const maxMenuHeight = 192
  const viewportPadding = 16
  const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPadding
  const spaceAbove = rect.top - gap - viewportPadding
  const openUpward = spaceBelow < 120 && spaceAbove > spaceBelow
  const availableHeight = Math.max(
    96,
    Math.min(maxMenuHeight, openUpward ? spaceAbove : spaceBelow),
  )

  return {
    left: rect.left,
    width: rect.width,
    maxHeight: availableHeight,
    ...(openUpward
      ? { bottom: window.innerHeight - rect.top + gap }
      : { top: rect.bottom + gap }),
  }
}

export function FloorPlanAreaConfigurationDialog({
  open,
  areaId,
  showTuningSettings,
  isLoading,
  isApplyingAreaSettings,
  error,
  occupancyMode,
  canModifyDeviceSettings,
  canEditScene,
  deviceUnlocked,
  hasDeviceLock,
  selectedSceneId,
  scenes,
  sceneZones,
  isSceneLoading,
  hasPendingConfigurationChanges,
  onClose,
  onOccupancyModeChange,
  onDeviceUnlockedChange,
  onSceneChange,
  onSceneZoneLevelChange,
  onSceneZoneKelvinChange,
  onSceneZoneTimingChange,
  onApply,
}: FloorPlanAreaConfigurationDialogProps) {
  const [sceneDropdownOpen, setSceneDropdownOpen] = useState(false)
  const [hoveredSceneId, setHoveredSceneId] = useState<number | null>(null)
  const [sceneMenuPosition, setSceneMenuPosition] = useState<{
    top?: number
    bottom?: number
    left: number
    width: number
    maxHeight: number
  } | null>(null)
  const sceneDropdownRef = useRef<HTMLDivElement>(null)
  const sceneSelectTriggerRef = useRef<HTMLButtonElement>(null)
  const sceneMenuRef = useRef<HTMLDivElement>(null)

  const updateSceneMenuPosition = () => {
    const trigger = sceneSelectTriggerRef.current
    if (!trigger) return
    setSceneMenuPosition(getSceneMenuPosition(trigger))
  }

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSceneDropdownOpen(false)
      setSceneMenuPosition(null)
      return
    }

    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node
      if (
        sceneDropdownRef.current?.contains(target) ||
        sceneMenuRef.current?.contains(target)
      ) {
        return
      }
      setSceneDropdownOpen(false)
    }

    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [open])

  useEffect(() => {
    if (!sceneDropdownOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSceneMenuPosition(null)
      return
    }

    updateSceneMenuPosition()

    window.addEventListener("resize", updateSceneMenuPosition)
    window.addEventListener("scroll", updateSceneMenuPosition, true)

    return () => {
      window.removeEventListener("resize", updateSceneMenuPosition)
      window.removeEventListener("scroll", updateSceneMenuPosition, true)
    }
  }, [sceneDropdownOpen])

  if (!open) return null

  const showSceneEditor = canEditScene
  const showSceneZones = showSceneEditor && selectedSceneId != null
  const selectedSceneLabel =
    selectedSceneId != null
      ? (scenes.find((scene) => scene.id === selectedSceneId)?.name ??
        "Select a scene type to edit")
      : "Select a scene type to edit"
  const sceneDropdownDisabled = isApplyingAreaSettings || scenes.length === 0

  return createPortal(
    <div className="floor-dialog__backdrop" role="presentation" onClick={onClose}>
      <div
        className="floor-dialog floor-plan-area-config-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="area-configuration-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="floor-dialog__header-row">
          <h2 id="area-configuration-title" className="floor-dialog__title">
            Area Configuration
          </h2>
          <button
            type="button"
            className="processor-dialog__close"
            onClick={onClose}
            disabled={isApplyingAreaSettings}
            aria-label="Close"
          >
            <X size={18} strokeWidth={2} />
          </button>
        </div>

        {isLoading ? (
          <p className="floor-plan-area-config-dialog__loading">Loading configuration...</p>
        ) : (
          <>
            {error ? <p className="floor-plan-area-config-dialog__error">{error}</p> : null}

            <section className="floor-plan-area-config-dialog__section">
              <div className="floor-plan-area-config-dialog__row">
                <h3 className="floor-plan-area-config-dialog__label">KEYPAD &amp; DEVICE SETTINGS</h3>
                <button
                  type="button"
                  className="floor-plan-area-config-dialog__lock-toggle"
                  data-unlocked={deviceUnlocked}
                  onClick={() => onDeviceUnlockedChange(!deviceUnlocked)}
                  disabled={!canModifyDeviceSettings || !hasDeviceLock || isApplyingAreaSettings}
                >
                  {deviceUnlocked ? (
                    <Unlock size={14} strokeWidth={2} />
                  ) : (
                    <Lock size={14} strokeWidth={2} />
                  )}
                  <span>{deviceUnlocked ? "Unlocked" : "Locked"}</span>
                </button>
              </div>
            </section>

            <section className="floor-plan-area-config-dialog__section">
              <h3 className="floor-plan-area-config-dialog__label">EDIT OCCUPANCY</h3>
              {canModifyDeviceSettings ? (
                <div className="floor-plan-area-config-dialog__segmented">
                  {OCCUPANCY_OPTIONS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className="floor-plan-area-config-dialog__segment"
                      data-active={occupancyMode === option.id}
                      onClick={() => onOccupancyModeChange(option.id)}
                      disabled={isApplyingAreaSettings}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="floor-plan-area-config-dialog__readonly">
                  {occupancyMode}
                </p>
              )}
            </section>

            {showSceneEditor ? (
              <section className="floor-plan-area-config-dialog__section">
                <h3 className="floor-plan-area-config-dialog__label">EDIT SCENE</h3>
                <div ref={sceneDropdownRef} className="floor-plan-area-config-dialog__select-wrap">
                  <button
                    ref={sceneSelectTriggerRef}
                    type="button"
                    className="floor-plan-area-config-dialog__select"
                    aria-expanded={sceneDropdownOpen}
                    aria-haspopup="listbox"
                    disabled={sceneDropdownDisabled}
                    onClick={() => {
                      if (sceneDropdownDisabled) return

                      if (sceneDropdownOpen) {
                        setSceneDropdownOpen(false)
                        return
                      }

                      const trigger = sceneSelectTriggerRef.current
                      if (trigger) {
                        setSceneMenuPosition(getSceneMenuPosition(trigger))
                      }
                      setSceneDropdownOpen(true)
                    }}
                  >
                    <span
                      className="floor-plan-area-config-dialog__select-value"
                      data-placeholder={selectedSceneId == null}
                    >
                      {selectedSceneLabel}
                    </span>
                    <ChevronDown
                      size={16}
                      strokeWidth={2}
                      className="floor-plan-area-config-dialog__select-chevron"
                      data-open={sceneDropdownOpen}
                    />
                  </button>
                </div>

                {sceneDropdownOpen && sceneMenuPosition
                  ? createPortal(
                      <div
                        ref={sceneMenuRef}
                        className="floor-plan-area-config-dialog__select-menu"
                        role="listbox"
                        aria-label="Select scene"
                        style={{
                          top: sceneMenuPosition.top,
                          bottom: sceneMenuPosition.bottom,
                          left: sceneMenuPosition.left,
                          width: sceneMenuPosition.width,
                          maxHeight: sceneMenuPosition.maxHeight,
                        }}
                      >
                        {scenes.map((scene) => {
                          const isSelected = selectedSceneId === scene.id
                          const isHighlighted = hoveredSceneId === scene.id

                          return (
                            <button
                              key={scene.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className="floor-plan-area-config-dialog__select-option"
                              data-selected={isSelected}
                              data-highlighted={isHighlighted}
                              onMouseEnter={() => setHoveredSceneId(scene.id)}
                              onMouseLeave={() => setHoveredSceneId(null)}
                              onClick={() => {
                                onSceneChange(scene.id)
                                setSceneDropdownOpen(false)
                              }}
                            >
                              {scene.name}
                            </button>
                          )
                        })}
                      </div>,
                      document.body,
                    )
                  : null}

                {showSceneZones ? (
                  <div className="floor-plan-area-config-dialog__zones">
                    {isSceneLoading ? (
                      <p className="floor-plan-area-config-dialog__loading">Loading scene zones...</p>
                    ) : (
                      sceneZones.map((zone) => (
                        <div
                          key={`zone-${zone.zoneId}`}
                          className="floor-plan-area-config-dialog__zone"
                        >
                          <div className="floor-plan-area-config-dialog__zone-head">
                            <span>
                              {zone.zoneName}
                              {zone.zoneType === "shade" ? " (read-only)" : ""}
                            </span>
                            <span>{zone.level}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={zone.level}
                            className="floor-plan-area-panel__slider"
                            onChange={(event) =>
                              onSceneZoneLevelChange(
                                zone.zoneId,
                                Number(event.target.value),
                              )
                            }
                            disabled={isApplyingAreaSettings || zone.zoneType === "shade"}
                          />
                          {zone.zoneType === "whitetune" ? (
                            <div className="floor-plan-area-panel__zone-temperature">
                              <div className="floor-plan-area-config-dialog__zone-head">
                                <span>{zone.kelvin ?? 4000}K</span>
                              </div>
                              <input
                                type="range"
                                min={1800}
                                max={6500}
                                step={100}
                                value={zone.kelvin ?? 4000}
                                className="floor-plan-area-panel__slider floor-plan-area-panel__temperature-slider"
                                aria-label={`${zone.zoneName} color temperature`}
                                onChange={(event) =>
                                  onSceneZoneKelvinChange(
                                    zone.zoneId,
                                    Number(event.target.value),
                                  )
                                }
                                disabled={isApplyingAreaSettings}
                              />
                              <div className="floor-plan-area-panel__temperature-range">
                                <span>1800K</span>
                                <span>6500K</span>
                              </div>
                            </div>
                          ) : null}
                          {zone.zoneType !== "switched" && zone.zoneType !== "shade" ? (
                            <div className="floor-plan-area-panel__zone-meta">
                              <label className="floor-plan-area-panel__meta-field">
                                <span>FADE</span>
                                <input
                                  type="text"
                                  value={zone.fadeTime}
                                  onChange={(event) =>
                                    onSceneZoneTimingChange(
                                      zone.zoneId,
                                      "fadeTime",
                                      event.target.value,
                                    )
                                  }
                                  disabled={isApplyingAreaSettings}
                                />
                                <span className="floor-plan-area-panel__meta-suffix">s</span>
                              </label>
                              <label className="floor-plan-area-panel__meta-field">
                                <span>DELAY</span>
                                <input
                                  type="text"
                                  value={zone.delayTime}
                                  onChange={(event) =>
                                    onSceneZoneTimingChange(
                                      zone.zoneId,
                                      "delayTime",
                                      event.target.value,
                                    )
                                  }
                                  disabled={isApplyingAreaSettings}
                                />
                                <span className="floor-plan-area-panel__meta-suffix">s</span>
                              </label>
                            </div>
                          ) : null}
                        </div>
                      ))
                    )}
                    {!isSceneLoading && sceneZones.length === 0 ? (
                      <p className="floor-plan-area-config-dialog__empty">
                        No zone assignments for this scene.
                      </p>
                    ) : null}
                  </div>
                ) : null}
                <div className="floor-plan-area-config-dialog__section-actions">
                  <button
                    type="button"
                    className="floor-dialog__confirm"
                    onClick={onApply}
                    disabled={
                      isLoading ||
                      isSceneLoading ||
                      isApplyingAreaSettings ||
                      !hasPendingConfigurationChanges
                    }
                  >
                    {isApplyingAreaSettings ? "Applying..." : "Apply Scene"}
                  </button>
                </div>
              </section>
            ) : null}

            {showTuningSettings ? (
              <FloorPlanAreaTuningSection
                areaId={areaId}
                active={open}
              />
            ) : null}
          </>
        )}

        <div className="floor-dialog__footer">
          <button
            type="button"
            className="floor-dialog__cancel"
            onClick={onClose}
            disabled={isApplyingAreaSettings}
          >
            Cancel
          </button>
          {canModifyDeviceSettings && !canEditScene ? (
            <button
              type="button"
              className="floor-dialog__confirm"
              onClick={onApply}
              disabled={isLoading || isApplyingAreaSettings}
            >
              {isApplyingAreaSettings ? "Applying..." : "Apply"}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  )
}
