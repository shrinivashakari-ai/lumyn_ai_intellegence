import { X } from "lucide-react"
import { createPortal } from "react-dom"
import { getQuickControlActionShortLabel } from "../../../lib/scheduleCreate"
import type { ScheduleFormAction } from "../../../types/scheduleCreate"

interface ActionChooserModalProps {
  open: boolean
  mode: "edit" | "delete"
  actions: ScheduleFormAction[]
  onClose: () => void
  onPickIndex: (index: number) => void
  onPickAll: () => void
}

export function ActionChooserModal({
  open,
  mode,
  actions,
  onClose,
  onPickIndex,
  onPickAll,
}: ActionChooserModalProps) {
  if (!open || actions.length === 0) return null

  const title = mode === "edit" ? "Edit which action?" : "Delete which action?"
  const allLabel = mode === "edit" ? "Edit All" : "Delete All"

  return createPortal(
    <div className="floor-dialog__backdrop" role="presentation" onClick={onClose}>
      <div
        className="floor-dialog schedule-create-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="action-chooser-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="floor-dialog__header-row">
          <h2 id="action-chooser-title" className="floor-dialog__title">
            {title}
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

        <div className="schedule-create-modal__options">
          {actions.map((action, index) => (
            <button
              key={action.id}
              type="button"
              className="schedule-create-modal__option"
              onClick={() => onPickIndex(index)}
            >
              {getQuickControlActionShortLabel(action)}
            </button>
          ))}
        </div>

        <div className="floor-dialog__footer">
          <button type="button" className="floor-dialog__cancel" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="floor-dialog__confirm" onClick={onPickAll}>
            {allLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
