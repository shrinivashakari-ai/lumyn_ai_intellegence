export function DashboardWidgetOrderControls({
  isRearranging,
  onMoveUp,
  onMoveDown,
  isFirst,
  isLast,
  title,
}: {
  isRearranging: boolean
  onMoveUp: () => void
  onMoveDown: () => void
  isFirst: boolean
  isLast: boolean
  title: string
}) {
  if (!isRearranging) return null

  return (
    <div className="dashboard-widget-order-controls" aria-label={`Reorder ${title}`}>
      <button type="button" onClick={onMoveUp} disabled={isFirst} aria-label={`Move ${title} up`}>
        Move up
      </button>
      <button type="button" onClick={onMoveDown} disabled={isLast} aria-label={`Move ${title} down`}>
        Move down
      </button>
    </div>
  )
}
