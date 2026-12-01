import { useCallback, useMemo, useState } from "react"
import type { Dispatch, SetStateAction } from "react"
import {
  applyCommonActionToLocations,
  clearLocationActions,
  formatDeleteActionMessage,
  replaceLocationActions,
  upsertScheduleFormAction,
} from "../lib/scheduleCreate"
import type {
  ScheduleFormAction,
  ScheduleFormLocation,
  ScheduleLightStatus,
} from "../types/scheduleCreate"

type PendingDelete =
  | { type: "action"; areaId: number; actionId: string; message: string }
  | { type: "location"; areaId: number; label: string }
  | null

type ActionChooserState =
  | { mode: "edit" | "delete"; areaId: number }
  | null

/**
 * Shared Edit Action / trash decision trees for QC + Schedule create/edit.
 * Location-level Edit and Delete (not per-action pencils).
 */
export function useLocationActionDialogs(
  locations: ScheduleFormLocation[],
  setLocations: Dispatch<SetStateAction<ScheduleFormLocation[]>>,
  productNoun: "quick control" | "schedule",
) {
  const [isCommonActionModalOpen, setIsCommonActionModalOpen] = useState(false)
  const [actionLocationId, setActionLocationId] = useState<number | null>(null)
  const [editingActionId, setEditingActionId] = useState<string | null>(null)
  const [editAllMode, setEditAllMode] = useState(false)
  const [lightEdit, setLightEdit] = useState<{
    areaId: number
    actionId: string
    status: ScheduleLightStatus
  } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null)
  const [actionChooser, setActionChooser] = useState<ActionChooserState>(null)

  const actionLocation = useMemo(
    () => locations.find((location) => location.areaId === actionLocationId) ?? null,
    [actionLocationId, locations],
  )

  const editingAction = useMemo(() => {
    if (!actionLocation || !editingActionId) return null
    return actionLocation.actions.find((action) => action.id === editingActionId) ?? null
  }, [actionLocation, editingActionId])

  const chooserLocation = useMemo(() => {
    if (!actionChooser) return null
    return locations.find((location) => location.areaId === actionChooser.areaId) ?? null
  }, [actionChooser, locations])

  const openEditForAction = useCallback((areaId: number, action: ScheduleFormAction) => {
    if (action.kind === "light") {
      setLightEdit({
        areaId,
        actionId: action.id,
        status: action.lightStatus ?? "On",
      })
      return
    }
    setEditAllMode(false)
    setEditingActionId(action.id)
    setActionLocationId(areaId)
  }, [])

  const handleAddActionClick = useCallback((areaId: number) => {
    setEditAllMode(false)
    setEditingActionId(null)
    setActionLocationId(areaId)
  }, [])

  const handleEditLocationActions = useCallback(
    (areaId: number) => {
      const location = locations.find((item) => item.areaId === areaId)
      if (!location) return

      if (location.actions.length === 0) {
        handleAddActionClick(areaId)
        return
      }

      if (location.actions.length === 1) {
        openEditForAction(areaId, location.actions[0])
        return
      }

      setActionChooser({ mode: "edit", areaId })
    },
    [handleAddActionClick, locations, openEditForAction],
  )

  const handleDeleteLocationButton = useCallback(
    (areaId: number) => {
      const location = locations.find((item) => item.areaId === areaId)
      if (!location) return

      if (location.actions.length === 0) {
        setPendingDelete({
          type: "location",
          areaId,
          label: `${location.floorName} / ${location.areaName}`,
        })
        return
      }

      if (location.actions.length === 1) {
        const action = location.actions[0]
        setPendingDelete({
          type: "action",
          areaId,
          actionId: action.id,
          message: formatDeleteActionMessage(action, location.areaName),
        })
        return
      }

      setActionChooser({ mode: "delete", areaId })
    },
    [locations],
  )

  const closeActionModal = useCallback(() => {
    setActionLocationId(null)
    setEditingActionId(null)
    setEditAllMode(false)
  }, [])

  const handleActionModalSubmit = useCallback(
    (action: ScheduleFormAction | ScheduleFormAction[]) => {
      if (actionLocationId == null) return
      if (editAllMode) {
        setLocations((previous) => replaceLocationActions(previous, actionLocationId, action))
      } else {
        setLocations((previous) =>
          upsertScheduleFormAction(previous, actionLocationId, action, editingActionId),
        )
      }
      closeActionModal()
    },
    [actionLocationId, closeActionModal, editAllMode, editingActionId, setLocations],
  )

  const handleApplyCommonAction = useCallback(
    async (action: Omit<ScheduleFormAction, "id">) => {
      if (lightEdit) {
        setLocations((previous) =>
          upsertScheduleFormAction(
            previous,
            lightEdit.areaId,
            {
              id: lightEdit.actionId,
              kind: "light",
              lightStatus: action.lightStatus ?? "On",
            },
            lightEdit.actionId,
          ),
        )
        setLightEdit(null)
        return
      }
      const updated = await applyCommonActionToLocations(locations, action)
      setLocations(updated)
    },
    [lightEdit, locations, setLocations],
  )

  const handleRemoveLocation = useCallback(
    (areaId: number) => {
      setLocations((previous) => previous.filter((location) => location.areaId !== areaId))
    },
    [setLocations],
  )

  const handleRemoveAction = useCallback(
    (areaId: number, actionId: string) => {
      setLocations((previous) =>
        previous.map((location) =>
          location.areaId === areaId
            ? {
                ...location,
                actions: location.actions.filter((action) => action.id !== actionId),
              }
            : location,
        ),
      )
    },
    [setLocations],
  )

  const handleChooserPickIndex = useCallback(
    (index: number) => {
      if (!actionChooser || !chooserLocation) return
      const action = chooserLocation.actions[index]
      if (!action) return

      if (actionChooser.mode === "edit") {
        setActionChooser(null)
        openEditForAction(actionChooser.areaId, action)
        return
      }

      setActionChooser(null)
      setPendingDelete({
        type: "action",
        areaId: actionChooser.areaId,
        actionId: action.id,
        message: formatDeleteActionMessage(action, chooserLocation.areaName),
      })
    },
    [actionChooser, chooserLocation, openEditForAction],
  )

  const handleChooserPickAll = useCallback(() => {
    if (!actionChooser) return

    if (actionChooser.mode === "edit") {
      const areaId = actionChooser.areaId
      setActionChooser(null)
      setEditAllMode(true)
      setEditingActionId(null)
      setActionLocationId(areaId)
      return
    }

    // Delete All: clear immediately, no confirm.
    setLocations((previous) => clearLocationActions(previous, actionChooser.areaId))
    setActionChooser(null)
  }, [actionChooser, setLocations])

  const confirmDeleteMessage =
    pendingDelete?.type === "location"
      ? `Remove ${pendingDelete.label}? This location will be removed from the ${productNoun}.`
      : pendingDelete?.type === "action"
        ? pendingDelete.message
        : ""

  const confirmDeleteTitle =
    pendingDelete?.type === "location" ? "Delete Location" : "Delete Action"

  return {
    isCommonActionModalOpen,
    setIsCommonActionModalOpen,
    actionLocationId,
    actionLocation,
    editingAction,
    editAllMode,
    lightEdit,
    pendingDelete,
    actionChooser,
    chooserLocation,
    handleAddActionClick,
    handleEditLocationActions,
    handleDeleteLocationButton,
    closeActionModal,
    handleActionModalSubmit,
    handleApplyCommonAction,
    handleRemoveLocation,
    handleChooserPickIndex,
    handleChooserPickAll,
    closeChooser: () => setActionChooser(null),
    closeLightEdit: () => setLightEdit(null),
    closeCommonAndLight: () => {
      setIsCommonActionModalOpen(false)
      setLightEdit(null)
    },
    confirmDeleteTitle,
    confirmDeleteMessage,
    closePendingDelete: () => setPendingDelete(null),
    confirmPendingDelete: () => {
      if (!pendingDelete) return
      if (pendingDelete.type === "location") {
        handleRemoveLocation(pendingDelete.areaId)
      } else {
        handleRemoveAction(pendingDelete.areaId, pendingDelete.actionId)
      }
      setPendingDelete(null)
    },
  }
}
