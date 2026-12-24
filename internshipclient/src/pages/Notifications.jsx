import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  Save,
} from 'lucide-react';
import { Dots, Stripe, Wordmark } from '../components/Chrome';
import { api, ApiClientError } from '../lib/api';
import { fetchSession, signOut } from '../lib/auth';
import { clearToken } from '../lib/session';
import { formatTimestamp } from '../lib/format';

const LOG_LIMIT = 20;

const TOGGLES = [
  {
    key: 'deadlineReminders',
    label: 'Deadline reminders',
    description:
      'For To Apply entries — 7, 3 and 1 days before the deadline, and on the deadline morning (IST). Stops as soon as you move the entry out of To Apply.',
  },
  {
    key: 'missedDeadlineAlerts',
    label: 'Missed deadline alerts',
    description:
      'One email the day after a deadline if the entry is still marked To Apply. No further deadline emails are sent for that deadline.',
  },
  {
    key: 'followUpReminders',
    label: 'Follow-up reminders',
    description:
      'For entries in Applied, Screening or Interview, 10+ days after you applied — at most once every 7 days per entry.',
  },
  {
    key: 'weeklyDigest',
    label: 'Weekly digest',
    description:
      'Every Monday — status counts, deadlines in the next 7 days and follow-ups due. Combined with any other alerts due that day; skipped when you have no entries.',
  },
];

const SEND_HOURS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);

const TIMEZONES = [
  { value: 'Asia/Kolkata', label: 'India Standard Time — Asia/Kolkata' },
  { value: 'Asia/Dubai', label: 'Gulf Standard Time — Asia/Dubai' },
  { value: 'Asia/Singapore', label: 'Singapore — Asia/Singapore' },
  { value: 'Asia/Tokyo', label: 'Japan — Asia/Tokyo' },
  { value: 'Europe/London', label: 'United Kingdom — Europe/London' },
  { value: 'Europe/Berlin', label: 'Central Europe — Europe/Berlin' },
  { value: 'America/New_York', label: 'US Eastern — America/New_York' },
  { value: 'America/Chicago', label: 'US Central — America/Chicago' },
  { value: 'America/Denver', label: 'US Mountain — America/Denver' },
  { value: 'America/Los_Angeles', label: 'US Pacific — America/Los_Angeles' },
  { value: 'Australia/Sydney', label: 'Sydney — Australia/Sydney' },
  { value: 'UTC', label: 'UTC' },
];

const TYPE_LABELS = {
  daily_summary: 'Daily summary',
  deadline_reminder: 'Deadline reminder',
  deadline_missed: 'Deadline missed',
  follow_up: 'Follow-up reminder',
  weekly_digest: 'Weekly digest',
};

const MILESTONE_LABELS = {
  daily: 'combined daily email',
  '7d': '7 days before deadline',
  '3d': '3 days before deadline',
  '1d': '1 day before deadline',
  '0d': 'deadline day',
  missed: 'day after deadline',
  followup: '10+ days since applying',
  digest: 'Monday summary',
};

const LOG_STATUS_STYLES = {
  sent: 'border-forest bg-forest text-white',
  failed: 'border-brick bg-brick text-white',
  sending: 'border-ink bg-mustard text-ink',
};

const LOG_STATUS_LABELS = {
  sent: 'Sent',
  failed: 'Failed',
  sending: 'Sending',
};

function formFromPrefs(prefs) {
  return {
    deadlineReminders: Boolean(prefs.deadlineReminders),
    missedDeadlineAlerts: Boolean(prefs.missedDeadlineAlerts),
    followUpReminders: Boolean(prefs.followUpReminders),
    weeklyDigest: Boolean(prefs.weeklyDigest),
    sendTime: prefs.sendTime || '08:00',
    timezone: prefs.timezone || 'Asia/Kolkata',
  };
}

function FieldError({ id, message }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1 text-xs font-medium text-brick">
      <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export default function Notifications() {
  const navigate = useNavigate();

  /* ------------------------------ Session ------------------------------ */
  const [boot, setBoot] = useState('checking'); // checking | ready
  const [user, setUser] = useState(null);

  /* ---------------------------- Preferences ---------------------------- */
  const [prefs, setPrefs] = useState(null);
  const [form, setForm] = useState(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsError, setPrefsError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [saving, setSaving] = useState(false);

  /* ------------------------------ Alert log ---------------------------- */
  const [log, setLog] = useState([]);
  const [logLoading, setLogLoading] = useState(true);
  const [logError, setLogError] = useState('');

  const handleUnauthorized = useCallback(() => {
    clearToken();
    navigate('/login', { replace: true });
  }, [navigate]);

  /* -------------------------------- Auth ------------------------------- */
  useEffect(() => {
    document.title = 'Notifications — InternTrack';
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const session = await fetchSession();
      if (!alive) return;
      if (!session) {
        navigate('/login', { replace: true });
        return;
      }
      setUser(session);
      setBoot('ready');
    })();
    return () => {
      alive = false;
    };
  }, [navigate]);

  /* ------------------------------- Loaders ----------------------------- */
  const loadPreferences = useCallback(async () => {
    setPrefsLoading(true);
    try {
      const res = await api.getNotificationPreferences();
      const next = res.preferences;
      setPrefs(next);
      setForm(formFromPrefs(next));
      setPrefsError('');
      setFieldErrors({});
      setFormError('');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setPrefsError((err && err.message) || 'Could not load your notification settings.');
    } finally {
      setPrefsLoading(false);
    }
  }, [handleUnauthorized]);

  const loadLog = useCallback(async () => {
    setLogLoading(true);
    try {
      const res = await api.getNotificationLog({ limit: LOG_LIMIT });
      setLog(Array.isArray(res.entries) ? res.entries : []);
      setLogError('');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setLogError((err && err.message) || 'Could not load recent alerts.');
    } finally {
      setLogLoading(false);
    }
  }, [handleUnauthorized]);

  useEffect(() => {
    if (boot !== 'ready') return;
    loadPreferences();
    loadLog();
  }, [boot, loadPreferences, loadLog]);

  /* ------------------------------ Derived ------------------------------ */
  const dirty = useMemo(() => {
    if (!prefs || !form) return false;
    return (
      TOGGLES.some((toggle) => form[toggle.key] !== prefs[toggle.key]) ||
      form.sendTime !== prefs.sendTime ||
      form.timezone !== prefs.timezone
    );
  }, [prefs, form]);

  const hourOptions = useMemo(() => {
    const hours = [...SEND_HOURS];
    if (form && form.sendTime && !hours.includes(form.sendTime)) {
      hours.push(form.sendTime);
      hours.sort();
    }
    return hours;
  }, [form]);

  const timezoneOptions = useMemo(() => {
    const zones = [...TIMEZONES];
    if (form && form.timezone && !zones.some((zone) => zone.value === form.timezone)) {
      zones.unshift({ value: form.timezone, label: form.timezone });
    }
    return zones;
  }, [form]);

  /* ------------------------------ Handlers ----------------------------- */
  const handleToggle = useCallback((key) => {
    setForm((prev) => (prev ? { ...prev, [key]: !prev[key] } : prev));
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
    setFormError('');
    setSaveMessage('');
  }, []);

  const handleFieldChange = useCallback((event) => {
    const { name, value } = event.target;
    setForm((prev) => (prev ? { ...prev, [name]: value } : prev));
    setFieldErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
    setFormError('');
    setSaveMessage('');
  }, []);

  const handleReset = useCallback(() => {
    if (!prefs) return;
    setForm(formFromPrefs(prefs));
    setFieldErrors({});
    setFormError('');
    setSaveMessage('');
  }, [prefs]);

  const handleSave = useCallback(
    async (event) => {
      event.preventDefault();
      if (!form || saving) return;
      setSaving(true);
      setFieldErrors({});
      setFormError('');
      setSaveMessage('');
      try {
        const res = await api.updateNotificationPreferences({
          deadlineReminders: form.deadlineReminders,
          missedDeadlineAlerts: form.missedDeadlineAlerts,
          followUpReminders: form.followUpReminders,
          weeklyDigest: form.weeklyDigest,
          sendTime: form.sendTime,
          timezone: form.timezone,
        });
        const next = res.preferences;
        setPrefs(next);
        setForm(formFromPrefs(next));
        setSaveMessage('Notification settings saved.');
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        if (err instanceof ApiClientError && Array.isArray(err.details)) {
          const mapped = {};
          err.details.forEach((detail) => {
            if (detail && detail.field && !mapped[detail.field]) mapped[detail.field] = detail.message;
          });
          setFieldErrors(mapped);
        }
        setFormError((err && err.message) || 'Could not save your notification settings. Please try again.');
      } finally {
        setSaving(false);
      }
    },
    [form, saving, handleUnauthorized]
  );

  /* ---------------------------- Boot screen ---------------------------- */
  if (boot !== 'ready') {
    return (
      <div className="flex min-h-screen flex-col bg-parchment">
        <Stripe />
        <main className="flex flex-1 items-center justify-center px-6 py-16">
          <div className="flex flex-col items-center gap-3 text-mute" role="status">
            <Loader2 size={30} className="animate-spin" aria-hidden="true" />
            <p className="text-sm font-medium">Opening notification settings…</p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-parchment text-ink">
      <Stripe />

      {/* ------------------------------ Header ---------------------------- */}
      <header className="sticky top-0 z-30 border-b-2 border-ink bg-parchment/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Wordmark to="/dashboard" />
            <span className="hidden border-2 border-ink bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide sm:inline-block">
              Notifications
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/dashboard" className="btn btn-light btn-press px-3 py-2 text-xs" title="Back to dashboard">
              <ArrowLeft size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Dashboard</span>
              <span className="sr-only sm:hidden">Back to dashboard</span>
            </Link>
            <button
              type="button"
              onClick={signOut}
              className="btn btn-light btn-press px-3 py-2 text-xs"
              title="Sign out"
            >
              <LogOut size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
              <span className="sr-only sm:hidden">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 md:py-8">
        <div className="max-w-2xl">
          <p className="eyebrow mb-1.5">Email alerts</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">Notification settings</h1>
          <p className="mt-2 text-sm leading-relaxed text-mute md:text-base">
            Choose which emails InternTrack sends you and when they arrive. Alerts are only ever sent to the email
            address on your account{user && user.email ? (
              <>
                {' '}
                (<strong className="break-all text-ink">{user.email}</strong>)
              </>
            ) : null}
            , and they never change your application data.
          </p>
        </div>

        <div className="mt-6 space-y-6">
          {/* ------------------------- Preferences ------------------------ */}
          <section aria-labelledby="prefs-title" className="border-2 border-ink bg-white shadow-hard-sm">
            <header className="flex items-center justify-between gap-3 border-b-2 border-ink px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-mustard text-ink" aria-hidden="true">
                  <Bell size={18} />
                </span>
                <div>
                  <h2 id="prefs-title" className="font-display text-xl font-semibold leading-tight tracking-tight">
                    Email alerts
                  </h2>
                  <p className="text-xs text-mute">Changes apply to future alerts — emails already sent are never re-sent.</p>
                </div>
              </div>
              <Dots />
            </header>

            {prefsLoading && !prefs ? (
              <div className="space-y-4 px-5 py-5" role="status" aria-label="Loading notification settings">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div key={index} className="flex animate-pulse items-start justify-between gap-4 border-b-2 border-parchment pb-4 last:border-b-0">
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-40 bg-ink/10" />
                      <div className="h-2.5 w-3/4 bg-ink/10" />
                    </div>
                    <div className="h-7 w-12 shrink-0 border-2 border-ink/10 bg-parchment" />
                  </div>
                ))}
              </div>
            ) : prefsError && !form ? (
              <div className="m-4 flex flex-col items-start gap-3 border-2 border-brick bg-brick/10 p-4 text-sm sm:m-5 sm:flex-row sm:items-center sm:justify-between">
                <span role="alert" className="flex items-start gap-2 font-medium text-brick">
                  <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                  {prefsError}
                </span>
                <button type="button" onClick={loadPreferences} className="btn btn-light btn-press shrink-0 px-4 py-2 text-xs">
                  <RefreshCw size={14} aria-hidden="true" /> Try again
                </button>
              </div>
            ) : form ? (
              <form onSubmit={handleSave} noValidate className="px-5 py-5">
                {prefsError ? (
                  <div
                    role="alert"
                    className="mb-4 flex flex-col items-start gap-2 border-2 border-brick bg-brick/10 p-3.5 text-xs font-medium text-brick sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="flex items-start gap-2">
                      <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                      Couldn’t refresh settings: {prefsError}
                    </span>
                    <button type="button" onClick={loadPreferences} className="btn btn-light btn-press shrink-0 px-3 py-1.5 text-xs">
                      <RefreshCw size={13} aria-hidden="true" /> Retry
                    </button>
                  </div>
                ) : null}

                <ul className="border-y-2 border-parchment">
                  {TOGGLES.map((toggle) => {
                    const checked = Boolean(form[toggle.key]);
                    const errorId = `notif-${toggle.key}-error`;
                    return (
                      <li
                        key={toggle.key}
                        className="flex items-start justify-between gap-4 border-b-2 border-parchment py-4 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <div
                            id={`toggle-${toggle.key}-label`}
                            className="font-display text-base font-semibold leading-tight"
                          >
                            {toggle.label}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-mute">{toggle.description}</p>
                          <FieldError id={errorId} message={fieldErrors[toggle.key]} />
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-labelledby={`toggle-${toggle.key}-label`}
                          aria-describedby={fieldErrors[toggle.key] ? errorId : undefined}
                          onClick={() => handleToggle(toggle.key)}
                          disabled={saving}
                          className={`relative inline-flex h-7 w-12 shrink-0 items-center border-2 border-ink transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${
                            checked ? 'bg-forest' : 'bg-parchment'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`inline-block h-5 w-5 border-2 border-ink bg-white shadow-hard-2 transition-transform duration-150 ${
                              checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
                            }`}
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="notif-sendTime" className="label">
                      Send time
                    </label>
                    <select
                      id="notif-sendTime"
                      name="sendTime"
                      value={form.sendTime}
                      onChange={handleFieldChange}
                      disabled={saving}
                      className="field"
                      aria-invalid={fieldErrors.sendTime ? 'true' : 'false'}
                      aria-describedby={fieldErrors.sendTime ? 'notif-sendTime-error' : 'notif-sendTime-hint'}
                    >
                      {hourOptions.map((hour) => (
                        <option key={hour} value={hour}>
                          {hour}
                        </option>
                      ))}
                    </select>
                    <p id="notif-sendTime-hint" className="mt-1.5 text-xs text-mute">
                      Everything due for you that day is combined into one email at the start of this hour in your
                      timezone. Day counts for deadlines always use IST (Asia/Kolkata), so the dashboard and emails
                      agree.
                    </p>
                    <FieldError id="notif-sendTime-error" message={fieldErrors.sendTime} />
                  </div>
                  <div>
                    <label htmlFor="notif-timezone" className="label">
                      Timezone
                    </label>
                    <select
                      id="notif-timezone"
                      name="timezone"
                      value={form.timezone}
                      onChange={handleFieldChange}
                      disabled={saving}
                      className="field"
                      aria-invalid={fieldErrors.timezone ? 'true' : 'false'}
                      aria-describedby={fieldErrors.timezone ? 'notif-timezone-error' : 'notif-timezone-hint'}
                    >
                      {timezoneOptions.map((zone) => (
                        <option key={zone.value} value={zone.value}>
                          {zone.label}
                        </option>
                      ))}
                    </select>
                    <p id="notif-timezone-hint" className="mt-1.5 text-xs text-mute">
                      Decides when your send hour happens and which local Monday your weekly digest is sent on.
                    </p>
                    <FieldError id="notif-timezone-error" message={fieldErrors.timezone} />
                  </div>
                </div>

                {formError ? (
                  <div
                    role="alert"
                    className="mt-5 flex items-start gap-2 border-2 border-brick bg-brick/10 px-3 py-2.5 text-sm font-medium text-brick"
                  >
                    <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{formError}</span>
                  </div>
                ) : null}

                {saveMessage ? (
                  <div
                    role="status"
                    className="mt-5 flex items-start gap-2 border-2 border-forest bg-forest/10 px-3 py-2.5 text-sm font-medium text-forest"
                  >
                    <CheckCircle2 size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{saveMessage}</span>
                  </div>
                ) : null}

                <div className="mt-6 flex flex-col-reverse gap-3 border-t-2 border-ink/15 pt-5 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-mute" aria-live="polite">
                    {dirty ? 'You have unsaved changes.' : 'All changes saved.'}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={!dirty || saving}
                      className="btn btn-light btn-press px-4 py-2.5 text-xs"
                    >
                      Reset
                    </button>
                    <button type="submit" disabled={!dirty || saving} className="btn btn-dark btn-press px-5 py-2.5 text-xs">
                      {saving ? (
                        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Save size={15} aria-hidden="true" />
                      )}
                      {saving ? 'Saving…' : 'Save changes'}
                    </button>
                  </div>
                </div>
              </form>
            ) : null}
          </section>

          {/* -------------------------- Recent alerts --------------------- */}
          <section aria-labelledby="log-title" className="border-2 border-ink bg-white shadow-hard-sm">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-tang text-white" aria-hidden="true">
                  <Clock size={18} />
                </span>
                <div>
                  <h2 id="log-title" className="font-display text-xl font-semibold leading-tight tracking-tight">
                    Recent alerts
                  </h2>
                  <p className="text-xs text-mute">The last {LOG_LIMIT} emails InternTrack tried to send you, newest first.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => loadLog()}
                disabled={logLoading}
                className="btn btn-light btn-press px-3 py-2 text-xs"
                title="Refresh recent alerts"
              >
                <RefreshCw size={14} className={logLoading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
              </button>
            </header>

            {logError ? (
              <div className="m-4 flex flex-col items-start gap-3 border-2 border-brick bg-brick/10 p-4 text-sm sm:m-5 sm:flex-row sm:items-center sm:justify-between">
                <span role="alert" className="flex items-start gap-2 font-medium text-brick">
                  <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                  {logError}
                </span>
                <button type="button" onClick={() => loadLog()} className="btn btn-light btn-press shrink-0 px-4 py-2 text-xs">
                  <RefreshCw size={14} aria-hidden="true" /> Try again
                </button>
              </div>
            ) : logLoading && log.length === 0 ? (
              <div className="space-y-3 px-5 py-5" role="status" aria-label="Loading recent alerts">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={index} className="flex animate-pulse items-start justify-between gap-4 border-b-2 border-parchment pb-3 last:border-b-0">
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-44 bg-ink/10" />
                      <div className="h-2.5 w-56 bg-ink/10" />
                    </div>
                    <div className="h-6 w-16 shrink-0 bg-ink/10" />
                  </div>
                ))}
              </div>
            ) : log.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
                <span className="grid h-11 w-11 place-items-center border-2 border-ink bg-parchment" aria-hidden="true">
                  <Mail size={20} />
                </span>
                <p className="max-w-md text-sm leading-relaxed text-mute">
                  No alerts yet. Once reminder emails are enabled, every attempt — sent or failed — will be listed here.
                </p>
              </div>
            ) : (
              <ul className={logLoading ? 'opacity-60 transition-opacity' : ''}>
                {log.map((entry) => {
                  const statusStyle = LOG_STATUS_STYLES[entry.status] || 'border-ink bg-parchment text-ink';
                  const statusLabel = LOG_STATUS_LABELS[entry.status] || entry.status || 'Unknown';
                  const typeLabel = TYPE_LABELS[entry.type] || entry.type || 'Alert';
                  const milestoneLabel = entry.milestone
                    ? MILESTONE_LABELS[entry.milestone] || entry.milestone
                    : null;
                  const when = entry.sentAt
                    ? `Sent ${formatTimestamp(entry.sentAt)}`
                    : `Attempted ${formatTimestamp(entry.createdAt)}`;
                  return (
                    <li key={entry.id} className="border-b-2 border-parchment last:border-b-0">
                      <div className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="font-display text-sm font-semibold leading-tight">{typeLabel}</span>
                            {milestoneLabel ? <span className="text-[11px] text-mute">· {milestoneLabel}</span> : null}
                          </div>
                          <p className="mt-1 text-xs text-mute">
                            {when}
                            {entry.attemptCount > 1 ? ` · attempt ${entry.attemptCount}` : ''}
                          </p>
                          {entry.status === 'failed' && entry.errorMessage ? (
                            <p className="mt-1.5 break-words border-l-2 border-brick pl-2 text-xs leading-relaxed text-brick">
                              {entry.errorMessage}
                            </p>
                          ) : null}
                        </div>
                        <span className={`chip shrink-0 self-start ${statusStyle}`}>{statusLabel}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <p className="mt-6 max-w-3xl text-xs leading-relaxed text-mute">
          How reminders work: To Apply entries get deadline reminders 7, 3 and 1 days before the deadline and on the
          deadline morning (IST). One “deadline missed” email goes out the day after if the entry is still To Apply.
          Entries you applied to get follow-up reminders from day 10, at most once every 7 days. Everything due on the
          same day — including the Monday digest — is combined into one email. Every email includes a link to this page
          to turn alerts off.
        </p>
      </main>
    </div>
  );
}
