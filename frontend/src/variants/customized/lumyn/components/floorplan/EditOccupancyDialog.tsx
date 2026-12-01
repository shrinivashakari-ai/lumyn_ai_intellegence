import { ChevronDown, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  fetchAreaGroupOccupancySetting,
  fetchUserAreaGroupOptions,
  type AreaGroupOption,
} from "../../api/areaGroups"
import type { OccupancyMode, OccupancySettingStatus } from "../../types/areaConfiguration"
import { isOccupancyMode } from "../../types/areaConfiguration"

interface EditOccupancyDialogProps {
  open: boolean
  onClose: () => void
  onApply: (group: AreaGroupOption, mode: OccupancyMode) => void
  applyError?: string | null
  onClearApplyError?: () => void
}

const OCCUPANCY_OPTIONS: {
  id: OccupancyMode
  label: string
  description: string
}[] = [
  {
    id: "Disabled",
    label: "DISABLED",
    description: "Occupancy automation disabled",
  },
  {
    id: "Auto",
    label: "AUTO",
    description: "Automatic lights ON/OFF",
  },
  {
    id: "Vacancy",
    label: "VACANCY",
    description: "Manual ON with automatic OFF",
  },
]

export function EditOccupancyDialog({
  open,
  onClose,
  onApply,
  applyError = null,
  onClearApplyError,
}: EditOccupancyDialogProps) {
  const [groups, setGroups] = useState<AreaGroupOption[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isModeLoading, setIsModeLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null)
  const [hoveredGroupId, setHoveredGroupId] = useState<number | null>(null)
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [occupancyMode, setOccupancyMode] = useState<OccupancySettingStatus>("Unknown")
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedGroupId(null)
      setHoveredGroupId(null)
      setDropdownOpen(false)
      setError(null)
      setOccupancyMode("Unknown")
      return
    }

    let cancelled = false

    async function load() {
      setIsLoading(true)
      setError(null)
      try {
        const result = await fetchUserAreaGroupOptions()
        if (!cancelled) setGroups(result)
      } catch (loadError) {
        if (!cancelled) {
          setGroups([])
          setError(loadError instanceof Error ? loadError.message : "Failed to load area groups")
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [open])

  const selectedGroup = groups.find((group) => group.id === selectedGroupId) ?? null

  useEffect(() => {
    if (!open || !selectedGroupId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOccupancyMode("Unknown")
      return
    }
    const groupId = selectedGroupId

    let cancelled = false

    async function loadMode() {
      setIsModeLoading(true)
      try {
        const mode = await fetchAreaGroupOccupancySetting(groupId)
        if (!cancelled) {
          setOccupancyMode(mode)
        }
      } catch {
        if (!cancelled) {
          setOccupancyMode("Unknown")
        }
      } finally {
        if (!cancelled) setIsModeLoading(false)
      }
    }

    loadMode()
    return () => {
      cancelled = true
    }
  }, [open, selectedGroupId])

  useEffect(() => {
    if (!applyError || !selectedGroupId) return
    const groupId = selectedGroupId

    let cancelled = false

    async function refreshMode() {
      try {
        const mode = await fetchAreaGroupOccupancySetting(groupId)
        if (!cancelled) {
          setOccupancyMode(mode)
        }
      } catch {
        if (!cancelled) setOccupancyMode("Unknown")
      }
    }

    void refreshMode()
    return () => {
      cancelled = true
    }
  }, [applyError, selectedGroupId])

  useEffect(() => {
    if (!open) return

    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false)
      }
    }

    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [open])

  if (!open) return null

  const handleApply = () => {
    if (!selectedGroup || !isOccupancyMode(occupancyMode)) return
    onClearApplyError?.()
    onApply(selectedGroup, occupancyMode)
  }

  return createPortal(
    <div className="floor-dialog__backdrop" role="presentation" onClick={onClose}>
      <div
        className="floor-dialog edit-occupancy-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-occupancy-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="floor-dialog__header-row">
          <h2 id="edit-occupancy-title" className="floor-dialog__title">
            Edit Occupancy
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

        <label className="edit-occupancy-dialog__label">Area group</label>

        {isLoading ? (
          <p className="area-group-dialog__status">Loading area groups...</p>
        ) : error ? (
          <p className="area-group-dialog__status area-group-dialog__status--error">{error}</p>
        ) : (
          <div ref={dropdownRef} className="area-group-dialog__floor-picker">
            <button
              type="button"
              className="area-group-dialog__floor-trigger"
              aria-expanded={dropdownOpen}
              aria-haspopup="listbox"
              onClick={() => setDropdownOpen((prev) => !prev)}
            >
              <span
                className="area-group-dialog__floor-trigger-label"
                data-placeholder={selectedGroup == null}
              >
                {selectedGroup?.name ?? "Select a area group"}
              </span>
              <ChevronDown
                size={16}
                strokeWidth={2}
                className="area-group-dialog__floor-chevron"
                data-open={dropdownOpen}
              />
            </button>

            {dropdownOpen ? (
              <div
                className="area-group-dialog__floor-menu"
                role="listbox"
                aria-label="Select area group"
              >
                {groups.length === 0 ? (
                  <p className="area-group-dialog__status">No area groups available</p>
                ) : (
                  groups.map((group) => {
                    const isSelected = selectedGroupId === group.id
                    const isHighlighted = hoveredGroupId === group.id

                    return (
                      <button
                        key={group.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className="area-group-dialog__floor-option"
                        data-selected={isSelected}
                        data-highlighted={isHighlighted}
                        onMouseEnter={() => setHoveredGroupId(group.id)}
                        onMouseLeave={() => setHoveredGroupId(null)}
                        onClick={() => {
                          setSelectedGroupId(group.id)
                          setDropdownOpen(false)
                        }}
                      >
                        {group.name}
                      </button>
                    )
                  })
                )}
              </div>
            ) : null}
          </div>
        )}

        <h3 className="edit-occupancy-dialog__label edit-occupancy-dialog__label--section">
          Edit occupancy
        </h3>

        {isModeLoading ? (
          <p className="area-group-dialog__status">Loading occupancy mode...</p>
        ) : (
          <>
            {occupancyMode === "Mixed" || occupancyMode === "Unknown" ? (
              <p className="area-group-dialog__status">
                Current mode: {occupancyMode}. Choose Disabled, Auto, or Vacancy to apply.
              </p>
            ) : null}
            <div className="edit-occupancy-dialog__modes" role="group" aria-label="Occupancy mode">
              {OCCUPANCY_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="edit-occupancy-dialog__mode"
                  data-active={occupancyMode === option.id}
                  onClick={() => {
                    onClearApplyError?.()
                    setOccupancyMode(option.id)
                  }}
                  disabled={!selectedGroup}
                >
                  <span className="edit-occupancy-dialog__mode-label">{option.label}</span>
                  <span className="edit-occupancy-dialog__mode-desc">{option.description}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {applyError ? (
          <p className="area-group-dialog__status area-group-dialog__status--error" role="alert">
            {applyError}
          </p>
        ) : null}

        <div className="floor-dialog__footer">
          <button type="button" className="floor-dialog__cancel" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="floor-dialog__confirm"
            onClick={handleApply}
            disabled={!selectedGroup || isModeLoading || !isOccupancyMode(occupancyMode)}
          >
            Apply
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
