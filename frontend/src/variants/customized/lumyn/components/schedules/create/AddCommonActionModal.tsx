import { useEffect, useState } from "react"
import { X } from "lucide-react"
import { createPortal } from "react-dom"
import { ScheduleFormSelect } from "./ScheduleFormSelect"
import type {
  ScheduleActionKind,
  ScheduleFormAction,
  ScheduleFormLocation,
  ScheduleLightStatus,
  ScheduleOccupancySetting,
} from "../../../types/scheduleCreate"

interface AddCommonActionModalProps {
  open: boolean
  locations: ScheduleFormLocation[]
  lightStatusOnly?: boolean
  initialLightStatus?: ScheduleLightStatus
  onClose: () => void
  onApply: (action: Omit<ScheduleFormAction, "id">) => void
}

const ACTION_OPTIONS: { value: ScheduleActionKind; label: string }[] = [
  { value: "light", label: "Light Status" },
  { value: "occupancy", label: "Occupancy Setting" },
]

const OCCUPANCY_OPTIONS: ScheduleOccupancySetting[] = ["Disabled", "Auto", "Vacancy"]

export function AddCommonActionModal({
  open,
  locations,
  lightStatusOnly = false,
  initialLightStatus,
  onClose,
  onApply,
}: AddCommonActionModalProps) {
  const [actionKind, setActionKind] = useState<ScheduleActionKind | "">(
    lightStatusOnly ? "light" : "",
  )
  const [lightStatus, setLightStatus] = useState<ScheduleLightStatus>(initialLightStatus ?? "On")
  const [occupancySetting, setOccupancySetting] = useState<ScheduleOccupancySetting | null>(null)

  useEffect(() => {
    if (!open) return
    if (lightStatusOnly) {
      // eslint-disable-next-line 
      setActionKind("light")
      setLightStatus(initialLightStatus ?? "On")
      return
    }
    setActionKind("")
    setLightStatus("On")
    setOccupancySetting(null)
  }, [initialLightStatus, lightStatusOnly, open])

  if (!open || locations.length === 0) return null

  const handleApply = () => {
    if (!actionKind) return
    if (actionKind === "light") {
      onApply({ kind: "light", lightStatus })
    } else if (actionKind === "occupancy") {
      if (!occupancySetting) return
      onApply({ kind: "occupancy", occupancySetting })
    }
    onClose()
  }

  const canApply =
    actionKind === "light" || (actionKind === "occupancy" && occupancySetting != null)

  return createPortal(
    <div className="floor-dialog__backdrop" role="presentation" onClick={onClose}>
      <div
        className="floor-dialog schedule-create-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-common-action-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="floor-dialog__header-row">
          <h2 id="add-common-action-title" className="floor-dialog__title">
            {lightStatusOnly ? "Edit Action" : "Add Common Action"}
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

        {lightStatusOnly ? null : (
          <label className="create-area-group__field">
            <span className="create-area-group__label">Select action to apply to all locations</span>
            <ScheduleFormSelect
              value={actionKind}
              onChange={(value) => setActionKind(value as ScheduleActionKind)}
              options={ACTION_OPTIONS.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              placeholder="Select action"
              ariaLabel="Select action to apply to all locations"
            />
          </label>
        )}

        {actionKind === "light" && (
          <div className="schedule-create-modal__options">
            <p className="create-area-group__label">Select light status</p>
            {(["On", "Off"] as ScheduleLightStatus[]).map((status) => (
              <button
                key={status}
                type="button"
                className="schedule-create-modal__option"
                data-selected={lightStatus === status}
                onClick={() => setLightStatus(status)}
              >
                Light Status {status}
              </button>
            ))}
          </div>
        )}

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

        <div className="floor-dialog__footer">
          <button type="button" className="floor-dialog__cancel" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="floor-dialog__confirm"
            onClick={handleApply}
            disabled={!canApply}
          >
            {lightStatusOnly ? "Update" : "Apply to All"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
