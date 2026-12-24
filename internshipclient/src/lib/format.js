const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Local calendar date as YYYY-MM-DD (used as the default for date inputs). */
export function todayIso(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Formats a YYYY-MM-DD date string without timezone drift. */
export function formatDate(value, { year = true } = {}) {
  if (!value) return '—';
  const parts = String(value).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return String(value);
  const [y, m, d] = parts;
  if (m < 1 || m > 12) return String(value);
  return `${d} ${MONTHS_SHORT[m - 1]}${year ? ` ${y}` : ''}`;
}

/** Formats a stipend number as Indian rupees, e.g. ₹25,000. */
export function formatStipend(value) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const fractionDigits = Number.isInteger(n) ? 0 : 2;
  return `₹${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  }).format(n)}`;
}

/** Formats an ISO timestamp in the viewer's local timezone. */
export function formatTimestamp(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch (e) {
    return date.toLocaleString();
  }
}

/** "Today" / "1 day ago" / "12 days ago" from a non-negative day count. */
export function elapsedLabel(days) {
  if (days === null || days === undefined) return '—';
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

/** Human readable deadline chip from the server's daysToDeadline. */
export function deadlineLabel(daysToDeadline) {
  if (daysToDeadline === null || daysToDeadline === undefined) return null;
  if (daysToDeadline < 0) {
    const n = Math.abs(daysToDeadline);
    return `${n} ${n === 1 ? 'day' : 'days'} overdue`;
  }
  if (daysToDeadline === 0) return 'Due today';
  if (daysToDeadline === 1) return 'Due tomorrow';
  return `${daysToDeadline} days left`;
}

/**
 * Label for a "To Apply" entry's deadline from the server's daysLeftToApply
 * (>= 0). Missed deadlines are labelled separately via `deadlineMissed`.
 */
export function daysLeftToApplyLabel(daysLeft) {
  if (daysLeft === null || daysLeft === undefined) return null;
  if (daysLeft <= 0) return 'Due today';
  if (daysLeft === 1) return '1 day left to apply';
  return `${daysLeft} days left to apply`;
}

export function followUpLabel(app) {
  if (!app.followUpDue) return null;
  if (!app.followUpOverdueDays) return 'Follow up today';
  return `${app.followUpOverdueDays}d overdue`;
}

export function greetingFor(date = new Date()) {
  const hours = date.getHours();
  if (hours < 12) return 'Good morning';
  if (hours < 17) return 'Good afternoon';
  return 'Good evening';
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function initials(first, last, fallback = '') {
  const text = `${first || ''} ${last || ''}`.trim() || fallback || '';
  const parts = text.split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Today in Asia/Kolkata as YYYY-MM-DD (matches the server's date math). */
export function istTodayIso(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch (e) {
    return todayIso(now);
  }
}

/** Full date label like "Saturday, 19 December 2026" in IST for the header. */
export function istLongDate(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(now);
  } catch (e) {
    return '';
  }
}
