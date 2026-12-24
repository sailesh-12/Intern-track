'use strict';

/**
 * Date / timezone / Data Store value helpers for notification_worker.
 *
 * Two different timezones matter here:
 *  - "today" for day counting is ALWAYS the project timezone (Asia/Kolkata),
 *    because the API computes daysLeftToApply / daysElapsed in IST so the
 *    dashboard counters and the emails always agree.
 *  - The owner's configured timezone only decides WHEN the daily send hour
 *    happens and which local weekday a weekly digest belongs to.
 */

const IST_TIMEZONE = 'Asia/Kolkata';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_BY_NAME = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function isValidTimezone(value) {
  if (typeof value !== 'string') return false;
  const tz = value.trim();
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch (e) {
    return false;
  }
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Calendar parts for `date` in `timeZone`.
 * Returns { date: 'YYYY-MM-DD', hour: 0-23, minute, second, weekday: 1 (Mon) - 7 (Sun) }.
 */
function localParts(date, timeZone) {
  const tz = isValidTimezone(timeZone) ? timeZone : IST_TIMEZONE;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAY_BY_NAME[parts.weekday] || 0,
  };
}

/** Today's date in the project timezone (matches the API's istToday()). */
function istToday(now = new Date()) {
  return localParts(now, IST_TIMEZONE).date;
}

/**
 * Data Store datetime columns are returned in project timezone wall-clock form
 * ("2026-12-19 14:28:00:000"), and the API's normalizeTimestamp() parses them as
 * IST. Write new datetime values in the same shape so they round-trip cleanly.
 */
function formatIstDateTime(date) {
  const p = localParts(date, IST_TIMEZONE);
  return `${p.date} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`;
}

/**
 * IST calendar month containing `now`:
 * { monthKey: 'YYYY-MM', monthLabel: 'December 2026',
 *   startIst: 'YYYY-MM-01 00:00:00', endIst: '<next month>-01 00:00:00' }
 * Used for the monthly email cap query against NotificationLog.sent_at.
 */
function istMonthRange(now = new Date()) {
  const parts = localParts(now, IST_TIMEZONE).date.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const pad = (n) => String(n).padStart(2, '0');
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    monthKey: `${year}-${pad(month)}`,
    monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
    startIst: `${year}-${pad(month)}-01 00:00:00`,
    endIst: `${nextYear}-${pad(nextMonth)}-01 00:00:00`,
  };
}

function dateToUtcMs(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Whole days between two YYYY-MM-DD strings (to - from). */
function daysBetween(fromDate, toDate) {
  if (!fromDate || !toDate) return null;
  return Math.round((dateToUtcMs(toDate) - dateToUtcMs(fromDate)) / 86400000);
}

/** Normalizes a Data Store date value to YYYY-MM-DD (or null). */
function normalizeDateValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  if (!s) return null;
  const prefix = s.slice(0, 10);
  if (DATE_RE.test(prefix) && (s.length === 10 || /^[T\s]/.test(s.charAt(10)))) {
    if (isValidDateString(prefix)) return prefix;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Data Store boolean columns arrive as the strings "true" / "false". */
function toBool(value, fallback) {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

function escapeSqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

module.exports = {
  IST_TIMEZONE,
  isValidTimezone,
  isValidDateString,
  localParts,
  istToday,
  istMonthRange,
  formatIstDateTime,
  daysBetween,
  normalizeDateValue,
  toBool,
  escapeSqlString,
};
