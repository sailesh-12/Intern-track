'use strict';

/**
 * Computes dashboard analytics in application code from the user's full
 * (paginated) application list and status history. This avoids ZCQL's
 * 300-row query limit, dropped AS aliases and LIKE quirks.
 */

const { round } = require('./http');
const { STATUSES, PRIORITIES, ACTIVE_STATUSES, TERMINAL_STATUSES, FUNNEL_STAGES, istToday } = require('./domain');

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pct(part, total) {
  return total > 0 ? round((part / total) * 100, 1) : 0;
}

function monthLabel(key) {
  const [year, month] = key.split('-').map(Number);
  return `${MONTH_NAMES[month - 1]} '${String(year).slice(-2)}`;
}

function computeAnalytics(apps, rawHistoryRows, today = istToday()) {
  // Analytics, funnel, rates and time series only count entries that have an
  // application date (i.e. roles actually applied to). To Apply entries stay
  // visible in the tracker and in the needsApplyingSoon list below.
  const counted = apps.filter((app) => Boolean(app.appliedDate));
  const total = counted.length;

  // Stage reach is derived from the CURRENT status so correcting a status
  // (e.g. Screening back to Applied) immediately moves the funnel bars back.
  // The full transition log stays available in ApplicationStatusHistory for
  // the per-application timeline.
  const AT_OR_BEYOND_SCREENING = ['Screening', 'Interview', 'Offer'];
  const AT_OR_BEYOND_INTERVIEW = ['Interview', 'Offer'];

  /* ----------------------------- Status breakdown ----------------------------- */
  const statusBreakdown = STATUSES.map((status) => {
    const count = counted.filter((app) => app.status === status).length;
    return { status, count, percentage: pct(count, total) };
  });
  const statusCount = Object.fromEntries(statusBreakdown.map((entry) => [entry.status, entry.count]));

  const priorityBreakdown = PRIORITIES.map((priority) => {
    const count = counted.filter((app) => app.priority === priority).length;
    return { priority, count, percentage: pct(count, total) };
  });

  /* ---------------------------------- Funnel ---------------------------------- */
  // Applied = every counted application; Screening/Interview = currently at that
  // stage or a later one; Offer = currently at Offer. Rejected/Withdrawn
  // applications are closed and do not inflate the active-stage funnel.
  const funnelCounts = {
    Applied: total,
    Screening: counted.filter((app) => AT_OR_BEYOND_SCREENING.includes(app.status)).length,
    Interview: counted.filter((app) => AT_OR_BEYOND_INTERVIEW.includes(app.status)).length,
    Offer: counted.filter((app) => app.status === 'Offer').length,
  };
  const funnel = FUNNEL_STAGES.map((stage) => ({
    stage,
    count: funnelCounts[stage],
    percentage: pct(funnelCounts[stage], total),
  }));

  /* --------------------------- Applications over time -------------------------- */
  const currentMonthKey = today.slice(0, 7);
  const [currentYear, currentMonth] = currentMonthKey.split('-').map(Number);
  const appliedDates = counted.map((app) => app.appliedDate).filter(Boolean).sort();
  let monthSpan = 0;
  if (appliedDates.length) {
    const earliest = appliedDates[0];
    const earliestYear = Number(earliest.slice(0, 4));
    const earliestMonth = Number(earliest.slice(5, 7));
    const diff = (currentYear - earliestYear) * 12 + (currentMonth - earliestMonth);
    monthSpan = Math.max(0, Math.min(diff, 11)); // at most the last 12 months
  }
  const monthKeys = [];
  let cursorYear = currentYear;
  let cursorMonth = currentMonth - monthSpan;
  while (cursorMonth <= 0) {
    cursorMonth += 12;
    cursorYear -= 1;
  }
  for (let i = 0; i <= monthSpan; i += 1) {
    monthKeys.push(`${cursorYear}-${String(cursorMonth).padStart(2, '0')}`);
    cursorMonth += 1;
    if (cursorMonth > 12) {
      cursorMonth = 1;
      cursorYear += 1;
    }
  }
  const monthCounts = new Map(monthKeys.map((key) => [key, 0]));
  for (const app of counted) {
    if (!app.appliedDate) continue;
    const key = app.appliedDate.slice(0, 7);
    if (monthCounts.has(key)) monthCounts.set(key, monthCounts.get(key) + 1);
  }
  const applicationsOverTime = monthKeys.map((key) => ({
    month: key,
    label: monthLabel(key),
    count: monthCounts.get(key) || 0,
  }));

  /* ------------------------------ Source analytics ----------------------------- */
  const sourceMap = new Map();
  for (const app of counted) {
    const name = (app.source || '').trim() || 'Unknown';
    const key = name.toLowerCase();
    if (!sourceMap.has(key)) {
      sourceMap.set(key, { source: name, count: 0, interviews: 0, offers: 0 });
    }
    const entry = sourceMap.get(key);
    entry.count += 1;
    if (AT_OR_BEYOND_INTERVIEW.includes(app.status)) entry.interviews += 1;
    if (app.status === 'Offer') entry.offers += 1;
  }
  const sourceBreakdown = Array.from(sourceMap.values())
    .map((entry) => ({
      source: entry.source,
      count: entry.count,
      percentage: pct(entry.count, total),
      interviews: entry.interviews,
      offers: entry.offers,
    }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));

  /* ---------------------------------- Lists ----------------------------------- */
  const followUpsDue = counted
    .filter((app) => app.followUpDue)
    .sort(
      (a, b) =>
        b.followUpOverdueDays - a.followUpOverdueDays ||
        a.companyName.localeCompare(b.companyName) ||
        a.roleTitle.localeCompare(b.roleTitle)
    );

  // Deadline urgency only applies to entries still in To Apply — once a role
  // has been applied to, its deadline date is reference info only and must not
  // surface as overdue or "due soon" anywhere on the dashboard.
  const upcomingDeadlines = apps
    .filter(
      (app) =>
        app.status === 'To Apply' &&
        app.daysToDeadline !== null &&
        app.daysToDeadline >= 0 &&
        app.daysToDeadline <= 7
    )
    .sort(
      (a, b) =>
        a.daysToDeadline - b.daysToDeadline ||
        a.companyName.localeCompare(b.companyName) ||
        a.roleTitle.localeCompare(b.roleTitle)
    );

  const overdueDeadlines = apps
    .filter((app) => app.status === 'To Apply' && app.deadlineMissed)
    .sort(
      (a, b) =>
        a.daysToDeadline - b.daysToDeadline ||
        a.companyName.localeCompare(b.companyName) ||
        a.roleTitle.localeCompare(b.roleTitle)
    );

  // Every To Apply entry that has a deadline, soonest (or already missed) first.
  const needsApplyingSoon = apps
    .filter((app) => app.status === 'To Apply' && app.deadlineDate)
    .sort(
      (a, b) =>
        a.deadlineDate.localeCompare(b.deadlineDate) ||
        a.companyName.localeCompare(b.companyName) ||
        a.roleTitle.localeCompare(b.roleTitle)
    );

  const recentApplications = counted
    .slice()
    .sort((a, b) => {
      const dateA = a.appliedDate || '';
      const dateB = b.appliedDate || '';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      const createdA = a.createdAt || '';
      const createdB = b.createdAt || '';
      if (createdA !== createdB) return createdB.localeCompare(createdA);
      try {
        const x = BigInt(a.id);
        const y = BigInt(b.id);
        return x === y ? 0 : x < y ? 1 : -1;
      } catch (e) {
        return String(b.id).localeCompare(String(a.id));
      }
    })
    .slice(0, 5);

  /* ----------------------------------- KPIs ----------------------------------- */
  const active = counted.filter((app) => ACTIVE_STATUSES.includes(app.status)).length;
  const stipends = counted.map((app) => app.stipend).filter((value) => typeof value === 'number');
  const totalStipend = round(
    stipends.reduce((sum, value) => sum + value, 0),
    2
  );
  const avgStipend = stipends.length ? round(totalStipend / stipends.length, 2) : 0;
  const daysElapsedValues = counted
    .map((app) => app.daysElapsed)
    .filter((value) => typeof value === 'number');
  const avgDaysElapsed = daysElapsedValues.length
    ? round(daysElapsedValues.reduce((sum, value) => sum + value, 0) / daysElapsedValues.length, 1)
    : 0;
  const responded = funnelCounts.Screening;
  const toApplyCount = apps.filter((app) => app.status === 'To Apply').length;
  const dueToApplySoon = needsApplyingSoon.filter(
    (app) => app.daysToDeadline !== null && app.daysToDeadline <= 7
  ).length;

  const kpis = {
    total,
    active,
    applied: statusCount.Applied,
    screening: statusCount.Screening,
    interviewing: statusCount.Interview,
    offers: statusCount.Offer,
    rejected: statusCount.Rejected,
    withdrawn: statusCount.Withdrawn,
    toApply: toApplyCount,
    needsApplyingSoon: dueToApplySoon,
    offersEver: funnelCounts.Offer,
    interviewsEver: funnelCounts.Interview,
    responded,
    followUpsDue: followUpsDue.length,
    upcomingDeadlines: upcomingDeadlines.length,
    overdueDeadlines: overdueDeadlines.length,
    responseRate: pct(responded, total),
    interviewRate: pct(funnelCounts.Interview, total),
    offerRate: pct(funnelCounts.Offer, total),
    avgDaysElapsed,
    totalStipend,
    avgStipend,
  };

  const compact = (app) => ({
    id: app.id,
    companyName: app.companyName,
    roleTitle: app.roleTitle,
    status: app.status,
    priority: app.priority,
    appliedDate: app.appliedDate,
    daysElapsed: app.daysElapsed,
  });

  return {
    generatedAt: new Date().toISOString(),
    timezone: 'Asia/Kolkata',
    today,
    kpis,
    statusBreakdown,
    priorityBreakdown,
    applicationsOverTime,
    funnel,
    sourceBreakdown,
    followUpsDue: followUpsDue.slice(0, 8).map((app) => ({
      ...compact(app),
      followUpDate: app.followUpDate,
      daysOverdue: app.followUpOverdueDays,
    })),
    upcomingDeadlines: upcomingDeadlines.slice(0, 8).map((app) => ({
      ...compact(app),
      deadlineDate: app.deadlineDate,
      daysLeft: app.daysToDeadline,
    })),
    overdueDeadlines: overdueDeadlines.slice(0, 8).map((app) => ({
      ...compact(app),
      deadlineDate: app.deadlineDate,
      daysOverdue: Math.abs(app.daysToDeadline),
    })),
    needsApplyingSoon: needsApplyingSoon.map((app) => ({
      ...compact(app),
      deadlineDate: app.deadlineDate,
      daysLeft: app.daysLeftToApply,
      deadlineMissed: app.deadlineMissed,
      applyingSoon: app.applyingSoon,
      applyUrgent: app.applyUrgent,
    })),
    recentApplications,
  };
}

module.exports = { computeAnalytics };
