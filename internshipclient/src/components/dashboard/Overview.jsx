import {
  AlarmClock,
  BellRing,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Hourglass,
  Send,
} from 'lucide-react';

const CARD_SPECS = [
  {
    key: 'total',
    label: 'Total applications',
    icon: Briefcase,
    box: 'bg-ink text-parchment',
    value: (k) => k.total,
    sub: (k) =>
      k.total === 0
        ? k.toApply > 0
          ? 'Nothing submitted yet'
          : 'Log your first role'
        : `${k.active} active right now`,
    alert: () => false,
  },
  {
    key: 'toApply',
    label: 'To Apply',
    icon: ClipboardList,
    box: 'bg-[#5a5f63] text-white',
    value: (k) => k.toApply,
    sub: (k) => (k.toApply > 0 ? 'Not applied yet' : 'Nothing waiting'),
    alert: () => false,
  },
  {
    key: 'needsApplyingSoon',
    label: 'Needs applying soon',
    icon: Hourglass,
    box: 'bg-brick text-white',
    value: (k) => k.needsApplyingSoon,
    sub: (k) => (k.needsApplyingSoon > 0 ? 'Due in 7 days or missed' : 'Nothing due soon'),
    alert: (k) => k.needsApplyingSoon > 0,
  },
  {
    key: 'interviews',
    label: 'Interviews',
    icon: CalendarClock,
    box: 'bg-tang text-white',
    value: (k) => k.interviewsEver,
    sub: (k) => `${k.interviewRate}% of applications`,
    alert: () => false,
  },
  {
    key: 'offers',
    label: 'Offers',
    icon: CheckCircle2,
    box: 'bg-forest text-white',
    value: (k) => k.offersEver,
    sub: (k) => `${k.offerRate}% offer rate`,
    alert: () => false,
  },
  {
    key: 'response',
    label: 'Response rate',
    icon: Send,
    box: 'bg-mustard text-ink',
    value: (k) => `${k.responseRate}%`,
    sub: (k) => (k.total === 0 ? 'No applications yet' : `${k.responded} of ${k.total} heard back`),
    alert: () => false,
  },
  {
    key: 'followups',
    label: 'Follow-ups due',
    icon: BellRing,
    box: 'bg-brick text-white',
    value: (k) => k.followUpsDue,
    sub: (k) => (k.followUpsDue > 0 ? 'Overdue check-ins' : 'Nothing overdue'),
    alert: (k) => k.followUpsDue > 0,
  },
  {
    key: 'deadlines',
    label: 'Deadlines in 7 days',
    icon: AlarmClock,
    box: 'bg-[#5a5f63] text-white',
    value: (k) => k.upcomingDeadlines,
    sub: (k) =>
      k.overdueDeadlines > 0
        ? `${k.overdueDeadlines} already overdue`
        : k.upcomingDeadlines > 0
          ? 'Act before they lapse'
          : 'Nothing due soon',
    alert: (k) => k.overdueDeadlines > 0,
  },
];

export function KpiGrid({ kpis }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {CARD_SPECS.map((spec) => {
        const Icon = spec.icon;
        const alert = spec.alert(kpis);
        return (
          <div key={spec.key} className="panel flex flex-col p-4 shadow-hard-sm">
            <div className="flex items-start justify-between gap-2">
              <span className={`grid h-9 w-9 shrink-0 place-items-center border-2 border-ink ${spec.box}`}>
                <Icon size={18} aria-hidden="true" />
              </span>
              {alert ? <span className="dot animate-pulse-dot bg-brick" aria-hidden="true" /> : null}
            </div>
            <p className="mt-3.5 text-[10px] font-semibold uppercase leading-tight tracking-[0.08em] text-mute sm:text-[11px]">
              {spec.label}
            </p>
            <p className={`mt-1 font-display text-3xl font-bold leading-none sm:text-4xl ${alert ? 'text-brick' : 'text-ink'}`}>
              {spec.value(kpis)}
            </p>
            <p className="mt-1.5 text-[11px] leading-snug text-mute sm:text-xs">{spec.sub(kpis)}</p>
          </div>
        );
      })}
    </div>
  );
}

export function KpiGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="panel flex animate-pulse flex-col p-4">
          <div className="h-9 w-9 border-2 border-ink/10 bg-parchment" />
          <div className="mt-4 h-2.5 w-2/3 bg-ink/10" />
          <div className="mt-3 h-7 w-1/2 bg-ink/10" />
          <div className="mt-2.5 h-2.5 w-3/4 bg-ink/10" />
        </div>
      ))}
    </div>
  );
}

export function ChartsSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-2" aria-hidden="true">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="panel flex animate-pulse flex-col p-5">
          <div className="flex items-start justify-between gap-3 border-b-2 border-parchment pb-3">
            <div>
              <div className="h-4 w-40 bg-ink/10" />
              <div className="mt-2 h-2.5 w-56 bg-ink/10" />
            </div>
            <div className="h-9 w-9 border-2 border-ink/10 bg-parchment" />
          </div>
          <div className="mt-4 h-[240px] border-2 border-dashed border-ink/10 bg-parchment/40" />
        </div>
      ))}
    </div>
  );
}
