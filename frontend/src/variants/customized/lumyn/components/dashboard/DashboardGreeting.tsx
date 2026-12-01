import { useEffect, useRef, useState } from "react"
import { SlidersHorizontal } from "lucide-react"
import { getStoredSession } from "../../lib/authSession"
import { normalizeRole } from "../../lib/permissions"
import { useDashboardGreetingStats } from "../../hooks/useDashboardGreetingStats"
import type { DashboardGreetingStats } from "../../api/dashboard"
import { dashboardTokens } from "../../styles/dashboardTokens"

export interface DashboardOverviewCustomizeOption {
  key: string
  label: string
  visible: boolean
}

function getGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

function getFirstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? fullName
}

function getGreetingDisplayName(name: string, role: string | undefined): string {
  if (normalizeRole(role ?? "") === "Superadmin") {
    return "Aivara"
  }
  return getFirstName(name)
}

export function DashboardGreeting({
  stats: externalStats,
  isLoading = false,
  customizeOptions = [],
  onCustomizeOptionToggle,
}: {
  stats?: DashboardGreetingStats | null
  isLoading?: boolean
  customizeOptions?: DashboardOverviewCustomizeOption[]
  onCustomizeOptionToggle?: (key: string, visible: boolean) => void
} = {}) {
  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false)
  const customizeRef = useRef<HTMLDivElement | null>(null)
  const session = getStoredSession()
  const greetingName = getGreetingDisplayName(session?.name ?? "User", session?.role)
  const fetchedStats = useDashboardGreetingStats(externalStats === undefined)
  const stats = externalStats !== undefined ? externalStats : fetchedStats
  const { colors } = dashboardTokens

  const subtitle = isLoading
    ? "— floors · — sqft · — connected load"
    : stats
      ? `${stats.floorCount} floors · ${stats.sqftLabel} sqft · ${stats.connectedLoadLabel} connected load`
      : "— floors · — sqft · — connected load"

  useEffect(() => {
    if (!isCustomizeOpen) return

    function handlePointerDown(event: MouseEvent) {
      if (customizeRef.current && !customizeRef.current.contains(event.target as Node)) {
        setIsCustomizeOpen(false)
      }
    }

    document.addEventListener("mousedown", handlePointerDown)
    return () => document.removeEventListener("mousedown", handlePointerDown)
  }, [isCustomizeOpen])

  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1
          className="text-3xl font-normal sm:text-4xl"
          style={{
            color: colors.heading,
            fontFamily: "Inter, sans-serif",
            letterSpacing: "-0.02em",
          }}
        >
          {getGreeting()},{" "}
          <span style={{ color: colors.headingAccent, fontWeight: 500 }}>{greetingName}</span>
        </h1>
        <p className="mt-2 text-sm" style={{ color: colors.subtitle }}>
          {subtitle}
        </p>
      </div>

      <div className="dashboard-overview-customize" ref={customizeRef}>
        <button
          type="button"
          className="dashboard-card inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium"
          style={{ color: colors.heading }}
          aria-expanded={isCustomizeOpen}
          aria-controls="dashboard-overview-customize-options"
          onClick={() => setIsCustomizeOpen((open) => !open)}
        >
          <SlidersHorizontal size={16} />
          Customise
        </button>
        {isCustomizeOpen ? (
          <div
            id="dashboard-overview-customize-options"
            className="dashboard-overview-customize__panel dashboard-card"
            role="group"
            aria-label="Show or hide overview widgets"
          >
            <h2 className="dashboard-overview-customize__title">Overview widgets</h2>
            {customizeOptions.map((option) => (
              <label key={option.key} className="dashboard-overview-customize__option">
                <input
                  type="checkbox"
                  checked={option.visible}
                  onChange={(event) =>
                    onCustomizeOptionToggle?.(option.key, event.currentTarget.checked)
                  }
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
