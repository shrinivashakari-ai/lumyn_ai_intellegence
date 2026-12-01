import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Plus, Search, Settings } from "lucide-react"
import { useNavigate } from "react-router-dom"
import {
  fetchFloorPlanData,
  fetchFloorPlanFloors,
  fetchFloorStatusByMode,
  getCachedFloorPlanFloors,
  hasValidFloorPlanBoundary,
  mergeFloorPlanData,
  mergeStatusIntoAreas,
} from "../api/floorPlan"
import { fetchActiveAlertItems, formatAlertSerialNo } from "../api/alerts"
import { updateAreaGroupOccupancySetting, type AreaGroupOption } from "../api/areaGroups"
import { EditOccupancyDialog } from "../components/floorplan/EditOccupancyDialog"
import { FloorPlanAreaApplySuccessToast } from "../components/floorplan/FloorPlanAreaApplySuccessToast"
import { FloorPlanFloorDropdown } from "../components/floorplan/FloorPlanFloorDropdown"
import { FloorPlanMap } from "../components/floorplan/FloorPlanMap"
import { FloorPlanAreaPanel } from "../components/floorplan/FloorPlanAreaPanel"
import { OccupancySettingConfirmDialog } from "../components/floorplan/OccupancySettingConfirmDialog"
import type { OccupancyMode } from "../types/areaConfiguration"
import type { ActiveAlertApiItem } from "../types/alert"
import type {
  FloorPlanData,
  FloorPlanFloorOption,
  FloorPlanViewMode,
  FloorPlanArea,
  FofpLivePosition,
} from "../types/floorPlan"
import type { FofpHighlight } from "../lib/fofpZoneInteraction"
import { DEFAULT_FLOOR_PLAN_BOUNDARY } from "../types/floorPlan"
import {

  getRememberedFloorPlanImage,
  rememberFloorPlanImage,
} from "../lib/floorPlanImage"
import {
  resetHeatmapLiveUnavailable,
  useHeatmapLiveStatusSync,
} from "../lib/heatmap/useHeatmapLiveStatusSync"
import {
  filterCacheLightAreasAgainstPreferred,
  seedPreferredLightFromAreas,
} from "../lib/heatmap/seedPreferredLightFromAreas"
import { setPreferredLight, type PreferredLightEntry } from "../lib/heatmap/preferredLight"
import { usePermissions } from "../contexts/AuthProfileContext"
import { canControlFloor } from "../lib/permissions"
import { LiveFreshnessBadge } from "../components/floorplan/LiveFreshnessBadge"
import { resolveLiveFreshness } from "../lib/heatmap/heatmapLiveMessage"
import type { HeatmapLiveMessage } from "../lib/heatmap/heatmapLiveMessage"

const SUCCESS_TOAST_MS = 5000

const VIEW_MODES: { id: FloorPlanViewMode; label: string; dotColor: string }[] = [
  { id: "light", label: "Light", dotColor: "var(--floorplan-light-color, #F59E0B)" },
  { id: "occupancy", label: "Occupancy", dotColor: "var(--floorplan-occupancy-color, #8B5CF6)" },
  { id: "energy", label: "Energy", dotColor: "var(--floorplan-energy-color, #22C55E)" },
]

export function FloorPlanPage() {
  const navigate = useNavigate()
  const { canCreateUserAreaGroup, session } = usePermissions()
  const [floors, setFloors] = useState<FloorPlanFloorOption[]>(() => getCachedFloorPlanFloors() ?? [])
  const [selectedFloorIndex, setSelectedFloorIndex] = useState(0)
  const [viewMode, setViewMode] = useState<FloorPlanViewMode>("light")
  const [searchQuery, setSearchQuery] = useState("")
  const [planData, setPlanData] = useState<FloorPlanData | null>(null)
  const [isLoadingFloors, setIsLoadingFloors] = useState(() => getCachedFloorPlanFloors() === null)
  const [isLoadingPlan, setIsLoadingPlan] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedArea, setSelectedArea] = useState<FloorPlanArea | null>(null)
  const [selectedAreaFloorId, setSelectedAreaFloorId] = useState<number | null>(null)
  const [selectedAreaGeneration, setSelectedAreaGeneration] = useState(0)
  const [liveAreaStatus, setLiveAreaStatus] = useState<
    Extract<HeatmapLiveMessage, { type: "area_status" }> | null
  >(null)
  const [highlightedFofpZone, setHighlightedFofpZone] = useState<FofpHighlight | null>(null)
  const highlightedFofpZoneId = highlightedFofpZone?.zoneId ?? null
  const [isEditOccupancyOpen, setIsEditOccupancyOpen] = useState(false)
  const [isOccupancyConfirmOpen, setIsOccupancyConfirmOpen] = useState(false)
  const [isOccupancySaving, setIsOccupancySaving] = useState(false)
  const [showOccupancyToast, setShowOccupancyToast] = useState(false)
  const [occupancySaveError, setOccupancySaveError] = useState<string | null>(null)
  const [pendingOccupancy, setPendingOccupancy] = useState<{
    group: AreaGroupOption
    mode: OccupancyMode
  } | null>(null)
  const [activeAlerts, setActiveAlerts] = useState<ActiveAlertApiItem[]>([])
  const [liveSocketConnected, setLiveSocketConnected] = useState(false)
  const [everLiveConnected, setEverLiveConnected] = useState(false)
  const [liveInfo, setLiveInfo] = useState<{
    at: number | null
    capturedAt: string | null
    lastKnown: boolean
    processorReachable: boolean | null
  }>({ at: null, capturedAt: null, lastKnown: false, processorReachable: null })
  const [freshnessNow, setFreshnessNow] = useState(() => Date.now())
  /** Gates WS subscribe until initial live=1 floor load finishes (avoids live=0 race). */
  const [floorLiveReady, setFloorLiveReady] = useState(false)
  const preferredLightByAreaIdRef = useRef(new Map<number, PreferredLightEntry>())
  const wsFallbackDoneRef = useRef(false)
  const wsFallbackPendingRef = useRef(false)
  const floorLiveLoadInflightRef = useRef(false)
  const floorLiveLoadDoneRef = useRef(false)
  const floorLiveLoadGenRef = useRef(0)
  const floorSelectionGenerationRef = useRef(0)
  const activeFloorIdRef = useRef<number | null>(null)
  /** Allow one-shot live=0 only when live=1 failed (or after live load finished). */
  const allowCacheFallbackRef = useRef(false)

  const selectedFloor = floors[selectedFloorIndex] ?? null
  const activeSelectedArea =
    selectedAreaFloorId === selectedFloor?.id &&
    selectedAreaGeneration === floorSelectionGenerationRef.current
      ? selectedArea
      : null
  useLayoutEffect(() => {
    floorLiveLoadGenRef.current += 1
    activeFloorIdRef.current = selectedFloor?.id ?? null
    floorSelectionGenerationRef.current += 1
    setSelectedAreaGeneration(floorSelectionGenerationRef.current)
    preferredLightByAreaIdRef.current.clear()
    floorLiveLoadDoneRef.current = false
    allowCacheFallbackRef.current = false
    wsFallbackPendingRef.current = false
    wsFallbackDoneRef.current = false
    resetHeatmapLiveUnavailable()
    setFloorLiveReady(false)
    setSelectedArea(null)
    setSelectedAreaFloorId(null)
    setLiveAreaStatus(null)
    setHighlightedFofpZone(null)
    setLiveInfo({ at: null, capturedAt: null, lastKnown: false, processorReachable: null })
    setLiveSocketConnected(false)
    setEverLiveConnected(false)
  }, [selectedFloor?.id, viewMode])
  const canModifyDeviceSettings = selectedFloor
    ? canControlFloor(session, selectedFloor.id)
    : false

  const mergeFetchedFloorStatus = useCallback(
    (data: FloorPlanData, live: boolean) => {
      if (!selectedFloor) return
      // Never let cache overwrite the map while live=1 is in flight, or before
      // the first live load finished (unless explicit reconnect/failure fallback).
      if (
        !live &&
        (floorLiveLoadInflightRef.current ||
          (!floorLiveLoadDoneRef.current && !allowCacheFallbackRef.current))
      ) {
        return
      }

      const statusAreas =
        !live && viewMode === "light"
          ? filterCacheLightAreasAgainstPreferred(
              data.areas,
              preferredLightByAreaIdRef.current,
            )
          : data.areas

      setPlanData((previous) => {
        if (!previous) {
          return mergeFloorPlanData(null, {
            ...data,
            areas: statusAreas,
            floorPlanPath: data.floorPlanPath ?? selectedFloor.imagePath,
          })
        }

        const next: FloorPlanData = {
          ...previous,
          areas: mergeStatusIntoAreas(previous.areas, statusAreas, viewMode),
          boundary: hasValidFloorPlanBoundary(data.boundary) ? data.boundary : previous.boundary,
          notice:
            data.areas.length > 0
              ? null
              : viewMode === "energy"
                ? previous.notice
                : live
                  ? "No current status is available for this floor."
                  : "No cached status is available for this floor.",
        }

        if (viewMode === "light") {
          if (data.fofpEnabled != null) next.fofpEnabled = data.fofpEnabled
          if (data.fofpConfig != null) next.fofpConfig = data.fofpConfig
          if (data.fofpPositions != null) next.fofpPositions = data.fofpPositions
        }

        return next
      })
      if (live) {
        seedPreferredLightFromAreas(preferredLightByAreaIdRef.current, data.areas)
      } else if (statusAreas.length > 0) {
        setLiveInfo({
          at: Date.now(),
          capturedAt: null,
          lastKnown: true,
          processorReachable:
            statusAreas.some((area) => area.processorReachable === true)
              ? true
              : statusAreas.every((area) => area.processorReachable === false)
                ? false
                : null,
        })
      }
    },
    [selectedFloor, viewMode],
  )

  const fetchFloorStatusCache = useCallback(async () => {
    if (!selectedFloor || viewMode === "energy") return
    if (floorLiveLoadInflightRef.current) return
    if (!floorLiveLoadDoneRef.current && !allowCacheFallbackRef.current) return
    const floorId = selectedFloor.id
    const loadGen = floorLiveLoadGenRef.current
    try {
      const data = await fetchFloorStatusByMode(floorId, viewMode, false)
      if (
        loadGen !== floorLiveLoadGenRef.current ||
        String(activeFloorIdRef.current) !== String(floorId)
      ) return
      mergeFetchedFloorStatus(data, false)
    } catch {
      // Keep last known status on transient failures.
    } finally {
      if (loadGen === floorLiveLoadGenRef.current) {
        allowCacheFallbackRef.current = false
      }
    }
  }, [mergeFetchedFloorStatus, selectedFloor, viewMode])

  const handleWsFallbackToCache = useCallback(() => {
    if (wsFallbackDoneRef.current) return
    // During/before live=1: queue one cache fetch if live load fails.
    if (floorLiveLoadInflightRef.current || !floorLiveLoadDoneRef.current) {
      wsFallbackPendingRef.current = true
      return
    }
    // Live=1 already painted the map — never replace it with a full live=0 dump.
    wsFallbackDoneRef.current = true
  }, [])

  const setAreasFromLive = useCallback(
    (updater: (previous: FloorPlanArea[]) => FloorPlanArea[]) => {
      setPlanData((previous) => {
        if (!previous) return previous
        return { ...previous, areas: updater(previous.areas) }
      })
    },
    [],
  )

  const handleLiveConnectedChange = useCallback((connected: boolean) => {
    setLiveSocketConnected(connected)
    if (connected) setEverLiveConnected(true)
  }, [])

  const handleLiveMessage = useCallback(
    (info: { lastKnown: boolean; processorReachable: boolean | null; capturedAt: string | null }) => {
      setLiveInfo({
        at: Date.now(),
        capturedAt: info.capturedAt,
        lastKnown: info.lastKnown,
        processorReachable: info.processorReachable,
      })
    },
    [],
  )
  const handleLiveAreaStatus = useCallback(
    (status: Extract<HeatmapLiveMessage, { type: "area_status" }>) => {
      if (String(status.area_id) === String(activeSelectedArea?.id)) {
        setLiveAreaStatus(status)
      }
    },
    [activeSelectedArea?.id],
  )

  useEffect(() => {
    const timer = window.setInterval(() => setFreshnessNow(Date.now()), 10000)
    return () => window.clearInterval(timer)
  }, [])

  const liveFreshness = resolveLiveFreshness({
    connected: liveSocketConnected,
    everConnected: everLiveConnected,
    lastLiveAt: liveInfo.at,
    lastMessageWasLastKnown: liveInfo.lastKnown,
    processorReachable: liveInfo.processorReachable,
    now: freshnessNow,
  })

  // eslint-disable-next-line react-hooks/refs
  useHeatmapLiveStatusSync({
    enabled:
      Boolean(selectedFloor) &&
      floorLiveReady &&
      (viewMode === "light" || viewMode === "occupancy"),
    floorId: selectedFloor?.id ?? null,
    selectedAreaId: activeSelectedArea?.id ?? null,
    viewMode,
    // eslint-disable-next-line react-hooks/refs
    preferredLightByAreaId: preferredLightByAreaIdRef.current,
    onConnectedChange: handleLiveConnectedChange,
    onLiveMessage: handleLiveMessage,
    onAreaStatus: handleLiveAreaStatus,
    onFallbackToCache: handleWsFallbackToCache,
    canApplyCachePush: () => floorLiveLoadDoneRef.current,
    // After live=1, never re-apply full-floor live=0 dumps (flips unchanged areas).
    canApplyFullFloorCachePush: () => allowCacheFallbackRef.current,
    setAreas: setAreasFromLive,
  })

  useEffect(() => {
    if (liveSocketConnected) {
      wsFallbackDoneRef.current = false
    }
  }, [liveSocketConnected])

  const loadFloors = useCallback(async () => {
    if (!getCachedFloorPlanFloors()) {
      setIsLoadingFloors(true)
    }
    setError(null)
    try {
      const result = await fetchFloorPlanFloors()
      setFloors(result)
      setSelectedFloorIndex(0)
    } catch (loadError) {
      setFloors([])
      setError(loadError instanceof Error ? loadError.message : "Failed to load floors")
    } finally {
      setIsLoadingFloors(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadFloors()
  }, [loadFloors])

  useEffect(() => {
    let cancelled = false

    async function loadAlerts() {
      try {
        const alerts = await fetchActiveAlertItems()
        if (!cancelled) setActiveAlerts(alerts)
      } catch {
        // Keep the last known alerts on transient failures.
      }
    }

    void loadAlerts()
    const timer = window.setInterval(loadAlerts, 30000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    if (!selectedFloor) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPlanData(null)
      return
    }

    setPlanData((previous) => {
      if (previous?.floorPlanPath === selectedFloor.imagePath) return previous
      return {
        floorPlanPath: selectedFloor.imagePath,
        boundary: { ...DEFAULT_FLOOR_PLAN_BOUNDARY },
        areas: [],
        notice: null,
      }
    })

    let cancelled = false
    const loadGen = ++floorLiveLoadGenRef.current

    async function loadPlan() {
      if (!selectedFloor.imagePath) setIsLoadingPlan(true)
      floorLiveLoadInflightRef.current = true
      floorLiveLoadDoneRef.current = false
      allowCacheFallbackRef.current = false
      setError(null)
      let loadSucceeded = false
      try {
        const data = await fetchFloorPlanData(
          selectedFloor.id,
          viewMode,
          selectedFloor.imagePath,
        )
        if (!cancelled && loadGen === floorLiveLoadGenRef.current) {
          setPlanData((previous) => {
            const next = mergeFloorPlanData(previous, data)
            if (data.areas.length === 0 && viewMode !== "energy") {
              next.notice = "No current status is available for this floor."
            }
            return next
          })
          if (viewMode === "light" || viewMode === "occupancy") {
            seedPreferredLightFromAreas(preferredLightByAreaIdRef.current, data.areas)
          }
          loadSucceeded = true
          floorLiveLoadDoneRef.current = true
          setFloorLiveReady(true)
        }
      } catch (loadError) {
        if (!cancelled && loadGen === floorLiveLoadGenRef.current) {
          const message =
            loadError instanceof Error ? loadError.message : "Failed to load floor plan"

          if (selectedFloor.imagePath) {
            setPlanData((previous) => ({
              floorPlanPath: selectedFloor.imagePath,
              boundary: previous?.boundary ?? { ...DEFAULT_FLOOR_PLAN_BOUNDARY },
              areas: previous?.areas ?? [],
              notice: message,
              fofpEnabled: previous?.fofpEnabled,
              fofpConfig: previous?.fofpConfig,
              fofpPositions: previous?.fofpPositions,
            }))
            setError(null)
          } else {
            setError(message)
          }
        }
      } finally {
        // Only the latest load owns inflight — avoids StrictMode cancel clearing a newer load.
        // eslint-disable-next-line no-unsafe-finally
        if (loadGen !== floorLiveLoadGenRef.current) return

        floorLiveLoadInflightRef.current = false
        if (!cancelled) {
          setIsLoadingPlan(false)
          if (!loadSucceeded && wsFallbackPendingRef.current && !wsFallbackDoneRef.current) {
            wsFallbackPendingRef.current = false
            wsFallbackDoneRef.current = true
            allowCacheFallbackRef.current = true
            void fetchFloorStatusCache().finally(() => {
              if (loadGen !== floorLiveLoadGenRef.current) return
              floorLiveLoadDoneRef.current = true
              setFloorLiveReady(true)
            })
          } else {
            wsFallbackPendingRef.current = false
            // Enable WS after live load attempt. Mark done so cache pushes are allowed.
            floorLiveLoadDoneRef.current = true
            setFloorLiveReady(true)
          }
        }
      }
    }

    void loadPlan()
    return () => {
      cancelled = true
    }
  }, [fetchFloorStatusCache, selectedFloor, viewMode])

  useEffect(() => {
    if (!activeSelectedArea || !planData?.areas.length) return
    const updated = planData.areas.find((entry) => entry.id === activeSelectedArea.id)
    if (!updated) return

    const statusChanged =
      updated.lightStatus !== activeSelectedArea.lightStatus ||
      updated.lightLevel !== activeSelectedArea.lightLevel ||
      updated.occupancyStatus !== activeSelectedArea.occupancyStatus ||
      updated.loadPercentage !== activeSelectedArea.loadPercentage ||
      updated.name !== activeSelectedArea.name

    if (statusChanged) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedArea(updated)
    }
  }, [activeSelectedArea, planData?.areas])

  const floorSubtitle = useMemo(() => {
    const count = floors.length
    const suffix = count === 1 ? "floor" : "floors"
    return `${count} ${suffix} · live status shown when available`
  }, [floors.length])

  const goToPreviousFloor = () => {
    if (floors.length === 0) return
    setSelectedFloorIndex((index) => (index - 1 + floors.length) % floors.length)
  }

  const goToNextFloor = () => {
    if (floors.length === 0) return
    setSelectedFloorIndex((index) => (index + 1) % floors.length)
  }

  const mapImagePath = planData?.floorPlanPath ?? selectedFloor?.imagePath ?? null
  const selectedFloorId = selectedFloor?.id ?? null
  const responsePlanImage =
    selectedFloorId != null &&
    planData?.floorPlanImage?.url.includes(`/floor/${selectedFloorId}/plan_image`)
      ? planData.floorPlanImage
      : null

  useEffect(() => {
    if (selectedFloorId != null && responsePlanImage) {
      rememberFloorPlanImage(selectedFloorId, responsePlanImage)
    }
  }, [selectedFloorId, responsePlanImage])

  const mapPlanImage =
    responsePlanImage ??
    (selectedFloorId != null ? getRememberedFloorPlanImage(selectedFloorId) : null)
  const canShowMap = Boolean(selectedFloor && mapImagePath)
  const isInitialLoading =
    isLoadingFloors || (isLoadingPlan && !planData && !canShowMap)

  const refreshPlanStatus = useCallback(async () => {
    if (!selectedFloor) return
    const floorId = selectedFloor.id
    const loadGen = floorLiveLoadGenRef.current
    try {
      const data = await fetchFloorStatusByMode(floorId, viewMode, true)
      if (
        loadGen !== floorLiveLoadGenRef.current ||
        String(activeFloorIdRef.current) !== String(floorId)
      ) return
      mergeFetchedFloorStatus(data, true)
    } catch {
      // Keep last known values on refresh failure.
    }
  }, [mergeFetchedFloorStatus, selectedFloor, viewMode])

  const handleAreaRenamed = useCallback((areaId: number, newName: string) => {
    setPlanData((previous) => {
      if (!previous) return previous
      return {
        ...previous,
        areas: previous.areas.map((entry) =>
          entry.id === areaId ? { ...entry, name: newName, area_name: newName } : entry,
        ),
      }
    })
    setSelectedArea((previous) =>
      previous?.id === areaId ? { ...previous, name: newName, area_name: newName } : previous,
    )
  }, [])

  const handleMapStatusSync = useCallback(
    (patch: {
      areaId: number
      floorId: number
      generation: number
      lightStatus?: "on" | "off" | null
      lightLevel?: number
      occupancyStatus?: string | null
    }) => {
      if (
        patch.floorId !== activeFloorIdRef.current ||
        patch.generation !== floorSelectionGenerationRef.current
      ) return
      if (patch.lightStatus === "on" || patch.lightStatus === "off") {
        setPreferredLight(preferredLightByAreaIdRef.current, patch.areaId, patch.lightStatus)
      }
      setPlanData((previous) => {
        if (!previous) return previous
        return {
          ...previous,
          areas: previous.areas.map((entry) => {
            if (entry.id !== patch.areaId) return entry
            return {
              ...entry,
              ...(patch.lightStatus !== undefined ? { lightStatus: patch.lightStatus } : {}),
              ...(patch.lightLevel !== undefined ? { lightLevel: patch.lightLevel } : {}),
              ...(patch.occupancyStatus !== undefined
                ? { occupancyStatus: patch.occupancyStatus }
                : {}),
            }
          }),
        }
      })
    },
    [],
  )

  const selectAreaFromMap = useCallback(
    (area: FloorPlanArea, fofpHighlight: FofpHighlight | null) => {
      if (!selectedFloor) return
      if (
        selectedArea?.id === area.id &&
        selectedAreaFloorId === selectedFloor.id &&
        selectedAreaGeneration === floorSelectionGenerationRef.current
      ) {
        if (fofpHighlight) setHighlightedFofpZone(fofpHighlight)
        return
      }
      const generation = floorSelectionGenerationRef.current + 1
      floorSelectionGenerationRef.current = generation
      setSelectedAreaGeneration(generation)
      setSelectedAreaFloorId(selectedFloor.id)
      setSelectedArea(area)
      setLiveAreaStatus(null)
      setHighlightedFofpZone(fofpHighlight)
    },
    [selectedArea?.id, selectedAreaFloorId, selectedAreaGeneration, selectedFloor],
  )

  const handleAreaSelect = useCallback(
    (area: FloorPlanArea) => {
      selectAreaFromMap(area, null)
    },
    [selectAreaFromMap],
  )

  const handleFofpZoneClick = useCallback(
    (position: FofpLivePosition) => {
      const area = planData?.areas.find((entry) => entry.id === position.area_id)
      if (!area) return

      selectAreaFromMap(area, {
        areaId: Number(position.area_id),
        zoneId: position.zone_id != null ? Number(position.zone_id) : null,
        zoneName: position.zone_name ?? "",
        lightLevel: position.light_level ?? null,
      })
    },
    [planData?.areas, selectAreaFromMap],
  )

  const handleAlertClick = useCallback(
    (area: FloorPlanArea, alert: ActiveAlertApiItem) => {
      navigate("/dashboard/alerts", {
        state: {
          focusAlert: {
            areaName: area.name,
            location: alert.location,
            alertType: alert.alert_type,
            deviceName: alert.device_name,
            serialNo: formatAlertSerialNo(alert.serial_no ?? alert.serial_number ?? null),
            reportedTime: alert.reported_time ?? alert.time ?? null,
            time: alert.time ?? null,
          },
        },
      })
    },
    [navigate],
  )

  const handleAreaPanelClose = useCallback(() => {
    floorSelectionGenerationRef.current += 1
    setSelectedAreaGeneration(floorSelectionGenerationRef.current)
    setSelectedArea(null)
    setSelectedAreaFloorId(null)
    setHighlightedFofpZone(null)
  }, [])

  useEffect(() => {
    if (!showOccupancyToast) return undefined
    const timer = window.setTimeout(() => setShowOccupancyToast(false), SUCCESS_TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [showOccupancyToast])

  const handleOccupancyApplyRequest = (group: AreaGroupOption, mode: OccupancyMode) => {
    setOccupancySaveError(null)
    setPendingOccupancy({ group, mode })
    setIsOccupancyConfirmOpen(true)
  }

  const handleOccupancyConfirmCancel = () => {
    if (isOccupancySaving) return
    setIsOccupancyConfirmOpen(false)
    setPendingOccupancy(null)
  }

  const handleOccupancyConfirm = async () => {
    if (!pendingOccupancy || isOccupancySaving) return

    setIsOccupancySaving(true)
    setOccupancySaveError(null)
    try {
      await updateAreaGroupOccupancySetting(pendingOccupancy.group.id, pendingOccupancy.mode)
      setIsOccupancyConfirmOpen(false)
      setPendingOccupancy(null)
      setIsEditOccupancyOpen(false)
      setShowOccupancyToast(true)
      await refreshPlanStatus()
    } catch (saveError) {
      setOccupancySaveError(
        saveError instanceof Error ? saveError.message : "Failed to update occupancy setting",
      )
      setIsOccupancyConfirmOpen(false)
    } finally {
      setIsOccupancySaving(false)
    }
  }

  return (
    <div className="floor-plan-page">
      <div className="floor-plan-page__intro">
        <h1 className="floor-plan-page__title">
          Floor Plan <span className="floor-plan-page__title-accent">- Area Status</span>
        </h1>
        <p className="floor-plan-page__subtitle">{floorSubtitle}</p>
        {viewMode !== "energy" ? (
          <LiveFreshnessBadge freshness={liveFreshness} capturedAt={liveInfo.capturedAt} />
        ) : null}
      </div>

      <div className="floor-plan-page__toolbar">
        <div className="floor-plan-page__floor-select">
          <label className="floor-plan-page__floor-label" htmlFor="floor-plan-floor-select">
            Floor
          </label>
          <FloorPlanFloorDropdown
            floors={floors}
            selectedFloorId={selectedFloor?.id ?? null}
            disabled={isLoadingFloors}
            onFloorSelect={(floorId) => {
              const nextIndex = floors.findIndex((floor) => floor.id === floorId)
              if (nextIndex >= 0) setSelectedFloorIndex(nextIndex)
            }}
          />
        </div>

        <label className="floor-plan-page__search">
          <Search size={16} strokeWidth={2} className="floor-plan-page__search-icon" aria-hidden />
          <input
            type="text"
            role="searchbox"
            aria-label="Search area, zone, or device"
            className="floor-plan-page__search-input"
            placeholder="Search area, zone, or device"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </label>

        <div className="floor-plan-page__modes" role="tablist" aria-label="Floor plan view mode">
          {VIEW_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              role="tab"
              aria-selected={viewMode === mode.id}
              className="floor-plan-page__mode"
              data-active={viewMode === mode.id}
              onClick={() => setViewMode(mode.id)}
            >
              <span
                className="floor-plan-page__mode-dot"
                style={{
                  backgroundColor: mode.id === "occupancy"
                    ? "var(--floorplan-occupancy-color, #8B5CF6)"
                    : mode.dotColor,
                }}
              />
              {mode.label}
            </button>
          ))}
        </div>

        {viewMode === "light" && canCreateUserAreaGroup ? (
          <button
            type="button"
            className="floor-plan-page__toolbar-action floor-plan-page__create-group"
            onClick={() => navigate("/floor-plan/area-group/new")}
          >
            <Plus size={16} strokeWidth={2.5} />
            Create Area Group
          </button>
        ) : viewMode === "occupancy" && canModifyDeviceSettings ? (
          <button
            type="button"
            className="floor-plan-page__toolbar-action floor-plan-page__mode-setting floor-plan-page__mode-setting--occupancy"
            onClick={() => {
              setOccupancySaveError(null)
              setIsEditOccupancyOpen(true)
            }}
          >
            <Settings size={16} strokeWidth={2} />
            Occupancy Setting
          </button>
        ) : null}
      </div>

      <div
        className={`floor-plan-page__workspace${
          activeSelectedArea && canShowMap && !isInitialLoading
            ? " floor-plan-page__workspace--split"
            : ""
        }`}
      >
        <div className="floor-plan-page__map-card">
          {isInitialLoading ? (
            <p className="floor-plan-page__status">Loading floor plan...</p>
          ) : !selectedFloor ? (
            <p className="floor-plan-page__status">No floors available. Create a floor in Settings.</p>
          ) : canShowMap ? (
            <>
              {planData?.notice ? (
                <p className="floor-plan-page__notice">{planData.notice}</p>
              ) : null}
              {error ? (
                <p className="floor-plan-page__status floor-plan-page__status--error">{error}</p>
              ) : null}
              <FloorPlanMap
                imagePath={mapImagePath}
                planImage={mapPlanImage}
                boundary={planData?.boundary ?? DEFAULT_FLOOR_PLAN_BOUNDARY}
                areas={planData?.areas ?? []}
                viewMode={viewMode}
                searchQuery={searchQuery}
                selectedAreaId={activeSelectedArea?.id ?? null}
                onAreaSelect={handleAreaSelect}
                fofpEnabled={planData?.fofpEnabled === true}
                fofpConfig={planData?.fofpConfig ?? null}
                fofpPositions={planData?.fofpPositions ?? []}
                highlightedFofpZoneId={highlightedFofpZoneId}
                onFofpZoneClick={handleFofpZoneClick}
                activeAlerts={activeAlerts}
                floorName={selectedFloor?.name ?? ""}
                onAlertClick={handleAlertClick}
              />
              <div className="floor-plan-page__footer">
                <div className="floor-plan-page__legend">
                  {viewMode === "light" ? (
                    <>
                      <span className="floor-plan-page__legend-item floor-plan-page__legend-title">
                        Light:
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--light-high" />
                        Bright
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--light-medium" />
                        Medium
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--light-off" />
                        Off
                      </span>
                    </>
                  ) : viewMode === "occupancy" ? (
                    <>
                      <span className="floor-plan-page__legend-item floor-plan-page__legend-title">
                        Occupancy:
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--occupied" />
                        Occupied
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--unoccupied" />
                        Unoccupied
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="floor-plan-page__legend-item floor-plan-page__legend-title">
                        Energy Savings:
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--energy-high" />
                        High
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--energy-medium" />
                        Medium
                      </span>
                      <span className="floor-plan-page__legend-item">
                        <span className="floor-plan-page__legend-swatch floor-plan-page__legend-swatch--energy-low" />
                        Low
                      </span>
                    </>
                  )}
                </div>

                <div className="floor-plan-page__pager">
                  <button
                    type="button"
                    className="floor-plan-page__pager-btn"
                    onClick={goToPreviousFloor}
                    disabled={floors.length <= 1}
                    aria-label="Previous floor"
                  >
                    <ChevronLeft size={18} strokeWidth={2} />
                  </button>
                  <span className="floor-plan-page__pager-label">{selectedFloor?.name ?? "—"}</span>
                  <button
                    type="button"
                    className="floor-plan-page__pager-btn"
                    onClick={goToNextFloor}
                    disabled={floors.length <= 1}
                    aria-label="Next floor"
                  >
                    <ChevronRight size={18} strokeWidth={2} />
                  </button>
                </div>
              </div>
            </>
          ) : error ? (
            <p className="floor-plan-page__status floor-plan-page__status--error">{error}</p>
          ) : (
            <p className="floor-plan-page__status">No floor plan image available.</p>
          )}
        </div>

        {activeSelectedArea && selectedFloor && canShowMap && !isInitialLoading ? (
          <FloorPlanAreaPanel
            key={`${selectedAreaFloorId}:${selectedAreaGeneration}`}
            area={activeSelectedArea}
            floorId={selectedFloor.id}
            generation={selectedAreaGeneration}
            liveStatus={liveAreaStatus}
            highlightedFofpZone={highlightedFofpZone}
            onClose={handleAreaPanelClose}
            onMapStatusSync={handleMapStatusSync}
            onAreaRenamed={handleAreaRenamed}
          />
        ) : null}
      </div>

      <EditOccupancyDialog
        open={isEditOccupancyOpen}
        onClose={() => {
          if (isOccupancySaving) return
          setIsEditOccupancyOpen(false)
          setOccupancySaveError(null)
          setPendingOccupancy(null)
        }}
        onApply={handleOccupancyApplyRequest}
        applyError={occupancySaveError}
        onClearApplyError={() => setOccupancySaveError(null)}
      />

      <OccupancySettingConfirmDialog
        open={isOccupancyConfirmOpen}
        isSubmitting={isOccupancySaving}
        onClose={handleOccupancyConfirmCancel}
        onConfirm={handleOccupancyConfirm}
      />

      <FloorPlanAreaApplySuccessToast
        open={showOccupancyToast}
        variant="occupancy"
        onClose={() => setShowOccupancyToast(false)}
      />
    </div>
  )
}
