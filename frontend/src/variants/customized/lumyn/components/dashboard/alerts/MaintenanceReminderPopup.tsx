import { useCallback, useEffect, useState } from "react"
import {
  getPpmEmailDraft,
  hidePpmReminder,
  listPpmReminders,
  sendPpmEmail,
  type PpmReminder,
} from "../../../api/maintenancePpm"

export function MaintenanceReminderPopup() {
  const [reminders, setReminders] = useState<PpmReminder[]>([])
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof getPpmEmailDraft>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const result = await listPpmReminders()
      setReminders(result.reminders)
      setError(null)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load PPM reminders.")
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 60_000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const reminder = reminders.find(
    (item) => item.is_today && !item.dismissed_at && ["planned", "overdue"].includes(item.schedule.status),
  )

  const hide = async () => {
    if (!reminder) return
    setBusy(true)
    setError(null)
    try {
      await hidePpmReminder(reminder.id)
      await refresh()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to hide reminder.")
    } finally {
      setBusy(false)
    }
  }

  const openDraft = async () => {
    if (!reminder) return
    setBusy(true)
    setError(null)
    try {
      setDraft(await getPpmEmailDraft(reminder.schedule.id))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to prepare email draft.")
    } finally {
      setBusy(false)
    }
  }

  const confirmEmail = async () => {
    if (!draft) return
    setBusy(true)
    setError(null)
    try {
      await sendPpmEmail(draft.schedule_id)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Email delivery is unavailable.")
    } finally {
      setDraft(null)
      setBusy(false)
    }
  }

  return (
    <>
      {reminder ? (
        <section className="alert-popup" role="region" aria-labelledby="ppm-reminder-title">
          <div className="alert-popup__header">
            <span className="alert-popup__eyebrow">Preventive maintenance reminder</span>
            <span className="alert-popup__severity">
              {reminder.schedule.status === "overdue" ? "OVERDUE" : "UPCOMING"}
            </span>
          </div>
          <h2 id="ppm-reminder-title">{reminder.schedule.site_name}</h2>
          <p>
            {reminder.schedule.maintenance_type} · Scheduled{" "}
            {reminder.schedule.scheduled_date}
          </p>
          <p>
            {reminder.schedule.service_provider} · Reminder date {reminder.reminder_date}
          </p>
          <div className="alert-popup__actions">
            <button type="button" disabled={busy} onClick={() => void hide()}>Hide</button>
            <button type="button" disabled={busy} onClick={() => void openDraft()}>
              Send email to Lutron for scheduling PPM
            </button>
          </div>
        </section>
      ) : null}
      {draft ? (
        <div className="alert-popup__backdrop">
          <section className="alert-popup__dialog" role="dialog" aria-modal="true" aria-labelledby="ppm-email-title">
            <h2 id="ppm-email-title">Review maintenance scheduling email</h2>
            <p><strong>To:</strong> {draft.to}</p>
            <p><strong>Subject:</strong> {draft.subject}</p>
            <pre>{draft.body}</pre>
            <p className="alert-popup__safety-note">
              Outbound email is disabled in this local-only deployment. Confirmation records the
              blocked delivery attempt; no email will be sent.
            </p>
            <div className="alert-popup__actions">
              <button type="button" disabled={busy} onClick={() => void confirmEmail()}>
                Confirm email request
              </button>
              <button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </section>
        </div>
      ) : null}
      {error ? <div className="alert-popup__notice alert-popup__notice--error" role="alert">{error}</div> : null}
    </>
  )
}
