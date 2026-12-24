'use strict';

/**
 * notification_worker
 * Catalyst Job function (Node.js 22, type "job").
 *
 * Modes (passed as job params, all strings):
 *   hourly_tick    - cron target, every hour on the hour (Asia/Kolkata). Sends
 *                    one combined email for due reminders/follow-ups (and the
 *                    Monday digest) to owners whose local hour matches their
 *                    configured send time (HH:MM).
 *   weekly_digest  - cron target, Monday 08:00 Asia/Kolkata. Runs the same
 *                    combined daily email (digest + anything else due) and
 *                    shares the per-owner-per-day dedupe key with hourly_tick.
 *   immediate      - queued by internship_api for late-added To Apply entries.
 *   test_email     - queued by internship_api from the Notifications page.
 *
 * SDK clients:
 *   - `zcatalyst-sdk-node` (admin scope) for Data Store / ZCQL.
 *   - Mail transport depends on MAIL_PROVIDER (read from the environment only):
 *       smtp          Gmail SMTP via nodemailer (no Catalyst Mail SDK needed).
 *       log           safe default when unset; logs a masked preview, sends nothing.
 *       catalyst-mail legacy @zcatalyst/auth + @zcatalyst/mail wrapper; loaded
 *                     and initialized only when this provider is selected.
 *     Credentials are never logged or echoed; only non-secret provider/from
 *     configured booleans are included in the finished log line.
 *
 * Always finishes with context.closeWithSuccess() or closeWithFailure().
 */

const catalyst = require('zcatalyst-sdk-node');
const engine = require('./lib/engine');
const { createMailer, resolveProvider, PROVIDERS } = require('./lib/mailer');

function readParams(jobRequest) {
  try {
    if (jobRequest && typeof jobRequest.getAllJobParams === 'function') {
      const all = jobRequest.getAllJobParams();
      if (all && typeof all === 'object') return all;
    }
  } catch (err) {
    console.warn('[notification_worker] could not read job params:', err && err.message ? err.message : err);
  }
  return {};
}

function finish(context, ok) {
  try {
    if (!context) return;
    if (ok) context.closeWithSuccess();
    else context.closeWithFailure();
  } catch (err) {
    console.error('[notification_worker] could not close job context:', err && err.message ? err.message : err);
  }
}

async function buildMailer(context, env) {
  const provider = resolveProvider(env);
  if (!PROVIDERS.includes(provider)) {
    const err = new Error(`Unknown MAIL_PROVIDER "${provider}". Use one of: ${PROVIDERS.join(', ')}.`);
    err.code = 'MAIL_BAD_PROVIDER';
    throw err;
  }

  let mailClient = null;
  if (provider === 'catalyst-mail') {
    // Load the legacy Catalyst Mail packages only when explicitly selected.
    const { zcAuth } = require('@zcatalyst/auth');
    const { Mail } = require('@zcatalyst/mail');
    const authApp = await zcAuth.init(context);
    mailClient = new Mail(authApp);
  }
  return createMailer(env, { mailClient });
}

module.exports = async (jobRequest, context) => {
  try {
    const params = readParams(jobRequest);
    const mode = String(params.mode || '').trim();

    // Admin-scoped SDK app for Data Store / ZCQL.
    const app = catalyst.initialize(context, { scope: 'admin' });

    const mailer = await buildMailer(context, process.env);

    const ctx = {
      app,
      mailer,
      env: process.env,
      errors: [],
      now: new Date(),
    };

    let summary;
    // Default to hourly_tick if mode is not specified (cron initialization safe-fallback).
    // This prevents "Unknown notification job mode: (missing)" errors when crons are
    // created without an explicit mode param in the Console UI.
    const effectiveMode = mode || 'hourly_tick';
    switch (effectiveMode) {
      case 'hourly_tick':
        summary = await engine.runHourlyTick(ctx, params);
        break;
      case 'weekly_digest':
        summary = await engine.runWeeklyDigest(ctx, params);
        break;
      case 'immediate':
        summary = await engine.runImmediate(ctx, params);
        break;
      case 'test_email':
        summary = await engine.runTestEmail(ctx, params);
        break;
      default:
        throw new Error(`Unknown notification job mode: ${mode || '(missing)'}`);
    }

    const failed = summary.failed > 0 || ctx.errors.length > 0;
    console.log(
      '[notification_worker] finished',
      JSON.stringify({
        mode,
        summary,
        errors: ctx.errors.length,
        mailProvider: mailer.config.provider,
        mailFromConfigured: Boolean(mailer.config.fromEmail),
      })
    );
    if (failed) {
      // Non-zero failure count lets Job Scheduling/console surface the problem.
      // Dedupe rows ensure a retry never re-sends already-sent emails.
      finish(context, false);
    } else {
      finish(context, true);
    }
  } catch (err) {
    console.error('[notification_worker] fatal error:', err && err.message ? err.message : err);
    finish(context, false);
  }
};
