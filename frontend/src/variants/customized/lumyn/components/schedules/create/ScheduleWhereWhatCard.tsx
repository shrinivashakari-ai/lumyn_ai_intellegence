import { Map as MapIcon, Pencil, Plus, Trash2 } from "lucide-react"
import { formatActionLabel, getActionCategoryLabel } from "../../../lib/scheduleCreate"
import type { ScheduleFormLocation } from "../../../types/scheduleCreate"

interface ScheduleWhereWhatCardProps {
  locations: ScheduleFormLocation[]
  onAddLocation: () => void
  onAddCommonAction: () => void
  onAddAction: (areaId: number) => void
  onEditLocationActions: (areaId: number) => void
  onDeleteLocationButton: (areaId: number) => void
}

export function ScheduleWhereWhatCard({
  locations,
  onAddLocation,
  onAddCommonAction,
  onAddAction,
  onEditLocationActions,
  onDeleteLocationButton,
}: ScheduleWhereWhatCardProps) {
  return (
    <section className="create-area-group__card create-area-group__card--areas create-schedule__card">
      <div className="create-area-group__card-head">
        <div className="create-area-group__card-intro">
          <h2 className="create-area-group__card-title">Where &amp; What</h2>
          <p className="create-area-group__card-subtitle">
            Choose locations and define what should happen.
          </p>
        </div>
        <div className="create-schedule__where-actions">
          <button type="button" className="create-schedule__link-btn" onClick={onAddLocation}>
            <Plus size={14} />
            Add Location
          </button>
          <button
            type="button"
            className="create-schedule__link-btn"
            onClick={onAddCommonAction}
            disabled={locations.length === 0}
          >
            <Plus size={14} />
            Add Common Action
          </button>
        </div>
      </div>

      {locations.length === 0 ? (
        <div className="create-area-group__empty">
          <div className="create-area-group__empty-icon">
            <MapIcon size={18} strokeWidth={2} />
          </div>
          <p className="create-area-group__empty-title">No locations added yet</p>
          <p className="create-area-group__empty-text">
            Click <strong>+ Add Location</strong> to choose a floor and select the rooms or areas to
            include in this schedule.
          </p>
        </div>
      ) : (
        <div className="create-schedule__location-list">
          {locations.map((location) => (
            <div
              key={location.areaId}
              className="create-schedule__location-row create-schedule__location-row--quick-control"
            >
              <p className="create-schedule__location-name">
                {location.floorName} / {location.areaName}
              </p>

              <div className="create-schedule__qc-action-column">
                {location.actions.length === 0 ? (
                  <span className="create-schedule__schedule-action-status create-schedule__schedule-action-status--pending">
                    <span className="create-schedule__schedule-action-dot" aria-hidden />
                    PENDING
                  </span>
                ) : (
                  location.actions.map((action) => (
                    <div key={action.id} className="create-schedule__qc-action-row">
                      <span
                        className="create-schedule__schedule-action-status"
                        data-kind={action.kind}
                      >
                        <span className="create-schedule__schedule-action-dot" aria-hidden />
                        {getActionCategoryLabel(action.kind)}
                      </span>
                      <span className="create-schedule__qc-action-value">
                        {formatActionLabel(action)}
                      </span>
                    </div>
                  ))
                )}
                <button
                  type="button"
                  className="create-schedule__qc-add-action-btn"
                  onClick={() => onAddAction(location.areaId)}
                >
                  <Plus size={14} strokeWidth={2} aria-hidden />
                  Add Action
                </button>
              </div>

              <div className="create-schedule__location-row-tools">
                <button
                  type="button"
                  className="create-schedule__action-edit"
                  onClick={() => onEditLocationActions(location.areaId)}
                  aria-label="Edit action"
                >
                  <Pencil size={15} strokeWidth={2.5} />
                </button>
                <button
                  type="button"
                  className="create-schedule__action-remove"
                  onClick={() => onDeleteLocationButton(location.areaId)}
                  aria-label="Delete action or location"
                >
                  <Trash2 size={15} strokeWidth={2.5} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
