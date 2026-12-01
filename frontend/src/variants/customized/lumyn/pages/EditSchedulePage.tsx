import { useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { RequirePermission } from "../components/auth/RequirePermission"
import { usePermissions } from "../contexts/AuthProfileContext"
import { fetchFloorOptions } from "../api/floors"
import {
  createSchedule,
  deleteInternalSchedule,
  disableInternalSchedule,
  enableInternalSchedule,
  fetchScheduleDetails,
  fetchScheduleGroups,
  triggerInternalSchedule,
  updateSchedule,
} from "../api/schedules"
import { SelectFloorDialog } from "../components/floorplan/SelectFloorDialog"
import { ActionChooserModal } from "../components/schedules/create/ActionChooserModal"
import { AddCommonActionModal } from "../components/schedules/create/AddCommonActionModal"
import { AddScheduleActionModal } from "../components/schedules/create/AddScheduleActionModal"
import { CreateScheduleGroupModal } from "../components/schedules/create/CreateScheduleGroupModal"
import { ScheduleDetailsCard } from "../components/schedules/create/ScheduleDetailsCard"
import { ScheduleWhereWhatCard } from "../components/schedules/create/ScheduleWhereWhatCard"
import { DeleteScheduleDialog } from "../components/schedules/DeleteScheduleDialog"
import { TriggerScheduleDialog } from "../components/schedules/TriggerScheduleDialog"
import { EditScheduleHeader } from "../components/schedules/edit/EditScheduleHeader"
import { ConfirmDialog } from "../components/feedback/ConfirmDialog"
import { useLocationActionDialogs } from "../hooks/useLocationActionDialogs"
import { buildScheduleCreatePayload } from "../lib/scheduleCreate"
import {
  buildCopyScheduleName,
  mapScheduleDetailsToForm,
  parseInternalScheduleId,
} from "../lib/scheduleEdit"
import type { FloorAreaOption, FloorOption } from "../types/floor"
import type {
  ScheduleFormLocation,
  ScheduleGroupOption,
} from "../types/scheduleCreate"

function parseDateInput(value: string): Date | null {
  if (!value) return null
  const [year, month, day] = value.split("-").map(Number)
  if (!year || !month || !day) return null
  return new Date(year, month - 1, day)
}

export function EditSchedulePage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { canEditSchedule } = usePermissions()
  const { scheduleId: scheduleIdParam } = useParams<{ scheduleId: string }>()
  const scheduleId = parseInternalScheduleId(scheduleIdParam)
  const isCopyMode = searchParams.get("copy") === "1"

  const [name, setName] = useState("")
  const [groups, setGroups] = useState<ScheduleGroupOption[]>([])
  const [groupId, setGroupId] = useState<number | null>(null)
  const [newGroupName, setNewGroupName] = useState<string | null>(null)
  const [runOnMode, setRunOnMode] = useState<"weekly" | "fixed">("weekly")
  const [weeklyDays, setWeeklyDays] = useState<boolean[]>([
    false,
    true,
    true,
    true,
    true,
    true,
    false,
  ])
  const [specificDates, setSpecificDates] = useState<string[]>([])
  const [hour, setHour] = useState("18")
  const [minute, setMinute] = useState("30")
  const [keepUntil, setKeepUntil] = useState<"forever" | "custom">("forever")
  const [beginDate, setBeginDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [locations, setLocations] = useState<ScheduleFormLocation[]>([])
  const [isActive, setIsActive] = useState(true)
  const [initialIsActive, setInitialIsActive] = useState(true)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isFloorDialogOpen, setIsFloorDialogOpen] = useState(false)
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isTriggering, setIsTriggering] = useState(false)
  const [showTriggerConfirm, setShowTriggerConfirm] = useState(false)
  const [showDeleteEntity, setShowDeleteEntity] = useState(false)
  const [isDeletingEntity, setIsDeletingEntity] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dialogs = useLocationActionDialogs(locations, setLocations, "schedule")

  useEffect(() => {
    if (!scheduleId) {
      // eslint-disable-next-line 
      setLoadError("Invalid schedule.")
      setIsLoading(false)
      return
    }

    let cancelled = false

    async function load() {
      setIsLoading(true)
      setLoadError(null)
      try {
        const [details, groupList, floors] = await Promise.all([
          fetchScheduleDetails(scheduleId as number),
          fetchScheduleGroups(),
          fetchFloorOptions(),
        ])

        if (cancelled) return

        setGroups(groupList)
        const formState = mapScheduleDetailsToForm(details, floors)
        if (!formState) {
          setLoadError("Unable to load schedule details.")
          return
        }

        setName(isCopyMode ? buildCopyScheduleName(formState.name) : formState.name)
        setGroupId(formState.groupId)
        setRunOnMode(formState.runOnMode)
        setWeeklyDays(formState.weeklyDays)
        setSpecificDates(formState.specificDates)
        setHour(formState.hour)
        setMinute(formState.minute)
        setKeepUntil(formState.keepUntil)
        setBeginDate(formState.beginDate)
        setEndDate(formState.endDate)
        setLocations(formState.locations)
        setIsActive(formState.isActive)
        setInitialIsActive(formState.isActive)
      } catch (loadErr) {
        if (!cancelled) {
          setLoadError(loadErr instanceof Error ? loadErr.message : "Failed to load schedule")
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [scheduleId, isCopyMode])

  const groupOptions = useMemo(() => {
    if (!newGroupName) return groups
    if (groups.some((group) => group.name === newGroupName)) return groups
    return [...groups, { id: -1, name: newGroupName }]
  }, [groups, newGroupName])

  const selectedGroupId = newGroupName ? -1 : groupId

  const canSave = useMemo(() => {
    const parsedHour = Number(hour)
    const parsedMinute = Number(minute)
    const hasValidRunOn =
      runOnMode === "weekly"
        ? weeklyDays.some(Boolean)
        : specificDates.length > 0 && beginDate.length > 0 && endDate.length > 0
    const hasValidSpan =
      runOnMode === "fixed" || keepUntil === "forever" || (beginDate.length > 0 && endDate.length > 0)

    return (
      !isLoading &&
      name.trim().length > 0 &&
      Number.isFinite(parsedHour) &&
      parsedHour >= 0 &&
      parsedHour <= 23 &&
      Number.isFinite(parsedMinute) &&
      parsedMinute >= 0 &&
      parsedMinute <= 59 &&
      hasValidRunOn &&
      hasValidSpan &&
      locations.length > 0 &&
      locations.every((location) => location.actions.length > 0)
    )
  }, [
    beginDate,
    endDate,
    hour,
    isLoading,
    keepUntil,
    minute,
    locations,
    name,
    runOnMode,
    specificDates,
    weeklyDays,
  ])

  const handleCancel = () => {
    navigate("/schedules")
  }

  const handleWeeklyDayToggle = (index: number) => {
    setWeeklyDays((previous) =>
      previous.map((active, dayIndex) => (dayIndex === index ? !active : active)),
    )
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

  const handleCreateGroup = (groupName: string) => {
    setNewGroupName(groupName)
    setGroupId(null)
    setIsGroupModalOpen(false)
  }

  const handleTriggerNow = async () => {
    if (!scheduleId || isCopyMode) return
    setIsTriggering(true)
    setError(null)
    try {
      await triggerInternalSchedule(scheduleId)
      setShowTriggerConfirm(false)
    } catch (triggerError) {
      setError(triggerError instanceof Error ? triggerError.message : "Failed to trigger schedule")
    } finally {
      setIsTriggering(false)
    }
  }

  const handleSave = async () => {
    if (!canSave) return
    if (!isCopyMode && !scheduleId) return

    setIsSaving(true)
    setError(null)

    try {
      const payload = buildScheduleCreatePayload({
        name,
        groupId: newGroupName ? null : groupId,
        newGroupName,
        runOnMode,
        weeklyDays,
        specificDates: specificDates
          .map(parseDateInput)
          .filter((date): date is Date => date !== null),
        hour: Number(hour),
        minute: Number(minute),
        keepUntil,
        beginDate: parseDateInput(beginDate),
        endDate: parseDateInput(endDate),
        locations,
        isActive,
      })

      if (isCopyMode) {
        await createSchedule(payload as unknown as Record<string, unknown>)
      } else {
        await updateSchedule(scheduleId as number, payload as unknown as Record<string, unknown>)
        if (isActive !== initialIsActive) {
          if (isActive) {
            await enableInternalSchedule(scheduleId as number)
          } else {
            await disableInternalSchedule(scheduleId as number)
          }
        }
      }

      navigate("/schedules", { state: { scheduleSaved: true } })
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save schedule")
    } finally {
      setIsSaving(false)
    }
  }

  if (!scheduleId) {
    return <p className="create-schedule__error">Invalid schedule.</p>
  }

  return (
    <RequirePermission allowed={canEditSchedule} redirectTo="/schedules">
      <>
      <div className="create-area-group create-schedule">
        <nav className="create-area-group__breadcrumb" aria-label="Breadcrumb">
          <Link to="/schedules" className="create-area-group__breadcrumb-link">
            Schedules
          </Link>
          <span className="create-area-group__breadcrumb-sep">/</span>
          <span className="create-area-group__breadcrumb-current">
            {isCopyMode ? "Copy event" : "Edit event"}
          </span>
        </nav>

        <EditScheduleHeader
          isCopyMode={isCopyMode}
          isActive={isActive}
          onStatusChange={setIsActive}
          onTriggerNow={() => setShowTriggerConfirm(true)}
          onCopy={() => {
            if (scheduleId) navigate(`/schedules/new?copyFrom=${scheduleId}`)
          }}
          onDelete={() => setShowDeleteEntity(true)}
          onCancel={handleCancel}
          onSave={handleSave}
          canSave={canSave}
          isSaving={isSaving}
          isTriggering={isTriggering}
        />

        {loadError ? <p className="create-schedule__error">{loadError}</p> : null}
        {error ? <p className="create-schedule__error">{error}</p> : null}
        {isLoading ? <p className="schedules-panel__empty">Loading schedule...</p> : null}

        {!isLoading && !loadError ? (
          <div className="create-area-group__grid">
            <ScheduleDetailsCard
              name={name}
              onNameChange={setName}
              groups={groupOptions}
              groupId={selectedGroupId}
              onGroupIdChange={(value) => {
                if (value === -1) return
                setGroupId(value)
                setNewGroupName(null)
              }}
              onCreateGroupClick={() => setIsGroupModalOpen(true)}
              runOnMode={runOnMode}
              onRunOnModeChange={setRunOnMode}
              weeklyDays={weeklyDays}
              onWeeklyDayToggle={handleWeeklyDayToggle}
              specificDates={specificDates}
              onAddSpecificDate={(value) =>
                setSpecificDates((previous) =>
                  previous.includes(value) ? previous : [...previous, value],
                )
              }
              onRemoveSpecificDate={(value) =>
                setSpecificDates((previous) => previous.filter((date) => date !== value))
              }
              hour={hour}
              minute={minute}
              onHourChange={setHour}
              onMinuteChange={setMinute}
              keepUntil={keepUntil}
              onKeepUntilChange={setKeepUntil}
              beginDate={beginDate}
              endDate={endDate}
              onBeginDateChange={setBeginDate}
              onEndDateChange={setEndDate}
            />

            <ScheduleWhereWhatCard
              locations={locations}
              onAddLocation={() => setIsFloorDialogOpen(true)}
              onAddCommonAction={() => dialogs.setIsCommonActionModalOpen(true)}
              onAddAction={dialogs.handleAddActionClick}
              onEditLocationActions={dialogs.handleEditLocationActions}
              onDeleteLocationButton={dialogs.handleDeleteLocationButton}
            />
          </div>
        ) : null}
      </div>

      <SelectFloorDialog
        open={isFloorDialogOpen}
        onClose={() => setIsFloorDialogOpen(false)}
        onAdd={handleLocationsAdded}
      />

      <CreateScheduleGroupModal
        open={isGroupModalOpen}
        onClose={() => setIsGroupModalOpen(false)}
        onCreate={handleCreateGroup}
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

      <AddScheduleActionModal
        open={dialogs.actionLocationId != null}
        location={dialogs.actionLocation}
        initialAction={dialogs.editingAction}
        editAllMode={dialogs.editAllMode}
        onClose={dialogs.closeActionModal}
        onAdd={dialogs.handleActionModalSubmit}
      />

      <ActionChooserModal
        open={dialogs.actionChooser != null}
        mode={dialogs.actionChooser?.mode ?? "edit"}
        actions={dialogs.chooserLocation?.actions ?? []}
        onClose={dialogs.closeChooser}
        onPickIndex={dialogs.handleChooserPickIndex}
        onPickAll={dialogs.handleChooserPickAll}
      />

      <TriggerScheduleDialog
        open={showTriggerConfirm}
        isTriggering={isTriggering}
        onClose={() => {
          if (!isTriggering) setShowTriggerConfirm(false)
        }}
        onConfirm={handleTriggerNow}
      />

      <ConfirmDialog
        open={dialogs.pendingDelete != null}
        title={dialogs.confirmDeleteTitle}
        message={dialogs.confirmDeleteMessage}
        onClose={dialogs.closePendingDelete}
        onConfirm={dialogs.confirmPendingDelete}
      />

      <DeleteScheduleDialog
        open={showDeleteEntity}
        scheduleName={name}
        isDeleting={isDeletingEntity}
        onClose={() => {
          if (!isDeletingEntity) setShowDeleteEntity(false)
        }}
        onConfirm={async () => {
          if (!scheduleId) return
          setIsDeletingEntity(true)
          setError(null)
          try {
            await deleteInternalSchedule(scheduleId)
            navigate("/schedules")
          } catch (deleteError) {
            setError(deleteError instanceof Error ? deleteError.message : "Failed to delete schedule")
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
