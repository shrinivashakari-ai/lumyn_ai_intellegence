import { useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { RequirePermission } from "../components/auth/RequirePermission"
import { usePermissions } from "../contexts/AuthProfileContext"
import { fetchFloorOptions } from "../api/floors"
import {
  createQuickControl,
  deleteQuickControl,
  fetchQuickControlDetails,
  triggerQuickControl,
  updateQuickControl,
} from "../api/quickControls"
import { SelectFloorDialog } from "../components/floorplan/SelectFloorDialog"
import { ActionChooserModal } from "../components/schedules/create/ActionChooserModal"
import { AddCommonActionModal } from "../components/schedules/create/AddCommonActionModal"
import { AddScheduleActionModal } from "../components/schedules/create/AddScheduleActionModal"
import { QuickControlDetailsCard } from "../components/quickControls/create/QuickControlDetailsCard"
import { QuickControlWhereWhatCard } from "../components/quickControls/create/QuickControlWhereWhatCard"
import { DeleteQuickControlDialog } from "../components/quickControls/DeleteQuickControlDialog"
import { TriggerQuickControlDialog } from "../components/quickControls/TriggerQuickControlDialog"
import { EditQuickControlHeader } from "../components/quickControls/edit/EditQuickControlHeader"
import { ConfirmDialog } from "../components/feedback/ConfirmDialog"
import { useLocationActionDialogs } from "../hooks/useLocationActionDialogs"
import { buildQuickControlCreatePayload } from "../lib/quickControlCreate"
import {
  buildCopyQuickControlName,
  enrichFloorsForQuickControlAreas,
  mapQuickControlDetailsToForm,
  parseQuickControlId,
} from "../lib/quickControlEdit"
import { recordQuickControlLastRun } from "../lib/quickControlLastRun"
import type { FloorAreaOption, FloorOption } from "../types/floor"
import type { ScheduleFormLocation } from "../types/scheduleCreate"

export function EditQuickControlPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { canEditQuickControl } = usePermissions()
  const { controlId: controlIdParam } = useParams<{ controlId: string }>()
  const controlId = parseQuickControlId(controlIdParam)
  const isCopyMode = searchParams.get("copy") === "1"

  const [name, setName] = useState("")
  const [locations, setLocations] = useState<ScheduleFormLocation[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isFloorDialogOpen, setIsFloorDialogOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isTriggering, setIsTriggering] = useState(false)
  const [showTriggerConfirm, setShowTriggerConfirm] = useState(false)
  const [showDeleteEntity, setShowDeleteEntity] = useState(false)
  const [isDeletingEntity, setIsDeletingEntity] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dialogs = useLocationActionDialogs(locations, setLocations, "quick control")

  useEffect(() => {
    if (!controlId) {
      // eslint-disable-next-line 
      setLoadError("Invalid quick control.")
      setIsLoading(false)
      return
    }

    let cancelled = false

    async function load() {
      setIsLoading(true)
      setLoadError(null)
      try {
        const [details, floors] = await Promise.all([
          fetchQuickControlDetails(controlId as number),
          fetchFloorOptions(),
        ])

        if (cancelled) return

        const enrichedFloors = await enrichFloorsForQuickControlAreas(
          floors,
          details.quick_control_areas ?? [],
        )
        if (cancelled) return

        const formState = mapQuickControlDetailsToForm(details, enrichedFloors)
        if (!formState) {
          setLoadError("Unable to load quick control details.")
          return
        }

        setName(isCopyMode ? buildCopyQuickControlName(formState.name) : formState.name)
        setLocations(formState.locations)
      } catch (loadErr) {
        if (!cancelled) {
          setLoadError(loadErr instanceof Error ? loadErr.message : "Failed to load quick control")
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [controlId, isCopyMode])

  const canSave = useMemo(() => {
    return (
      !isLoading &&
      name.trim().length > 0 &&
      locations.length > 0 &&
      locations.every((location) => location.actions.length > 0)
    )
  }, [isLoading, locations, name])

  const handleCancel = () => {
    navigate("/quick-controls")
  }

  const handleLocationsAdded = (floor: FloorOption, areas: FloorAreaOption[]) => {
    setLocations((previous) => {
      const next = [...previous]
      for (const area of areas) {
        if (next.some((location) => location.areaId === area.id)) continue
        next.push({
          areaId: area.id,
          areaName: area.name,
          floorId: floor.id,
          floorName: floor.name,
          actions: [],
        })
      }
      return next.sort((left, right) =>
        `${left.floorName} ${left.areaName}`.localeCompare(`${right.floorName} ${right.areaName}`),
      )
    })
    setIsFloorDialogOpen(false)
  }

  const handleTriggerNow = async () => {
    if (!controlId || isCopyMode) return

    setIsTriggering(true)
    setError(null)
    try {
      await triggerQuickControl(controlId)
      recordQuickControlLastRun(controlId)
      setShowTriggerConfirm(false)
    } catch (triggerError) {
      setError(triggerError instanceof Error ? triggerError.message : "Failed to trigger quick control")
    } finally {
      setIsTriggering(false)
    }
  }

  const handleSave = async () => {
    if (!canSave) return
    if (!isCopyMode && !controlId) return

    setIsSaving(true)
    setError(null)

    try {
      const payload = buildQuickControlCreatePayload({ name, locations })
      if (isCopyMode) {
        await createQuickControl(payload as unknown as Record<string, unknown>)
        navigate("/quick-controls", { state: { quickControlDuplicated: true } })
      } else {
        await updateQuickControl(controlId as number, payload as unknown as Record<string, unknown>)
        navigate("/quick-controls", { state: { quickControlUpdated: true } })
      }
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : isCopyMode
            ? "Failed to copy quick control"
            : "Failed to update quick control",
      )
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) {
    return <p className="quick-controls-page__loading">Loading quick control…</p>
  }

  if (loadError) {
    return (
      <div className="create-area-group create-quick-control">
        <p className="create-schedule__error">{loadError}</p>
        <button type="button" className="create-area-group__cancel" onClick={handleCancel}>
          Back to Quick Controls
        </button>
      </div>
    )
  }

  return (
    <RequirePermission allowed={canEditQuickControl} redirectTo="/quick-controls">
      <>
      <div className="create-area-group create-schedule create-quick-control">
        <nav className="create-area-group__breadcrumb" aria-label="Breadcrumb">
          <Link to="/quick-controls" className="create-area-group__breadcrumb-link">
            Quick Controls
          </Link>
          <span className="create-area-group__breadcrumb-sep">/</span>
          <span className="create-area-group__breadcrumb-current">
            {isCopyMode ? "Copy Quick Control" : "Edit Quick Control"}
          </span>
        </nav>

        <EditQuickControlHeader
          isCopyMode={isCopyMode}
          onTriggerNow={() => setShowTriggerConfirm(true)}
          onCopy={() => {
            if (controlId) navigate(`/quick-controls/new?copyFrom=${controlId}`)
          }}
          onDelete={() => setShowDeleteEntity(true)}
          onCancel={handleCancel}
          onSave={handleSave}
          canSave={canSave}
          isSaving={isSaving}
          isTriggering={isTriggering}
        />

        {error ? <p className="create-schedule__error">{error}</p> : null}

        <div className="create-quick-control__layout">
          <QuickControlDetailsCard name={name} onNameChange={setName} locations={locations} />
          <QuickControlWhereWhatCard
            locations={locations}
            onAddLocation={() => setIsFloorDialogOpen(true)}
            onAddCommonAction={() => dialogs.setIsCommonActionModalOpen(true)}
            onAddAction={dialogs.handleAddActionClick}
            onEditLocationActions={dialogs.handleEditLocationActions}
            onDeleteLocationButton={dialogs.handleDeleteLocationButton}
          />
        </div>
      </div>

      <SelectFloorDialog
        open={isFloorDialogOpen}
        onClose={() => setIsFloorDialogOpen(false)}
        onAdd={handleLocationsAdded}
      />

      <AddScheduleActionModal
        open={dialogs.actionLocationId != null}
        location={dialogs.actionLocation}
        initialAction={dialogs.editingAction}
        editAllMode={dialogs.editAllMode}
        onClose={dialogs.closeActionModal}
        onAdd={dialogs.handleActionModalSubmit}
      />

      <TriggerQuickControlDialog
        open={showTriggerConfirm}
        isTriggering={isTriggering}
        onClose={() => {
          if (!isTriggering) setShowTriggerConfirm(false)
        }}
        onConfirm={handleTriggerNow}
      />

      <AddCommonActionModal
        open={dialogs.isCommonActionModalOpen || dialogs.lightEdit != null}
        locations={
          dialogs.lightEdit
            ? locations.filter((location) => location.areaId === dialogs.lightEdit!.areaId)
            : locations
        }
        lightStatusOnly={dialogs.lightEdit != null}
        initialLightStatus={dialogs.lightEdit?.status}
        onClose={dialogs.closeCommonAndLight}
        onApply={dialogs.handleApplyCommonAction}
      />

      <ActionChooserModal
        open={dialogs.actionChooser != null}
        mode={dialogs.actionChooser?.mode ?? "edit"}
        actions={dialogs.chooserLocation?.actions ?? []}
        onClose={dialogs.closeChooser}
        onPickIndex={dialogs.handleChooserPickIndex}
        onPickAll={dialogs.handleChooserPickAll}
      />

      <ConfirmDialog
        open={dialogs.pendingDelete != null}
        title={dialogs.confirmDeleteTitle}
        message={dialogs.confirmDeleteMessage}
        onClose={dialogs.closePendingDelete}
        onConfirm={dialogs.confirmPendingDelete}
      />

      <DeleteQuickControlDialog
        open={showDeleteEntity}
        controlName={name}
        isDeleting={isDeletingEntity}
        onClose={() => {
          if (!isDeletingEntity) setShowDeleteEntity(false)
        }}
        onConfirm={async () => {
          if (!controlId) return
          setIsDeletingEntity(true)
          setError(null)
          try {
            await deleteQuickControl(controlId)
            navigate("/quick-controls")
          } catch (deleteError) {
            setError(
              deleteError instanceof Error ? deleteError.message : "Failed to delete quick control",
            )
          } finally {
            setIsDeletingEntity(false)
            setShowDeleteEntity(false)
          }
        }}
      />
      </>
    </RequirePermission>
  )
}
