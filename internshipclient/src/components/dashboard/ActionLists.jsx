import { AlarmClock, BellRing, CheckCircle2, ClipboardList, Inbox } from 'lucide-react';
import { daysLeftToApplyLabel, deadlineLabel, elapsedLabel, formatDate } from '../../lib/format';

function companyInitial(name) {
  const text = String(name || '').trim();
  return text ? text.charAt(0).toUpperCase() : '?';
}

function ListEmpty({ icon: Icon, children }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 py-10 text-center">
      <span className="grid h-11 w-11 place-items-center border-2 border-ink bg-parchment">
        <Icon size={20} aria-hidden="true" />
      </span>
      <p className="max-w-xs text-sm leading-relaxed text-mute">{children}</p>
    </div>
  );
}

function ListShell({ title, hint, count, tone, icon: Icon, children }) {
  return (
    <section className="flex flex-col border-2 border-ink bg-white shadow-soft">
      <header className="flex items-center justify-between gap-3 border-b-2 border-ink px-5 py-4">
        <div className="flex items-center gap-3">
          <span className={`grid h-9 w-9 shrink-0 place-items-center border-2 border-ink ${tone}`} aria-hidden="true">
            <Icon size={18} />
          </span>
          <div>
            <h3 className="font-display text-xl font-semibold leading-tight tracking-tight">{title}</h3>
            <p className="text-xs text-mute">{hint}</p>
          </div>
        </div>
        <span className="grid h-8 min-w-8 place-items-center border-2 border-ink bg-parchment px-2 font-display text-base font-bold">
          {count}
        </span>
      </header>
      {children}
    </section>
  );
}

export function FollowUpsPanel({ items, onOpen }) {
  return (
    <ListShell
      title="Follow-ups due"
      hint="Check-ins that are today or overdue, longest waiting first"
      count={items.length}
      tone="bg-brick text-white"
      icon={BellRing}
    >
      {items.length === 0 ? (
        <ListEmpty icon={CheckCircle2}>
          Nothing overdue. When a follow-up date you set arrives, the role will be listed here so you can nudge it.
        </ListEmpty>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id} className="border-b-2 border-parchment last:border-b-0">
              <button
                type="button"
                onClick={() => onOpen(item.id)}
                className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-parchment/60"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-parchment font-display text-sm font-bold">
                  {companyInitial(item.companyName)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-display text-sm font-semibold leading-tight">
                    {item.companyName}
                  </span>
                  <span className="block truncate text-xs text-mute">{item.roleTitle}</span>
                  <span className="mt-0.5 block text-[11px] text-mute">
                    Follow-up {formatDate(item.followUpDate, { year: false })} · applied {elapsedLabel(item.daysElapsed)}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span
                    className={`chip ${
                      item.daysOverdue > 0 ? 'border-brick bg-brick text-white' : 'border-ink bg-mustard text-ink'
                    }`}
                  >
                    {item.daysOverdue > 0 ? `${item.daysOverdue}d overdue` : 'Due today'}
                  </span>
                  <span className="text-[10px] uppercase tracking-wide text-mute">{item.status}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </ListShell>
  );
}

/**
 * "To Apply" entries sorted by deadline (soonest first, missed deadlines at the
 * top). Red chips mark deadlines within 3 days or already missed.
 */
export function NeedsApplyingSoonPanel({ items, onOpen }) {
  return (
    <ListShell
      title="Needs applying soon"
      hint="Roles marked To Apply, sorted by deadline — missed and urgent ones first"
      count={items.length}
      tone="bg-mustard text-ink"
      icon={ClipboardList}
    >
      {items.length === 0 ? (
        <ListEmpty icon={Inbox}>
          Nothing waiting to be applied to. Log a role with status To Apply and a deadline and it will show up here,
          soonest deadline first.
        </ListEmpty>
      ) : (
        <ul>
          {items.map((item) => {
            const missed = Boolean(item.deadlineMissed);
            const label = missed ? 'Deadline missed' : daysLeftToApplyLabel(item.daysLeft);
            const chipClass =
              missed || item.applyUrgent
                ? 'border-brick bg-brick text-white'
                : item.applyingSoon
                  ? 'border-ink bg-mustard text-ink'
                  : 'border-ink bg-white text-ink';
            return (
              <li key={item.id} className="border-b-2 border-parchment last:border-b-0">
                <button
                  type="button"
                  onClick={() => onOpen(item.id)}
                  className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-parchment/60"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-parchment font-display text-sm font-bold">
                    {companyInitial(item.companyName)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display text-sm font-semibold leading-tight">
                      {item.companyName}
                    </span>
                    <span className="block truncate text-xs text-mute">{item.roleTitle}</span>
                    <span className="mt-0.5 block text-[11px] text-mute">
                      Deadline {formatDate(item.deadlineDate)} · {item.priority} priority
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    {label ? <span className={`chip ${chipClass}`}>{label}</span> : null}
                    <span className="text-[10px] uppercase tracking-wide text-mute">To Apply</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </ListShell>
  );
}

export function DeadlinesPanel({ overdue, upcoming, onOpen }) {
  const rows = [
    ...overdue.map((item) => ({ ...item, overdue: true })),
    ...upcoming.map((item) => ({ ...item, overdue: false })),
  ].slice(0, 8);

  return (
    <ListShell
      title="Deadline watch"
      hint="Overdue and due-in-7-days deadlines on roles still marked To Apply"
      count={overdue.length + upcoming.length}
      tone="bg-tang text-white"
      icon={AlarmClock}
    >
      {rows.length === 0 ? (
        <ListEmpty icon={Inbox}>
          No To Apply deadlines are overdue or due within 7 days. Applied roles no longer show a deadline status.
        </ListEmpty>
      ) : (
        <ul>
          {rows.map((item) => {
            const chipClass = item.overdue
              ? 'border-brick bg-brick text-white'
              : item.daysLeft <= 2
                ? 'border-brick bg-brick text-white'
                : 'border-ink bg-mustard text-ink';
            const label = item.overdue ? `${item.daysOverdue}d overdue` : deadlineLabel(item.daysLeft);
            return (
              <li key={item.id} className="border-b-2 border-parchment last:border-b-0">
                <button
                  type="button"
                  onClick={() => onOpen(item.id)}
                  className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-parchment/60"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-parchment font-display text-sm font-bold">
                    {companyInitial(item.companyName)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display text-sm font-semibold leading-tight">
                      {item.companyName}
                    </span>
                    <span className="block truncate text-xs text-mute">{item.roleTitle}</span>
                    <span className="mt-0.5 block text-[11px] text-mute">
                      Deadline {formatDate(item.deadlineDate, { year: false })} · {item.priority} priority
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className={`chip ${chipClass}`}>{label}</span>
                    <span className="text-[10px] uppercase tracking-wide text-mute">{item.status}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </ListShell>
  );
}
