import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { ChevronDown, Filter } from "lucide-react"
import {
  resolveAlertFilterTriggerLabel,
  toggleAlertTypeSelection,
} from "../../../lib/resolveAlertFilterTypes"
import type { AlertTypeOption } from "../../../types/alert"

interface AlertTypeFilterDropdownProps {
  availableTypes: AlertTypeOption[]
  selectedTypes: AlertTypeOption[]
  onChange: (types: AlertTypeOption[]) => void
}

function getMenuPosition(trigger: HTMLButtonElement) {
  const rect = trigger.getBoundingClientRect()
  const gap = 8
  const minWidth = 320
  const viewportPadding = 16
  const panelHeight = 340
  const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPadding
  const spaceAbove = rect.top - gap - viewportPadding
  const openUpward = spaceBelow < panelHeight && spaceAbove > spaceBelow

  return {
    left: rect.left,
    width: Math.max(rect.width, minWidth),
    ...(openUpward
      ? { bottom: window.innerHeight - rect.top + gap }
      : { top: rect.bottom + gap }),
  }
}

export function AlertTypeFilterDropdown({
  availableTypes,
  selectedTypes,
  onChange,
}: AlertTypeFilterDropdownProps) {
  const [open, setOpen] = useState(false)
  const [menuPosition, setMenuPosition] = useState<{
    top?: number
    bottom?: number
    left: number
    width: number
  } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const selectedSet = new Set(selectedTypes)
  const triggerLabel = resolveAlertFilterTriggerLabel(selectedTypes)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return
      }
      setOpen(false)
    }

    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [])

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line 
      setMenuPosition(null)
      return
    }

    const updatePosition = () => {
      const trigger = triggerRef.current
      if (!trigger) return
      setMenuPosition(getMenuPosition(trigger))
    }

    updatePosition()
    window.addEventListener("resize", updatePosition)
    window.addEventListener("scroll", updatePosition, true)

    return () => {
      window.removeEventListener("resize", updatePosition)
      window.removeEventListener("scroll", updatePosition, true)
    }
  }, [open])

  function openMenu() {
    const trigger = triggerRef.current
    if (trigger) {
      setMenuPosition(getMenuPosition(trigger))
    }
    setOpen(true)
  }

  function handleToggle(type: AlertTypeOption, checked: boolean) {
    onChange(toggleAlertTypeSelection(selectedTypes, type, checked))
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            setOpen(false)
            return
          }
          openMenu()
        }}
        className="energy-tab-header__pill energy-tab-header__pill--scope"
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={availableTypes.length === 0}
      >
        <Filter size={15} className="energy-tab-header__pill-icon" />
        <span className="energy-tab-header__pill-text">Alert Type</span>
        <span className="alerts-filter__pill-value">{triggerLabel}</span>
        <ChevronDown
          size={15}
          className="energy-tab-header__pill-chevron"
          style={{
            transform: open ? "rotate(180deg)" : "none",
            transition: "transform 0.15s ease",
          }}
        />
      </button>

      {open && menuPosition
        ? createPortal(
            <div
              ref={menuRef}
              className="energy-scope-dropdown__panel alerts-filter-dropdown__panel"
              role="dialog"
              aria-label="Select alert types"
              style={{
                top: menuPosition.top,
                bottom: menuPosition.bottom,
                left: menuPosition.left,
                width: menuPosition.width,
              }}
            >
              <div className="energy-scope-dropdown__header">
                <p className="energy-scope-dropdown__title">Select alert</p>
                {selectedTypes.length > 0 ? (
                  <div className="energy-scope-dropdown__header-actions">
                    <button
                      type="button"
                      className="alerts-filter-dropdown__action-link"
                      onClick={() => onChange([])}
                    >
                      Clear All
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="energy-scope-dropdown__list alerts-filter-dropdown__list">
                {availableTypes.length === 0 ? (
                  <p className="energy-scope-dropdown__empty">No alert types available</p>
                ) : (
                  availableTypes.map((type) => (
                    <label key={type} className="energy-scope-dropdown__floor-label">
                      <input
                        type="checkbox"
                        className="energy-scope-dropdown__checkbox"
                        checked={selectedSet.has(type)}
                        onChange={(event) => handleToggle(type, event.target.checked)}
                      />
                      <span>{type}</span>
                    </label>
                  ))
                )}
              </div>

              <div className="energy-scope-dropdown__footer">
                <span className="energy-scope-dropdown__footer-count">
                  {selectedTypes.length === 0
                    ? "Showing all loaded alerts"
                    : `${selectedTypes.length} alert type${selectedTypes.length === 1 ? "" : "s"} selected`}
                </span>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}
