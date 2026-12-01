import { useCallback, useEffect, useRef, useState } from 'react';
import { BaseUrl as AdvancedBaseUrl } from '../../variants/advanced/BaseUrl';
import { BaseUrl as BasicBaseUrl } from '../../variants/basic/BaseUrl';
import '../../variants/customized/lumyn/components/dashboard/alerts/alertPopupManager.css';
import { getUiVariant } from '../../utils/uiVariant';
import { formatAlertReportedTimestamp } from './alertTimestamp';

const KNOWN_ALERTS_KEY = 'lumyn_known_alert_ids';

function apiClient() {
  return getUiVariant() === 'advanced' ? AdvancedBaseUrl : BasicBaseUrl;
}

function readKnownAlertIds() {
  try {
    const raw = sessionStorage.getItem(KNOWN_ALERTS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === 'string')) : null;
  } catch {
    return null;
  }
}

function writeKnownAlertIds(ids) {
  sessionStorage.setItem(KNOWN_ALERTS_KEY, JSON.stringify([...ids].slice(-400)));
}

export function VariantOperationalPopups() {
  const [alerts, setAlerts] = useState([]);
  const [popupQueue, setPopupQueue] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [draft, setDraft] = useState(null);
  const [troubleshooting, setTroubleshooting] = useState(null);
  const [complaintOpen, setComplaintOpen] = useState(false);
  const [complaintDescription, setComplaintDescription] = useState('');
  const [complaintConfirmed, setComplaintConfirmed] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const primed = useRef(false);

  const refreshAlerts = useCallback(async () => {
    const result = await apiClient().get('/alert/action-center');
    setAlerts(result.data?.alerts || []);
  }, []);

  const refreshReminders = useCallback(async () => {
    const result = await apiClient().get('/maintenance/reminders');
    setReminders(result.data?.reminders || []);
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        await Promise.all([refreshAlerts(), refreshReminders()]);
        if (active) setError(null);
      } catch (requestError) {
        if (active) setError(requestError?.message || 'Unable to load operational notices.');
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [refreshAlerts, refreshReminders]);

  useEffect(() => {
    const activeAlerts = alerts.filter((item) => !item.hidden_for_current_user && !item.acknowledged);
    const known = readKnownAlertIds();
    if (!primed.current && known === null) {
      writeKnownAlertIds(new Set(activeAlerts.map((item) => item.alert_id)));
      primed.current = true;
      return;
    }
    primed.current = true;
    const baseline = known ?? new Set();
    const fresh = activeAlerts.filter((item) => !baseline.has(item.alert_id));
    if (!fresh.length) return;
    fresh.forEach((item) => baseline.add(item.alert_id));
    writeKnownAlertIds(baseline);
    setPopupQueue((previous) => {
      const queued = new Set(previous);
      const additions = fresh.map((item) => item.alert_id).filter((id) => !queued.has(id));
      return additions.length ? [...previous, ...additions] : previous;
    });
  }, [alerts]);

  const alert = alerts.find((item) => (
    item.alert_id === popupQueue[0]
    && !item.hidden_for_current_user
    && !item.acknowledged
  ));
  const reminder = reminders.find((item) => (
    item.is_today
    && !item.dismissed_at
    && ['planned', 'overdue'].includes(item.schedule?.status)
  ));

  const dismissCurrentAlert = async (path, successMessage) => {
    if (!alert) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient().post(path);
      setPopupQueue((previous) => previous.slice(1));
      setTroubleshooting(null);
      await refreshAlerts();
    } catch (requestError) {
      setError(requestError?.response?.data?.detail || requestError?.message || successMessage);
    } finally {
      setBusy(false);
    }
  };

  const openTroubleshooting = async () => {
    if (!alert) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiClient().get(`/alert/${encodeURIComponent(alert.alert_id)}/troubleshooting`);
      setTroubleshooting(result.data);
    } catch (requestError) {
      setError(requestError?.response?.data?.detail || requestError?.message || 'Unable to load diagnostics.');
    } finally {
      setBusy(false);
    }
  };

  const hideReminder = async () => {
    if (!reminder) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient().post(`/maintenance/reminders/${reminder.id}/hide`);
      await refreshReminders();
    } catch (requestError) {
      setError(requestError?.response?.data?.detail || requestError?.message || 'Unable to hide reminder.');
    } finally {
      setBusy(false);
    }
  };

  const openDraft = async () => {
    if (!reminder) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiClient().get(`/maintenance/schedules/${reminder.schedule.id}/email-draft`);
      setDraft(result.data);
    } catch (requestError) {
      setError(requestError?.response?.data?.detail || requestError?.message || 'Unable to prepare the scheduling email.');
    } finally {
      setBusy(false);
    }
  };

  const confirmEmail = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient().post(`/maintenance/schedules/${draft.schedule_id}/send-email`);
      setDraft(null);
    } catch (requestError) {
      setError(requestError?.response?.data?.detail || requestError?.message || 'Email delivery is unavailable.');
      setDraft(null);
    } finally {
      setBusy(false);
    }
  };

  if (!alert && !reminder && !draft && !error) return null;

  return (
    <>
      {alert ? (
        <section className="alert-popup" role="alertdialog" aria-labelledby="variant-alert-title">
          <div className="alert-popup__header">
            <span className="alert-popup__eyebrow">New active alert</span>
            <span className="alert-popup__severity">
              {alert.severity ? String(alert.severity).toUpperCase() : 'SEVERITY NOT CLASSIFIED'}
            </span>
          </div>
          <h2 id="variant-alert-title">{alert.alert_type}</h2>
          <p className="alert-popup__id">Alert ID: {alert.alert_id}</p>
          <dl className="alert-popup__details">
            <div><dt>Reported at</dt><dd>{formatAlertReportedTimestamp(alert)}</dd></div>
            <div><dt>Floor / area</dt><dd>{alert.location || 'Location unavailable'}</dd></div>
            <div><dt>Device</dt><dd>{alert.device_name || alert.serial_no || 'Device unavailable'}</dd></div>
            <div><dt>Description</dt><dd>{alert.description || 'No description provided.'}</dd></div>
          </dl>
          <div className="alert-popup__actions">
            <button type="button" disabled={busy} onClick={() => void dismissCurrentAlert(`/alert/${encodeURIComponent(alert.alert_id)}/acknowledge`)}>Acknowledge</button>
            <button type="button" disabled={busy} onClick={() => void dismissCurrentAlert(`/alert/${encodeURIComponent(alert.alert_id)}/hide`)}>Hide</button>
            <button type="button" disabled={busy} onClick={() => void openTroubleshooting()}>Troubleshoot</button>
            <button type="button" disabled={busy} onClick={() => {
              setComplaintConfirmed(false);
              setComplaintOpen(true);
            }}>Lodge complaint</button>
          </div>
        </section>
      ) : null}
      {complaintOpen && alert ? (
        <div className="alert-popup__backdrop">
          <form
            className="alert-popup__dialog"
            onSubmit={(event) => {
              event.preventDefault();
              void (async () => {
                setBusy(true);
                setError(null);
                try {
                  await apiClient().post(`/alert/${encodeURIComponent(alert.alert_id)}/complaints`, {
                    description: complaintDescription,
                    priority: 'medium',
                    confirmed: true,
                  });
                  setComplaintOpen(false);
                  setComplaintDescription('');
                  setComplaintConfirmed(false);
                  setPopupQueue((previous) => previous.slice(1));
                } catch (requestError) {
                  setError(requestError?.response?.data?.detail || requestError?.message || 'Unable to lodge complaint.');
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            <h2>Lodge complaint</h2>
            <p>Alert ID: {alert.alert_id}</p>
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
                setComplaintConfirmed(false);
                setComplaintOpen(false);
              }}>Cancel</button>
            </div>
          </form>
        </div>
      ) : null}
      {troubleshooting && alert ? (
        <div className="alert-popup__backdrop" role="presentation">
          <section className="alert-popup__dialog" role="dialog" aria-modal="true">
            <h2>Troubleshooting: {alert.alert_type}</h2>
            <ul>{(troubleshooting.probable_causes || []).map((item) => <li key={item}>{item}</li>)}</ul>
            <ol>{(troubleshooting.safe_steps || []).map((item) => <li key={item}>{item}</li>)}</ol>
            <p>{troubleshooting.suggested_action}</p>
            <button type="button" onClick={() => setTroubleshooting(null)}>Close</button>
          </section>
        </div>
      ) : null}
      {reminder ? (
        <section className="alert-popup" role="region" aria-labelledby="variant-ppm-title" style={alert ? { bottom: 'auto', top: '5.5rem' } : undefined}>
          <div className="alert-popup__header">
            <span className="alert-popup__eyebrow">Preventive maintenance reminder</span>
            <span className="alert-popup__severity">{reminder.schedule.status === 'overdue' ? 'OVERDUE' : 'UPCOMING'}</span>
          </div>
          <h2 id="variant-ppm-title">{reminder.schedule.site_name}</h2>
          <p>{reminder.schedule.maintenance_type} · Scheduled {reminder.schedule.scheduled_date}</p>
          <p>Daily morning reminder for the week before the quarterly visit. Reminder date {reminder.reminder_date}.</p>
          <div className="alert-popup__actions">
            <button type="button" disabled={busy} onClick={() => void hideReminder()}>Hide</button>
            <button type="button" disabled={busy} onClick={() => void openDraft()}>Send email to Lutron for scheduling PPM</button>
          </div>
        </section>
      ) : null}
      {draft ? (
        <div className="alert-popup__backdrop">
          <section className="alert-popup__dialog" role="dialog" aria-modal="true">
            <h2>Send email to Lutron for scheduling PPM</h2>
            <p><strong>To:</strong> {draft.to}</p>
            <p><strong>Subject:</strong> {draft.subject}</p>
            <pre>{draft.body}</pre>
            <div className="alert-popup__actions">
              <button type="button" disabled={busy} onClick={() => void confirmEmail()}>Confirm email request</button>
              <button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </section>
        </div>
      ) : null}
      {error ? <div className="alert-popup__notice alert-popup__notice--error" role="alert">{String(error)}</div> : null}
    </>
  );
}
