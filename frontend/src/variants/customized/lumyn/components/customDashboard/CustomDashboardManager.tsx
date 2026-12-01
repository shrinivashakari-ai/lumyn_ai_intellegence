import { useEffect, useState } from "react"
import {
  cloneCustomDashboardTemplate,
  createCustomDashboard,
  deleteCustomDashboard,
  duplicateCustomDashboard,
  fetchCustomDashboardShares,
  fetchCustomDashboardTemplates,
  fetchCustomDashboards,
  removeCustomDashboardShare,
  saveCustomDashboardAsTemplate,
  shareCustomDashboard,
  type CustomDashboard,
  type CustomDashboardType,
} from "../../api/customDashboard"

type ManagerTab = "mine" | "templates" | "shared"
type DashboardShare = { id: number; user_id: number; email: string; permission: "view" | "edit" }

interface CustomDashboardManagerProps {
  open: boolean
  onClose: () => void
  onChanged: () => void
}

export function CustomDashboardManager({
  open,
  onClose,
  onChanged,
}: CustomDashboardManagerProps) {
  const [tab, setTab] = useState<ManagerTab>("mine")
  const [dashboards, setDashboards] = useState<CustomDashboard[]>([])
  const [templates, setTemplates] = useState<CustomDashboard[]>([])
  const [dashboardName, setDashboardName] = useState("")
  const [dashboardType, setDashboardType] = useState<CustomDashboardType>("energy")
  const [shareTarget, setShareTarget] = useState<CustomDashboard | null>(null)
  const [shareUserId, setShareUserId] = useState("")
  const [sharePermission, setSharePermission] = useState<"view" | "edit">("view")
  const [shares, setShares] = useState<DashboardShare[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoading(true)
    Promise.all([
      fetchCustomDashboards(),
      fetchCustomDashboardTemplates(),
    ]).then(([dashboardRows, templateRows]) => {
      if (cancelled) return
      setError(null)
      setDashboards(dashboardRows)
      setTemplates(templateRows)
    }).catch((loadError: unknown) => {
      if (!cancelled) {
        setError(loadError instanceof Error ? loadError.message : "Could not load dashboards.")
      }
    }).finally(() => {
      if (!cancelled) setIsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [open, refreshVersion])

  if (!open) return null

  const visibleDashboards = tab === "mine"
    ? dashboards.filter((dashboard) => dashboard.is_owner)
    : tab === "shared"
      ? dashboards.filter((dashboard) => dashboard.is_shared)
      : templates

  async function performAction(action: () => Promise<unknown>, message?: string) {
    setIsLoading(true)
    setError(null)
    try {
      await action()
      if (message) setError(message)
      setRefreshVersion((version) => version + 1)
      onChanged()
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "The dashboard action failed.")
    } finally {
      setIsLoading(false)
    }
  }

  async function handleCreateDashboard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dashboardName.trim()) {
      setError("Enter a dashboard name.")
      return
    }
    await performAction(
      () => createCustomDashboard({ name: dashboardName.trim(), dashboard_type: dashboardType }),
    )
    setDashboardName("")
  }

  async function openShares(dashboard: CustomDashboard) {
    setShareTarget(dashboard)
    setShareUserId("")
    setError(null)
    try {
      setShares(await fetchCustomDashboardShares(dashboard.id))
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load sharing settings.")
    }
  }

  async function handleShare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const userId = Number(shareUserId)
    if (!shareTarget || !Number.isInteger(userId) || userId < 1) {
      setError("Enter a valid user ID.")
      return
    }
    await performAction(async () => {
      await shareCustomDashboard(shareTarget.id, userId, sharePermission)
      setShares(await fetchCustomDashboardShares(shareTarget.id))
      setShareUserId("")
    })
  }

  async function handleRemoveShare(shareId: number) {
    if (!shareTarget) return
    await performAction(async () => {
      await removeCustomDashboardShare(shareTarget.id, shareId)
      setShares(await fetchCustomDashboardShares(shareTarget.id))
    })
  }

  function renderDashboardItem(dashboard: CustomDashboard) {
    return (
      <article className="custom-dashboard-manager__item" key={`${dashboard.id}-${tab}`}>
        <div>
          <strong>{dashboard.name}</strong>
          <small>
            {dashboard.dashboard_type} · {dashboard.widgets.length} widgets
            {dashboard.is_owner ? " · owner" : dashboard.share_permission ? ` · ${dashboard.share_permission}` : ""}
          </small>
        </div>
        <div className="custom-dashboard-card__actions">
          {tab === "mine" ? (
            <>
              <button type="button" onClick={() => void performAction(() => duplicateCustomDashboard(dashboard.id))} disabled={isLoading}>Duplicate</button>
              <button type="button" onClick={() => void performAction(() => saveCustomDashboardAsTemplate(dashboard.id))} disabled={isLoading}>Save as template</button>
              <button type="button" onClick={() => void openShares(dashboard)} disabled={isLoading}>Share</button>
              <button type="button" onClick={() => void performAction(() => deleteCustomDashboard(dashboard.id))} disabled={isLoading}>Delete</button>
            </>
          ) : tab === "templates" ? (
            <button type="button" onClick={() => void performAction(() => cloneCustomDashboardTemplate(dashboard.id))} disabled={isLoading}>Clone</button>
          ) : tab === "shared" ? (
            <button type="button" onClick={() => void performAction(() => duplicateCustomDashboard(dashboard.id))} disabled={isLoading}>Duplicate</button>
          ) : null}
        </div>
      </article>
    )
  }

  return (
    <div className="custom-dashboard-manager">
      <div className="custom-dashboard-manager__header">
        <div className="custom-dashboard-manager__tabs" role="tablist" aria-label="Dashboard lists">
          {([
            ["mine", "My Dashboards"],
            ["templates", "Templates"],
            ["shared", "Shared With Me"],
          ] as Array<[ManagerTab, string]>).map(([key, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab === key}
              key={key}
              onClick={() => {
                setTab(key)
                setShareTarget(null)
                setError(null)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="custom-dashboard-manager__close" onClick={onClose}>Close</button>
      </div>

      <div className="custom-dashboard-manager__body">

          {tab === "mine" ? (
            <form className="custom-dashboard-manager__create" onSubmit={(event) => void handleCreateDashboard(event)}>
              <label>
                Dashboard name
                <input value={dashboardName} onChange={(event) => setDashboardName(event.target.value)} maxLength={120} placeholder="My Energy Dashboard" />
              </label>
              <label>
                Category
                <select value={dashboardType} onChange={(event) => setDashboardType(event.target.value as CustomDashboardType)}>
                  <option value="energy">Energy</option>
                  <option value="space">Space</option>
                </select>
              </label>
              <button type="submit" className="custom-dashboard-button" disabled={isLoading}>Create</button>
            </form>
          ) : null}

          {shareTarget ? (
            <div className="custom-dashboard-share">
              <p className="custom-dashboard-manager__status">Sharing: {shareTarget.name}</p>
              <form className="custom-dashboard-share-form" onSubmit={(event) => void handleShare(event)}>
                <label>
                  User ID
                  <input type="number" min="1" step="1" value={shareUserId} onChange={(event) => setShareUserId(event.target.value)} placeholder="User ID" required />
                </label>
                <label>
                  Access
                  <select value={sharePermission} onChange={(event) => setSharePermission(event.target.value as "view" | "edit")}>
                    <option value="view">Can view</option>
                    <option value="edit">Can edit</option>
                  </select>
                </label>
                <button type="submit" className="custom-dashboard-button" disabled={isLoading}>Add access</button>
              </form>
              <div className="custom-dashboard-share-list">
                {shares.map((share) => (
                  <div key={share.id}>
                    <span>{share.email} · {share.permission}</span>
                    <button type="button" className="custom-dashboard-link" onClick={() => void handleRemoveShare(share.id)} disabled={isLoading}>Remove</button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {error ? <p className="custom-dashboard-error" role="alert">{error}</p> : null}
          {isLoading && visibleDashboards.length === 0 ? (
            <p className="custom-dashboard-manager__status">Loading dashboards...</p>
          ) : visibleDashboards.length > 0 ? (
            <div className="custom-dashboard-manager__list">
              {visibleDashboards.map(renderDashboardItem)}
            </div>
          ) : (
            <p className="custom-dashboard-manager__status">
              {tab === "mine" ? "You do not have any dashboards yet." :
                tab === "templates" ? "No templates are available yet." :
                  "No dashboards have been shared with you."}
            </p>
          )}
      </div>
    </div>
  )
}
