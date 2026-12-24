'use strict';

/**
 * Notification engine for InternTrack.
 *
 * Rules implemented here:
 *  - Deadline reminders for entries in "To Apply": 7, 3, 1 days before the
 *    deadline and on the deadline morning (project timezone, IST), sent at the
 *    owner's configured local send time. An entry added late (or moved into
 *    To Apply / given a new deadline) gets the nearest reached reminder once,
 *    immediately, via the `immediate` job submitted by the API.
 *  - "Deadline missed" email once, the day after the deadline, while the entry
 *    is still in "To Apply". No further deadline emails for that deadline.
 *  - Follow-up reminders for applied entries (Applied, Screening, Interview)
 *    10+ days after the application date, at most once every 7 days per entry.
 *  - Weekly digest on Monday (cron at 08:00 IST, plus an hourly-tick fallback
 *    for owners whose local Monday has not started yet at 08:00 IST). Includes
 *    status counts, deadlines in the next 7 days and follow-ups due. Skipped
 *    when the owner has no entries at all.
 *  - Reminders stop as soon as the application status leaves "To Apply"
 *    (candidates are derived from the live row on every run).
 *
 * Delivery shaping:
 *  - Scheduled alerts for one owner on one local day are combined into ONE
 *    email (`daily_summary`) at their send time, including the Monday digest
 *    when it falls on that day. The `hourly_tick` and `weekly_digest` modes
 *    share the same per-owner-per-day batch key, so whichever runs first sends
 *    the combined email and the other skips it.
 *  - Immediate catch-up emails and test emails are sent straight away (not
 *    batched), but still count toward the monthly cap.
 *  - Account-wide monthly cap (`MONTHLY_EMAIL_CAP`, default 100, calendar month
 *    in IST) counts delivered emails recorded in NotificationLog. When the cap
 *    is reached, scheduled and immediate emails are skipped and test emails
 *    are recorded as failed with a clear error.
 *
 * Duplicate protection: every email attempt claims a row in NotificationLog
 * whose unique `dedupe_key` identifies it. Per-milestone keys (`deadline:`,
 * `missed:`, `followup:`, `digest:`) are claimed as `batch_item` rows before
 * the combined email is sent, so they still prevent repeats across days. The
 * actual daily email has its own `daily:<ownerId>:<localDate>` ledger row
 * (`daily_summary`). Rows are written with status "sending" BEFORE the mail is
 * sent, so concurrent invocations or retries can never send the same email
 * twice. Failed rows can be retried up to MAX_ATTEMPTS times by updating the
 * same row (attempt_count is incremented).
 */

const store = require('./store');
const templates = require('./templates');
const dates = require('./dates');
const { summarizeMailError } = require('./mailer');

const MAX_ATTEMPTS = 3;
const REMINDER_MILESTONES = [0, 1, 3, 7]; // days before the deadline that trigger a reminder
const DEADLINE_WINDOW_DAYS = 7;
const FOLLOW_UP_AFTER_DAYS = 10;
const FOLLOW_UP_EVERY_DAYS = 7;
const FOLLOW_UP_STATUSES = ['Applied', 'Screening', 'Interview'];
const STATUS_ORDER = ['To Apply', 'Applied', 'Screening', 'Interview', 'Offer', 'Rejected', 'Withdrawn'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const DAILY_SUMMARY_TYPE = 'daily_summary';
const BATCH_ITEM_TYPE = 'batch_item';
const DEFAULT_MONTHLY_EMAIL_CAP = 100;
// Actual delivered emails count toward the monthly cap. `batch_item` rows are
// per-milestone dedupe ledger entries attached to a daily_summary, not emails.
const COUNTED_EMAIL_TYPES = Object.freeze([
  DAILY_SUMMARY_TYPE,
  'test_email',
  'deadline_reminder',
  'deadline_missed',
  'follow_up',
  'weekly_digest',
]);

const DEFAULT_PREFS = Object.freeze({
  deadlineReminders: true,
  missedDeadlineAlerts: true,
  followUpReminders: true,
  weeklyDigest: true,
  sendTime: '08:00',
  timezone: 'Asia/Kolkata',
});

/* ------------------------------------------------------------------ */
/* Row normalization                                                   */
/* ------------------------------------------------------------------ */

function prefsFromRow(row) {
  const src = row || {};
  return {
    deadlineReminders: dates.toBool(src.deadline_reminders, DEFAULT_PREFS.deadlineReminders),
    missedDeadlineAlerts: dates.toBool(src.missed_deadline_alerts, DEFAULT_PREFS.missedDeadlineAlerts),
    followUpReminders: dates.toBool(src.follow_up_reminders, DEFAULT_PREFS.followUpReminders),
    weeklyDigest: dates.toBool(src.weekly_digest, DEFAULT_PREFS.weeklyDigest),
    sendTime: typeof src.send_time === 'string' && TIME_RE.test(src.send_time) ? src.send_time : DEFAULT_PREFS.sendTime,
    timezone: dates.isValidTimezone(src.timezone) ? src.timezone.trim() : DEFAULT_PREFS.timezone,
  };
}

function ownerFromRow(row) {
  return {
    id: String(row.ROWID),
    email: String(row.email || '').trim().toLowerCase(),
    firstName: String(row.first_name || '').trim(),
  };
}

function normalizeApplicationRow(row) {
  return {
    id: String(row.ROWID),
    companyName: String(row.company_name || '').trim(),
    roleTitle: String(row.role_title || '').trim(),
    status: String(row.status || '').trim(),
    appliedDate: dates.normalizeDateValue(row.applied_date),
    deadlineDate: dates.normalizeDateValue(row.deadline_date),
    followUpDate: dates.normalizeDateValue(row.follow_up_date),
  };
}

/* ------------------------------------------------------------------ */
/* Candidate planning                                                  */
/* ------------------------------------------------------------------ */

/** Smallest reminder threshold that has been reached at `daysLeft` (0..7), else null. */
function nearestReminderMilestone(daysLeft) {
  for (const threshold of REMINDER_MILESTONES) {
    if (threshold >= daysLeft) return threshold;
  }
  return null;
}

/**
 * All alert emails that are due for one application at `todayIst`, given the
 * owner's preferences. At most one deadline reminder per entry is returned:
 * the nearest reached milestone (e.g. an entry 2 days from its deadline maps
 * to the "3d" milestone, an entry 5 days away maps to "7d").
 */
function buildAlertCandidates(app, todayIst, prefs) {
  const out = [];

  if (app.status === 'To Apply') {
    if (app.deadlineDate) {
      const daysLeft = dates.daysBetween(todayIst, app.deadlineDate);
      if (daysLeft !== null) {
        if (daysLeft === -1 && prefs.missedDeadlineAlerts) {
          out.push({
            type: 'deadline_missed',
            template: 'deadline_missed',
            milestone: 'missed',
            dedupeKey: `missed:${app.id}:${app.deadlineDate}`,
            daysLeft,
            app,
          });
        } else if (daysLeft >= 0 && daysLeft <= DEADLINE_WINDOW_DAYS && prefs.deadlineReminders) {
          const threshold = nearestReminderMilestone(daysLeft);
          if (threshold !== null) {
            const milestone = `${threshold}d`;
            out.push({
              type: 'deadline_reminder',
              template: 'deadline_reminder',
              milestone,
              dedupeKey: `deadline:${app.id}:${app.deadlineDate}:${milestone}`,
              daysLeft,
              app,
            });
          }
        }
      }
    }
    return out;
  }

  if (prefs.followUpReminders && FOLLOW_UP_STATUSES.includes(app.status) && app.appliedDate) {
    const daysElapsed = dates.daysBetween(app.appliedDate, todayIst);
    if (daysElapsed !== null && daysElapsed >= FOLLOW_UP_AFTER_DAYS) {
      // One follow-up per 7-day window starting on day 10: days 10-16 -> 0,
      // 17-23 -> 1, ... The bucket is part of the dedupe key so each entry is
      // reminded at most once every 7 days (and edited application dates
      // re-arm the schedule naturally).
      const bucket = Math.floor((daysElapsed - FOLLOW_UP_AFTER_DAYS) / FOLLOW_UP_EVERY_DAYS);
      out.push({
        type: 'follow_up',
        template: 'follow_up',
        milestone: 'followup',
        dedupeKey: `followup:${app.id}:${app.appliedDate}:${bucket}`,
        daysElapsed,
        app,
      });
    }
  }

  return out;
}

function compareDeadlines(a, b) {
  const byDeadline = String(a.deadlineDate).localeCompare(String(b.deadlineDate));
  if (byDeadline !== 0) return byDeadline;
  const byCompany = a.companyName.toLowerCase().localeCompare(b.companyName.toLowerCase());
  if (byCompany !== 0) return byCompany;
  return a.roleTitle.toLowerCase().localeCompare(b.roleTitle.toLowerCase());
}

/** Builds the weekly digest payload from the owner's normalized applications. */
function buildDigest(apps, todayIst) {
  const counts = new Map(STATUS_ORDER.map((status) => [status, 0]));
  apps.forEach((app) => {
    if (counts.has(app.status)) counts.set(app.status, (counts.get(app.status) || 0) + 1);
  });
  const statusCounts = STATUS_ORDER.filter((status) => (counts.get(status) || 0) > 0).map((status) => ({
    status,
    count: counts.get(status),
  }));

  const deadlines = apps
    .filter((app) => app.status === 'To Apply' && app.deadlineDate)
    .map((app) => ({ ...app, daysLeft: dates.daysBetween(todayIst, app.deadlineDate) }))
    .filter((app) => app.daysLeft !== null && app.daysLeft >= 0 && app.daysLeft <= DEADLINE_WINDOW_DAYS)
    .sort(compareDeadlines)
    .map((app) => ({
      id: app.id,
      companyName: app.companyName,
      roleTitle: app.roleTitle,
      deadlineDate: app.deadlineDate,
      daysLeft: app.daysLeft,
    }));

  const followUps = apps
    .filter((app) => FOLLOW_UP_STATUSES.includes(app.status) && app.appliedDate)
    .map((app) => {
      const daysElapsed = Math.max(0, dates.daysBetween(app.appliedDate, todayIst));
      const followUpDateDue = Boolean(app.followUpDate && app.followUpDate <= todayIst);
      return { app, daysElapsed, due: followUpDateDue || daysElapsed >= FOLLOW_UP_AFTER_DAYS };
    })
    .filter((entry) => entry.due)
    .sort((a, b) => b.daysElapsed - a.daysElapsed)
    .map(({ app, daysElapsed }) => ({
      id: app.id,
      companyName: app.companyName,
      roleTitle: app.roleTitle,
      status: app.status,
      appliedDate: app.appliedDate,
      daysElapsed,
    }));

  return { total: apps.length, statusCounts, deadlines, followUps };
}

/**
 * Everything due for one owner on their local day. Alert items carry both the
 * `app` and the original alert `candidate` (daysLeft / daysElapsed) so the
 * templates can render the item alone or inside a combined daily summary.
 * The Monday digest is included only when `includeDigest` is true and the
 * owner has the digest enabled and at least one application.
 */
function buildDailyItems(owner, prefs, apps, todayIst, localDate, options = {}) {
  const items = [];
  (apps || []).forEach((app) => {
    buildAlertCandidates(app, todayIst, prefs).forEach((candidate) => {
      items.push({
        type: candidate.type,
        template: candidate.template,
        milestone: candidate.milestone,
        dedupeKey: candidate.dedupeKey,
        app: candidate.app,
        candidate,
      });
    });
  });

  const wantDigest = Boolean(options.includeDigest) && prefs.weeklyDigest && Array.isArray(apps) && apps.length > 0;
  if (wantDigest) {
    items.push({
      type: 'weekly_digest',
      template: 'weekly_digest',
      milestone: 'digest',
      dedupeKey: `digest:${owner.id}:${localDate}`,
      app: null,
      candidate: null,
      digest: buildDigest(apps, todayIst),
    });
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* Monthly cap                                                         */
/* ------------------------------------------------------------------ */

/**
 * MONTHLY_EMAIL_CAP is a non-negative integer; blank/invalid/negative values
 * fall back to DEFAULT_MONTHLY_EMAIL_CAP. 0 intentionally disables sending.
 */
function parseMonthlyCap(env) {
  const raw =
    env && env.MONTHLY_EMAIL_CAP !== undefined && env.MONTHLY_EMAIL_CAP !== null
      ? String(env.MONTHLY_EMAIL_CAP).trim()
      : '';
  if (/^\d+$/.test(raw)) return Number(raw);
  return DEFAULT_MONTHLY_EMAIL_CAP;
}

async function getMonthlyUsage(ctx) {
  const now = ctx.now || new Date();
  const range = dates.istMonthRange(now);
  const cached = ctx._monthlyUsage;
  if (cached && cached.monthKey === range.monthKey) return cached;
  const cap = parseMonthlyCap(ctx.env);
  const sent = await store.countSentEmailsInRange(ctx.app, COUNTED_EMAIL_TYPES, range.startIst, range.endIst);
  const usage = {
    monthKey: range.monthKey,
    monthLabel: range.monthLabel,
    cap,
    sent,
  };
  ctx._monthlyUsage = usage;
  return usage;
}

function markUsageSent(ctx) {
  if (ctx._monthlyUsage) ctx._monthlyUsage.sent += 1;
}

function capReachedMessage(usage) {
  return (
    `Monthly email cap reached (${usage.sent}/${usage.cap}) for ${usage.monthLabel}. ` +
    'No further emails are sent until next month or the cap is raised.'
  );
}

/* ------------------------------------------------------------------ */
/* Claim + send                                                        */
/* ------------------------------------------------------------------ */

function isBlockedByExisting(existing) {
  if (!existing) return false;
  const status = String(existing.status || '');
  if (status === 'failed') {
    return (Number(existing.attempt_count) || 0) >= MAX_ATTEMPTS;
  }
  // 'sent', 'sending' (another invocation owns it) and any unknown state block.
  return true;
}

async function claimLog(ctx, ownerId, candidate, existing) {
  if (existing) {
    const attempts = Number(existing.attempt_count) || 0;
    try {
      await store.updateLogRow(ctx.app, existing.ROWID, {
        status: 'sending',
        attempt_count: attempts + 1,
        error_message: null,
      });
      return {
        rowId: String(existing.ROWID),
        attemptCount: attempts + 1,
        created: false,
        previous: existing,
      };
    } catch (err) {
      // Lost the race to another invocation, or the row could not be claimed.
      console.warn(
        `[notification_worker] could not re-claim log ${existing.ROWID}:`,
        err && err.message ? err.message : err
      );
      return null;
    }
  }

  try {
    const inserted = await store.insertLogRow(ctx.app, {
      owner_user_id: ownerId,
      application_id: candidate.app ? candidate.app.id : null,
      notification_type: candidate.type,
      dedupe_key: candidate.dedupeKey,
      milestone: candidate.milestone,
      status: 'sending',
      attempt_count: 1,
    });
    return { rowId: String(inserted.ROWID), attemptCount: 1, created: true };
  } catch (err) {
    if (store.isUniqueViolation(err)) return null; // already claimed by another run
    throw err;
  }
}

async function safeMarkFailed(ctx, rowId, message) {
  try {
    await store.updateLogRow(ctx.app, rowId, {
      status: 'failed',
      error_message: String(message || 'Unknown error').slice(0, 500),
    });
  } catch (err) {
    console.error(
      `[notification_worker] could not mark log ${rowId} as failed:`,
      err && err.message ? err.message : err
    );
  }
}

/** Undoes a daily batch claim when no item rows could be claimed for it. */
async function releaseBatchClaim(ctx, existing, claim) {
  try {
    if (claim && claim.created) {
      await store.deleteLogRow(ctx.app, claim.rowId);
      return;
    }
    if (existing) {
      await store.updateLogRow(ctx.app, existing.ROWID, {
        status: existing.status || 'failed',
        attempt_count: Number(existing.attempt_count) || 0,
        error_message: existing.error_message === undefined ? null : existing.error_message,
      });
    }
  } catch (err) {
    console.error(
      `[notification_worker] could not release daily batch log ${claim ? claim.rowId : '(unknown)'}:`,
      err && err.message ? err.message : err
    );
  }
}

async function loadExistingLogs(ctx, dedupeKeys) {
  const map = new Map();
  const keys = Array.from(new Set((dedupeKeys || []).filter(Boolean)));
  if (!keys.length) return map;
  const rows = await store.findLogsByDedupeKeys(ctx.app, keys);
  rows.forEach((row) => {
    if (row && row.dedupe_key !== undefined && row.dedupe_key !== null) {
      map.set(String(row.dedupe_key), row);
    }
  });
  return map;
}

function tally(result, outcome) {
  if (outcome.outcome === 'sent') result.sent += 1;
  else if (outcome.outcome === 'failed') result.failed += 1;
  else result.skipped += 1;
  return result;
}

/**
 * Sends one standalone email (immediate catch-up or test email). The row uses
 * the candidate's own notification type and dedupe key. When the monthly cap
 * is reached, `capMode: 'fail'` records a failed row with the reason (used for
 * test emails so the user sees why nothing arrived); the default skips
 * without writing a row.
 */
async function attemptCandidate(ctx, { owner, prefs, app, candidate, existing, extra, capMode = 'skip' }) {
  if (isBlockedByExisting(existing)) return { outcome: 'skipped' };

  const usage = await getMonthlyUsage(ctx);
  if (usage.sent >= usage.cap) {
    const message = capReachedMessage(usage);
    if (capMode === 'fail') {
      const claim = await claimLog(ctx, owner.id, candidate, existing);
      if (!claim) return { outcome: 'skipped' };
      await safeMarkFailed(ctx, claim.rowId, message);
      ctx.errors.push({ type: candidate.type, ownerId: owner.id, applicationId: app ? app.id : null, message });
      console.warn(
        `[notification_worker] ${candidate.type} for owner ${owner.id} blocked: ${message}`
      );
      return { outcome: 'failed', error: message };
    }
    console.warn(`[notification_worker] ${candidate.type} for owner ${owner.id} skipped: ${message}`);
    return { outcome: 'skipped' };
  }

  const claim = await claimLog(ctx, owner.id, candidate, existing);
  if (!claim) return { outcome: 'skipped' };

  let rendered;
  try {
    rendered = templates.render(candidate.template, {
      owner,
      prefs,
      app: app || null,
      candidate,
      env: ctx.env,
      ...(extra || {}),
    });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    await safeMarkFailed(ctx, claim.rowId, `Template error: ${message}`);
    ctx.errors.push({ type: candidate.type, ownerId: owner.id, applicationId: app ? app.id : null, message });
    console.error(`[notification_worker] template ${candidate.template} failed:`, message);
    return { outcome: 'failed', error: message };
  }

  try {
    await ctx.mailer.send({
      to: owner.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  } catch (err) {
    const message = summarizeMailError(err);
    await safeMarkFailed(ctx, claim.rowId, message);
    ctx.errors.push({ type: candidate.type, ownerId: owner.id, applicationId: app ? app.id : null, message });
    console.error(
      `[notification_worker] ${candidate.type} (${candidate.milestone || '-'}) for owner ${owner.id} failed: ${message}`
    );
    return { outcome: 'failed', error: message };
  }

  try {
    await store.updateLogRow(ctx.app, claim.rowId, {
      status: 'sent',
      sent_at: dates.formatIstDateTime(ctx.now || new Date()),
      error_message: null,
    });
  } catch (err) {
    // The email is out; the row stays "sending", which still blocks duplicates.
    console.error(
      `[notification_worker] ${candidate.type} sent for owner ${owner.id} but log ${claim.rowId} could not be updated:`,
      err && err.message ? err.message : err
    );
  }
  markUsageSent(ctx);
  return { outcome: 'sent' };
}

/* ------------------------------------------------------------------ */
/* Per-owner daily batch                                               */
/* ------------------------------------------------------------------ */

/**
 * Combines every scheduled alert due for one owner on `localDate` (including
 * the Monday digest when `options.includeDigest` is true) into a single email.
 * Returns counters where `sent` / `failed` count emails, not items.
 */
async function processOwnerDaily(ctx, owner, prefs, apps, todayIst, localDate, options = {}) {
  const result = { sent: 0, failed: 0, skipped: 0, digestsSent: 0 };
  const items = buildDailyItems(owner, prefs, apps, todayIst, localDate, options);
  if (!items.length) return result;

  const batchKey = `daily:${owner.id}:${localDate}`;
  const existingMap = await loadExistingLogs(ctx, [...items.map((item) => item.dedupeKey), batchKey]);
  const batchExisting = existingMap.get(batchKey) || null;

  // One combined email per owner per local day, shared by hourly_tick and the
  // weekly_digest cron. If today's batch was already sent/claimed, stop here.
  if (isBlockedByExisting(batchExisting)) {
    result.skipped += items.length;
    return result;
  }

  const pending = [];
  for (const item of items) {
    if (isBlockedByExisting(existingMap.get(item.dedupeKey) || null)) {
      result.skipped += 1;
    } else {
      pending.push(item);
    }
  }
  if (!pending.length) return result;

  const usage = await getMonthlyUsage(ctx);
  if (usage.sent >= usage.cap) {
    console.warn(
      `[notification_worker] daily summary for owner ${owner.id} skipped: ${capReachedMessage(usage)}`
    );
    result.skipped += pending.length;
    return result;
  }

  const batchCandidate = {
    type: DAILY_SUMMARY_TYPE,
    milestone: 'daily',
    dedupeKey: batchKey,
    app: null,
  };
  const batchClaim = await claimLog(ctx, owner.id, batchCandidate, batchExisting);
  if (!batchClaim) {
    result.skipped += pending.length;
    return result;
  }

  const claimed = [];
  for (const item of pending) {
    const existing = existingMap.get(item.dedupeKey) || null;
    if (isBlockedByExisting(existing)) {
      result.skipped += 1;
      continue;
    }
    const claim = await claimLog(
      ctx,
      owner.id,
      {
        type: BATCH_ITEM_TYPE,
        milestone: item.milestone,
        dedupeKey: item.dedupeKey,
        app: item.app || null,
      },
      existing
    );
    if (!claim) {
      result.skipped += 1;
      continue;
    }
    claimed.push({ item, claim });
  }

  if (!claimed.length) {
    await releaseBatchClaim(ctx, batchExisting, batchClaim);
    return result;
  }

  let rendered;
  try {
    rendered = templates.render('daily_summary', {
      owner,
      prefs,
      env: ctx.env,
      localDate,
      todayIst,
      items: claimed.map((entry) => entry.item),
    });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    const reason = `Template error: ${message}`;
    await Promise.all([
      safeMarkFailed(ctx, batchClaim.rowId, reason),
      ...claimed.map((entry) => safeMarkFailed(ctx, entry.claim.rowId, reason)),
    ]);
    ctx.errors.push({ type: DAILY_SUMMARY_TYPE, ownerId: owner.id, applicationId: null, message });
    console.error(`[notification_worker] template daily_summary failed:`, message);
    result.failed += 1;
    return result;
  }

  try {
    await ctx.mailer.send({
      to: owner.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  } catch (err) {
    const message = summarizeMailError(err);
    await Promise.all([
      safeMarkFailed(ctx, batchClaim.rowId, message),
      ...claimed.map((entry) => safeMarkFailed(ctx, entry.claim.rowId, message)),
    ]);
    ctx.errors.push({ type: DAILY_SUMMARY_TYPE, ownerId: owner.id, applicationId: null, message });
    console.error(
      `[notification_worker] daily summary (${claimed.length} item${claimed.length === 1 ? '' : 's'}) for owner ${owner.id} failed: ${message}`
    );
    result.failed += 1;
    return result;
  }

  const sentAt = dates.formatIstDateTime(ctx.now || new Date());
  for (const entry of claimed) {
    try {
      await store.updateLogRow(ctx.app, entry.claim.rowId, {
        status: 'sent',
        sent_at: sentAt,
        error_message: null,
      });
    } catch (err) {
      // The email is out; the item row stays "sending", which still blocks repeats.
      console.error(
        `[notification_worker] daily summary item ${entry.item.milestone} sent for owner ${owner.id} but log ${entry.claim.rowId} could not be updated:`,
        err && err.message ? err.message : err
      );
    }
  }
  try {
    await store.updateLogRow(ctx.app, batchClaim.rowId, {
      status: 'sent',
      sent_at: sentAt,
      error_message: null,
    });
  } catch (err) {
    // The email is out; the batch row stays "sending", which still blocks a second send today.
    console.error(
      `[notification_worker] daily summary sent for owner ${owner.id} but log ${batchClaim.rowId} could not be updated:`,
      err && err.message ? err.message : err
    );
  }

  markUsageSent(ctx);
  result.sent += 1;
  if (claimed.some((entry) => entry.item.type === 'weekly_digest')) result.digestsSent += 1;
  return result;
}

/* ------------------------------------------------------------------ */
/* Modes                                                               */
/* ------------------------------------------------------------------ */

function buildPrefsMap(prefRows) {
  const map = new Map();
  (prefRows || []).forEach((row) => {
    if (row && row.owner_user_id !== undefined && row.owner_user_id !== null) {
      map.set(String(row.owner_user_id), prefsFromRow(row));
    }
  });
  return map;
}

/**
 * Hourly cron mode. Only owners whose local hour equals their send time hour
 * are processed. Everything due for the owner that local day (alerts, plus the
 * digest when it is their local Monday) is combined into one email.
 *
 * Optional params (testing/ops): owner_user_id to restrict to one owner,
 * force="true" to ignore the send-hour check.
 */
async function runHourlyTick(ctx, params = {}) {
  const now = ctx.now || new Date();
  const todayIst = dates.istToday(now);
  const force = params.force === true || params.force === 'true';
  const restrictOwnerId = params.owner_user_id ? String(params.owner_user_id) : null;

  const [users, prefRows] = await Promise.all([store.listUsers(ctx.app), store.listPreferences(ctx.app)]);
  const prefsByOwner = buildPrefsMap(prefRows);

  const eligible = [];
  for (const row of users) {
    const owner = ownerFromRow(row);
    if (!owner.id || !owner.email) continue;
    if (restrictOwnerId && owner.id !== restrictOwnerId) continue;
    const prefs = prefsByOwner.get(owner.id) || prefsFromRow(null);
    const local = dates.localParts(now, prefs.timezone);
    const sendHour = Number(prefs.sendTime.slice(0, 2));
    if (!force && local.hour !== sendHour) continue;
    eligible.push({ owner, prefs, local });
  }

  const summary = {
    mode: 'hourly_tick',
    checkedOwners: eligible.length,
    sent: 0,
    failed: 0,
    skipped: 0,
    digestsSent: 0,
  };

  for (const entry of eligible) {
    try {
      const rawApps = await store.listOwnerApplications(ctx.app, entry.owner.id);
      const apps = rawApps.map(normalizeApplicationRow);
      const result = await processOwnerDaily(
        ctx,
        entry.owner,
        entry.prefs,
        apps,
        todayIst,
        entry.local.date,
        { includeDigest: entry.local.weekday === 1 }
      );
      summary.sent += result.sent;
      summary.failed += result.failed;
      summary.skipped += result.skipped;
      summary.digestsSent += result.digestsSent;
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      ctx.errors.push({ ownerId: entry.owner.id, message });
      console.error(
        `[notification_worker] hourly tick failed for owner ${entry.owner.id}:`,
        err && err.stack ? err.stack : err
      );
    }
  }

  return summary;
}

/**
 * Weekly digest cron mode (Monday 08:00 Asia/Kolkata). Runs the same combined
 * daily email for every owner with the digest enabled when it is Monday in
 * their timezone and they have at least one entry; alerts due that morning are
 * included in the same email. Owners in timezones where it is still Sunday at
 * 08:00 IST are picked up by the hourly tick once Monday reaches their send
 * time. Whichever path sends first owns the day's `daily:<ownerId>:<date>` key.
 *
 * Optional params: owner_user_id, force="true" (bypass the Monday check for
 * manual testing; the digest dedupe key still includes the local date).
 */
async function runWeeklyDigest(ctx, params = {}) {
  const now = ctx.now || new Date();
  const todayIst = dates.istToday(now);
  const force = params.force === true || params.force === 'true';
  const restrictOwnerId = params.owner_user_id ? String(params.owner_user_id) : null;

  const [users, prefRows] = await Promise.all([store.listUsers(ctx.app), store.listPreferences(ctx.app)]);
  const prefsByOwner = buildPrefsMap(prefRows);

  const summary = { mode: 'weekly_digest', checkedOwners: 0, sent: 0, failed: 0, skipped: 0, digestsSent: 0 };

  for (const row of users) {
    const owner = ownerFromRow(row);
    if (!owner.id || !owner.email) continue;
    if (restrictOwnerId && owner.id !== restrictOwnerId) continue;
    summary.checkedOwners += 1;

    const prefs = prefsByOwner.get(owner.id) || prefsFromRow(null);
    if (!prefs.weeklyDigest) {
      summary.skipped += 1;
      continue;
    }
    const local = dates.localParts(now, prefs.timezone);
    if (local.weekday !== 1 && !force) {
      summary.skipped += 1;
      continue;
    }

    try {
      const rawApps = await store.listOwnerApplications(ctx.app, owner.id);
      const apps = rawApps.map(normalizeApplicationRow);
      const result = await processOwnerDaily(
        ctx,
        owner,
        prefs,
        apps,
        todayIst,
        local.date,
        { includeDigest: local.weekday === 1 || force }
      );
      summary.sent += result.sent;
      summary.failed += result.failed;
      summary.skipped += result.skipped;
      summary.digestsSent += result.digestsSent;
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      ctx.errors.push({ ownerId: owner.id, message });
      console.error(
        `[notification_worker] weekly digest failed for owner ${owner.id}:`,
        err && err.stack ? err.stack : err
      );
    }
  }

  return summary;
}

function isRowId(value) {
  return /^\d{1,30}$/.test(String(value || ''));
}

/**
 * Immediate catch-up for one To Apply entry (submitted by the API when an
 * entry is created in / moved into To Apply or its deadline changes).
 * Sends only the nearest reached reminder (or the missed-deadline email on
 * the day after the deadline), regardless of the owner's send hour. Skipped
 * when the monthly cap is reached.
 */
async function runImmediate(ctx, params = {}) {
  const now = ctx.now || new Date();
  const todayIst = dates.istToday(now);
  const ownerId = String(params.owner_user_id || '').trim();
  const applicationId = String(params.application_id || '').trim();
  const summary = { mode: 'immediate', sent: 0, failed: 0, skipped: 0 };

  if (!isRowId(ownerId) || !isRowId(applicationId)) {
    summary.skipped = 1;
    return summary;
  }

  const ownerRow = await store.getUserById(ctx.app, ownerId);
  if (!ownerRow) {
    summary.skipped = 1;
    return summary;
  }
  const owner = ownerFromRow(ownerRow);
  if (!owner.email) {
    summary.skipped = 1;
    return summary;
  }

  const appRow = await store.getApplicationForOwner(ctx.app, ownerId, applicationId);
  if (!appRow) {
    summary.skipped = 1;
    return summary;
  }
  const app = normalizeApplicationRow(appRow);
  // Status may have changed between queueing and execution: stop immediately.
  if (app.status !== 'To Apply' || !app.deadlineDate) {
    summary.skipped = 1;
    return summary;
  }

  const prefRow = await store.findPreferencesByOwner(ctx.app, ownerId);
  const prefs = prefsFromRow(prefRow);
  const candidates = buildAlertCandidates(app, todayIst, prefs).filter(
    (c) => c.type === 'deadline_reminder' || c.type === 'deadline_missed'
  );
  if (!candidates.length) {
    summary.skipped = 1;
    return summary;
  }

  const existingMap = await loadExistingLogs(
    ctx,
    candidates.map((candidate) => candidate.dedupeKey)
  );
  for (const candidate of candidates) {
    const outcome = await attemptCandidate(ctx, {
      owner,
      prefs,
      app,
      candidate,
      existing: existingMap.get(candidate.dedupeKey) || null,
    });
    tally(summary, outcome);
  }
  return summary;
}

/**
 * Test email requested from the settings page. The API has already applied the
 * per-user rate limit and generated a unique request_id; the recipient is
 * resolved here from AuthUsers, never from the job params. Test emails bypass
 * the daily batch but still count toward the monthly cap (a capped test is
 * recorded as failed with the reason so it shows in the alert log).
 */
async function runTestEmail(ctx, params = {}) {
  const ownerId = String(params.owner_user_id || '').trim();
  const requestId = String(params.request_id || '').trim();
  const summary = { mode: 'test_email', sent: 0, failed: 0, skipped: 0 };

  if (!isRowId(ownerId) || !/^[A-Za-z0-9_]{1,64}$/.test(requestId)) {
    summary.skipped = 1;
    return summary;
  }

  const ownerRow = await store.getUserById(ctx.app, ownerId);
  if (!ownerRow) {
    summary.skipped = 1;
    return summary;
  }
  const owner = ownerFromRow(ownerRow);
  if (!owner.email) {
    summary.skipped = 1;
    return summary;
  }

  const prefRow = await store.findPreferencesByOwner(ctx.app, ownerId);
  const prefs = prefsFromRow(prefRow);
  const dedupeKey = `test:${owner.id}:${requestId}`;
  const candidate = {
    type: 'test_email',
    template: 'test_email',
    milestone: 'test',
    dedupeKey,
    app: null,
  };
  const existing = (await loadExistingLogs(ctx, [dedupeKey])).get(dedupeKey) || null;
  const outcome = await attemptCandidate(ctx, {
    owner,
    prefs,
    app: null,
    candidate,
    existing,
    capMode: 'fail',
  });
  return tally(summary, outcome);
}

module.exports = {
  MAX_ATTEMPTS,
  REMINDER_MILESTONES,
  DEADLINE_WINDOW_DAYS,
  FOLLOW_UP_AFTER_DAYS,
  FOLLOW_UP_EVERY_DAYS,
  FOLLOW_UP_STATUSES,
  DEFAULT_PREFS,
  DAILY_SUMMARY_TYPE,
  BATCH_ITEM_TYPE,
  DEFAULT_MONTHLY_EMAIL_CAP,
  COUNTED_EMAIL_TYPES,
  prefsFromRow,
  ownerFromRow,
  normalizeApplicationRow,
  nearestReminderMilestone,
  buildAlertCandidates,
  buildDigest,
  buildDailyItems,
  parseMonthlyCap,
  runHourlyTick,
  runWeeklyDigest,
  runImmediate,
  runTestEmail,
};
