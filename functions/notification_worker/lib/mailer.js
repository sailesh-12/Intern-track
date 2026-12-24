'use strict';

/**
 * Mail transport for notification_worker.
 *
 * Provider is chosen with MAIL_PROVIDER (read from the environment only):
 *   - smtp          Gmail SMTP through nodemailer: smtp.gmail.com, port 465,
 *                   SSL (secure: true). Credentials come from SMTP_USER and
 *                   SMTP_PASS and are never logged, echoed or returned.
 *                   MAIL_FROM_EMAIL defaults to SMTP_USER when blank because
 *                   Gmail requires the authenticated account as the sender
 *                   (or a verified "Send mail as" alias).
 *   - catalyst-mail Legacy @zcatalyst/mail wrapper. Kept for reference/fallback
 *                   but not selected by default. Needs a verified Catalyst Mail
 *                   sender and a Catalyst job context.
 *   - log           Default when MAIL_PROVIDER is unset. Logs a masked preview
 *                   and sends nothing. Safe for local development and tests.
 *
 * EMAIL_HTML_MODE=false sends plain text only (useful for both SMTP and
 * catalyst-mail). Otherwise SMTP sends multipart (HTML + plain-text fallback);
 * catalyst-mail sends the HTML body because it only accepts one content body.
 */

const nodemailer = require('nodemailer');

const DEFAULT_FROM_NAME = 'InternTrack';
const DEFAULT_APP_BASE_URL = 'https://internshipclient-hmzzpusg.onslate.in';
const DEFAULT_PROVIDER = 'log';
const PROVIDERS = Object.freeze(['smtp', 'catalyst-mail', 'log']);
const GMAIL_SMTP_HOST = 'smtp.gmail.com';
const GMAIL_SMTP_PORT = 465;
const GMAIL_SMTP_SECURE = true;
// Keep a broken network path from hanging a job until its hard timeout.
const SMTP_TIMEOUTS = Object.freeze({
  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 20000,
});

function readEnvString(env, key) {
  const source = env || {};
  const value = source[key];
  return value === undefined || value === null ? '' : String(value);
}

function resolveProvider(env) {
  const raw = readEnvString(env, 'MAIL_PROVIDER').trim().toLowerCase();
  return raw || DEFAULT_PROVIDER;
}

/**
 * Non-secret mail settings. Deliberately never includes SMTP_PASS (or the
 * raw SMTP user password) so it is safe to log or inspect.
 */
function getMailConfig(env) {
  const source = env || {};
  const provider = resolveProvider(source);
  const fromName = readEnvString(source, 'MAIL_FROM_NAME').trim() || DEFAULT_FROM_NAME;
  const htmlMode = readEnvString(source, 'EMAIL_HTML_MODE').trim().toLowerCase() !== 'false';
  const smtpUser = readEnvString(source, 'SMTP_USER').trim();
  const smtpPass = readEnvString(source, 'SMTP_PASS');
  const explicitFrom = readEnvString(source, 'MAIL_FROM_EMAIL').trim();
  const fromEmail = explicitFrom || (provider === 'smtp' ? smtpUser : '');
  const appBaseUrl =
    readEnvString(source, 'APP_BASE_URL').trim().replace(/\/+$/, '') || DEFAULT_APP_BASE_URL;
  return {
    provider,
    knownProvider: PROVIDERS.includes(provider),
    fromEmail,
    fromName,
    htmlMode,
    settingsUrl: `${appBaseUrl}/notifications`,
    smtp: {
      host: GMAIL_SMTP_HOST,
      port: GMAIL_SMTP_PORT,
      secure: GMAIL_SMTP_SECURE,
      credentialsConfigured: Boolean(smtpUser && smtpPass),
    },
  };
}

/** "asha@example.com" -> "***@example.com" (for log-only output). */
function maskEmail(address) {
  const text = String(address || '').trim();
  const at = text.lastIndexOf('@');
  if (at <= 0) return text ? '***' : '';
  return `***@${text.slice(at + 1)}`;
}

/** Replaces every occurrence of each secret with "[redacted]". */
function redactSecrets(message, secrets) {
  let out = String(message === undefined || message === null ? '' : message);
  (secrets || []).forEach((secret) => {
    const value = String(secret || '');
    if (!value) return;
    out = out.split(value).join('[redacted]');
    const trimmed = value.trim();
    if (trimmed && trimmed !== value) out = out.split(trimmed).join('[redacted]');
  });
  return out;
}

function requireRecipient(to) {
  const recipient = String(to || '').trim();
  if (!recipient) {
    const err = new Error('Recipient email address is missing.');
    err.code = 'MAIL_NO_RECIPIENT';
    throw err;
  }
  return recipient;
}

/**
 * Builds a mailer for the selected provider.
 *
 * @param {object} env  Environment map (process.env or a test object).
 * @param {object} deps Optional overrides for tests:
 *                      - transport: nodemailer-compatible transport for `smtp`
 *                      - mailClient: Catalyst Mail client for `catalyst-mail`
 */
function createMailer(env, deps) {
  const source = env || {};
  const options = deps || {};
  const config = getMailConfig(source);
  const smtpUser = readEnvString(source, 'SMTP_USER').trim();
  const smtpPass = readEnvString(source, 'SMTP_PASS');
  const secrets = smtpPass
    ? [smtpPass, Buffer.from(`\u0000${smtpUser}\u0000${smtpPass}`).toString('base64')]
    : [];

  let smtpTransport = options.transport || null;

  function getSmtpTransport() {
    if (smtpTransport) return smtpTransport;
    smtpTransport = nodemailer.createTransport({
      host: GMAIL_SMTP_HOST,
      port: GMAIL_SMTP_PORT,
      secure: GMAIL_SMTP_SECURE,
      auth: { user: smtpUser, pass: smtpPass },
      ...SMTP_TIMEOUTS,
    });
    return smtpTransport;
  }

  async function sendSmtp({ to, subject, html, text }) {
    const recipient = requireRecipient(to);
    if (!smtpUser || !smtpPass) {
      const err = new Error(
        'Gmail SMTP credentials are not configured. Set SMTP_USER and SMTP_PASS in the environment (never commit them).'
      );
      err.code = 'MAIL_NOT_CONFIGURED';
      throw err;
    }
    const transport = getSmtpTransport();
    const fromAddress = config.fromEmail || smtpUser;
    const mail = {
      from: { name: config.fromName, address: fromAddress },
      // Deliverability headers: transactional/automated signals + a real
      // unsubscribe target (the notification settings page) instead of a
      // fake mailto or a dead one-click endpoint.
      replyTo: { name: config.fromName, address: fromAddress },
      to: recipient,
      subject: String(subject || ''),
      headers: {
        'Auto-Submitted': 'auto-generated',
        'X-Auto-Response-Suppress': 'All',
        'List-Unsubscribe': `<${config.settingsUrl}>`,
      },
    };
    if (text) mail.text = String(text);
    if (config.htmlMode && html) mail.html = String(html);
    if (!mail.text && !mail.html) mail.text = '';
    try {
      const info = await transport.sendMail(mail);
      return {
        provider: 'smtp',
        messageId: info && info.messageId ? String(info.messageId) : undefined,
        accepted: info && Array.isArray(info.accepted) ? info.accepted : undefined,
      };
    } catch (err) {
      const code = err && (err.code || err.responseCode);
      const detail = redactSecrets(err && err.message ? err.message : String(err), secrets);
      const wrapped = new Error(`Gmail SMTP error${code ? ` (${code})` : ''}: ${detail}`);
      wrapped.code = (err && err.code) || 'MAIL_SMTP_ERROR';
      throw wrapped;
    }
  }

  async function sendCatalystMail({ to, subject, html, text }) {
    const recipient = requireRecipient(to);
    if (!config.fromEmail) {
      const err = new Error(
        'Sender email is not configured. Set MAIL_FROM_EMAIL (a verified sender in Catalyst Mail) on the notification_worker function.'
      );
      err.code = 'MAIL_NOT_CONFIGURED';
      throw err;
    }
    const mailClient = options.mailClient;
    if (!mailClient || typeof mailClient.sendMail !== 'function') {
      const err = new Error(
        'Catalyst Mail client is not initialized. MAIL_PROVIDER=catalyst-mail only works inside a Catalyst job context.'
      );
      err.code = 'MAIL_NOT_CONFIGURED';
      throw err;
    }
    const payload = {
      from_email: config.fromEmail,
      display_name: config.fromName,
      to_email: recipient,
      subject,
      content: config.htmlMode ? html : text,
      html_mode: config.htmlMode,
    };
    try {
      return await mailClient.sendMail(payload);
    } catch (err) {
      const status = err && (err.statusCode || err.status || (err.response && err.response.status));
      const detail = redactSecrets(err && err.message ? err.message : String(err), secrets);
      const wrapped = new Error(status ? `Catalyst Mail error (${status}): ${detail}` : detail);
      wrapped.code = (err && err.code) || 'MAIL_CATALYST_ERROR';
      throw wrapped;
    }
  }

  async function sendLogOnly({ to, subject }) {
    const recipient = requireRecipient(to);
    console.log(
      `[notification_worker] mail provider=log (no email sent) to=${maskEmail(recipient)} subject=${JSON.stringify(
        String(subject || '')
      )}`
    );
    return { provider: 'log', logged: true };
  }

  return {
    config,
    async send(message) {
      const payload = message || {};
      if (config.provider === 'smtp') return sendSmtp(payload);
      if (config.provider === 'catalyst-mail') return sendCatalystMail(payload);
      if (config.provider === 'log') return sendLogOnly(payload);
      const err = new Error(
        `Unknown MAIL_PROVIDER "${config.provider}". Use one of: ${PROVIDERS.join(', ')}.`
      );
      err.code = 'MAIL_BAD_PROVIDER';
      throw err;
    },
  };
}

/**
 * Best-effort description of a send failure for logs; never includes the
 * rendered email body or recipient address, and wrapped transport errors
 * already have credentials redacted.
 */
function summarizeMailError(err) {
  if (!err) return 'Unknown error';
  const message = String(err.message || err).replace(/\s+/g, ' ').trim();
  return message.length > 300 ? `${message.slice(0, 297)}...` : message;
}

module.exports = {
  DEFAULT_FROM_NAME,
  DEFAULT_PROVIDER,
  PROVIDERS,
  GMAIL_SMTP_HOST,
  GMAIL_SMTP_PORT,
  GMAIL_SMTP_SECURE,
  resolveProvider,
  getMailConfig,
  createMailer,
  summarizeMailError,
  maskEmail,
  redactSecrets,
};
