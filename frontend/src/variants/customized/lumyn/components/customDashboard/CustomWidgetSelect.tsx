import { ChevronDown } from "lucide-react"
import { useEffect, useRef, useState } from "react"

export interface CustomWidgetSelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface CustomWidgetSelectProps {
  value: string
  options: CustomWidgetSelectOption[]
  onChange: (value: string) => void
  disabled?: boolean
  ariaLabel?: string
  placeholder?: string
  className?: string
}

export function CustomWidgetSelect({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  placeholder,
  className,
}: CustomWidgetSelectProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [highlightedValue, setHighlightedValue] = useState<string | null>(null)
  const selected = options.find((option) => option.value === value)
  const enabledOptions = options.filter((option) => !option.disabled)

  useEffect(() => {
    if (!open) return undefined

    function handleOutsidePointer(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }

    document.addEventListener("mousedown", handleOutsidePointer)
    return () => document.removeEventListener("mousedown", handleOutsidePointer)
  }, [open])

  function moveHighlight(direction: 1 | -1) {
    const currentIndex = enabledOptions.findIndex((option) => option.value === (highlightedValue ?? value))
    const nextIndex = currentIndex < 0
      ? direction > 0 ? 0 : enabledOptions.length - 1
      : (currentIndex + direction + enabledOptions.length) % enabledOptions.length
    setHighlightedValue(enabledOptions[nextIndex]?.value ?? null)
  }

  function selectOption(nextValue: string) {
    onChange(nextValue)
    setHighlightedValue(nextValue)
    setOpen(false)
  }

  return (
    <div className={`custom-widget-select${className ? ` ${className}` : ""}`} ref={rootRef}>
      <button
        type="button"
        className="custom-widget-select__trigger"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault()
            if (!open) {
              setOpen(true)
              setHighlightedValue(value || enabledOptions[0]?.value || null)
            } else {
              moveHighlight(event.key === "ArrowDown" ? 1 : -1)
            }
          } else if (event.key === "Escape") {
            setOpen(false)
          } else if (event.key === "Enter" && open && highlightedValue) {
            event.preventDefault()
            selectOption(highlightedValue)
          }
        }}
      >
        <span>{selected?.label ?? (value || placeholder || "")}</span>
        <ChevronDown size={15} strokeWidth={2} aria-hidden />
      </button>
      {open ? (
        <div className="custom-widget-select__menu" role="listbox" aria-label={ariaLabel}>
          {options.map((option) => {
            const isSelected = option.value === value
            const isHighlighted = option.value === highlightedValue
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className="custom-widget-select__option"
                data-selected={isSelected}
                data-highlighted={isHighlighted}
                disabled={option.disabled}
                onMouseEnter={() => setHighlightedValue(option.value)}
                onMouseLeave={() => setHighlightedValue(null)}
                onClick={() => selectOption(option.value)}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
