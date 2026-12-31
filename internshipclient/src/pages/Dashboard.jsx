import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Bell, CheckCircle2, FileText, Loader2, LogOut, MessageSquare, Plus, RefreshCw, X } from 'lucide-react';
import { Stripe, Wordmark } from '../components/Chrome';
import { ChartsSkeleton, KpiGrid, KpiGridSkeleton } from '../components/dashboard/Overview';
import {
  FunnelPanel,
  OverTimePanel,
  SourcesPanel,
  StatusBreakdownPanel,
} from '../components/dashboard/Charts';
import { DeadlinesPanel, FollowUpsPanel, NeedsApplyingSoonPanel } from '../components/dashboard/ActionLists';
import ApplicationsPanel from '../components/dashboard/ApplicationsPanel';
import ApplicationFormModal from '../components/dashboard/ApplicationFormModal';
import ApplicationDrawer from '../components/dashboard/ApplicationDrawer';
import ConfirmDialog from '../components/dashboard/ConfirmDialog';
import { api, ApiClientError } from '../lib/api';
import { fetchSession, signOut } from '../lib/auth';
import { clearToken } from '../lib/session';
import { greetingFor, initials, istLongDate } from '../lib/format';

const PAGE_SIZE = 10;
const DEFAULT_FILTERS = { search: '', status: 'all', priority: 'all', source: 'all', sort: 'appliedDate:desc' };
const INITIAL_PAGINATION = { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1, hasNext: false, hasPrev: false };

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function buildSummary(kpis) {
  if (!kpis) return '';
  if (kpis.total === 0 && kpis.toApply === 0) {
    return 'Nothing logged yet. Add a role you found and the dashboard will start working for you.';
  }
  const parts = [];
  if (kpis.total > 0) {
    parts.push(`You’ve logged ${plural(kpis.total, 'application')} — ${kpis.active} still active.`);
  } else {
    parts.push(`You have ${plural(kpis.toApply, 'role')} waiting to be applied to.`);
  }
  const attention = [];
  if (kpis.needsApplyingSoon > 0) {
    attention.push(
      `${kpis.needsApplyingSoon} To Apply ${kpis.needsApplyingSoon === 1 ? 'deadline' : 'deadlines'} due within 7 days or missed`
    );
  }
  if (kpis.followUpsDue > 0) attention.push(`${plural(kpis.followUpsDue, 'follow-up')} due`);
  if (kpis.overdueDeadlines > 0) attention.push(`${plural(kpis.overdueDeadlines, 'deadline')} overdue`);
  if (kpis.upcomingDeadlines > 0) attention.push(`${plural(kpis.upcomingDeadlines, 'deadline')} within 7 days`);
  if (attention.length) parts.push(`Needs attention: ${attention.join(', ')}.`);
  else parts.push('You’re all caught up — nice work.');
  return parts.join(' ');
}

export default function Dashboard() {
  const navigate = useNavigate();

  /* ------------------------------ Session ------------------------------ */
  const [boot, setBoot] = useState('checking'); // checking | ready | error
  const [bootError, setBootError] = useState('');
  const [bootTick, setBootTick] = useState(0);
  const [user, setUser] = useState(null);

  /* -------------------------------- Data ------------------------------- */
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [apps, setApps] = useState([]);
  const [pagination, setPagination] = useState(INITIAL_PAGINATION);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');

  /* ------------------------------ Filters ------------------------------ */
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);

  /* ------------------------------- Modals ------------------------------ */
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [pendingStatusIds, setPendingStatusIds] = useState({});
  const [toasts, setToasts] = useState([]);
  const toastIdRef = useRef(0);
  const [now] = useState(() => new Date());

  /* ----------------------------- Utilities ----------------------------- */
  const bumpRefresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);

  const handleUnauthorized = useCallback(() => {
    clearToken();
    navigate('/login', { replace: true });
  }, [navigate]);

  const pushToast = useCallback((message, tone = 'success') => {
    const id = (toastIdRef.current += 1);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(
      () => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
      },
      tone === 'error' ? 6500 : 4200
    );
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  /* -------------------------------- Auth ------------------------------- */
  useEffect(() => {
    document.title = 'Dashboard — InternTrack';
  }, []);

  useEffect(() => {
    let alive = true;
    setBoot('checking');
    setBootError('');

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
  }, [navigate, bootTick]);

  /* ------------------------------ Analytics ---------------------------- */
  useEffect(() => {
    if (boot !== 'ready') return undefined;
    let alive = true;
    setAnalyticsLoading(true);

    api
      .analytics()
      .then((res) => {
        if (!alive) return;
        setAnalytics(res.analytics);
        setAnalyticsError('');
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof ApiClientError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        setAnalyticsError((err && err.message) || 'Could not load dashboard analytics.');
      })
      .finally(() => {
        if (alive) setAnalyticsLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [boot, refreshTick, handleUnauthorized]);

  /* ----------------------------- Applications -------------------------- */
  useEffect(() => {
    if (boot !== 'ready') return undefined;
    let alive = true;
    setListLoading(true);
    setListError('');

    const [sort, order] = filters.sort.split(':');
    api
      .listApplications({
        page,
        limit: PAGE_SIZE,
        sort,
        order,
        search: filters.search,
        status: filters.status === 'all' ? '' : filters.status,
        priority: filters.priority === 'all' ? '' : filters.priority,
        source: filters.source === 'all' ? '' : filters.source,
      })
      .then((res) => {
        if (!alive) return;
        setApps(res.applications || []);
        setPagination(res.pagination || INITIAL_PAGINATION);
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof ApiClientError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        setListError((err && err.message) || 'Could not load your applications.');
      })
      .finally(() => {
        if (alive) setListLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [
    boot,
    refreshTick,
    page,
    filters.search,
    filters.status,
    filters.priority,
    filters.source,
    filters.sort,
    handleUnauthorized,
  ]);

  /* ----------------------------- Search debounce ----------------------- */
  useEffect(() => {
    const next = searchInput.trim();
    const timer = window.setTimeout(() => {
      setFilters((prev) => (prev.search === next ? prev : { ...prev, search: next }));
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  /* --------------------------- Body scroll lock ------------------------ */
  const overlayOpen = formOpen || Boolean(detailId) || Boolean(deleteTarget);
  useEffect(() => {
    if (!overlayOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [overlayOpen]);

  /* ------------------------------- Handlers ---------------------------- */
  const openCreate = useCallback(() => {
    setEditing(null);
    setFormOpen(true);
  }, []);

  const openEdit = useCallback((app) => {
    if (!app) return;
    setEditing(app);
    setFormOpen(true);
  }, []);

  const closeForm = useCallback(() => {
    setFormOpen(false);
    setEditing(null);
  }, []);

  const openDetail = useCallback((id) => setDetailId(String(id)), []);
  const closeDrawer = useCallback(() => setDetailId(null), []);
  const requestDelete = useCallback((app) => setDeleteTarget(app), []);
  const cancelDelete = useCallback(() => {
    if (!deleting) setDeleteTarget(null);
  }, [deleting]);

  const handleFilterChange = useCallback((key, value) => {
    setFilters((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
    setPage(1);
  }, []);

  const handleSearchInput = useCallback((value) => setSearchInput(value), []);

  const clearSearch = useCallback(() => {
    setSearchInput('');
    setFilters((prev) => (prev.search === '' ? prev : { ...prev, search: '' }));
    setPage(1);
  }, []);

  const clearFilters = useCallback(() => {
    setSearchInput('');
    setFilters({ ...DEFAULT_FILTERS });
    setPage(1);
  }, []);

  const submitApplication = useCallback(
    async (payload) => {
      const editingId = editing ? editing.id : null;
      try {
        const res = editingId
          ? await api.updateApplication(editingId, payload)
          : await api.createApplication(payload);
        const saved = res.application;
        pushToast(editingId ? `${saved.companyName} updated.` : `${saved.companyName} added to your tracker.`);
        setFormOpen(false);
        setEditing(null);
        if (!editingId) setPage(1);
        bumpRefresh();
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) handleUnauthorized();
        throw err;
      }
    },
    [editing, pushToast, bumpRefresh, handleUnauthorized]
  );

  const handleQuickStatus = useCallback(
    async (app, nextStatus) => {
      if (!app || !nextStatus || nextStatus === app.status) return;
      const id = String(app.id);
      setPendingStatusIds((prev) => ({ ...prev, [id]: true }));
      try {
        const res = await api.updateApplication(id, { status: nextStatus });
        pushToast(`${app.companyName} moved to ${res.application.status}.`);
        bumpRefresh();
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        pushToast((err && err.message) || 'Could not update the status. Please try again.', 'error');
      } finally {
        setPendingStatusIds((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    },
    [pushToast, bumpRefresh, handleUnauthorized]
  );

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      await api.deleteApplication(target.id);
      pushToast(`${target.companyName} deleted.`);
      if (detailId && String(detailId) === String(target.id)) setDetailId(null);
      setDeleteTarget(null);
      if (apps.length === 1 && page > 1) setPage(page - 1);
      bumpRefresh();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiClientError && err.status === 404) {
        pushToast(`${target.companyName} was already removed.`);
        if (detailId && String(detailId) === String(target.id)) setDetailId(null);
        setDeleteTarget(null);
        bumpRefresh();
        return;
      }
      pushToast((err && err.message) || 'Could not delete the application. Please try again.', 'error');
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, detailId, apps.length, page, pushToast, bumpRefresh, handleUnauthorized]);

  /* ------------------------------ Derived ------------------------------ */
  const hasActiveFilters = useMemo(
    () =>
      Boolean(filters.search) ||
      filters.status !== 'all' ||
      filters.priority !== 'all' ||
      filters.source !== 'all' ||
      filters.sort !== DEFAULT_FILTERS.sort,
    [filters]
  );

  const sourceOptions = useMemo(() => {
    const list = ((analytics && analytics.sourceBreakdown) || []).map((entry) => entry.source).filter(Boolean);
    if (filters.source !== 'all' && !list.includes(filters.source)) list.push(filters.source);
    return list;
  }, [analytics, filters.source]);

  /* ----------------------------- Boot screens -------------------------- */
  if (boot !== 'ready') {
    return (
      <div className="flex min-h-screen flex-col bg-parchment">
        <Stripe />
        <main className="flex flex-1 items-center justify-center px-6 py-16">
          {boot === 'checking' ? (
            <div className="flex flex-col items-center gap-3 text-mute" role="status">
              <Loader2 size={30} className="animate-spin" aria-hidden="true" />
              <p className="text-sm font-medium">Opening your tracker…</p>
            </div>
          ) : (
            <div className="panel w-full max-w-md animate-pop bg-white p-6 text-center shadow-hard-lg md:p-8">
              <span className="mx-auto grid h-12 w-12 place-items-center border-2 border-ink bg-brick text-white shadow-hard-2">
                <AlertCircle size={24} aria-hidden="true" />
              </span>
              <h1 className="mt-4 font-display text-2xl font-semibold">We couldn’t open your tracker</h1>
              <p className="mt-2 text-sm leading-relaxed text-mute">{bootError || 'Something went wrong.'}</p>
              <div className="mt-6 flex flex-col gap-3">
                <button
                  type="button"
                  onClick={() => setBootTick((tick) => tick + 1)}
                  className="btn btn-dark btn-press w-full py-3.5"
                >
                  <RefreshCw size={16} aria-hidden="true" /> Try again
                </button>
                <button type="button" onClick={signOut} className="btn btn-light btn-press w-full py-3 text-sm">
                  <LogOut size={16} aria-hidden="true" /> Sign out
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    );
  }

  const kpis = analytics ? analytics.kpis : null;
  const displayName = user ? user.fullName || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email : '';
  const userInitials = user ? initials(user.firstName, user.lastName, user.email) : 'U';

  return (
    <div className="min-h-screen bg-parchment text-ink">
      <Stripe />

      {/* ------------------------------ Header ---------------------------- */}
      <header className="sticky top-0 z-30 border-b-2 border-ink bg-parchment/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Wordmark to="/dashboard" />
            <span className="hidden border-2 border-ink bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide lg:inline-block">
              Tracker
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden text-right leading-tight sm:block">
              <div className="max-w-[14rem] truncate text-sm font-semibold">{displayName}</div>
              <div className="max-w-[14rem] truncate text-xs text-mute">{user.email}</div>
            </div>
            <span
              className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-mustard font-display text-sm font-bold shadow-hard-2"
              aria-hidden="true"
            >
              {userInitials}
            </span>
            <Link to="/ask" className="btn btn-light btn-press px-3 py-2 text-xs" title="Ask my applications">
              <MessageSquare size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Ask</span>
              <span className="sr-only sm:hidden">Ask my applications</span>
            </Link>
            <Link to="/resumes" className="btn btn-light btn-press px-3 py-2 text-xs" title="My resumes">
              <FileText size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Resumes</span>
              <span className="sr-only sm:hidden">My resumes</span>
            </Link>
            <Link to="/notifications" className="btn btn-light btn-press px-3 py-2 text-xs" title="Notification settings">
              <Bell size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Notifications</span>
              <span className="sr-only sm:hidden">Notifications</span>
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

      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 md:py-8">
        {/* ----------------------------- Greeting ------------------------- */}
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <p className="eyebrow mb-1.5">{istLongDate(now)} · IST</p>
            <h1 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">
              {greetingFor(now)}, {user.firstName || 'there'}.
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-mute md:text-base">
              {analytics ? buildSummary(kpis) : 'Loading your pipeline summary…'}
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="btn btn-green btn-press shrink-0 px-5 py-3.5 text-sm md:text-base"
          >
            <Plus size={18} aria-hidden="true" /> Log application
          </button>
        </div>

        {/* ------------------------------- KPIs --------------------------- */}
        <section aria-label="Key metrics" className="mt-6">
          {kpis ? (
            <KpiGrid kpis={kpis} />
          ) : analyticsError ? (
            <div
              role="alert"
              className="panel flex flex-col items-start gap-3 bg-white p-5 text-sm shadow-hard-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex items-start gap-2 font-medium text-brick">
                <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                {analyticsError}
              </span>
              <button type="button" onClick={bumpRefresh} className="btn btn-light btn-press shrink-0 px-4 py-2 text-xs">
                <RefreshCw size={14} className={analyticsLoading ? 'animate-spin' : ''} aria-hidden="true" /> Retry analytics
              </button>
            </div>
          ) : (
            <KpiGridSkeleton />
          )}
        </section>

        {/* ----------------------------- Analytics ------------------------ */}
        <section aria-label="Analytics" className="mt-5">
          {analytics ? (
            <>
              {analyticsError ? (
                <div
                  role="alert"
                  className="mb-5 flex flex-col items-start gap-2 border-2 border-brick bg-brick/10 p-3.5 text-xs font-medium text-brick sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="flex items-start gap-2">
                    <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    Couldn’t refresh analytics: {analyticsError} Showing the last loaded numbers.
                  </span>
                  <button
                    type="button"
                    onClick={bumpRefresh}
                    className="btn btn-light btn-press shrink-0 px-3 py-1.5 text-xs"
                  >
                    <RefreshCw size={13} aria-hidden="true" /> Retry
                  </button>
                </div>
              ) : null}

              <div className="grid gap-5 lg:grid-cols-2">
                <StatusBreakdownPanel analytics={analytics} />
                <OverTimePanel analytics={analytics} />
                <FunnelPanel analytics={analytics} />
                <SourcesPanel analytics={analytics} />
              </div>

              <div className="mt-5">
                <NeedsApplyingSoonPanel items={analytics.needsApplyingSoon || []} onOpen={openDetail} />
              </div>

              <div className="mt-5 grid gap-5 lg:grid-cols-2">
                <FollowUpsPanel items={analytics.followUpsDue || []} onOpen={openDetail} />
                <DeadlinesPanel
                  overdue={analytics.overdueDeadlines || []}
                  upcoming={analytics.upcomingDeadlines || []}
                  onOpen={openDetail}
                />
              </div>
            </>
          ) : !analyticsError ? (
            <ChartsSkeleton />
          ) : null}
        </section>

        {/* --------------------------- Applications ----------------------- */}
        <ApplicationsPanel
          apps={apps}
          pagination={pagination}
          listLoading={listLoading}
          listError={listError}
          searchInput={searchInput}
          filters={filters}
          sourceOptions={sourceOptions}
          hasActiveFilters={hasActiveFilters}
          pendingStatusIds={pendingStatusIds}
          onSearchInput={handleSearchInput}
          onFilterChange={handleFilterChange}
          onClearSearch={clearSearch}
          onClearFilters={clearFilters}
          onPageChange={setPage}
          onRefresh={bumpRefresh}
          onRetry={bumpRefresh}
          onAdd={openCreate}
          onView={openDetail}
          onEdit={openEdit}
          onDelete={requestDelete}
          onQuickStatus={handleQuickStatus}
        />
      </main>

      <footer className="mx-auto mt-10 flex max-w-[1400px] flex-col justify-between gap-2 border-t-2 border-ink/10 px-4 pb-8 pt-5 text-xs text-mute sm:flex-row sm:px-6">
        <span>InternTrack · Your applications are visible only to your signed-in account.</span>
        <span>Days elapsed and deadlines are computed in IST on every load. Email alerts are managed under Notifications.</span>
      </footer>

      {/* ------------------------------ Overlays ------------------------- */}
      {formOpen ? (
        <ApplicationFormModal
          open={formOpen}
          mode={editing ? 'edit' : 'create'}
          initial={editing}
          onClose={closeForm}
          onSubmit={submitApplication}
        />
      ) : null}

      {detailId ? (
        <ApplicationDrawer
          applicationId={detailId}
          refreshTick={refreshTick}
          suspended={formOpen || Boolean(deleteTarget)}
          onClose={closeDrawer}
          onEdit={openEdit}
          onDelete={requestDelete}
          onQuickStatus={handleQuickStatus}
          pendingStatusIds={pendingStatusIds}
          onUnauthorized={handleUnauthorized}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this application?"
        message={
          deleteTarget
            ? `“${deleteTarget.companyName} — ${deleteTarget.roleTitle}” and its status timeline will be permanently deleted. This can’t be undone.`
            : ''
        }
        confirmLabel="Delete permanently"
        busy={deleting}
        onCancel={cancelDelete}
        onConfirm={confirmDelete}
      />

      {/* ------------------------------- Toasts -------------------------- */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6"
        aria-live="polite"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`animate-toast pointer-events-auto flex max-w-sm items-start gap-2.5 border-2 border-ink px-4 py-3 text-sm font-medium shadow-hard-sm ${
              toast.tone === 'error' ? 'bg-brick text-white' : 'bg-white text-ink'
            }`}
          >
            {toast.tone === 'error' ? (
              <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-forest" aria-hidden="true" />
            )}
            <span className="leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="ml-1 shrink-0 opacity-70 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
