import { useCallback, useEffect, useRef, useState } from "react"
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ArrowUpDown, GripVertical, LayoutGrid, Pencil, Plus, RefreshCw, SquareDashed, Trash2 } from "lucide-react"
import { useLocation, useNavigate } from "react-router-dom"
import { usePermissions } from "../../contexts/AuthProfileContext"
import {
  deleteFloor,
  fetchSettingsFloors,
  reorderFloors,
  setFloorSortMode,
  syncFloorZones,
  type FloorZoneSyncResult,
  type SettingsFloorRow,
} from "../../api/floors"
import { ActionSuccessToast } from "../feedback/ActionSuccessToast"
import { getCrudToast, type ActionToastContent } from "../../lib/actionMessages"
import { getSettingsSectionPath } from "../../lib/settingsRoute"
import { DeleteFloorDialog } from "./DeleteFloorDialog"

interface SettingsLocationState {
  section?: string
  actionToast?: ActionToastContent
}

interface SortableFloorRowProps {
  floor: SettingsFloorRow
  dragEnabled: boolean
  canManageFloors: boolean
  onEdit: (floor: SettingsFloorRow) => void
  onDelete: (floor: SettingsFloorRow) => void
  onSyncZones: (floor: SettingsFloorRow) => void
  syncing: boolean
  onCorrectCoordinates: (floor: SettingsFloorRow) => void
  onAreaCalculation: (floor: SettingsFloorRow) => void
}

function SortableFloorRow({
  floor,
  dragEnabled,
  canManageFloors,
  onEdit,
  onDelete,
  onSyncZones,
  syncing,
  onCorrectCoordinates,
  onAreaCalculation,
}: SortableFloorRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: floor.id,
    disabled: !dragEnabled,
  })

  return (
    <tr
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.75 : 1,
      }}
    >
      <td className="settings-floor__name">{floor.name}</td>
      <td>
        {floor.processors.length > 0 ? (
          <div className="settings-floor__processor-badges">
            {floor.processors.map((processor) => (
              <span key={processor.id} className="settings-floor__processor-badge">
                {processor.label}
              </span>
            ))}
          </div>
        ) : (
          <span className="settings-floor__processor-empty">—</span>
        )}
      </td>
      <td className="settings-floor__col-action">
        {canManageFloors ? (
          <div className="settings-floor__actions">
            <button
              type="button"
              className="settings-floor__action-btn"
              aria-label={`Edit ${floor.name}`}
              onClick={() => onEdit(floor)}
            >
              <Pencil size={15} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="settings-floor__action-btn settings-floor__action-btn--danger"
              aria-label={`Delete ${floor.name}`}
              onClick={() => onDelete(floor)}
            >
              <Trash2 size={15} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="settings-floor__action-btn"
              aria-label={`Sync area names and zones for ${floor.name}`}
              title="Sync area names and zones from Lutron"
              disabled={syncing}
              onClick={() => onSyncZones(floor)}
            >
              <RefreshCw
                size={15}
                strokeWidth={1.75}
                className={syncing ? "settings-floor__sync-icon--spinning" : undefined}
              />
            </button>
            <button
              type="button"
              className="settings-floor__action-btn"
              aria-label={`Correct coordinates for ${floor.name}`}
              onClick={() => onCorrectCoordinates(floor)}
            >
              <SquareDashed size={15} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="settings-floor__action-btn"
              aria-label={`Area calculation for ${floor.name}`}
              onClick={() => onAreaCalculation(floor)}
            >
              <LayoutGrid size={15} strokeWidth={1.75} />
            </button>
          </div>
        ) : (
          <span className="settings-floor__processor-empty">—</span>
        )}
      </td>
      {canManageFloors ? (
        <td className="settings-floor__col-sort">
          {dragEnabled ? (
            <button
              type="button"
              className="settings-floor__drag-handle"
              aria-label={`Drag to reorder ${floor.name}`}
              title="Drag to reorder"
              {...attributes}
              {...listeners}
            >
              <GripVertical size={18} strokeWidth={2} />
            </button>
          ) : null}
        </td>
      ) : null}
    </tr>
  )
}

export function FloorPanel() {
  const navigate = useNavigate()
  const location = useLocation()
  const { canManageFloors } = usePermissions()
  const [floors, setFloors] = useState<SettingsFloorRow[]>([])
  const [manualSortEnabled, setManualSortEnabled] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [floorToDelete, setFloorToDelete] = useState<SettingsFloorRow | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [syncingFloorId, setSyncingFloorId] = useState<number | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [toast, setToast] = useState<ActionToastContent | null>(null)
  const [sortPanelOpen, setSortPanelOpen] = useState(false)
  const [isSortModeActive, setIsSortModeActive] = useState(false)
  const [sortModeSaving, setSortModeSaving] = useState(false)
  const [reorderSaving, setReorderSaving] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const sortAnchorRef = useRef<HTMLDivElement | null>(null)
  const floorsRef = useRef<SettingsFloorRow[]>([])
  const sortToggleLockRef = useRef(false)

  const dragEnabled = canManageFloors && manualSortEnabled && isSortModeActive
  const colSpan = canManageFloors ? 4 : 3

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  const applyFloorList = (result: { floors: SettingsFloorRow[]; manualSortEnabled: boolean }) => {
    floorsRef.current = result.floors
    setFloors(result.floors)
    setManualSortEnabled(result.manualSortEnabled)
  }

  const loadFloors = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const result = await fetchSettingsFloors()
      applyFloorList(result)
    } catch (loadError) {
      floorsRef.current = []
      setFloors([])
      setManualSortEnabled(false)
      setError(loadError instanceof Error ? loadError.message : "Failed to load floors")
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadFloors()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const state = location.state as SettingsLocationState | null
    if (!state?.actionToast) return

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToast(state.actionToast)
    navigate(getSettingsSectionPath("floor"), {
      replace: true,
      state: { actionToast: state.actionToast },
    })
  }, [location.state, navigate])

  useEffect(() => {
    if (!sortPanelOpen) return

    const handlePointerDown = (event: MouseEvent) => {
      if (!sortAnchorRef.current?.contains(event.target as Node)) {
        setSortPanelOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSortPanelOpen(false)
    }

    document.addEventListener("mousedown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("mousedown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
    }
  }, [sortPanelOpen])

  const handleSortButtonClick = () => {
    if (sortPanelOpen || isSortModeActive) {
      setSortPanelOpen(false)
      setIsSortModeActive(false)
      return
    }
    setSortPanelOpen(true)
    setIsSortModeActive(true)
  }

  const handleSortModeToggle = async () => {
    if (sortToggleLockRef.current || sortModeSaving) return
    const enabled = !manualSortEnabled
    sortToggleLockRef.current = true
    setSortModeSaving(true)
    setActionError(null)
    setManualSortEnabled(enabled)
    try {
      const result = await setFloorSortMode(enabled)
      applyFloorList(result)
    } catch (toggleError) {
      setManualSortEnabled(!enabled)
      setActionError(toggleError instanceof Error ? toggleError.message : "Failed to update sort mode")
    } finally {
      setSortModeSaving(false)
      sortToggleLockRef.current = false
    }
  }

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      const { active, over } = event
      if (!over || active.id === over.id || !dragEnabled) return

      const previous = floorsRef.current
      const oldIndex = previous.findIndex((floor) => floor.id === active.id)
      const newIndex = previous.findIndex((floor) => floor.id === over.id)
      if (oldIndex < 0 || newIndex < 0) return

      const reordered = arrayMove(previous, oldIndex, newIndex)
      setFloors(reordered)
      setReorderSaving(true)
      setActionError(null)

      try {
        const result = await reorderFloors(reordered.map((floor) => floor.id))
        applyFloorList(result)
      } catch (reorderError) {
        floorsRef.current = previous
        setFloors(previous)
        setActionError(reorderError instanceof Error ? reorderError.message : "Failed to reorder floors")
      } finally {
        setReorderSaving(false)
      }
    },
    [dragEnabled],
  )

  const handleEdit = (floor: SettingsFloorRow) => {
    navigate(`/settings/floor/${floor.id}/edit`)
  }

  const handleCorrectCoordinates = (floor: SettingsFloorRow) => {
    navigate(`/settings/floor/${floor.id}/correct-coordinates`)
  }

  const handleAreaCalculation = (floor: SettingsFloorRow) => {
    navigate(`/settings/floor/${floor.id}/area-calculation`)
  }

  const handleDeleteRequest = (floor: SettingsFloorRow) => {
    setDeleteError(null)
    setFloorToDelete(floor)
  }

  const handleDeleteConfirm = async () => {
    if (!floorToDelete) return

    setIsDeleting(true)
    setDeleteError(null)
    try {
      await deleteFloor(floorToDelete.id)
      setFloorToDelete(null)
      await loadFloors()
      setToast(getCrudToast("Floor", "deleted"))
    } catch (deleteErr) {
      setDeleteError(deleteErr instanceof Error ? deleteErr.message : "Failed to delete floor")
    } finally {
      setIsDeleting(false)
    }
  }

  const handleSyncZones = async (floor: SettingsFloorRow) => {
    if (syncingFloorId !== null) return
    const confirmed = window.confirm(
      `Sync ${floor.name} area names and zones from Lutron? This updates names and zone records, including removing zones no longer associated on the processor.`,
    )
    if (!confirmed) return

    setSyncingFloorId(floor.id)
    setActionError(null)
    try {
      const result: FloorZoneSyncResult = await syncFloorZones(floor.id)
      const message = [
        `${result.areas_synced} of ${result.areas_total} areas synced`,
        `${result.areas_renamed} names updated`,
        `${result.zones_created} zones added`,
        `${result.zones_updated} zones updated`,
        `${result.zones_deleted} zones removed`,
      ].join(" · ")
      setToast({
        title: result.status === "success" ? "Floor Sync Complete" : "Floor Sync Incomplete",
        message,
      })
      if (result.errors.length > 0) {
        setActionError(result.errors
          .map((item) => `${item.area_id == null ? "Floor" : `Area ${item.area_id}`}: ${item.reason}`)
          .join("; "))
      } else if (result.status === "error") {
        setActionError("The floor sync failed without a detailed error. Check the server logs.")
      }
      await loadFloors()
    } catch (syncError) {
      setActionError(syncError instanceof Error ? syncError.message : "Failed to sync floor names and zones")
    } finally {
      setSyncingFloorId(null)
    }
  }

  const tableBody = isLoading ? (
    <tr>
      <td colSpan={colSpan}>
        <p className="settings-floor__status">Loading floors...</p>
      </td>
    </tr>
  ) : error ? (
    <tr>
      <td colSpan={colSpan}>
        <p className="settings-floor__status settings-floor__status--error">{error}</p>
      </td>
    </tr>
  ) : floors.length === 0 ? (
    <tr>
      <td colSpan={colSpan}>
        <p className="settings-floor__status">No floors yet. Click Create Floor to add one.</p>
      </td>
    </tr>
  ) : (
    <>
      {floors.map((floor) => (
        <SortableFloorRow
          key={floor.id}
          floor={floor}
          dragEnabled={dragEnabled}
          canManageFloors={canManageFloors}
          onEdit={handleEdit}
          onDelete={handleDeleteRequest}
          onSyncZones={handleSyncZones}
          syncing={syncingFloorId === floor.id}
          onCorrectCoordinates={handleCorrectCoordinates}
          onAreaCalculation={handleAreaCalculation}
        />
      ))}
      {reorderSaving ? (
        <tr>
          <td colSpan={colSpan}>
            <p className="settings-floor__status settings-floor__status--muted">Saving order…</p>
          </td>
        </tr>
      ) : null}
    </>
  )

  return (
    <>
      <div className="settings-floor">
        <div className="settings-floor__header">
          <div>
            <h2 className="settings-floor__title">Floor</h2>
            <p className="settings-floor__description">
              Manage floor layouts and processor assignments.
            </p>
          </div>
          {canManageFloors ? (
            <button
              type="button"
              className="settings-floor__create"
              onClick={() => navigate("/settings/floor/new")}
            >
              <Plus size={16} strokeWidth={2.5} />
              Create Floor
            </button>
          ) : null}
        </div>

        <div className="settings-floor__table-wrap">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <table className="settings-floor__table">
              <thead>
                <tr>
                  <th scope="col">Floor</th>
                  <th scope="col">Processor</th>
                  <th scope="col" className="settings-floor__col-action">
                    Action
                  </th>
                  {canManageFloors ? (
                    <th scope="col" className="settings-floor__col-sort">
                      <div className="settings-floor__sort-anchor" ref={sortAnchorRef}>
                        <button
                          type="button"
                          className={
                            isSortModeActive
                              ? "settings-floor__sort-btn settings-floor__sort-btn--active"
                              : "settings-floor__sort-btn"
                          }
                          aria-label={
                            isSortModeActive
                              ? "Click again to exit sorting mode"
                              : "Enable / Disable floor sorting"
                          }
                          title={
                            isSortModeActive
                              ? "Click again to exit sorting mode"
                              : "Enable / Disable floor sorting"
                          }
                          onClick={handleSortButtonClick}
                        >
                          <ArrowUpDown size={18} strokeWidth={2.25} />
                        </button>
                        {sortPanelOpen ? (
                          <div
                            className="settings-floor__sort-popover"
                            role="dialog"
                            aria-label="Floor sorting"
                          >
                            <p className="settings-floor__sort-popover-title">Floor sorting</p>
                            <button
                              type="button"
                              className="settings-floor__sort-toggle"
                              role="switch"
                              aria-checked={manualSortEnabled}
                              disabled={sortModeSaving}
                              onClick={() => void handleSortModeToggle()}
                            >
                              <span className="settings-rename__toggle" aria-hidden="true">
                                <span
                                  className={
                                    manualSortEnabled
                                      ? "settings-rename__toggle-track settings-rename__toggle-track--on"
                                      : "settings-rename__toggle-track"
                                  }
                                />
                              </span>
                              <span className="settings-floor__sort-toggle-label">
                                {manualSortEnabled ? "Manual" : "Auto"}
                              </span>
                            </button>
                            <p className="settings-floor__sort-popover-help">
                              {manualSortEnabled && isSortModeActive
                                ? "Drag rows to set floor order. Click the sort button again when done."
                                : manualSortEnabled
                                  ? "Switch to sorting mode with the button above to reorder floors."
                                  : "Floors are sorted automatically by name."}
                            </p>
                          </div>
                        ) : null}
                      </div>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {floors.length > 0 && !isLoading && !error ? (
                  <SortableContext items={floors.map((floor) => floor.id)} strategy={verticalListSortingStrategy}>
                    {tableBody}
                  </SortableContext>
                ) : (
                  tableBody
                )}
              </tbody>
            </table>
          </DndContext>
        </div>

        {deleteError ? (
          <p className="settings-floor__status settings-floor__status--error">{deleteError}</p>
        ) : null}
        {actionError ? (
          <p className="settings-floor__status settings-floor__status--error">{actionError}</p>
        ) : null}
      </div>

      <DeleteFloorDialog
        open={floorToDelete !== null}
        floorName={floorToDelete?.name ?? ""}
        isDeleting={isDeleting}
        onClose={() => {
          if (!isDeleting) setFloorToDelete(null)
        }}
        onConfirm={handleDeleteConfirm}
      />

      <ActionSuccessToast toast={toast} onClose={() => setToast(null)} />
    </>
  )
}
