import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Clock,
  Contact,
  Download,
  FileText,
  History,
  Hourglass,
  Loader2,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { openResumeDownload } from '../../lib/resumeDownload';
import {
  PRIORITY_META,
  STATUSES,
  STATUS_META,
  TERMINAL_STATUSES,
} from '../../lib/constants';
import {
  daysLeftToApplyLabel,
  elapsedLabel,
  followUpLabel,
  formatDate,
  formatStipend,
  formatTimestamp,
} from '../../lib/format';

function companyInitial(name) {
  const text = String(name || '').trim();
  return text ? text.charAt(0).toUpperCase() : '?';
}

function Fact({ label, value, sub }) {
  return (
    <div className="border-2 border-ink bg-white p-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-mute">{label}</p>
      <div className="mt-1 break-words font-display text-base font-semibold leading-tight">{value}</div>
      {sub ? <div className="mt-1.5 text-xs text-mute">{sub}</div> : null}
    </div>
  );
}

function ContactRow({ icon: Icon, label, children }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon size={16} className="mt-1 shrink-0 text-brick" aria-hidden="true" />
      <span className="w-12 shrink-0 text-[10px] font-semibold uppercase leading-6 tracking-wide text-mute">
        {label}
      </span>
      <span className="min-w-0 flex-1 text-sm leading-6">{children}</span>
    </div>
  );
}

function DrawerSkeleton({ onClose }) {
  return (
    <>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b-2 border-ink bg-white px-5 py-4">
        <div className="h-6 w-40 animate-pulse bg-ink/10" />
        <button type="button" onClick={onClose} className="icon-btn h-8 w-8" aria-label="Close details">
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5" role="status" aria-label="Loading application details">
        <div className="flex animate-pulse items-center gap-3">
          <div className="h-12 w-12 border-2 border-ink/10 bg-ink/5" />
          <div className="flex-1 space-y-2">
            <div className="h-5 w-1/2 bg-ink/10" />
            <div className="h-3 w-2/3 bg-ink/10" />
          </div>
        </div>
        <div className="flex animate-pulse flex-wrap gap-2">
          <div className="h-6 w-20 bg-ink/10" />
          <div className="h-6 w-24 bg-ink/10" />
          <div className="h-6 w-28 bg-ink/10" />
        </div>
        <div className="grid animate-pulse grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-20 border-2 border-ink/10 bg-ink/5" />
          ))}
        </div>
        <div className="h-28 animate-pulse border-2 border-ink/10 bg-ink/5" />
        <div className="h-40 animate-pulse border-2 border-ink/10 bg-ink/5" />
      </div>
    </>
  );
}

function DrawerMessage({ onClose, text, onRetry }) {
  return (
    <>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b-2 border-ink bg-white px-5 py-4">
        <h2 className="font-display text-xl font-semibold">Application details</h2>
        <button type="button" onClick={onClose} className="icon-btn h-8 w-8" aria-label="Close details">
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
        <span className="grid h-14 w-14 place-items-center border-2 border-ink bg-brick text-white shadow-hard-2">
          <AlertCircle size={26} aria-hidden="true" />
        </span>
        <h3 className="font-display text-2xl font-semibold">We couldn’t load this application</h3>
        <p className="max-w-sm text-sm leading-relaxed text-mute">{text}</p>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={onRetry} className="btn btn-dark btn-press px-5 py-2.5 text-sm">
            <RefreshCw size={15} aria-hidden="true" /> Try again
          </button>
          <button type="button" onClick={onClose} className="btn btn-light btn-press px-5 py-2.5 text-sm">
            Close
          </button>
        </div>
      </div>
    </>
  );
}

export default function ApplicationDrawer({
  applicationId,
  refreshTick = 0,
  suspended = false,
  onClose,
  onEdit,
  onDelete,
  onQuickStatus,
  pendingStatusIds = {},
  onUnauthorized,
}) {
  const [status, setStatus] = useState('loading');
  const [app, setApp] = useState(null);
  const [history, setHistory] = useState([]);
  const [resume, setResume] = useState(null);
  const [downloadingResume, setDownloadingResume] = useState(false);
  const [resumeError, setResumeError] = useState('');
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const loadedIdRef = useRef(null);

  const load = useCallback(async () => {
    if (!applicationId) return;
    setError('');
    setResumeError('');
    setStatus(loadedIdRef.current === String(applicationId) ? 'refreshing' : 'loading');
    try {
      const res = await api.getApplication(applicationId);
      loadedIdRef.current = String(applicationId);
      setApp(res.application);
      setHistory(Array.isArray(res.history) ? res.history : []);
      setResume(res.resume || null);
      setStatus('ready');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        onUnauthorized();
        return;
      }
      if (err instanceof ApiClientError && err.status === 404) {
        loadedIdRef.current = null;
        setApp(null);
        setHistory([]);
        setResume(null);
        setError('This application no longer exists.');
        setStatus('missing');
        return;
      }
      setError((err && err.message) || 'Could not load this application.');
      setStatus('error');
    }
  }, [applicationId, onUnauthorized]);

  const handleResumeDownload = async () => {
    if (!resume || downloadingResume) return;
    setDownloadingResume(true);
    setResumeError('');
    try {
      await openResumeDownload(resume.id);
    } catch (err) {
      setResumeError((err && err.message) || 'Could not download the resume. Please try again.');
    } finally {
      setDownloadingResume(false);
    }
  };

  useEffect(() => {
    load();
  }, [load, refreshTick, reloadTick]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !suspended) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, suspended]);

  let body = null;

  if (!app && (status === 'loading' || status === 'refreshing')) {
    body = <DrawerSkeleton onClose={onClose} />;
  } else if (!app) {
    body = (
      <DrawerMessage
        onClose={onClose}
        text={error || 'This application could not be found.'}
        onRetry={() => setReloadTick((tick) => tick + 1)}
      />
    );
  } else {
    const statusMeta = STATUS_META[app.status] || STATUS_META['To Apply'];
    const priorityMeta = PRIORITY_META[app.priority] || PRIORITY_META.Medium;
    const isTerminal = TERMINAL_STATUSES.includes(app.status);
    const isToApply = app.status === 'To Apply';
    const isPending = Boolean(pendingStatusIds[app.id]);
    const hasContact = Boolean(app.contactName || app.contactEmail || app.contactPhone);
    const hasStipend = app.stipend !== null && app.stipend !== undefined;

    let deadlineSub = null;
    if (app.deadlineDate) {
      if (isToApply) {
        const label = app.deadlineMissed ? 'Deadline missed' : daysLeftToApplyLabel(app.daysLeftToApply);
        if (app.deadlineMissed || app.applyUrgent) {
          deadlineSub = <span className="chip border-brick bg-brick text-white">{label}</span>;
        } else if (app.applyingSoon) {
          deadlineSub = <span className="chip border-ink bg-mustard text-ink">{label}</span>;
        } else if (label) {
          deadlineSub = label;
        }
      } else if (isTerminal) {
        deadlineSub = 'Closed';
      }
      // Active submitted entries (Applied/Screening/Interview/Offer) show the
      // deadline date without any overdue / due-soon state.
    }

    body = (
      <>
        <header className="shrink-0 border-b-2 border-ink bg-white px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className="grid h-12 w-12 shrink-0 place-items-center border-2 border-ink bg-mustard font-display text-xl font-bold shadow-hard-2"
                aria-hidden="true"
              >
                {companyInitial(app.companyName)}
              </span>
              <div className="min-w-0">
                <p className="eyebrow">Application details</p>
                <h2 className="truncate font-display text-2xl font-semibold leading-tight tracking-tight">
                  {app.companyName}
                </h2>
                <p className="truncate text-sm text-mute">{app.roleTitle}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {status === 'refreshing' ? (
                <Loader2 size={15} className="animate-spin text-mute" aria-label="Refreshing details" />
              ) : null}
              <button type="button" onClick={onClose} className="icon-btn h-8 w-8" aria-label="Close details">
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={`chip px-2.5 py-1 ${statusMeta.badge}`}>{app.status}</span>
            <span className={`chip px-2.5 py-1 ${priorityMeta.badge}`}>{app.priority} priority</span>
            {isToApply ? (
              app.deadlineDate ? (
                app.deadlineMissed ? (
                  <span className="chip border-brick bg-brick px-2.5 py-1 text-white">
                    <Hourglass size={12} aria-hidden="true" />
                    Deadline missed
                  </span>
                ) : app.daysLeftToApply !== null ? (
                  <span
                    className={`chip px-2.5 py-1 ${
                      app.applyUrgent ? 'border-brick bg-brick text-white' : 'bg-white text-ink'
                    }`}
                  >
                    <Hourglass size={12} aria-hidden="true" />
                    {daysLeftToApplyLabel(app.daysLeftToApply)}
                  </span>
                ) : null
              ) : null
            ) : app.appliedDate ? (
              <span className="chip bg-white px-2.5 py-1 text-ink">
                <Clock size={12} aria-hidden="true" />
                {app.daysElapsed === 0
                  ? 'Applied today'
                  : `Applied ${app.daysElapsed} ${app.daysElapsed === 1 ? 'day' : 'days'} ago`}
              </span>
            ) : (
              <span className="chip bg-white px-2.5 py-1 text-ink">
                <Clock size={12} aria-hidden="true" />
                No application date
              </span>
            )}
          </div>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {status === 'error' && error ? (
            <div
              role="alert"
              className="flex items-start gap-2 border-2 border-brick bg-brick/10 px-3 py-2.5 text-sm font-medium text-brick"
            >
              <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          {/* Move status */}
          <section aria-label="Update status">
            <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">Move status</h3>
            <div className="flex flex-wrap gap-2">
              {STATUSES.map((option) => {
                const active = option === app.status;
                const meta = STATUS_META[option];
                return (
                  <button
                    key={option}
                    type="button"
                    disabled={active || isPending}
                    onClick={() => onQuickStatus(app, option)}
                    aria-pressed={active}
                    className={`chip px-2.5 py-1.5 text-[11px] transition-all ${
                      active
                        ? `${meta.badge} cursor-default`
                        : 'bg-white text-ink hover:-translate-y-0.5 hover:bg-mustard hover:shadow-hard-2 disabled:opacity-60'
                    }`}
                  >
                    {active ? <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" /> : null}
                    {option}
                  </button>
                );
              })}
            </div>
            {isPending ? (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-mute">
                <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Updating status…
              </p>
            ) : null}
          </section>

          {/* Facts */}
          <section aria-label="Application facts">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Fact
                label="Applied on"
                value={app.appliedDate ? formatDate(app.appliedDate) : '—'}
                sub={
                  app.daysElapsed !== null
                    ? elapsedLabel(app.daysElapsed)
                    : isToApply
                      ? 'Not applied yet'
                      : 'No date set'
                }
              />
              <Fact
                label="Priority"
                value={<span className={`chip ${priorityMeta.badge}`}>{app.priority}</span>}
              />
              <Fact
                label="Stipend"
                value={hasStipend ? formatStipend(app.stipend) : '—'}
                sub={hasStipend ? 'per month' : null}
              />
              <Fact label="Source" value={app.source || '—'} />
              <Fact
                label="Follow-up"
                value={app.followUpDate ? formatDate(app.followUpDate) : '—'}
                sub={
                  app.followUpDue ? (
                    <span className="chip border-brick bg-brick text-white">{followUpLabel(app)}</span>
                  ) : app.followUpDate ? (
                    isTerminal ? 'Closed' : 'Scheduled'
                  ) : null
                }
              />
              <Fact
                label="Deadline"
                value={app.deadlineDate ? formatDate(app.deadlineDate) : '—'}
                sub={deadlineSub}
              />
            </div>
          </section>

          {/* Contact */}
          {hasContact ? (
            <section aria-label="Contact">
              <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">Contact</h3>
              <div className="space-y-2 border-2 border-ink bg-white p-4">
                {app.contactName ? (
                  <ContactRow icon={Contact} label="Name">
                    <span className="font-medium">{app.contactName}</span>
                  </ContactRow>
                ) : null}
                {app.contactEmail ? (
                  <ContactRow icon={Mail} label="Email">
                    <a
                      href={`mailto:${app.contactEmail}`}
                      className="break-all font-medium underline decoration-brick underline-offset-2 hover:text-brick"
                    >
                      {app.contactEmail}
                    </a>
                  </ContactRow>
                ) : null}
                {app.contactPhone ? (
                  <ContactRow icon={Phone} label="Phone">
                    <a
                      href={`tel:${app.contactPhone}`}
                      className="font-medium underline decoration-brick underline-offset-2 hover:text-brick"
                    >
                      {app.contactPhone}
                    </a>
                  </ContactRow>
                ) : null}
              </div>
            </section>
          ) : null}

          {/* Notes */}
          <section aria-label="Notes">
            <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">Notes</h3>
            {app.notes ? (
              <p className="whitespace-pre-wrap break-words border-2 border-ink bg-white p-4 text-sm leading-relaxed">
                {app.notes}
              </p>
            ) : (
              <p className="border-2 border-dashed border-ink/20 bg-white/50 p-4 text-sm leading-relaxed text-mute">
                No notes yet. Use Edit to add interview rounds, referral context or next steps.
              </p>
            )}
          </section>

          {/* Job description */}
          <section aria-label="Job description">
            <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">Job description</h3>
            {app.jobDescription ? (
              <p className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-2 border-ink bg-white p-4 text-sm leading-relaxed">
                {app.jobDescription}
              </p>
            ) : (
              <p className="border-2 border-dashed border-ink/20 bg-white/50 p-4 text-sm leading-relaxed text-mute">
                No job description saved. Use Edit to paste the role details you want to keep.
              </p>
            )}
          </section>

          {/* Resume */}
          <section aria-label="Resume">
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">Resume</h3>
              <Link
                to="/resumes"
                className="text-xs font-semibold text-brick underline decoration-brick underline-offset-2 hover:text-ink"
              >
                My resumes
              </Link>
            </div>
            {resume ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-ink bg-white p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center border-2 border-ink bg-mustard text-ink"
                    aria-hidden="true"
                  >
                    <FileText size={18} />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-display text-base font-semibold leading-tight">{resume.label}</p>
                    <p className="mt-0.5 text-xs text-mute">PDF · private to your account</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleResumeDownload}
                  disabled={downloadingResume}
                  className="btn btn-dark btn-press shrink-0 px-4 py-2.5 text-xs"
                >
                  {downloadingResume ? (
                    <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Download size={15} aria-hidden="true" />
                  )}
                  {downloadingResume ? 'Preparing…' : 'Download PDF'}
                </button>
              </div>
            ) : (
              <p className="border-2 border-dashed border-ink/20 bg-white/50 p-4 text-sm leading-relaxed text-mute">
                {app.resumeId
                  ? 'The linked resume is no longer available. Use Edit to attach another resume.'
                  : 'No resume linked. Use Edit to attach one from My resumes or upload a new PDF.'}
              </p>
            )}
            {resumeError ? (
              <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs font-medium text-brick">
                <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{resumeError}</span>
              </p>
            ) : null}
          </section>

          {/* Timeline */}
          <section aria-label="Status history">
            <h3 className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
              <History size={14} aria-hidden="true" /> Status history
              <span className="chip border-ink bg-white px-1.5 py-0 text-[10px] tracking-normal">{history.length}</span>
            </h3>
            {history.length === 0 ? (
              <p className="border-2 border-dashed border-ink/20 bg-white/50 p-4 text-sm leading-relaxed text-mute">
                No status changes recorded yet. Every move you make will be added here.
              </p>
            ) : (
              <ol className="border-2 border-ink bg-white p-4">
                {history.map((entry, index) => {
                  const color = (STATUS_META[entry.newStatus] || {}).chart || '#2d3235';
                  const last = index === history.length - 1;
                  return (
                    <li key={entry.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <span
                          className="mt-1 h-3.5 w-3.5 shrink-0 border-2 border-ink"
                          style={{ backgroundColor: color }}
                          aria-hidden="true"
                        />
                        {!last ? <span className="my-1 w-0.5 flex-1 bg-ink/20" aria-hidden="true" /> : null}
                      </div>
                      <div className={`min-w-0 flex-1 ${last ? '' : 'pb-5'}`}>
                        <p className="text-sm font-medium leading-snug">
                          {entry.previousStatus ? (
                            <>
                              Moved from <span className="font-semibold">{entry.previousStatus}</span> to{' '}
                              <span className="font-semibold">{entry.newStatus}</span>
                            </>
                          ) : (
                            <>
                              Logged with status <span className="font-semibold">{entry.newStatus}</span>
                            </>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-mute">{formatTimestamp(entry.createdAt)}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>

        <footer className="flex shrink-0 flex-col-reverse gap-2 border-t-2 border-ink bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => onDelete(app)}
            className="btn btn-light btn-press px-4 py-2.5 text-xs text-brick hover:border-brick hover:bg-brick hover:text-white"
          >
            <Trash2 size={15} aria-hidden="true" /> Delete
          </button>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <button type="button" onClick={onClose} className="btn btn-light btn-press px-4 py-2.5 text-xs">
              Close
            </button>
            <button type="button" onClick={() => onEdit(app)} className="btn btn-dark btn-press px-4 py-2.5 text-xs">
              <Pencil size={15} aria-hidden="true" /> Edit application
            </button>
          </div>
        </footer>
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Application details"
    >
      <div className="animate-fade absolute inset-0 bg-ink/55" onClick={onClose} aria-hidden="true" />
      <aside className="animate-drawer relative flex h-full w-full max-w-xl flex-col border-l-2 border-ink bg-parchment shadow-[-8px_0px_0px_0px_rgba(45,50,53,0.25)]">
        {body}
      </aside>
    </div>
  );
}
