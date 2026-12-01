import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  CUSTOM_DASHBOARD_UPDATED_EVENT,
  createCustomDashboard,
  deleteCustomWidget,
  fetchCustomDashboards,
  fetchWritableDashboards,
  setCustomWidgetVisibility,
  type CustomDashboard,
  type CustomDashboardType,
  type CustomWidget,
  type WritableDashboardSummary,
} from "../../api/customDashboard"
import { CustomChartBuilder } from "./CustomChartBuilder"
import { CustomDashboardManager } from "./CustomDashboardManager"
import "./customDashboard.css"

interface EditingWidget {
  dashboard: CustomDashboard
  widget: CustomWidget
}

// Hidden for now; set to true to bring back the "Dashboard Manager" and "+ Add Widget" buttons.
const SHOW_DASHBOARD_MANAGER_AND_ADD_WIDGET = false

export function CustomDashboardSettingsSection() {
  const [dashboards, setDashboards] = useState<CustomDashboard[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [isBuilderOpen, setIsBuilderOpen] = useState(false)
  const [isManagerOpen, setIsManagerOpen] = useState(false)
  const [editing, setEditing] = useState<EditingWidget | null>(null)
  const [builderCategory, setBuilderCategory] = useState<CustomDashboardType>("energy")
  const [builderVersion, setBuilderVersion] = useState(0)
  const [widgetToDelete, setWidgetToDelete] = useState<CustomWidget | null>(null)
  const [isDeletingWidget, setIsDeletingWidget] = useState(false)
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<"all" | "energy" | "space">("all")

  // --- "+ Add Widget" target picker state ---
  const [isPickerOpen, setIsPickerOpen] = useState(false)
  const [writableDashboards, setWritableDashboards] = useState<WritableDashboardSummary[]>([])
  const [targetDashboardId, setTargetDashboardId] = useState<string>("")
  const [pickerLoading, setPickerLoading] = useState(false)
  const [pickerError, setPickerError] = useState<string>("")
  // Holds the resolved dashboard id while builder is open from Add Widget flow; null = Build Semantic Chart mode
  const [pendingDashboardId, setPendingDashboardId] = useState<number | null>(null)

  // Create dashboard inline from picker
  const [newDashboardName, setNewDashboardName] = useState("")
  const [newDashboardType, setNewDashboardType] = useState<CustomDashboardType>("energy")
  const [isCreating, setIsCreating] = useState(false)
  const newDashboardInputRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(() => {
    setIsLoading(true)
    setError(null)
    setRefreshVersion((version) => version + 1)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchCustomDashboards().then((rows) => {
      if (!cancelled) setDashboards(rows)
    }).catch((loadError: unknown) => {
      if (!cancelled) {
        setError(loadError instanceof Error ? loadError.message : "Could not load custom charts.")
      }
    }).finally(() => {
      if (!cancelled) setIsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [refreshVersion])

  useEffect(() => {
    window.addEventListener(CUSTOM_DASHBOARD_UPDATED_EVENT, refresh)
    return () => window.removeEventListener(CUSTOM_DASHBOARD_UPDATED_EVENT, refresh)
  }, [refresh])

  async function confirmDeleteWidget() {
    if (!widgetToDelete) return
    setIsDeletingWidget(true)
    setError(null)
    try {
      await deleteCustomWidget(widgetToDelete.id)
      setWidgetToDelete(null)
      refresh()
    } catch (deleteError) {
      setWidgetToDelete(null)
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this chart.")
    } finally {
      setIsDeletingWidget(false)
    }
  }

  function openBuilder(widgetToEdit?: EditingWidget, category?: CustomDashboardType) {
    setEditing(widgetToEdit ?? null)
    setPendingDashboardId(null) // Build Semantic Chart mode — no pinned target
    if (category) {
      setBuilderCategory(category)
    } else if (widgetToEdit) {
      setBuilderCategory(widgetToEdit.dashboard.dashboard_type)
    } else {
      setBuilderCategory(activeCategoryFilter === "space" ? "space" : "energy")
    }
    setBuilderVersion((version) => version + 1)
    setIsBuilderOpen(true)
  }

  // Opens the picker dialog and pre-loads writable dashboards
  async function openTargetPicker() {
    setIsPickerOpen(true)
    setPickerLoading(true)
    setPickerError("")
    setNewDashboardName("")
    try {
      const rows = await fetchWritableDashboards()
      const list = Array.isArray(rows) ? rows : []
      setWritableDashboards(list)
      setTargetDashboardId(list[0] ? String(list[0].id) : "")
    } catch (e) {
      setPickerError(e instanceof Error ? e.message : "Failed to load dashboards.")
    } finally {
      setPickerLoading(false)
    }
  }

  async function handlePickerCreateDashboard() {
    const name = newDashboardName.trim()
    if (!name) {
      newDashboardInputRef.current?.focus()
      return
    }
    setIsCreating(true)
    setPickerError("")
    try {
      const created = await createCustomDashboard({ name, dashboard_type: newDashboardType })
      setWritableDashboards((prev) => [
        ...prev,
        { id: created.id, name: created.name, dashboard_type: created.dashboard_type },
      ])
      setTargetDashboardId(String(created.id))
      setNewDashboardName("")
      refresh()
    } catch (e) {
      setPickerError(e instanceof Error ? e.message : "Could not create dashboard.")
    } finally {
      setIsCreating(false)
    }
  }

  function handlePickerNext() {
    const id = Number(targetDashboardId)
    if (!id) return
    const picked = writableDashboards.find((d) => d.id === id)
    setPendingDashboardId(id)
    setEditing(null)
    setBuilderCategory(picked?.dashboard_type ?? (activeCategoryFilter === "space" ? "space" : "energy"))
    setBuilderVersion((version) => version + 1)
    setIsPickerOpen(false)
    setIsBuilderOpen(true)
  }

  const visibleDashboards = useMemo(
    () => dashboards.filter((dashboard) => dashboard.is_owner || dashboard.share_permission === "edit"),
    [dashboards],
  )

  const energyDashboards = useMemo(
    () => visibleDashboards.filter((dashboard) => dashboard.dashboard_type === "energy"),
    [visibleDashboards],
  )

  const spaceDashboards = useMemo(
    () => visibleDashboards.filter((dashboard) => dashboard.dashboard_type === "space"),
    [visibleDashboards],
  )

  const energyItems = useMemo(
    () =>
      energyDashboards.flatMap((dashboard) =>
        dashboard.widgets.map((widget) => ({ dashboard, widget })),
      ),
    [energyDashboards],
  )

  const spaceItems = useMemo(
    () =>
      spaceDashboards.flatMap((dashboard) =>
        dashboard.widgets.map((widget) => ({ dashboard, widget })),
      ),
    [spaceDashboards],
  )

  function renderWidgetSection(
    title: string,
    category: CustomDashboardType,
    items: Array<{ dashboard: CustomDashboard; widget: CustomWidget }>,
  ) {
    return (
      <div className="custom-dashboard-settings__group" key={category}>
        <div className="custom-dashboard-settings__group-header">
          <div className="custom-dashboard-settings__group-title">
            <h4 className="custom-dashboard-settings__group-heading">{title}</h4>
            <span className="custom-dashboard-settings__group-badge">
              {items.length} {items.length === 1 ? "chart" : "charts"}
            </span>
          </div>
          <button
            type="button"
            className="custom-dashboard-outline custom-dashboard-outline--sm"
            onClick={() => openBuilder(undefined, category)}
            title={`Add a new chart for ${title}`}
          >
            + Add {category === "energy" ? "Energy" : "Space"} Chart
          </button>
        </div>

        {items.length === 0 ? (
          <p className="custom-dashboard-manager__status custom-dashboard-manager__status--empty">
            No custom charts configured for {title}.
          </p>
        ) : (
          <div className="custom-dashboard-settings__widget-list">
            {items.map(({ dashboard, widget }) => (
              <article className="custom-dashboard-manager__item" key={widget.id}>
                <div>
                  <strong>{widget.title}</strong>
                  <small>
                    {dashboard.name} · {widget.visualization} · {dashboard.dashboard_type}
                  </small>
                </div>
                <div className="custom-dashboard-card__actions">
                  <label className="custom-dashboard-visibility">
                    <input
                      type="checkbox"
                      checked={widget.is_enabled}
                      onChange={async (event) => {
                        const checkbox = event.currentTarget
                        const previous = widget.is_enabled
                        checkbox.disabled = true
                        try {
                          await setCustomWidgetVisibility(widget.id, checkbox.checked)
                          refresh()
                        } catch (visibilityError) {
                          checkbox.checked = previous
                          setError(
                            visibilityError instanceof Error
                              ? visibilityError.message
                              : "Could not update chart visibility.",
                          )
                        } finally {
                          checkbox.disabled = false
                        }
                      }}
                    />
                    Show
                  </label>
                  <button type="button" onClick={() => openBuilder({ dashboard, widget })}>
                    Edit
                  </button>
                  <button type="button" onClick={() => setWidgetToDelete(widget)}>
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      {widgetToDelete ? (
        createPortal(
          <div
            className="floor-dialog__backdrop"
            role="presentation"
            onClick={() => {
              if (!isDeletingWidget) setWidgetToDelete(null)
            }}
          >
            <div
              className="floor-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="delete-custom-widget-title"
              aria-describedby="delete-custom-widget-message"
              onClick={(event) => event.stopPropagation()}
            >
              <h2 id="delete-custom-widget-title" className="floor-dialog__title">
                Delete Custom Widget
              </h2>
              <p id="delete-custom-widget-message" className="floor-dialog__message">
                Are you sure you want to delete <strong>{widgetToDelete.title}</strong>? This action cannot be undone.
              </p>
              <div className="floor-dialog__footer">
                <button
                  type="button"
                  className="floor-dialog__cancel"
                  onClick={() => setWidgetToDelete(null)}
                  disabled={isDeletingWidget}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="floor-dialog__confirm"
                  onClick={() => void confirmDeleteWidget()}
                  disabled={isDeletingWidget}
                >
                  {isDeletingWidget ? "Deleting..." : "Delete"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )
      ) : null}

      {/* ── Target Dashboard Picker Dialog (+ Add Widget flow) ── */}
      {isPickerOpen
        ? createPortal(
            <div
              className="floor-dialog__backdrop"
              role="presentation"
              onClick={() => setIsPickerOpen(false)}
            >
              <div
                className="floor-dialog custom-dashboard-picker"
                role="dialog"
                aria-modal="true"
                aria-labelledby="add-widget-picker-title"
                onClick={(e) => e.stopPropagation()}
              >
                <h2 id="add-widget-picker-title" className="floor-dialog__title">
                  Add Widget — Choose Dashboard
                </h2>

                {pickerLoading ? (
                  <p className="custom-dashboard-manager__status">Loading dashboards…</p>
                ) : pickerError ? (
                  <p className="custom-dashboard-error" role="alert">{pickerError}</p>
                ) : writableDashboards.length === 0 ? (
                  <div className="custom-dashboard-picker__empty">
                    <p>No writable dashboards yet.</p>
                    <p>
                      Create one below or open{" "}
                      <button
                        type="button"
                        className="custom-dashboard-picker__link"
                        onClick={() => {
                          setIsPickerOpen(false)
                          setIsManagerOpen(true)
                        }}
                      >
                        Dashboard Manager
                      </button>
                      .
                    </p>
                  </div>
                ) : (
                  <div className="custom-dashboard-picker__select-wrap">
                    <label htmlFor="add-widget-target-select" className="custom-dashboard-picker__label">
                      Target dashboard
                    </label>
                    <select
                      id="add-widget-target-select"
                      className="custom-dashboard-picker__select"
                      value={targetDashboardId}
                      onChange={(e) => setTargetDashboardId(e.target.value)}
                    >
                      {writableDashboards.map((d) => (
                        <option key={d.id} value={String(d.id)}>
                          {d.name} ({d.dashboard_type})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Inline create-dashboard row */}
                <details className="custom-dashboard-picker__create">
                  <summary className="custom-dashboard-picker__create-toggle">
                    + Create a new dashboard
                  </summary>
                  <div className="custom-dashboard-picker__create-body">
                    <input
                      ref={newDashboardInputRef}
                      type="text"
                      className="custom-dashboard-picker__input"
                      placeholder="Dashboard name"
                      value={newDashboardName}
                      onChange={(e) => setNewDashboardName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handlePickerCreateDashboard()
                      }}
                    />
                    <select
                      className="custom-dashboard-picker__select"
                      value={newDashboardType}
                      onChange={(e) => setNewDashboardType(e.target.value as CustomDashboardType)}
                    >
                      <option value="energy">Energy</option>
                      <option value="space">Space</option>
                    </select>
                    <button
                      type="button"
                      className="custom-dashboard-outline custom-dashboard-outline--sm"
                      onClick={() => void handlePickerCreateDashboard()}
                      disabled={isCreating || !newDashboardName.trim()}
                    >
                      {isCreating ? "Creating…" : "Create"}
                    </button>
                  </div>
                </details>

                <div className="floor-dialog__footer">
                  <button
                    type="button"
                    className="floor-dialog__cancel"
                    onClick={() => setIsPickerOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="floor-dialog__confirm"
                    onClick={handlePickerNext}
                    disabled={!targetDashboardId || pickerLoading}
                  >
                    Next →
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {!isManagerOpen ? (
      <section className="custom-dashboard-settings" aria-labelledby="custom-dashboard-settings-title">
        <div className="custom-dashboard-settings__header">
          <div>
            <h3 id="custom-dashboard-settings-title">Custom Energy &amp; Space charts</h3>
            <p>Create data-backed charts for the Energy and Space dashboards. Existing built-in names and visibility settings stay separate.</p>
          </div>
          {!isBuilderOpen ? (
            <div className="custom-dashboard-settings__actions">
              {SHOW_DASHBOARD_MANAGER_AND_ADD_WIDGET ? (
                <button
                  type="button"
                  className="custom-dashboard-outline"
                  data-testid="cg-open-dashboard-manager"
                  onClick={() => setIsManagerOpen(true)}
                >
                  Dashboard Manager
                </button>
              ) : null}
              <button
                type="button"
                className="custom-dashboard-outline custom-dashboard-outline--primary"
                onClick={() => openBuilder(undefined, activeCategoryFilter === "space" ? "space" : "energy")}
              >
                Build Semantic Chart
              </button>
              {SHOW_DASHBOARD_MANAGER_AND_ADD_WIDGET ? (
                <button
                  type="button"
                  className="custom-dashboard-outline"
                  data-testid="cg-add-widget"
                  onClick={() => void openTargetPicker()}
                  title="Add a chart to a specific dashboard"
                >
                  + Add Widget
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {!isBuilderOpen && !isLoading && visibleDashboards.length > 0 ? (
          <div className="custom-dashboard-settings__subnav">
            <div className="custom-dashboard-filter-tabs" role="tablist" aria-label="Filter custom charts by dashboard">
              <button
                type="button"
                role="tab"
                aria-selected={activeCategoryFilter === "all"}
                className={`custom-dashboard-filter-tab${activeCategoryFilter === "all" ? " is-active" : ""}`}
                onClick={() => setActiveCategoryFilter("all")}
              >
                All ({energyItems.length + spaceItems.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeCategoryFilter === "energy"}
                className={`custom-dashboard-filter-tab${activeCategoryFilter === "energy" ? " is-active" : ""}`}
                onClick={() => setActiveCategoryFilter("energy")}
              >
                Energy ({energyItems.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeCategoryFilter === "space"}
                className={`custom-dashboard-filter-tab${activeCategoryFilter === "space" ? " is-active" : ""}`}
                onClick={() => setActiveCategoryFilter("space")}
              >
                Space Utilisation ({spaceItems.length})
              </button>
            </div>
          </div>
        ) : null}

        {isBuilderOpen ? (
          <CustomChartBuilder
            key={builderVersion}
            open
            onClose={() => {
              setIsBuilderOpen(false)
              setPendingDashboardId(null)
            }}
            onSaved={refresh}
            // When coming from "+ Add Widget", pin to the chosen dashboard.
            // When coming from "Build Semantic Chart" or Edit, pendingDashboardId is null
            // so the builder falls back to its own dashboard selection.
            dashboardId={pendingDashboardId ?? editing?.dashboard.id}
            widget={editing?.widget}
            initialCategory={builderCategory}
          />
        ) : error ? <p className="custom-dashboard-error" role="alert">{error}</p> : isLoading ? (
          <p className="custom-dashboard-manager__status">Loading custom charts...</p>
        ) : visibleDashboards.length === 0 ? (
          <p className="custom-dashboard-manager__status">No custom charts yet.</p>
        ) : (
          <div className="custom-dashboard-settings__groups">
            {(activeCategoryFilter === "all" || activeCategoryFilter === "energy") && (
              renderWidgetSection("Energy Dashboard", "energy", energyItems)
            )}
            {(activeCategoryFilter === "all" || activeCategoryFilter === "space") && (
              renderWidgetSection("Space Utilisation Dashboard", "space", spaceItems)
            )}
          </div>
        )}
      </section>
      ) : (
        <section className="custom-dashboard-settings" aria-labelledby="custom-dashboard-manager-section-title">
          <div className="custom-dashboard-settings__header">
            <div>
              <h3 id="custom-dashboard-manager-section-title">Dashboard Manager</h3>
              <p>Manage personal, shared, and reusable dashboards.</p>
            </div>
          </div>
          <CustomDashboardManager
            open
            onClose={() => setIsManagerOpen(false)}
            onChanged={refresh}
          />
        </section>
      )}
    </>
  )
}
