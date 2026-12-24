'use strict';

/**
 * Notification settings, delivery log and job queueing for InternTrack.
 *
 * - Preferences live per owner in `NotificationPreferences` (one row per
 *   AuthUsers ROWID, unique). A missing row means "defaults".
 * - Every email the worker attempts is recorded in `NotificationLog`. The
 *   worker uses the unique `dedupe_key` column to guarantee an alert is never
 *   sent twice for the same milestone.
 * - Heavy lifting (rendering + sending mail) happens in the `notification_worker`
 *   job function. This API only stores settings, reads the log, and submits
 *   immediate jobs for test emails and late-added To Apply entries.
 */

const crypto = require('crypto');
const { ApiError } = require('./http');
const { normalizeTimestamp } = require('./domain');

const PREFS_TABLE = 'NotificationPreferences';
const LOG_TABLE = 'NotificationLog';

/** Defaults mirror the Data Store column defaults (schema created 2026-12-21). */
const DEFAULT_PREFS = Object.freeze({
  deadlineReminders: true,
  missedDeadlineAlerts: true,
  followUpReminders: true,
  weeklyDigest: true,
  sendTime: '08:00',
  timezone: 'Asia/Kolkata',
});

const DEFAULT_DB_PREFS = Object.freeze({
  deadline_reminders: true,
  missed_deadline_alerts: true,
  follow_up_reminders: true,
  weekly_digest: true,
  send_time: '08:00',
  timezone: 'Asia/Kolkata',
});

const LOG_PAGE_LIMIT = 20;
const TEST_EMAIL_COOLDOWN_MS = 5 * 60 * 1000; // 1 test email every 5 minutes
const TEST_EMAIL_HOURLY_LIMIT = 5;
const TEST_EMAIL_HOURLY_WINDOW_MS = 60 * 60 * 1000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
// Rows that represent an actual email. `batch_item` rows are the per-milestone
// dedupe ledger for items bundled inside a daily_summary email, so they are
// hidden from the user-facing alert log.
const VISIBLE_LOG_TYPES = [
  'daily_summary',
  'deadline_reminder',
  'deadline_missed',
  'follow_up',
  'weekly_digest',
];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function escapeSqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function unwrapRows(batch, tableName) {
  if (!Array.isArray(batch)) return [];
  return batch.map((entry) => (entry && entry[tableName] ? entry[tableName] : null)).filter(Boolean);
}

/** Data Store returns boolean columns as the strings "true" / "false". */
function toBool(value, fallback) {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

function toMsOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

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

function serializePreferences(row) {
  const src = row || {};
  return {
    deadlineReminders: toBool(src.deadline_reminders, DEFAULT_PREFS.deadlineReminders),
    missedDeadlineAlerts: toBool(src.missed_deadline_alerts, DEFAULT_PREFS.missedDeadlineAlerts),
    followUpReminders: toBool(src.follow_up_reminders, DEFAULT_PREFS.followUpReminders),
    weeklyDigest: toBool(src.weekly_digest, DEFAULT_PREFS.weeklyDigest),
    sendTime:
      typeof src.send_time === 'string' && TIME_RE.test(src.send_time)
        ? src.send_time
        : DEFAULT_PREFS.sendTime,
    timezone:
      typeof src.timezone === 'string' && src.timezone.trim()
        ? src.timezone.trim()
        : DEFAULT_PREFS.timezone,
    lastTestSentAtMs: toMsOrNull(src.last_test_sent_at_ms),
    updatedAt: row ? normalizeTimestamp(src.MODIFIEDTIME != null ? src.MODIFIEDTIME : src.CREATEDTIME) : null,
  };
}

function serializeLogRow(row) {
  const failed = String(row.status || '') === 'failed';
  return {
    id: String(row.ROWID),
    applicationId:
      row.application_id !== null && row.application_id !== undefined && row.application_id !== ''
        ? String(row.application_id)
        : null,
    type: row.notification_type || '',
    milestone:
      row.milestone !== null && row.milestone !== undefined && row.milestone !== ''
        ? String(row.milestone)
        : null,
    status: row.status || '',
    attemptCount: Number(row.attempt_count) || 0,
    errorMessage: failed && row.error_message ? String(row.error_message).slice(0, 240) : null,
    sentAt: normalizeTimestamp(row.sent_at),
    createdAt: normalizeTimestamp(row.CREATEDTIME),
  };
}

function rateLimitError(retryAfterSeconds, message) {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
  const wait =
    seconds >= 60 ? `${Math.ceil(seconds / 60)} minute${Math.ceil(seconds / 60) === 1 ? '' : 's'}` : `${seconds} seconds`;
  return new ApiError(429, 'RATE_LIMITED', message || `Please wait ${wait} before trying again.`, {
    retryAfterSeconds: seconds,
  });
}

/* ------------------------------------------------------------------ */
/* Data access                                                         */
/* ------------------------------------------------------------------ */

async function findPreferencesRow(adminApp, ownerId) {
  const zcql = adminApp.zcql();
  const query = `SELECT * FROM ${PREFS_TABLE} WHERE owner_user_id = '${escapeSqlString(ownerId)}' LIMIT 1`;
  const rows = unwrapRows(await zcql.executeZCQLQuery(query), PREFS_TABLE);
  return rows[0] || null;
}

async function getPreferences(adminApp, ownerId) {
  const row = await findPreferencesRow(adminApp, ownerId);
  return serializePreferences(row);
}

/**
 * Validates a PUT/PATCH /notifications/preferences body.
 * Returns { updates } using Data Store column names.
 */
function validatePreferencesUpdate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object.');
  }
  const errors = [];
  const updates = {};
  let touched = false;

  const boolFields = [
    { key: 'deadlineReminders', snake: 'deadline_reminders', column: 'deadline_reminders', label: 'Deadline reminders' },
    {
      key: 'missedDeadlineAlerts',
      snake: 'missed_deadline_alerts',
      column: 'missed_deadline_alerts',
      label: 'Missed deadline alerts',
    },
    { key: 'followUpReminders', snake: 'follow_up_reminders', column: 'follow_up_reminders', label: 'Follow-up reminders' },
    { key: 'weeklyDigest', snake: 'weekly_digest', column: 'weekly_digest', label: 'Weekly digest' },
  ];

  for (const spec of boolFields) {
    const hasCamel = Object.prototype.hasOwnProperty.call(body, spec.key) && body[spec.key] !== undefined;
    const hasSnake = Object.prototype.hasOwnProperty.call(body, spec.snake) && body[spec.snake] !== undefined;
    if (!hasCamel && !hasSnake) continue;
    touched = true;
    const raw = hasCamel ? body[spec.key] : body[spec.snake];
    if (typeof raw !== 'boolean') {
      errors.push({ field: spec.key, message: `${spec.label} must be true or false.` });
      continue;
    }
    updates[spec.column] = raw;
  }

  const sendTimeRaw = body.sendTime !== undefined ? body.sendTime : body.send_time;
  if (sendTimeRaw !== undefined) {
    touched = true;
    const text = typeof sendTimeRaw === 'string' ? sendTimeRaw.trim() : '';
    if (!TIME_RE.test(text)) {
      errors.push({ field: 'sendTime', message: 'Send time must be in 24-hour HH:MM format, e.g. 08:00.' });
    } else {
      updates.send_time = text;
    }
  }

  if (body.timezone !== undefined) {
    touched = true;
    if (!isValidTimezone(body.timezone)) {
      errors.push({ field: 'timezone', message: 'Choose a valid timezone.' });
    } else {
      updates.timezone = body.timezone.trim();
    }
  }

  if (!touched) {
    errors.push({ field: 'body', message: 'Provide at least one preference to update.' });
  }
  if (errors.length === 1) throw new ApiError(400, 'VALIDATION_ERROR', errors[0].message, errors);
  if (errors.length) throw new ApiError(400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', errors);
  return { updates };
}

async function updatePreferences(adminApp, ownerId, body) {
  const { updates } = validatePreferencesUpdate(body);
  const table = adminApp.datastore().table(PREFS_TABLE);
  const existing = await findPreferencesRow(adminApp, ownerId);

  if (existing) {
    const updated = await table.updateRow({ ROWID: String(existing.ROWID), ...updates });
    const merged = { ...existing, ...updates };
    if (updated && updated.MODIFIEDTIME) merged.MODIFIEDTIME = updated.MODIFIEDTIME;
    return serializePreferences(merged);
  }

  try {
    const inserted = await table.insertRow({
      owner_user_id: String(ownerId),
      ...DEFAULT_DB_PREFS,
      ...updates,
    });
    return serializePreferences({
      ...DEFAULT_DB_PREFS,
      ...updates,
      MODIFIEDTIME: inserted && inserted.MODIFIEDTIME ? inserted.MODIFIEDTIME : undefined,
      CREATEDTIME: inserted && inserted.CREATEDTIME ? inserted.CREATEDTIME : undefined,
    });
  } catch (err) {
    // Unique-constraint race: another request created the row first — update it.
    if (/duplicate|unique|already\s+exists/i.test(String((err && err.message) || ''))) {
      const row = await findPreferencesRow(adminApp, ownerId);
      if (row) {
        await table.updateRow({ ROWID: String(row.ROWID), ...updates });
        return serializePreferences({ ...row, ...updates });
      }
    }
    throw err;
  }
}

async function getNotificationLog(adminApp, ownerId, limit = LOG_PAGE_LIMIT) {
  const size = Math.min(Math.max(Number(limit) || LOG_PAGE_LIMIT, 1), 50);
  const zcql = adminApp.zcql();
  const typeList = VISIBLE_LOG_TYPES.map((type) => `'${type}'`).join(', ');
  const query =
    `SELECT * FROM ${LOG_TABLE} WHERE owner_user_id = '${escapeSqlString(ownerId)}' ` +
    `AND notification_type IN (${typeList}) ORDER BY ROWID DESC LIMIT 0, ${size}`;
  const rows = unwrapRows(await zcql.executeZCQLQuery(query), LOG_TABLE);
  return rows.map(serializeLogRow);
}

async function recentTestEmailTimestamps(adminApp, ownerId, now) {
  const zcql = adminApp.zcql();
  const query = `SELECT * FROM ${LOG_TABLE} WHERE owner_user_id = '${escapeSqlString(ownerId)}' AND notification_type = 'test_email' ORDER BY ROWID DESC LIMIT 0, 20`;
  const rows = unwrapRows(await zcql.executeZCQLQuery(query), LOG_TABLE);
  const windowStart = now - TEST_EMAIL_HOURLY_WINDOW_MS;
  return rows
    .map((row) => Date.parse(normalizeTimestamp(row.CREATEDTIME) || ''))
    .filter((ms) => Number.isFinite(ms) && ms > windowStart)
    .sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ */
/* Job queueing                                                        */
/* ------------------------------------------------------------------ */

async function submitNotificationJob(adminApp, params) {
  const jobScheduling = adminApp.jobScheduling();
  return jobScheduling.job().submitJob({
    // Job names must be 1-20 chars, alphanumeric + underscore only.
    job_name: 'notify_immediate',
    target_type: 'Function',
    target_name: process.env.NOTIFICATION_FUNCTION_NAME || 'notification_worker',
    jobpool_name: process.env.NOTIFICATION_JOBPOOL_NAME || 'NotificationPool',
    params,
    job_config: { number_of_retries: 1, retry_interval: 120 }, // retry_interval is in SECONDS
  });
}

/**
 * Queues an immediate catch-up run for a single To Apply entry (used when an
 * entry is created or moved to To Apply so late-added entries get their nearest
 * missed reminder straight away). Best effort: never fails the CRUD request.
 */
async function queueToApplyCatchUp(adminApp, ownerId, applicationId) {
  try {
    await submitNotificationJob(adminApp, {
      mode: 'immediate',
      owner_user_id: String(ownerId),
      application_id: String(applicationId),
    });
    return true;
  } catch (err) {
    console.warn(
      '[internship_api] immediate notification job could not be queued:',
      err && err.message ? err.message : err
    );
    return false;
  }
}

/**
 * Rate-limited test email. The worker resolves the recipient from AuthUsers
 * server-side; the client only ever receives a "queued" acknowledgement.
 */
async function queueTestEmail(adminApp, user) {
  const ownerId = String(user.userId);
  const now = Date.now();
  const prefRow = await findPreferencesRow(adminApp, ownerId);
  const prefs = serializePreferences(prefRow);

  if (prefs.lastTestSentAtMs && now - prefs.lastTestSentAtMs < TEST_EMAIL_COOLDOWN_MS) {
    const retryAfterSeconds = Math.ceil((TEST_EMAIL_COOLDOWN_MS - (now - prefs.lastTestSentAtMs)) / 1000);
    throw rateLimitError(retryAfterSeconds, null);
  }

  let recent = [];
  try {
    recent = await recentTestEmailTimestamps(adminApp, ownerId, now);
  } catch (err) {
    // Log lookup is only an extra guard; the persisted cooldown still applies.
    console.warn('[internship_api] test-email hourly check skipped:', err && err.message ? err.message : err);
  }
  if (recent.length >= TEST_EMAIL_HOURLY_LIMIT) {
    const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + TEST_EMAIL_HOURLY_WINDOW_MS - now) / 1000));
    throw rateLimitError(
      retryAfterSeconds,
      `You have reached the limit of ${TEST_EMAIL_HOURLY_LIMIT} test emails per hour. Please try again later.`
    );
  }

  const requestId = `${now}_${crypto.randomBytes(4).toString('hex')}`;
  try {
    await submitNotificationJob(adminApp, {
      mode: 'test_email',
      owner_user_id: ownerId,
      request_id: requestId,
    });
  } catch (err) {
    console.error('[internship_api] test email job submission failed:', err && err.message ? err.message : err);
    throw new ApiError(
      503,
      'EMAIL_UNAVAILABLE',
      'The email service is not available right now. Please try again later.'
    );
  }

  // Record the accepted request for cooldown enforcement (best effort).
  try {
    const table = adminApp.datastore().table(PREFS_TABLE);
    if (prefRow) {
      await table.updateRow({ ROWID: String(prefRow.ROWID), last_test_sent_at_ms: now });
    } else {
      await table.insertRow({
        owner_user_id: ownerId,
        ...DEFAULT_DB_PREFS,
        last_test_sent_at_ms: now,
      });
    }
  } catch (err) {
    console.error(
      '[internship_api] failed to store test-email cooldown timestamp:',
      err && err.message ? err.message : err
    );
  }

  return {
    queued: true,
    requestId,
    lastTestSentAtMs: now,
    cooldownSeconds: Math.ceil(TEST_EMAIL_COOLDOWN_MS / 1000),
    hourlyLimit: TEST_EMAIL_HOURLY_LIMIT,
  };
}

module.exports = {
  PREFS_TABLE,
  LOG_TABLE,
  VISIBLE_LOG_TYPES,
  DEFAULT_PREFS,
  TEST_EMAIL_COOLDOWN_MS,
  TEST_EMAIL_HOURLY_LIMIT,
  LOG_PAGE_LIMIT,
  serializePreferences,
  validatePreferencesUpdate,
  getPreferences,
  updatePreferences,
  getNotificationLog,
  queueToApplyCatchUp,
  queueTestEmail,
};
