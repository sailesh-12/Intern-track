import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Eye,
  Inbox,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  PRIORITIES,
  PRIORITY_META,
  SORT_OPTIONS,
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
} from '../../lib/format';

const DEFAULT_SORT = 'appliedDate:desc';
const DARK_BADGE_STATUSES = ['To Apply', 'Interview', 'Offer', 'Rejected'];

function companyInitial(name) {
  const text = String(name || '').trim();
  return text ? text.charAt(0).toUpperCase() : '?';
}

function statusSelectStyle(status) {
  const stroke = DARK_BADGE_STATUSES.includes(status) ? '%23efeadd' : '%232d3235';
  return {
    backgroundImage: `url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='${stroke}' stroke-width='2'/%3E%3C/svg%3E")`,
  };
}

function StatusSelect({ app, disabled, onChange }) {
  const meta = STATUS_META[app.status] || STATUS_META['To Apply'];
  return (
    <select
      aria-label={`Status for ${app.companyName}`}
      title="Change status"
      value={app.status}
      disabled={disabled}
      onChange={(event) => onChange(app, event.target.value)}
      style={statusSelectStyle(app.status)}
      className={`field field-sm w-[8.75rem] shrink-0 cursor-pointer py-1.5 pl-2.5 pr-8 text-[11px] font-semibold uppercase tracking-wide disabled:cursor-wait ${meta.badge}`}
    >
      {STATUSES.map((status) => (
        <option
          key={status}
          value={status}
          className="bg-white font-mono font-normal normal-case tracking-normal text-ink"
        >
          {status}
        </option>
      ))}
    </select>
  );
}

function FollowUpCell({ app }) {
  if (app.status === 'To Apply') return <span className="text-mute">Not applied yet</span>;
  if (!app.followUpDate) return <span className="text-mute">—</span>;
  const closed = TERMINAL_STATUSES.includes(app.status);
  return (
    <span className="flex flex-col items-start gap-1">
      <span className="whitespace-nowrap font-medium">{formatDate(app.followUpDate)}</span>
      {app.followUpDue ? (
        <span className="chip border-brick bg-brick text-white">{followUpLabel(app)}</span>
      ) : (
        <span className="text-xs text-mute">{closed ? 'No follow-up needed' : 'Scheduled'}</span>
      )}
    </span>
  );
}

function DeadlineCell({ app }) {
  if (!app.deadlineDate) return <span className="text-mute">—</span>;

  // Entries that have not been applied to yet: deadline is an apply-by date.
  if (app.status === 'To Apply') {
    const missed = Boolean(app.deadlineMissed);
    const label = missed ? 'Deadline missed' : daysLeftToApplyLabel(app.daysLeftToApply);
    return (
      <span className="flex flex-col items-start gap-1">
        <span className="whitespace-nowrap font-medium">{formatDate(app.deadlineDate)}</span>
        {missed || app.applyUrgent ? (
          <span className="chip border-brick bg-brick text-white">{label}</span>
        ) : app.applyingSoon ? (
          <span className="chip border-ink bg-mustard text-ink">{label}</span>
        ) : label ? (
          <span className="text-xs text-mute">{label}</span>
        ) : null}
      </span>
    );
  }

  // Applied entries: the deadline date is kept for reference only. Deadline
  // urgency (overdue / due soon) no longer applies once you've applied.
  return <span className="whitespace-nowrap font-medium">{formatDate(app.deadlineDate)}</span>;
}

function FilterChip({ label, onClear }) {
  return (
    <span className="chip border-ink bg-white text-ink">
      {label}
      <button
        type="button"
        onClick={onClear}
        className="ml-0.5 grid h-4 w-4 place-items-center hover:text-brick"
        aria-label={`Remove filter ${label}`}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

function TableSkeleton() {
  return (
    <div className="space-y-3 p-4 sm:p-5" aria-hidden="true">
      {Array.from({ length: 5 }).map((_, index) => (
        <div key={index} className="flex animate-pulse items-center gap-4 border-2 border-ink/10 p-3">
          <div className="h-10 w-10 shrink-0 border-2 border-ink/10 bg-ink/5" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-1/3 bg-ink/10" />
            <div className="h-2.5 w-1/2 bg-ink/10" />
          </div>
          <div className="hidden h-7 w-24 bg-ink/10 sm:block" />
          <div className="hidden h-7 w-20 bg-ink/10 md:block" />
          <div className="hidden h-7 w-20 bg-ink/10 lg:block" />
        </div>
      ))}
    </div>
  );
}

export default function ApplicationsPanel({
  apps,
  pagination,
  listLoading,
  listError,
  searchInput,
  filters,
  sourceOptions,
  hasActiveFilters,
  pendingStatusIds,
  onSearchInput,
  onFilterChange,
  onClearSearch,
  onClearFilters,
  onPageChange,
  onRefresh,
  onRetry,
  onAdd,
  onView,
  onEdit,
  onDelete,
  onQuickStatus,
}) {
  const from = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const to = Math.min(pagination.total, pagination.page * pagination.limit);

  const chips = [];
  if (filters.search) {
    chips.push({ key: 'search', label: `“${filters.search}”`, clear: onClearSearch });
  }
  if (filters.status !== 'all') {
    chips.push({ key: 'status', label: `Status: ${filters.status}`, clear: () => onFilterChange('status', 'all') });
  }
  if (filters.priority !== 'all') {
    chips.push({
      key: 'priority',
      label: `Priority: ${filters.priority}`,
      clear: () => onFilterChange('priority', 'all'),
    });
  }
  if (filters.source !== 'all') {
    chips.push({ key: 'source', label: `Source: ${filters.source}`, clear: () => onFilterChange('source', 'all') });
  }
  if (filters.sort !== DEFAULT_SORT) {
    const sortLabel = (SORT_OPTIONS.find((option) => option.value === filters.sort) || {}).label || filters.sort;
    chips.push({ key: 'sort', label: `Sort: ${sortLabel}`, clear: () => onFilterChange('sort', DEFAULT_SORT) });
  }

  return (
    <section
      id="applications"
      aria-labelledby="apps-title"
      className="mt-6 scroll-mt-24 border-2 border-ink bg-white shadow-hard-sm"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b-2 border-ink p-5 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 id="apps-title" className="font-display text-2xl font-semibold tracking-tight">
            Applications
          </h2>
          <p className="mt-0.5 text-sm text-mute">
            {pagination.total === 1 ? '1 role matches your filters' : `${pagination.total} roles match your filters`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onAdd} className="btn btn-dark btn-press px-4 py-2.5 text-xs">
            <Plus size={15} aria-hidden="true" /> Add application
          </button>
          <button type="button" onClick={onRefresh} className="btn btn-light btn-press px-4 py-2.5 text-xs" title="Refresh data">
            <RefreshCw size={15} className={listLoading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="border-b-2 border-ink bg-parchment/50 p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-12">
          <div className="relative sm:col-span-2 xl:col-span-4">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(event) => onSearchInput(event.target.value)}
              placeholder="Search company, role, contact or notes…"
              className="field pl-9"
              aria-label="Search applications"
            />
          </div>

          <div className="xl:col-span-2">
            <select
              aria-label="Filter by status"
              className="field"
              value={filters.status}
              onChange={(event) => onFilterChange('status', event.target.value)}
            >
              <option value="all">All statuses</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </div>

          <div className="xl:col-span-2">
            <select
              aria-label="Filter by priority"
              className="field"
              value={filters.priority}
              onChange={(event) => onFilterChange('priority', event.target.value)}
            >
              <option value="all">All priorities</option>
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {priority} priority
                </option>
              ))}
            </select>
          </div>

          <div className="xl:col-span-2">
            <select
              aria-label="Filter by source"
              className="field"
              value={filters.source}
              onChange={(event) => onFilterChange('source', event.target.value)}
            >
              <option value="all">All sources</option>
              {sourceOptions.map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2 xl:col-span-2">
            <select
              aria-label="Sort applications"
              className="field"
              value={filters.sort}
              onChange={(event) => onFilterChange('sort', event.target.value)}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {chips.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-mute">Active:</span>
            {chips.map((chip) => (
              <FilterChip key={chip.key} label={chip.label} onClear={chip.clear} />
            ))}
            <button
              type="button"
              onClick={onClearFilters}
              className="font-semibold text-brick underline underline-offset-2 hover:text-ink"
            >
              Clear all
            </button>
          </div>
        ) : null}
      </div>

      {/* Content */}
      {listError ? (
        <div
          role="alert"
          className="m-4 flex flex-col items-start gap-3 border-2 border-brick bg-brick/10 p-4 text-sm sm:m-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="flex items-start gap-2 font-medium text-brick">
            <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            {listError}
          </span>
          <button type="button" onClick={onRetry} className="btn btn-light btn-press shrink-0 px-4 py-2 text-xs">
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        </div>
      ) : listLoading && apps.length === 0 ? (
        <TableSkeleton />
      ) : apps.length === 0 ? (
        hasActiveFilters ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="grid h-14 w-14 place-items-center border-2 border-ink bg-parchment shadow-hard-2">
              <Inbox size={26} aria-hidden="true" />
            </span>
            <h3 className="mt-4 font-display text-xl font-semibold">No applications match these filters</h3>
            <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-mute">
              Try a different search term, or clear the filters to see all of your roles again.
            </p>
            <button type="button" onClick={onClearFilters} className="btn btn-dark btn-press mt-5 px-5 py-2.5 text-xs">
              Clear all filters
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center px-6 py-16 text-center">
            <span className="grid h-16 w-16 place-items-center border-2 border-ink bg-mustard shadow-hard-sm">
              <ClipboardList size={30} aria-hidden="true" />
            </span>
            <h3 className="mt-5 font-display text-2xl font-semibold">Your pipeline starts here</h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-mute">
              Nothing logged yet. Add your first role — company and role are all it takes — and the dashboard will
              start working for you.
            </p>
            <button type="button" onClick={onAdd} className="btn btn-green btn-press mt-6 px-5 py-3">
              <Plus size={17} aria-hidden="true" /> Log your first application
            </button>
          </div>
        )
      ) : (
        <>
          {/* Desktop table */}
          <div className={`hidden lg:block ${listLoading ? 'opacity-60 transition-opacity' : ''}`}>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr>
                    <th scope="col" className="table-th">
                      Company / Role
                    </th>
                    <th scope="col" className="table-th">
                      Status
                    </th>
                    <th scope="col" className="table-th">
                      Priority
                    </th>
                    <th scope="col" className="table-th">
                      Applied
                    </th>
                    <th scope="col" className="table-th">
                      Follow-up
                    </th>
                    <th scope="col" className="table-th">
                      Deadline
                    </th>
                    <th scope="col" className="table-th">
                      Stipend
                    </th>
                    <th scope="col" className="table-th text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {apps.map((app) => {
                    const pending = Boolean(pendingStatusIds[app.id]);
                    const priorityMeta = PRIORITY_META[app.priority] || PRIORITY_META.Medium;
                    return (
                      <tr key={app.id} className="group transition-colors hover:bg-parchment/50">
                        <td className="table-td">
                          <button
                            type="button"
                            onClick={() => onView(app.id)}
                            className="flex items-center gap-3 text-left"
                            title="View details"
                          >
                            <span className="grid h-10 w-10 shrink-0 place-items-center border-2 border-ink bg-parchment font-display text-sm font-bold transition-colors group-hover:bg-mustard">
                              {companyInitial(app.companyName)}
                            </span>
                            <span className="min-w-0">
                              <span className="block max-w-[15rem] truncate font-display text-base font-semibold leading-tight underline-offset-2 group-hover:underline">
                                {app.companyName}
                              </span>
                              <span className="block max-w-[15rem] truncate text-xs text-mute">{app.roleTitle}</span>
                            </span>
                          </button>
                        </td>
                        <td className="table-td">
                          <div className="flex items-center gap-2">
                            <StatusSelect app={app} disabled={pending} onChange={onQuickStatus} />
                            {pending ? (
                              <Loader2 size={15} className="animate-spin text-mute" aria-label="Updating status" />
                            ) : null}
                          </div>
                        </td>
                        <td className="table-td">
                          <span className={`chip ${priorityMeta.badge}`}>{app.priority}</span>
                        </td>
                        <td className="table-td whitespace-nowrap">
                          <span className="block font-medium">
                            {app.appliedDate ? formatDate(app.appliedDate) : <span className="text-mute">—</span>}
                          </span>
                          <span className="mt-1 block text-xs text-mute">
                            {app.daysElapsed !== null
                              ? elapsedLabel(app.daysElapsed)
                              : app.status === 'To Apply'
                                ? 'Not applied yet'
                                : 'No date set'}
                          </span>
                        </td>
                        <td className="table-td">
                          <FollowUpCell app={app} />
                        </td>
                        <td className="table-td">
                          <DeadlineCell app={app} />
                        </td>
                        <td className="table-td whitespace-nowrap">
                          {app.stipend === null || app.stipend === undefined ? (
                            <span className="text-mute">—</span>
                          ) : (
                            <>
                              <span className="block font-medium">{formatStipend(app.stipend)}</span>
                              <span className="mt-1 block text-xs text-mute">per month</span>
                            </>
                          )}
                        </td>
                        <td className="table-td">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onView(app.id)}
                              className="icon-btn"
                              aria-label={`View details for ${app.companyName}`}
                              title="View details"
                            >
                              <Eye size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onEdit(app)}
                              className="icon-btn"
                              aria-label={`Edit ${app.companyName}`}
                              title="Edit application"
                            >
                              <Pencil size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDelete(app)}
                              className="icon-btn hover:border-brick hover:bg-brick hover:text-white"
                              aria-label={`Delete ${app.companyName}`}
                              title="Delete application"
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile / tablet cards */}
          <div
            className={`space-y-3 bg-parchment/30 p-4 sm:p-5 lg:hidden ${
              listLoading ? 'opacity-60 transition-opacity' : ''
            }`}
          >
            {apps.map((app) => {
              const pending = Boolean(pendingStatusIds[app.id]);
              const priorityMeta = PRIORITY_META[app.priority] || PRIORITY_META.Medium;
              return (
                <article key={app.id} className="border-2 border-ink bg-white p-4 shadow-hard-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center border-2 border-ink bg-parchment font-display text-sm font-bold">
                        {companyInitial(app.companyName)}
                      </span>
                      <div className="min-w-0">
                        <h3 className="break-words font-display text-lg font-semibold leading-tight">
                          {app.companyName}
                        </h3>
                        <p className="mt-0.5 break-words text-xs text-mute">{app.roleTitle}</p>
                      </div>
                    </div>
                    <span className={`chip shrink-0 ${priorityMeta.badge}`}>{app.priority}</span>
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <StatusSelect app={app} disabled={pending} onChange={onQuickStatus} />
                    {pending ? (
                      <Loader2 size={15} className="animate-spin text-mute" aria-label="Updating status" />
                    ) : null}
                  </div>

                  <dl className="mt-3.5 grid grid-cols-2 gap-x-3 gap-y-3 border-t-2 border-parchment pt-3">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-mute">Applied</dt>
                      <dd className="mt-0.5 text-sm font-medium">
                        {app.appliedDate ? formatDate(app.appliedDate) : '—'}
                        <span className="block text-xs font-normal text-mute">
                          {app.daysElapsed !== null
                            ? elapsedLabel(app.daysElapsed)
                            : app.status === 'To Apply'
                              ? 'Not applied yet'
                              : 'No date set'}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-mute">Stipend</dt>
                      <dd className="mt-0.5 text-sm font-medium">
                        {app.stipend === null || app.stipend === undefined ? (
                          '—'
                        ) : (
                          <>
                            {formatStipend(app.stipend)}{' '}
                            <span className="text-xs font-normal text-mute">/mo</span>
                          </>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-mute">Follow-up</dt>
                      <dd className="mt-0.5 text-sm">
                        <FollowUpCell app={app} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-mute">Deadline</dt>
                      <dd className="mt-0.5 text-sm">
                        <DeadlineCell app={app} />
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t-2 border-parchment pt-3">
                    <button
                      type="button"
                      onClick={() => onView(app.id)}
                      className="btn btn-light btn-press px-3 py-2 text-xs"
                    >
                      <Eye size={14} aria-hidden="true" /> Details
                    </button>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => onEdit(app)}
                        className="icon-btn h-8 w-8"
                        aria-label={`Edit ${app.companyName}`}
                        title="Edit application"
                      >
                        <Pencil size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(app)}
                        className="icon-btn h-8 w-8 hover:border-brick hover:bg-brick hover:text-white"
                        aria-label={`Delete ${app.companyName}`}
                        title="Delete application"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination */}
          <footer className="flex flex-col items-center justify-between gap-3 border-t-2 border-ink px-4 py-4 sm:flex-row sm:px-5">
            <p className="text-xs text-mute">
              Showing <span className="font-semibold text-ink">{from}–{to}</span> of{' '}
              <span className="font-semibold text-ink">{pagination.total}</span>{' '}
              {pagination.total === 1 ? 'application' : 'applications'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPageChange(pagination.page - 1)}
                disabled={!pagination.hasPrev || listLoading}
                className="btn btn-light btn-press px-3 py-2 text-xs"
              >
                <ChevronLeft size={15} aria-hidden="true" /> Prev
              </button>
              <span className="px-1 text-xs font-semibold">
                Page {pagination.page} of {Math.max(1, pagination.totalPages)}
              </span>
              <button
                type="button"
                onClick={() => onPageChange(pagination.page + 1)}
                disabled={!pagination.hasNext || listLoading}
                className="btn btn-light btn-press px-3 py-2 text-xs"
              >
                Next <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </footer>
        </>
      )}
    </section>
  );
}
