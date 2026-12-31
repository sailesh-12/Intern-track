'use strict';

/**
 * Domain constants, date helpers, serializers, validation and list-query
 * handling for the Internship Tracker API.
 */

const { ApiError, parsePositiveInt } = require('./http');

const STATUSES = ['To Apply', 'Applied', 'Screening', 'Interview', 'Offer', 'Rejected', 'Withdrawn'];
const PRIORITIES = ['High', 'Medium', 'Low'];
const ACTIVE_STATUSES = ['To Apply', 'Applied', 'Screening', 'Interview', 'Offer'];
const TERMINAL_STATUSES = ['Rejected', 'Withdrawn'];
const FUNNEL_STAGES = ['Applied', 'Screening', 'Interview', 'Offer'];

const STATUS_RANK = { 'To Apply': 0, Applied: 1, Screening: 2, Interview: 3, Offer: 4, Rejected: 5, Withdrawn: 6 };
const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SORT_ALIASES = {
  appliedDate: 'appliedDate',
  applied_date: 'appliedDate',
  companyName: 'companyName',
  company_name: 'companyName',
  roleTitle: 'roleTitle',
  role_title: 'roleTitle',
  status: 'status',
  priority: 'priority',
  priority_level: 'priority',
  deadlineDate: 'deadlineDate',
  deadline_date: 'deadlineDate',
  followUpDate: 'followUpDate',
  follow_up_date: 'followUpDate',
  stipend: 'stipend',
  createdAt: 'createdAt',
  created_at: 'createdAt',
  daysElapsed: 'daysElapsed',
  days_elapsed: 'daysElapsed',
};

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

function istToday(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch (e) {
    return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  }
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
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

/** Normalizes whatever Data Store/ZCQL returns for a date column to YYYY-MM-DD (or null). */
function normalizeDateValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Heuristic: 13-digit values are epoch milliseconds, 10-digit values are seconds.
    const ms = value > 1e11 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  if (!s) return null;
  const prefix = s.slice(0, 10);
  if (DATE_RE.test(prefix) && (s.length === 10 || /^[T\s]/.test(s.charAt(10)))) {
    if (isValidDateString(prefix)) return prefix;
  }
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    const d = new Date(n > 1e11 ? n : n * 1000);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/**
 * Normalizes a Data Store datetime value to an ISO-8601 string.
 * Catalyst Data Store returns timestamps in the project timezone (Asia/Kolkata)
 * with a format like "2026-12-19 14:28:00:000"; those get an explicit +05:30
 * offset so browsers render them in the viewer's local time correctly.
 */
function normalizeTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e11 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    const d = new Date(n > 1e11 ? n : n * 1000);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:[:.](\d{1,3}))?(.*)$/);
  if (m) {
    if (/^(?:Z|[+-]\d{2}:?\d{2})/.test(m[4] || '')) {
      const d = new Date(s.replace(' ', 'T'));
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
    const frac = m[3] ? `.${m[3].padEnd(3, '0')}` : '';
    const d = new Date(`${m[1]}T${m[2]}${frac}+05:30`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
}

/* ------------------------------------------------------------------ */
/* Serializers                                                         */
/* ------------------------------------------------------------------ */

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Converts a raw Applications row into the camelCase API shape with read-time fields. */
function serializeApplication(row, today = istToday()) {
  const status = STATUSES.includes(row.status) ? row.status : 'To Apply';
  const priority = PRIORITIES.includes(row.priority_level) ? row.priority_level : 'Medium';
  const appliedDate = normalizeDateValue(row.applied_date);
  const followUpDate = normalizeDateValue(row.follow_up_date);
  const deadlineDate = normalizeDateValue(row.deadline_date);
  const daysElapsed = appliedDate ? Math.max(0, daysBetween(appliedDate, today)) : null;
  const terminal = TERMINAL_STATUSES.includes(status);
  const toApply = status === 'To Apply';
  const daysToDeadline = deadlineDate ? daysBetween(today, deadlineDate) : null;
  const followUpActive = Boolean(followUpDate && followUpDate <= today && !terminal && !toApply);
  const deadlineMissed = Boolean(toApply && deadlineDate && daysToDeadline !== null && daysToDeadline < 0);
  const daysLeftToApply = toApply && daysToDeadline !== null && daysToDeadline >= 0 ? daysToDeadline : null;
  const applyingSoon = Boolean(
    toApply && deadlineDate && daysToDeadline !== null && daysToDeadline >= 0 && daysToDeadline <= 7
  );
  const applyUrgent = Boolean(toApply && deadlineDate && daysToDeadline !== null && daysToDeadline <= 3);

  return {
    id: String(row.ROWID),
    companyName: row.company_name || '',
    roleTitle: row.role_title || '',
    status,
    priority,
    appliedDate,
    followUpDate,
    deadlineDate,
    contactName: row.contact_name || '',
    contactEmail: row.contact_email || '',
    contactPhone: row.contact_phone || '',
    stipend: toNumberOrNull(row.stipend),
    source: row.source || '',
    notes: row.notes || '',
    jobDescription: row.job_description ? String(row.job_description) : '',
    resumeId:
      row.resume_id !== null && row.resume_id !== undefined && String(row.resume_id) !== ''
        ? String(row.resume_id)
        : null,
    daysElapsed,
    // To Apply read-time helpers: days left to apply (null when missed/absent),
    // "Needs applying soon" inclusion (deadline within 7 days) and red urgency (<=3 days).
    daysLeftToApply,
    applyingSoon,
    applyUrgent,
    deadlineMissed,
    followUpDue: followUpActive,
    followUpOverdueDays: followUpActive ? Math.max(0, daysBetween(followUpDate, today)) : 0,
    daysToDeadline,
    // Deadline urgency only applies while an entry is still To Apply (see
    // daysLeftToApply / applyingSoon / applyUrgent / deadlineMissed above).
    // Once applied, the deadline stays as reference info and is never overdue.
    createdAt: normalizeTimestamp(row.CREATEDTIME),
    updatedAt: normalizeTimestamp(row.MODIFIEDTIME != null ? row.MODIFIEDTIME : row.CREATEDTIME),
  };
}

function serializeHistory(row) {
  return {
    id: String(row.ROWID),
    applicationId: row.application_id !== null && row.application_id !== undefined ? String(row.application_id) : null,
    previousStatus: row.previous_status || '',
    newStatus: row.new_status || '',
    createdAt: normalizeTimestamp(row.CREATEDTIME),
  };
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function validationError(errors) {
  if (errors.length === 1) {
    return new ApiError(400, 'VALIDATION_ERROR', errors[0].message, errors);
  }
  return new ApiError(400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', errors);
}

function snakeCase(key) {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/** Reads a field from a JSON body, accepting camelCase or snake_case keys. */
function getRawField(body, key) {
  if (Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) return body[key];
  const snake = snakeCase(key);
  if (Object.prototype.hasOwnProperty.call(body, snake) && body[snake] !== undefined) return body[snake];
  return undefined;
}

function hasField(body, key) {
  return (
    (Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) ||
    (Object.prototype.hasOwnProperty.call(body, snakeCase(key)) && body[snakeCase(key)] !== undefined)
  );
}

function parseEnumValue(raw, allowed, { label, field }, errors) {
  if (raw === null || raw === undefined) {
    errors.push({ field, message: `${label} is required.` });
    return undefined;
  }
  const text = String(raw).trim().toLowerCase();
  const match = allowed.find((item) => item.toLowerCase() === text);
  if (!match) {
    errors.push({ field, message: `${label} must be one of: ${allowed.join(', ')}.` });
    return undefined;
  }
  return match;
}

function parseStatus(raw, errors, field = 'status') {
  return parseEnumValue(raw, STATUSES, { label: 'Status', field }, errors);
}

function parsePriority(raw, errors, field = 'priority') {
  return parseEnumValue(raw, PRIORITIES, { label: 'Priority', field }, errors);
}

function parseRequiredString(raw, { label, field, max = 255 }, errors) {
  if (raw === null || raw === undefined) {
    errors.push({ field, message: `${label} is required.` });
    return undefined;
  }
  if (typeof raw !== 'string') {
    errors.push({ field, message: `${label} must be text.` });
    return undefined;
  }
  const value = raw.trim();
  if (!value) {
    errors.push({ field, message: `${label} is required.` });
    return undefined;
  }
  if (value.length > max) {
    errors.push({ field, message: `${label} must be ${max} characters or fewer.` });
    return undefined;
  }
  return value;
}

function parseOptionalString(raw, { label, field, max = 255, email = false }, errors) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    errors.push({ field, message: `${label} must be text.` });
    return undefined;
  }
  const value = raw.trim();
  if (!value) return null;
  if (value.length > max) {
    errors.push({ field, message: `${label} must be ${max} characters or fewer.` });
    return undefined;
  }
  if (email && !EMAIL_RE.test(value)) {
    errors.push({ field, message: 'Enter a valid email address.' });
    return undefined;
  }
  return value;
}

/** Returns YYYY-MM-DD, null when cleared/not provided, or undefined on error. */
function parseDateField(raw, { label, field, required = false }, errors) {
  if (raw === null || raw === undefined || raw === '') {
    if (required) {
      errors.push({ field, message: `${label} is required.` });
      return undefined;
    }
    return null;
  }
  if (typeof raw !== 'string') {
    errors.push({ field, message: `${label} must be a date in YYYY-MM-DD format.` });
    return undefined;
  }
  const value = raw.trim();
  if (!value) {
    if (required) {
      errors.push({ field, message: `${label} is required.` });
      return undefined;
    }
    return null;
  }
  // Accept full ISO timestamps from date pickers by keeping the date part.
  const candidate = value.length > 10 && /^\d{4}-\d{2}-\d{2}[T\s]/.test(value) ? value.slice(0, 10) : value;
  if (!isValidDateString(candidate)) {
    errors.push({ field, message: `${label} must be a valid date in YYYY-MM-DD format.` });
    return undefined;
  }
  return candidate;
}

/** Returns number, null (clear/empty), or undefined on error. */
function parseStipend(raw, errors, field = 'stipend') {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/[₹,\s]/g, '');
    if (!cleaned) return null;
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
      errors.push({ field, message: 'Stipend must be a valid number.' });
      return undefined;
    }
    raw = Number(cleaned);
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    errors.push({ field, message: 'Stipend must be a valid number.' });
    return undefined;
  }
  if (raw < 0) {
    errors.push({ field, message: 'Stipend cannot be negative.' });
    return undefined;
  }
  if (raw > 1e9) {
    errors.push({ field, message: 'Stipend looks too large.' });
    return undefined;
  }
  return Math.round(raw * 100) / 100;
}

const OPTIONAL_STRING_FIELDS = [
  { key: 'contactName', column: 'contact_name', label: 'Contact name', max: 255, field: 'contactName' },
  { key: 'contactEmail', column: 'contact_email', label: 'Contact email', max: 255, field: 'contactEmail', email: true },
  { key: 'contactPhone', column: 'contact_phone', label: 'Contact phone', max: 50, field: 'contactPhone' },
  { key: 'source', column: 'source', label: 'Source', max: 100, field: 'source' },
  { key: 'notes', column: 'notes', label: 'Notes', max: 10000, field: 'notes' },
  { key: 'jobDescription', column: 'job_description', label: 'Job description', max: 10000, field: 'jobDescription' },
];

const RESUME_ID_RE = /^\d{1,30}$/;

/**
 * Parses an optional resume id link. Returns null when empty/cleared, a
 * digit string when valid, or undefined after recording a validation error.
 * Ownership is checked separately against the Resumes table by the handler.
 */
function parseOptionalResumeId(raw, errors, field = 'resumeId') {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 1) {
      errors.push({ field, message: 'Resume is invalid.' });
      return undefined;
    }
    return String(raw);
  }
  if (typeof raw !== 'string') {
    errors.push({ field, message: 'Resume is invalid.' });
    return undefined;
  }
  const value = raw.trim();
  if (!value) return null;
  if (!RESUME_ID_RE.test(value) || /^0+$/.test(value)) {
    errors.push({ field, message: 'Resume is invalid.' });
    return undefined;
  }
  return value;
}

/**
 * Validates a POST /applications body.
 * Returns { record, status, appliedDate } where record uses Data Store column names.
 */
function buildCreateRecord(body, today = istToday()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object.');
  }
  const errors = [];
  const record = {};

  const companyName = parseRequiredString(
    getRawField(body, 'companyName'),
    { label: 'Company name', field: 'companyName', max: 255 },
    errors
  );
  if (companyName !== undefined) record.company_name = companyName;

  const roleTitle = parseRequiredString(
    getRawField(body, 'roleTitle'),
    { label: 'Role title', field: 'roleTitle', max: 255 },
    errors
  );
  if (roleTitle !== undefined) record.role_title = roleTitle;

  let status = 'To Apply';
  if (hasField(body, 'status')) {
    const parsed = parseStatus(getRawField(body, 'status'), errors);
    if (parsed !== undefined) status = parsed;
  }
  record.status = status;

  let priority = 'Medium';
  if (hasField(body, 'priority')) {
    const parsed = parsePriority(getRawField(body, 'priority'), errors);
    if (parsed !== undefined) priority = parsed;
  }
  record.priority_level = priority;

  // Applied date is optional: To Apply entries never have one (any value sent is
  // ignored), while entries created at Applied (or later) default to today when
  // the date is left blank.
  let appliedRaw = getRawField(body, 'appliedDate');
  if (status === 'To Apply') {
    appliedRaw = null;
  } else if (
    appliedRaw === undefined ||
    appliedRaw === null ||
    (typeof appliedRaw === 'string' && appliedRaw.trim() === '')
  ) {
    appliedRaw = today;
  }
  const appliedDate = parseDateField(
    appliedRaw,
    { label: 'Applied date', field: 'appliedDate', required: false },
    errors
  );
  if (appliedDate !== undefined && appliedDate !== null) record.applied_date = appliedDate;

  let followUpDate = null;
  if (hasField(body, 'followUpDate')) {
    const parsed = parseDateField(
      getRawField(body, 'followUpDate'),
      { label: 'Follow-up date', field: 'followUpDate' },
      errors
    );
    if (parsed !== undefined) {
      followUpDate = parsed;
      if (parsed) record.follow_up_date = parsed;
    }
  }

  let deadlineDate = null;
  if (hasField(body, 'deadlineDate')) {
    const parsed = parseDateField(
      getRawField(body, 'deadlineDate'),
      { label: 'Deadline date', field: 'deadlineDate' },
      errors
    );
    if (parsed !== undefined) {
      deadlineDate = parsed;
      if (parsed) record.deadline_date = parsed;
    }
  }

  if (status === 'To Apply' && !deadlineDate) {
    errors.push({ field: 'deadlineDate', message: 'Deadline date is required when status is To Apply.' });
  }

  for (const spec of OPTIONAL_STRING_FIELDS) {
    if (!hasField(body, spec.key)) continue;
    const value = parseOptionalString(getRawField(body, spec.key), spec, errors);
    if (value !== null && value !== undefined) record[spec.column] = value;
  }

  if (hasField(body, 'stipend')) {
    const stipend = parseStipend(getRawField(body, 'stipend'), errors);
    if (stipend !== null && stipend !== undefined) record.stipend = stipend;
  }

  if (hasField(body, 'resumeId')) {
    const resumeId = parseOptionalResumeId(getRawField(body, 'resumeId'), errors);
    if (resumeId !== null && resumeId !== undefined) record.resume_id = resumeId;
  }

  if (appliedDate && followUpDate && followUpDate < appliedDate) {
    errors.push({ field: 'followUpDate', message: 'Follow-up date cannot be before the applied date.' });
  }

  if (errors.length) throw validationError(errors);
  return { record, status, appliedDate: record.applied_date || null };
}

/**
 * Validates a PUT/PATCH /applications/:id body against the existing row.
 * Returns { updates, statusChange, newStatus }.
 * `updates` only contains keys the caller actually provided (so null clears).
 */
function buildUpdateRecord(body, existingRow, today = istToday()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object.');
  }
  const errors = [];
  const updates = {};
  let touched = false;

  if (hasField(body, 'companyName')) {
    touched = true;
    const value = parseRequiredString(
      getRawField(body, 'companyName'),
      { label: 'Company name', field: 'companyName', max: 255 },
      errors
    );
    if (value !== undefined) updates.company_name = value;
  }

  if (hasField(body, 'roleTitle')) {
    touched = true;
    const value = parseRequiredString(
      getRawField(body, 'roleTitle'),
      { label: 'Role title', field: 'roleTitle', max: 255 },
      errors
    );
    if (value !== undefined) updates.role_title = value;
  }

  const previousStatus = STATUSES.includes(existingRow.status) ? existingRow.status : 'To Apply';
  let statusChange = null;
  if (hasField(body, 'status')) {
    touched = true;
    const value = parseStatus(getRawField(body, 'status'), errors);
    if (value !== undefined) {
      updates.status = value;
      if (value !== previousStatus) statusChange = { from: previousStatus, to: value };
    }
  }
  const nextStatus = updates.status !== undefined ? updates.status : previousStatus;

  if (hasField(body, 'priority')) {
    touched = true;
    const value = parsePriority(getRawField(body, 'priority'), errors);
    if (value !== undefined) updates.priority_level = value;
  }

  const currentApplied = normalizeDateValue(existingRow.applied_date);
  let nextApplied = currentApplied;
  if (hasField(body, 'appliedDate')) {
    touched = true;
    const value = parseDateField(
      getRawField(body, 'appliedDate'),
      { label: 'Applied date', field: 'appliedDate', required: false },
      errors
    );
    if (value !== undefined) {
      updates.applied_date = value;
      nextApplied = value;
    }
  }
  // To Apply entries never carry an application date; moving back to To Apply
  // clears it so the entry stops counting as an application until re-applied.
  if (nextStatus === 'To Apply') {
    if (nextApplied !== null || updates.applied_date !== undefined) {
      updates.applied_date = null;
      nextApplied = null;
    }
  } else if (
    nextStatus === 'Applied' &&
    previousStatus !== 'Applied' &&
    updates.status !== undefined &&
    !nextApplied
  ) {
    // Moving into Applied sets the application date to today unless the caller
    // supplied an explicit date in the same request. The date stays editable.
    updates.applied_date = today;
    nextApplied = today;
  }

  let nextFollowUp = normalizeDateValue(existingRow.follow_up_date);
  if (hasField(body, 'followUpDate')) {
    touched = true;
    const value = parseDateField(
      getRawField(body, 'followUpDate'),
      { label: 'Follow-up date', field: 'followUpDate' },
      errors
    );
    if (value !== undefined) {
      updates.follow_up_date = value;
      nextFollowUp = value;
    }
  }

  let nextDeadline = normalizeDateValue(existingRow.deadline_date);
  if (hasField(body, 'deadlineDate')) {
    touched = true;
    const value = parseDateField(
      getRawField(body, 'deadlineDate'),
      { label: 'Deadline date', field: 'deadlineDate' },
      errors
    );
    if (value !== undefined) {
      updates.deadline_date = value;
      nextDeadline = value;
    }
  }

  if (nextStatus === 'To Apply' && !nextDeadline) {
    errors.push({ field: 'deadlineDate', message: 'Deadline date is required when status is To Apply.' });
  }

  for (const spec of OPTIONAL_STRING_FIELDS) {
    if (!hasField(body, spec.key)) continue;
    touched = true;
    const value = parseOptionalString(getRawField(body, spec.key), spec, errors);
    if (value !== undefined) updates[spec.column] = value;
  }

  if (hasField(body, 'stipend')) {
    touched = true;
    const value = parseStipend(getRawField(body, 'stipend'), errors);
    if (value !== undefined) updates.stipend = value;
  }

  if (hasField(body, 'resumeId')) {
    touched = true;
    const value = parseOptionalResumeId(getRawField(body, 'resumeId'), errors);
    if (value !== undefined) updates.resume_id = value;
  }

  // Deadline-before-applied is allowed on purpose: an entry whose deadline was
  // missed can still be applied to late and moved from To Apply to Applied.
  if (nextApplied && nextFollowUp && nextFollowUp < nextApplied) {
    errors.push({ field: 'followUpDate', message: 'Follow-up date cannot be before the applied date.' });
  }

  if (!touched) {
    errors.push({ field: 'body', message: 'Provide at least one field to update.' });
  }
  if (errors.length) throw validationError(errors);

  return {
    updates,
    statusChange,
    newStatus: nextStatus,
  };
}

/* ------------------------------------------------------------------ */
/* List query parsing, filtering and sorting                           */
/* ------------------------------------------------------------------ */

function parseListQuery(searchParams) {
  const errors = [];
  const read = (name) => {
    const value = searchParams.get(name);
    return value === null ? '' : value.trim();
  };

  const search = read('search');
  if (search.length > 100) {
    errors.push({ field: 'search', message: 'Search must be 100 characters or fewer.' });
  }

  let status = null;
  const statusRaw = read('status');
  if (statusRaw && statusRaw.toLowerCase() !== 'all') {
    status = parseStatus(statusRaw, errors) || null;
  }

  let priority = null;
  const priorityRaw = read('priority');
  if (priorityRaw && priorityRaw.toLowerCase() !== 'all') {
    priority = parsePriority(priorityRaw, errors) || null;
  }

  let source = null;
  const sourceRaw = read('source');
  if (sourceRaw && sourceRaw.toLowerCase() !== 'all') {
    if (sourceRaw.length > 100) {
      errors.push({ field: 'source', message: 'Source must be 100 characters or fewer.' });
    } else {
      source = sourceRaw;
    }
  }

  let sort = 'appliedDate';
  const sortRaw = read('sort');
  if (sortRaw) {
    const mapped =
      SORT_ALIASES[sortRaw] || SORT_ALIASES[sortRaw.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
    if (!mapped) {
      errors.push({
        field: 'sort',
        message:
          'Sort must be one of: appliedDate, companyName, roleTitle, status, priority, deadlineDate, followUpDate, stipend, createdAt, daysElapsed.',
      });
    } else {
      sort = mapped;
    }
  }

  const orderRaw = read('order').toLowerCase();
  let order;
  if (!orderRaw) {
    order = sort === 'companyName' || sort === 'roleTitle' ? 'asc' : 'desc';
  } else if (orderRaw === 'asc' || orderRaw === 'desc') {
    order = orderRaw;
  } else {
    errors.push({ field: 'order', message: 'Order must be asc or desc.' });
    order = 'desc';
  }

  let page = 1;
  const pageRaw = read('page');
  if (pageRaw) {
    const parsed = parsePositiveInt(pageRaw, 1);
    if (parsed === null) errors.push({ field: 'page', message: 'Page must be a positive integer.' });
    else page = parsed;
  }

  let limit = 25;
  const limitRaw = read('limit');
  if (limitRaw) {
    const parsed = parsePositiveInt(limitRaw, 25);
    if (parsed === null) {
      errors.push({ field: 'limit', message: 'Limit must be a positive integer.' });
    } else if (parsed > 100) {
      errors.push({ field: 'limit', message: 'Limit must be between 1 and 100.' });
    } else {
      limit = parsed;
    }
  }

  if (errors.length) throw validationError(errors);
  return { search, status, priority, source, page, limit, sort, order };
}

function compareIdsDesc(a, b) {
  try {
    const x = BigInt(a.id);
    const y = BigInt(b.id);
    if (x === y) return 0;
    return x < y ? 1 : -1;
  } catch (e) {
    return String(b.id).localeCompare(String(a.id));
  }
}

function sortValue(app, key) {
  switch (key) {
    case 'companyName':
      return app.companyName.toLowerCase();
    case 'roleTitle':
      return app.roleTitle.toLowerCase();
    case 'status':
      return STATUS_RANK[app.status] ?? 9;
    case 'priority':
      return PRIORITY_RANK[app.priority] ?? 9;
    case 'appliedDate':
      return app.appliedDate || '';
    case 'followUpDate':
      return app.followUpDate || '';
    case 'deadlineDate':
      return app.deadlineDate || '';
    case 'stipend':
      return app.stipend;
    case 'createdAt':
      return app.createdAt || '';
    case 'daysElapsed':
      return app.daysElapsed;
    default:
      return app.appliedDate || '';
  }
}

function compareApps(a, b, key, order) {
  const va = sortValue(a, key);
  const vb = sortValue(b, key);
  const aEmpty = va === null || va === undefined || va === '';
  const bEmpty = vb === null || vb === undefined || vb === '';
  if (aEmpty && bEmpty) return compareIdsDesc(a, b);
  if (aEmpty) return 1; // empty values always sort last
  if (bEmpty) return -1;
  let cmp;
  if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
  else cmp = String(va).localeCompare(String(vb));
  if (cmp === 0) return compareIdsDesc(a, b);
  return order === 'asc' ? cmp : -cmp;
}

/** Applies filters + sorting to already-serialized applications. */
function filterAndSortApplications(apps, filters) {
  const needle = (filters.search || '').toLowerCase();
  const sourceLc = filters.source ? filters.source.toLowerCase() : null;

  const filtered = apps.filter((app) => {
    if (filters.status && app.status !== filters.status) return false;
    if (filters.priority && app.priority !== filters.priority) return false;
    if (sourceLc) {
      const appSource = (app.source || 'Unknown').toLowerCase();
      if (appSource !== sourceLc) return false;
    }
    if (needle) {
      const haystack = [
        app.companyName,
        app.roleTitle,
        app.status,
        app.priority,
        app.source,
        app.contactName,
        app.contactEmail,
        app.contactPhone,
        app.notes,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => compareApps(a, b, filters.sort, filters.order));
  return filtered;
}

function paginate(items, page, limit) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const start = (page - 1) * limit;
  const pageItems = items.slice(start, start + limit);
  return {
    items: pageItems,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  };
}

module.exports = {
  STATUSES,
  PRIORITIES,
  ACTIVE_STATUSES,
  TERMINAL_STATUSES,
  FUNNEL_STAGES,
  STATUS_RANK,
  PRIORITY_RANK,
  istToday,
  isValidDateString,
  daysBetween,
  normalizeDateValue,
  normalizeTimestamp,
  serializeApplication,
  parseOptionalResumeId,
  serializeHistory,
  buildCreateRecord,
  buildUpdateRecord,
  parseListQuery,
  filterAndSortApplications,
  paginate,
};
