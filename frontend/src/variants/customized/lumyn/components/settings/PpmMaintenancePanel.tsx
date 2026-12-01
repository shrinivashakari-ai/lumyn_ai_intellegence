import { useCallback, useEffect, useState, type FormEvent } from "react"
import {
  cancelPpmSchedule,
  completePpmSchedule,
  createPpmSchedule,
  getPpmEmailDraft,
  getPpmNotificationHistory,
  listPpmSchedules,
  sendPpmEmail,
  setPpmConfirmation,
  updatePpmSchedule,
  type PpmMaintenanceSchedule,
  type PpmScheduleInput,
} from "../../api/maintenancePpm"

const localDate = () => {
  const date = new Date()
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 10)

}

export function PpmMaintenancePanel() {
  const [schedules, setSchedules] = useState<PpmMaintenanceSchedule[]>([])
  const [dateEdits, setDateEdits] = useState<Record<number, string>>({})
  const [history, setHistory] = useState<Awaited<ReturnType<typeof getPpmNotificationHistory>>["deliveries"]>([])
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof getPpmEmailDraft>> | null>(null)
  const [form, setForm] = useState<PpmScheduleInput>({
    site_name: "",
    site_details: "",
    service_provider: "",
    service_provider_contact_name: "",
    service_provider_contact_email: "",
    scheduled_date: localDate(),
    maintenance_type: "Quarterly preventive maintenance",
    site_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    recurrence: "quarterly",
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [scheduleResult, historyResult] = await Promise.all([
        listPpmSchedules(),
        getPpmNotificationHistory(),
      ])
      setSchedules(scheduleResult.schedules)
      setHistory(historyResult.deliveries)
      setError(null)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load maintenance schedules.")
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (operation: () => Promise<unknown>, success: string) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await operation()
      setMessage(success)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Maintenance action failed.")
    } finally {
      setBusy(false)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await run(() => createPpmSchedule(form), "Maintenance schedule created.")
  }

  const changeDate = async (schedule: PpmMaintenanceSchedule) => {
    const scheduledDate = dateEdits[schedule.id]
    if (!scheduledDate || scheduledDate === schedule.scheduled_date) return
    await run(
      () => updatePpmSchedule(schedule.id, { scheduled_date: scheduledDate }),
      `Schedule ${schedule.id} rescheduled.`,
    )
  }

  const openDraft = async (scheduleId: number) => {
    setBusy(true)
    setError(null)
    try {
      setDraft(await getPpmEmailDraft(scheduleId))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to prepare email draft.")
    } finally {
      setBusy(false)
    }
  }

  const confirmEmail = async () => {
    if (!draft) return
    setBusy(true)
    try {
      await sendPpmEmail(draft.schedule_id)
      setDraft(null)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Email delivery is unavailable.")
      setDraft(null)
    } finally {
      setBusy(false)
      await load()
    }
  }

  return (
    <section className="settings-ppm">
      <header className="settings-ppm__header">
        <h2 className="settings-about__title">Quarterly Preventive Maintenance</h2>
        <p className="settings-about__description">
          Reminders are generated each site morning from seven days before the scheduled date.
          Dates and reminder windows use the configured IANA site timezone.
        </p>
      </header>
      {error ? <p className="settings-about__error" role="alert">{error}</p> : null}
      {message ? <p className="settings-floor__status" role="status">{message}</p> : null}
      <form className="settings-ppm__form" onSubmit={(event) => void submit(event)}>
        <label>Site name<input required maxLength={160} value={form.site_name} onChange={(event) => setForm({ ...form, site_name: event.target.value })} /></label>
        <label>Service provider<input required maxLength={160} value={form.service_provider} onChange={(event) => setForm({ ...form, service_provider: event.target.value })} /></label>
        <label>Provider contact name<input maxLength={160} value={form.service_provider_contact_name} onChange={(event) => setForm({ ...form, service_provider_contact_name: event.target.value })} /></label>
        <label>Configured provider contact email<input required type="email" maxLength={254} value={form.service_provider_contact_email} onChange={(event) => setForm({ ...form, service_provider_contact_email: event.target.value })} /></label>
        <label>Scheduled date<input required type="date" value={form.scheduled_date} onChange={(event) => setForm({ ...form, scheduled_date: event.target.value })} /></label>
        <label>Maintenance type<input required maxLength={160} value={form.maintenance_type} onChange={(event) => setForm({ ...form, maintenance_type: event.target.value })} /></label>
        <label>Site timezone<input required maxLength={64} value={form.site_timezone} onChange={(event) => setForm({ ...form, site_timezone: event.target.value })} /></label>
        <label>Recurrence<select value={form.recurrence} onChange={(event) => setForm({ ...form, recurrence: event.target.value as PpmScheduleInput["recurrence"] })}><option value="quarterly">Quarterly</option><option value="once">One-time</option></select></label>
        <label className="settings-ppm__wide">Site details<textarea maxLength={2000} value={form.site_details} onChange={(event) => setForm({ ...form, site_details: event.target.value })} /></label>
        <button type="submit" disabled={busy}>{busy ? "Saving…" : "Create maintenance schedule"}</button>
      </form>

      <div className="settings-ppm__schedule-list">
        <h3>Schedules</h3>
        {schedules.length === 0 ? <p>No maintenance schedules yet.</p> : schedules.map((schedule) => (
          <article className="settings-ppm__schedule" key={schedule.id}>
            <div>
              <strong>{schedule.site_name}</strong>
              <p>{schedule.maintenance_type} · {schedule.service_provider} · {schedule.status}</p>
              <p>Confirmation: {schedule.confirmation_status} · {schedule.recurrence}</p>
            </div>
            {["planned", "overdue"].includes(schedule.status) ? (
              <div className="settings-ppm__actions">
                <label>
                  Reschedule
                  <input
                    type="date"
                    value={dateEdits[schedule.id] ?? schedule.scheduled_date}
                    onChange={(event) => setDateEdits({ ...dateEdits, [schedule.id]: event.target.value })}
                  />
                </label>
                <button type="button" disabled={busy} onClick={() => void changeDate(schedule)}>Save date</button>
                <button type="button" disabled={busy} onClick={() => void run(
                  () => setPpmConfirmation(schedule.id, schedule.confirmation_status !== "confirmed"),
                  "Provider confirmation updated.",
                )}>{schedule.confirmation_status === "confirmed" ? "Clear confirmation" : "Mark confirmed"}</button>
                <button type="button" disabled={busy} onClick={() => void openDraft(schedule.id)}>Review provider email</button>
                <button type="button" disabled={busy} onClick={() => {
                  if (window.confirm(`Cancel the maintenance schedule for ${schedule.site_name}?`)) {
                    void run(() => cancelPpmSchedule(schedule.id), "Schedule cancelled.")
                  }
                }}>Cancel</button>
                <button type="button" disabled={busy} onClick={() => {
                  if (window.confirm(`Mark maintenance for ${schedule.site_name} complete?`)) {
                    void run(() => completePpmSchedule(schedule.id), "Maintenance completion recorded.")
                  }
                }}>Mark complete</button>
              </div>
            ) : null}
          </article>
        ))}
      </div>

      {history.length > 0 ? (
        <div className="settings-ppm__schedule-list">
          <h3>Email delivery history</h3>
          {history.map((item) => (
            <p key={`${item.schedule_id}-${item.attempted_at}`}>
              {item.site_name} · {item.recipient} · {item.status} · Confirmation {item.confirmation_status}
            </p>
          ))}
        </div>
      ) : null}

      {draft ? (
        <div className="alert-popup__backdrop">
          <section className="alert-popup__dialog" role="dialog" aria-modal="true" aria-labelledby="ppm-settings-email-title">
            <h2 id="ppm-settings-email-title">Review provider scheduling email</h2>
            <p><strong>To:</strong> {draft.to}</p>
            <p><strong>Subject:</strong> {draft.subject}</p>
            <pre>{draft.body}</pre>
            <p>Local-only mode blocks outbound delivery. The confirmation attempt will be recorded.</p>
            <div className="alert-popup__actions">
              <button type="button" disabled={busy} onClick={() => void confirmEmail()}>Confirm request</button>
              <button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  )
}
