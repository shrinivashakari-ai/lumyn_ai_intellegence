interface ConfirmDialogProps {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  onClose: () => void
  onConfirm: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  if (!open) return null

  return (
    <div className="floor-dialog__backdrop" role="presentation" onClick={onClose}>
      <div
        className="floor-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-dialog-title" className="floor-dialog__title">
          {title}
        </h2>
        <p className="floor-dialog__message">{message}</p>
        <div className="floor-dialog__footer">
          <button type="button" className="floor-dialog__cancel" onClick={onClose}>
            {cancelLabel}
          </button>
          <button type="button" className="floor-dialog__confirm" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
