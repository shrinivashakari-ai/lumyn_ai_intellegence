import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import {
  acknowledgeAlert,
  createAlertComplaint,
  escalateAlert,
  fetchAlertComplaint,
  fetchAlertActionCenter,
  fetchAlertTroubleshooting,
  hideAlertPopup,
  resolveAlert,
  type AlertActionCenterItem,
} from "../../../api/alerts"
import { formatAlertReportedTimestamp } from "../../../../../../shared/alerts/alertTimestamp"
import "./alertPopupManager.css"
import { usePermissions } from "../../../contexts/AuthProfileContext"

type Troubleshooting = Awaited<ReturnType<typeof fetchAlertTroubleshooting>>
type ComplaintPriority = "critical" | "high" | "medium" | "low"

const PRIORITIES: ComplaintPriority[] = ["critical", "high", "medium", "low"]
const KNOWN_ALERTS_KEY = "lumyn_known_alert_ids"

function readKnownAlertIds(): Set<string> | null {
  try {
    const raw = sessionStorage.getItem(KNOWN_ALERTS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return null
    return new Set(parsed.filter((id): id is string => typeof id === "string"))
  } catch {
    return null
  }
}

function writeKnownAlertIds(ids: Set<string>) {
  sessionStorage.setItem(KNOWN_ALERTS_KEY, JSON.stringify([...ids].slice(-400)))
}

export function AlertPopupManager() {
  const [alerts, setAlerts] = useState<AlertActionCenterItem[]>([])
  const [popupQueue, setPopupQueue] = useState<string[]>([])
  const primed = useRef(false)
  const hiddenAlertIds = useRef(new Set<string>())
  const [troubleshooting, setTroubleshooting] = useState<Troubleshooting | null>(null)
  const [resolutionConfirmed, setResolutionConfirmed] = useState(false)
  const [complaintOpen, setComplaintOpen] = useState(false)
  const [complaintDescription, setComplaintDescription] = useState("")
  const [complaintPriority, setComplaintPriority] = useState<ComplaintPriority>("medium")
  const [complaintConfirmed, setComplaintConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [complaintStatus, setComplaintStatus] = useState<{
    reference: string
    status: string
    assigned_technician: string | null
  } | null>(null)
  const { role } = usePermissions()

  const refresh = useCallback(async () => {
    try {
      const result = await fetchAlertActionCenter()
      setAlerts(result.alerts)
      setError(null)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load alerts.")
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 30_000)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => setStatus(null), 5000)
    return () => window.clearTimeout(timer)
  }, [status])

  useEffect(() => {
    const active = alerts.filter((item) => !item.hidden_for_current_user && !item.acknowledged)
    const currentlyHidden = new Set(
      alerts.filter((item) => item.hidden_for_current_user).map((item) => item.alert_id),
    )
    const known = readKnownAlertIds()
    if (!primed.current && known === null) {
      writeKnownAlertIds(new Set(active.map((item) => item.alert_id)))
      hiddenAlertIds.current = currentlyHidden
      primed.current = true
      return
    }
    primed.current = true
    const baseline = known ?? new Set<string>()
    const fresh = active.filter(
      (item) =>
        !baseline.has(item.alert_id) || hiddenAlertIds.current.has(item.alert_id),
    )
    hiddenAlertIds.current = currentlyHidden
    if (!fresh.length) return
    fresh.forEach((item) => baseline.add(item.alert_id))
    writeKnownAlertIds(baseline)
    setPopupQueue((previous) => {
      const queued = new Set(previous)
      const additions = fresh
        .map((item) => item.alert_id)
        .filter((id) => !queued.has(id))
      return additions.length ? [...previous, ...additions] : previous
    })
  }, [alerts])

  const alert = alerts.find(
    (item) => item.alert_id === popupQueue[0]
      && !item.hidden_for_current_user
      && !item.acknowledged,
  )

  const runAction = async (action: () => Promise<unknown>, successMessage: string) => {
    if (!alert) return
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      await action()
      setPopupQueue((previous) => previous.slice(1))
      setStatus(successMessage)
      await refresh()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The alert action failed.")
    } finally {
      setBusy(false)
    }
  }

  const showTroubleshooting = async () => {
    if (!alert) return
    setBusy(true)
    setError(null)
    setResolutionConfirmed(false)
    try {
      setTroubleshooting(await fetchAlertTroubleshooting(alert.alert_id))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load diagnostics.")
    } finally {
      setBusy(false)
    }
  }

  const confirmAlertResolved = async () => {
    if (!alert || !resolutionConfirmed) return
    await runAction(
      async () => {
        await resolveAlert(alert.alert_id)
        setTroubleshooting(null)
        setResolutionConfirmed(false)
      },
      "Alert resolved in the source alert lifecycle.",
    )
  }

  const checkAlertResolution = async () => {
    if (!alert) return
    setBusy(true)
    setError(null)
    try {
      const result = await fetchAlertActionCenter()
      const remainsActive = result.alerts.some((item) => item.alert_id === alert.alert_id)
      setAlerts(result.alerts)
      if (remainsActive) {
        setStatus("The alert is still active. If troubleshooting did not resolve it, lodge a complaint.")
      } else {
        setPopupQueue((previous) => previous.filter((id) => id !== alert.alert_id))
        setTroubleshooting(null)
        setStatus("The alert is no longer active in the latest feed. Verify resolution with the site PM.")
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to check alert status.")
    } finally {
      setBusy(false)
    }
  }

  const submitComplaint = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!alert) return
    await runAction(
      async () => {
        const result = await createAlertComplaint(alert.alert_id, {
          description: complaintDescription,
          priority: complaintPriority,
          confirmed: true,
        })
        setComplaintStatus({
          reference: result.reference,
          status: result.status,
          assigned_technician: null,
        })
        setComplaintOpen(false)
        setComplaintDescription("")
        setComplaintConfirmed(false)
        setStatus(`Complaint ${result.reference} emailed to site support.`)
        return result
      },
      "Complaint emailed to site support.",
    )
  }

  const refreshComplaintStatus = async () => {
    if (!complaintStatus) return
    try {
      setComplaintStatus(await fetchAlertComplaint(complaintStatus.reference))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load complaint status.")
    }
  }

  if (!alert && !error && !status) return null

  return (
    <>
      {alert ? (
        <section
          className="alert-popup"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="alert-popup-title"
          aria-describedby="alert-popup-description"
        >
          <div className="alert-popup__header">
            <span className="alert-popup__eyebrow">New active alert</span>
            <span className="alert-popup__severity">
              {alert.severity ? alert.severity.toUpperCase() : "SEVERITY NOT CLASSIFIED"}
            </span>
          </div>
          <h2 id="alert-popup-title">{alert.alert_type}</h2>
          <p className="alert-popup__id">Alert ID: {alert.alert_id}</p>
          <dl className="alert-popup__details">
            <div><dt>Reported at</dt><dd>{formatAlertReportedTimestamp(alert)}</dd></div>
            <div><dt>Floor / area</dt><dd>{alert.location || "Location unavailable"}</dd></div>
            <div><dt>Device</dt><dd>{alert.device_name || alert.serial_no || "Device unavailable"}</dd></div>
            <div><dt>Description</dt><dd id="alert-popup-description">{alert.description || "No description provided."}</dd></div>
          </dl>
          <div className="alert-popup__actions">
            <button type="button" disabled={busy} onClick={() => void runAction(
              () => acknowledgeAlert(alert.alert_id),
              "Alert acknowledged.",
            )}>Acknowledge</button>
            <button type="button" disabled={busy} onClick={() => void runAction(
              () => hideAlertPopup(alert.alert_id),
              "Alert hidden for this user.",
            )}>Hide</button>
            <button type="button" disabled={busy} onClick={() => void showTroubleshooting()}>
              Troubleshoot
            </button>
            <button type="button" disabled={busy} onClick={() => {
              setComplaintConfirmed(false)
              setComplaintOpen(true)
            }}>
              Lodge complaint
            </button>
          </div>
        </section>
      ) : null}
      {complaintStatus ? (
        <div className="alert-popup__notice" role="status">
          Complaint {complaintStatus.reference} · {complaintStatus.status}
          {complaintStatus.assigned_technician
            ? ` · Assigned to ${complaintStatus.assigned_technician}`
            : " · No technician assigned"}
          <button type="button" onClick={() => void refreshComplaintStatus()}>Refresh complaint status</button>
        </div>
      ) : null}
      {troubleshooting && alert ? (
        <div className="alert-popup__backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setTroubleshooting(null)
        }}>
          <section className="alert-popup__dialog" role="dialog" aria-modal="true" aria-labelledby="troubleshooting-title">
            <h2 id="troubleshooting-title">Troubleshooting: {alert.alert_type}</h2>
            <h3>Probable causes</h3>
            <ul>{troubleshooting.probable_causes.map((item) => <li key={item}>{item}</li>)}</ul>
            <p>
              Communication: {troubleshooting.communication.status}
              {troubleshooting.communication.last_updated
                ? ` · Last updated ${displayTimestamp(troubleshooting.communication.last_updated)}`
                : ""}
            </p>
            <h3>Safe diagnostic steps</h3>
            <ol>{troubleshooting.safe_steps.map((item) => <li key={item}>{item}</li>)}</ol>
            <p>{troubleshooting.suggested_action}</p>
            <p className="alert-popup__safety-note">Device control is not available in this diagnostic workflow.</p>
            {role === "Admin" || role === "Superadmin" ? (
              <div>
                <label>
                  <input
                    type="checkbox"
                    checked={resolutionConfirmed}
                    disabled={busy}
                    onChange={(event) => setResolutionConfirmed(event.target.checked)}
                  />
                  I confirm the issue has been resolved.
                </label>
                <button
                  type="button"
                  disabled={busy || !resolutionConfirmed}
                  onClick={() => void confirmAlertResolved()}
                >
                  Confirm resolved and close alert
                </button>
              </div>
            ) : null}
            <button type="button" disabled={busy} onClick={() => void checkAlertResolution()}>
              Check alert status
            </button>
            {alert ? (
              <button type="button" disabled={busy} onClick={() => {
                setTroubleshooting(null)
                setComplaintOpen(true)
              }}>
                Still unresolved — lodge complaint
              </button>
            ) : null}
            {role === "Admin" || role === "Superadmin" ? (
              <button type="button" disabled={busy} onClick={() => void runAction(
                () => escalateAlert(alert.alert_id),
                "Escalation recorded. No external dispatch was performed.",
              )}>Record authorized escalation</button>
            ) : null}
            <button type="button" onClick={() => setTroubleshooting(null)}>Close</button>
          </section>
        </div>
      ) : null}
      {complaintOpen && alert ? (
        <div className="alert-popup__backdrop">
          <form className="alert-popup__dialog" role="dialog" aria-modal="true" aria-labelledby="complaint-title" onSubmit={(event) => void submitComplaint(event)}>
            <h2 id="complaint-title">Lodge complaint</h2>
            <p>Alert ID: {alert.alert_id}</p>
            <p>{alert.location || "Location unavailable"} · {alert.device_name || "Device unavailable"}</p>
            <label>
              Priority
              <select value={complaintPriority} onChange={(event) => setComplaintPriority(event.target.value as ComplaintPriority)}>
                {PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
              </select>
            </label>
            <label>
              Complaint description
              <textarea
                required
                minLength={10}
                maxLength={4000}
                value={complaintDescription}
                onChange={(event) => setComplaintDescription(event.target.value)}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={complaintConfirmed}
                onChange={(event) => setComplaintConfirmed(event.target.checked)}
              />
              I confirm this complaint should be emailed to site support.
            </label>
            <div className="alert-popup__actions">
              <button type="submit" disabled={busy || complaintDescription.trim().length < 10 || !complaintConfirmed}>Submit complaint</button>
              <button type="button" disabled={busy} onClick={() => {
                setComplaintConfirmed(false)
                setComplaintOpen(false)
              }}>Cancel</button>
            </div>
          </form>
        </div>
      ) : null}
      {(error || status) ? (
        <div className={`alert-popup__notice${error ? " alert-popup__notice--error" : ""}`} role={error ? "alert" : "status"}>
          {error || status}
        </div>
      ) : null}
    </>
  )
}
