'use strict';

/**
 * Email templates for InternTrack notifications.
 *
 * Every template renders BOTH an HTML body and a plain-text body from the same
 * data. The SMTP provider sends multipart (HTML + plain-text fallback) unless
 * EMAIL_HTML_MODE=false; the legacy catalyst-mail provider accepts a single
 * content body plus an `html_mode` flag, so it sends either HTML or text.
 *
 * Scheduled alerts for an owner are combined into ONE daily email
 * (`daily_summary`): if only one item is due, the email is identical to that
 * item's standalone template; if several are due, each item is rendered as a
 * block inside one shell. Test emails always use their own template.
 *
 * Emails are intentionally minimal: company, role, dates, an app link and a
 * link to turn the alert off. They never change application data.
 */

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DEFAULT_APP_BASE_URL = 'https://internshipclient-hmzzpusg.onslate.in';
const FONT_STACK = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const PALETTE = {
  ink: '#2d3235',
  parchment: '#efeadd',
  brick: '#c24b46',
  tang: '#d67035',
  mustard: '#e8b056',
  mute: '#6b6f72',
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Formats a YYYY-MM-DD date string as "21 Dec 2026". */
function formatDate(value) {
  if (!value) return '—';
  const parts = String(value).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return String(value);
  const [y, m, d] = parts;
  if (m < 1 || m > 12) return String(value);
  return `${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}

function appLinks(env) {
  const source = env || {};
  const base = String(source.APP_BASE_URL || DEFAULT_APP_BASE_URL)
    .trim()
    .replace(/\/+$/, '') || DEFAULT_APP_BASE_URL;
  return {
    app: `${base}/dashboard`,
    settings: `${base}/notifications`,
  };
}

function greetingFor(owner) {
  return owner && owner.firstName ? `Hi ${owner.firstName},` : 'Hi there,';
}

function daysLeftPhrase(daysLeft) {
  if (daysLeft <= 0) return 'today';
  if (daysLeft === 1) return 'tomorrow';
  return `${daysLeft} days left`;
}

function onOff(value) {
  return value ? 'On' : 'Off';
}

/* ------------------------------------------------------------------ */
/* HTML building blocks                                                */
/* ------------------------------------------------------------------ */

function detailsTable(rows) {
  const body = rows
    .map(([label, value], index) => {
      const divider = index === 0 ? '' : 'border-top:1px dashed #cfc9bb;';
      const values = Array.isArray(value) ? value : [value];
      const rendered = values.map((item) => escapeHtml(item)).join('<br>');
      return (
        '<tr>' +
        `<td style="padding:7px 10px 7px 0;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:${PALETTE.mute};width:36%;vertical-align:top;${divider}">${escapeHtml(label)}</td>` +
        `<td style="padding:7px 0;font-size:14px;line-height:1.45;color:${PALETTE.ink};font-weight:700;vertical-align:top;${divider}">${rendered}</td>` +
        '</tr>'
      );
    })
    .join('');
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 12px 0;border-top:2px solid ${PALETTE.ink};border-bottom:2px solid ${PALETTE.ink};">` +
    `${body}</table>`
  );
}

function detailsText(rows) {
  return rows.map(([label, value]) => {
    const values = Array.isArray(value) ? value : [value];
    return `${label}: ${values.join(' / ')}`;
  });
}

function sectionBlock(title, itemsHtml, emptyText) {
  const inner =
    itemsHtml && itemsHtml.length
      ? `<ul style="margin:6px 0 0 0;padding-left:18px;">${itemsHtml
          .map((item) => `<li style="margin:0 0 6px 0;">${item}</li>`)
          .join('')}</ul>`
      : `<p style="margin:6px 0 0 0;color:${PALETTE.mute};">${escapeHtml(emptyText)}</p>`;
  return (
    '<div style="margin-top:18px;">' +
    `<div style="font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;color:${PALETTE.ink};border-bottom:2px solid ${PALETTE.ink};padding-bottom:4px;">${escapeHtml(title)}</div>` +
    `${inner}</div>`
  );
}

function sectionText(title, items, emptyText) {
  const lines = [`${title}:`];
  if (items && items.length) {
    items.forEach((item) => lines.push(`- ${item}`));
  } else {
    lines.push(`- ${emptyText}`);
  }
  return lines;
}

function htmlShell({ preheader, eyebrow, heading, bodyHtml, ctaLabel, ctaUrl, footerLinks }) {
  const linksHtml = (footerLinks || [])
    .map(
      (link) =>
        `<a href="${escapeHtml(link.url)}" style="color:${PALETTE.mute};text-decoration:underline;">${escapeHtml(link.label)}</a>`
    )
    .join(`<span style="color:${PALETTE.mute};"> &nbsp;·&nbsp; </span>`);
  const stripes = [PALETTE.brick, PALETTE.tang, PALETTE.mustard, PALETTE.ink]
    .map((color) => `<div style="height:4px;line-height:4px;font-size:0;background-color:${color};">&nbsp;</div>`)
    .join('');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    `<title>${escapeHtml(heading)}</title>`,
    '</head>',
    `<body style="margin:0;padding:0;background-color:${PALETTE.parchment};">`,
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader || '')}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${PALETTE.parchment};padding:24px 12px;">`,
    '<tr><td align="center">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border:2px solid ${PALETTE.ink};">`,
    `<tr><td style="padding:0;font-size:0;line-height:0;">${stripes}</td></tr>`,
    `<tr><td style="padding:24px 28px 4px 28px;font-family:${FONT_STACK};">`,
    `<div style="font-family:Consolas,'Courier New',monospace;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${PALETTE.brick};">${escapeHtml(eyebrow)}</div>`,
    `<h1 style="margin:8px 0 0 0;font-size:22px;line-height:1.3;color:${PALETTE.ink};">${escapeHtml(heading)}</h1>`,
    '</td></tr>',
    `<tr><td style="padding:12px 28px 6px 28px;font-family:${FONT_STACK};font-size:15px;line-height:1.6;color:${PALETTE.ink};">${bodyHtml}</td></tr>`,
    `<tr><td style="padding:8px 28px 24px 28px;font-family:${FONT_STACK};">`,
    `<a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background-color:${PALETTE.ink};color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 18px;border:2px solid ${PALETTE.ink};">${escapeHtml(ctaLabel)}</a>`,
    '</td></tr>',
    `<tr><td style="padding:14px 28px 18px 28px;border-top:1px solid #d9d4c8;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${PALETTE.mute};">`,
    `<div>${linksHtml}</div>`,
    '<div style="margin-top:6px;">You are receiving this because notifications are turned on in your InternTrack settings. InternTrack never changes application statuses by email.</div>',
    '</td></tr>',
    '</table>',
    `<div style="max-width:560px;margin:10px auto 0 auto;font-family:${FONT_STACK};font-size:11px;line-height:1.5;color:${PALETTE.mute};text-align:center;">Sent by InternTrack</div>`,
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* Content builders                                                    */
/*                                                                     */
/* Each returns one alert/item body without the greeting, footer or    */
/* outer shell, so the same content can be sent alone or as part of a  */
/* combined daily summary.                                             */
/* ------------------------------------------------------------------ */

function deadlineReminderContent({ app, candidate, env }) {
  const links = appLinks(env);
  const daysLeft = Number(candidate.daysLeft);
  const deadlineText = formatDate(app.deadlineDate);
  const roleHtml = `<strong>${escapeHtml(app.roleTitle)}</strong> at <strong>${escapeHtml(app.companyName)}</strong>`;
  const roleText = `${app.roleTitle} at ${app.companyName}`;

  let subject;
  let heading;
  let leadHtml;
  let leadText;
  if (daysLeft <= 0) {
    subject = `Deadline today: ${app.companyName} — ${app.roleTitle}`;
    heading = 'Deadline is today';
    leadHtml = `Today is the last day to apply to ${roleHtml}. The deadline is <strong>${escapeHtml(deadlineText)}</strong>.`;
    leadText = `Today is the last day to apply to ${roleText}. The deadline is ${deadlineText}.`;
  } else if (daysLeft === 1) {
    subject = `1 day left to apply: ${app.companyName} — ${app.roleTitle}`;
    heading = '1 day left to apply';
    leadHtml = `Tomorrow is the last day to apply to ${roleHtml} — the deadline is <strong>${escapeHtml(deadlineText)}</strong>.`;
    leadText = `Tomorrow is the last day to apply to ${roleText} — the deadline is ${deadlineText}.`;
  } else {
    subject = `${daysLeft} days left to apply: ${app.companyName} — ${app.roleTitle}`;
    heading = `${daysLeft} days left to apply`;
    leadHtml = `You have <strong>${daysLeft} days left</strong> to apply to ${roleHtml}. The deadline is <strong>${escapeHtml(deadlineText)}</strong>.`;
    leadText = `You have ${daysLeft} days left to apply to ${roleText}. The deadline is ${deadlineText}.`;
  }

  const rows = [
    ['Company', app.companyName],
    ['Role', app.roleTitle],
    ['Deadline', deadlineText],
    ['Status', 'To Apply'],
  ];
  const closingHtml =
    'Once you have applied, open the entry and change its status to <strong>Applied</strong> so reminders for it stop.';
  const closingText =
    'Once you have applied, open the entry and change its status to Applied so reminders for it stop.';

  return {
    subject,
    preheader: `${app.companyName} — ${app.roleTitle}: deadline ${deadlineText}`,
    eyebrow: 'Deadline reminder',
    heading,
    bodyHtml:
      `<p style="margin:0 0 4px 0;">${leadHtml}</p>` +
      detailsTable(rows) +
      `<p style="margin:0 0 4px 0;">${closingHtml}</p>`,
    bodyText: [leadText, '', ...detailsText(rows), '', closingText],
    ctaLabel: 'Open InternTrack',
    ctaUrl: links.app,
    footerLinks: [{ label: 'Turn off deadline reminders', url: links.settings }],
    textFooterLines: [`Open InternTrack: ${links.app}`, `Turn off deadline reminders: ${links.settings}`],
  };
}

function deadlineMissedContent({ app, env }) {
  const links = appLinks(env);
  const deadlineText = formatDate(app.deadlineDate);
  const subject = `Deadline missed: ${app.companyName} — ${app.roleTitle}`;
  const heading = 'Deadline missed';

  const leadHtml =
    `The application deadline for <strong>${escapeHtml(app.roleTitle)}</strong> at <strong>${escapeHtml(app.companyName)}</strong> ` +
    `was <strong>${escapeHtml(deadlineText)}</strong> (yesterday). This entry is still marked <strong>To Apply</strong>.`;
  const leadText = `The application deadline for ${app.roleTitle} at ${app.companyName} was ${deadlineText} (yesterday). This entry is still marked To Apply.`;

  const closingHtml =
    'If you applied late, open the entry and change its status to <strong>Applied</strong>. If you are no longer pursuing it, move it to <strong>Withdrawn</strong>. ' +
    'This is the last deadline email for this entry — no more reminders will be sent for it.';
  const closingText =
    'If you applied late, open the entry and change its status to Applied. If you are no longer pursuing it, move it to Withdrawn. ' +
    'This is the last deadline email for this entry — no more reminders will be sent for it.';

  const rows = [
    ['Company', app.companyName],
    ['Role', app.roleTitle],
    ['Deadline', deadlineText],
    ['Status', 'To Apply'],
  ];

  return {
    subject,
    preheader: `${app.companyName} — ${app.roleTitle}: deadline was ${deadlineText}`,
    eyebrow: 'Missed deadline',
    heading,
    bodyHtml:
      `<p style="margin:0 0 4px 0;">${leadHtml}</p>` +
      detailsTable(rows) +
      `<p style="margin:0 0 4px 0;">${closingHtml}</p>`,
    bodyText: [leadText, '', ...detailsText(rows), '', closingText],
    ctaLabel: 'Open InternTrack',
    ctaUrl: links.app,
    footerLinks: [{ label: 'Turn off missed-deadline alerts', url: links.settings }],
    textFooterLines: [`Open InternTrack: ${links.app}`, `Turn off missed-deadline alerts: ${links.settings}`],
  };
}

function followUpContent({ app, candidate, env }) {
  const links = appLinks(env);
  const days = Number(candidate.daysElapsed);
  const appliedText = formatDate(app.appliedDate);
  const subject = `Follow up on ${app.companyName} — ${app.roleTitle} (${days} days since applying)`;
  const heading = `${days} days since you applied`;

  const leadHtml =
    `It has been <strong>${days} days</strong> since you applied to <strong>${escapeHtml(app.roleTitle)}</strong> at ` +
    `<strong>${escapeHtml(app.companyName)}</strong> on <strong>${escapeHtml(appliedText)}</strong>. ` +
    `The entry is currently at <strong>${escapeHtml(app.status)}</strong>.`;
  const leadText = `It has been ${days} days since you applied to ${app.roleTitle} at ${app.companyName} on ${appliedText}. The entry is currently at ${app.status}.`;

  const closingHtml =
    'A short, polite follow-up to your contact can keep the application moving. This reminder repeats at most once every 7 days.';
  const closingText =
    'A short, polite follow-up to your contact can keep the application moving. This reminder repeats at most once every 7 days.';

  const rows = [
    ['Company', app.companyName],
    ['Role', app.roleTitle],
    ['Applied on', appliedText],
    ['Days since applied', String(days)],
    ['Status', app.status],
  ];

  return {
    subject,
    preheader: `${app.companyName} — ${app.roleTitle}: applied ${appliedText}`,
    eyebrow: 'Follow-up reminder',
    heading,
    bodyHtml:
      `<p style="margin:0 0 4px 0;">${leadHtml}</p>` +
      detailsTable(rows) +
      `<p style="margin:0 0 4px 0;">${closingHtml}</p>`,
    bodyText: [leadText, '', ...detailsText(rows), '', closingText],
    ctaLabel: 'Open InternTrack',
    ctaUrl: links.app,
    footerLinks: [{ label: 'Turn off follow-up reminders', url: links.settings }],
    textFooterLines: [`Open InternTrack: ${links.app}`, `Turn off follow-up reminders: ${links.settings}`],
  };
}

function weeklyDigestContent({ digest, todayIst, env }) {
  const links = appLinks(env);
  const dateText = formatDate(todayIst);
  const total = Number(digest.total) || 0;
  const subject = `Weekly internship digest — ${total} ${total === 1 ? 'entry' : 'entries'}`;
  const heading = 'Your weekly digest';

  const leadHtml = `Here is where your internship applications stand as of <strong>${escapeHtml(dateText)}</strong>.`;
  const leadText = `Here is where your internship applications stand as of ${dateText}.`;

  const statusHtml = digest.statusCounts.map(
    (item) => `<strong>${escapeHtml(item.status)}</strong>: ${item.count}`
  );
  const statusText = digest.statusCounts.map((item) => `${item.status}: ${item.count}`);

  const deadlineHtml = digest.deadlines.map(
    (item) =>
      `<strong>${escapeHtml(item.companyName)} — ${escapeHtml(item.roleTitle)}</strong> · deadline ${escapeHtml(
        formatDate(item.deadlineDate)
      )} (${escapeHtml(daysLeftPhrase(item.daysLeft))})`
  );
  const deadlineText = digest.deadlines.map(
    (item) =>
      `${item.companyName} — ${item.roleTitle} · deadline ${formatDate(item.deadlineDate)} (${daysLeftPhrase(
        item.daysLeft
      )})`
  );

  const followUpHtml = digest.followUps.map(
    (item) =>
      `<strong>${escapeHtml(item.companyName)} — ${escapeHtml(item.roleTitle)}</strong> · ${escapeHtml(item.status)} · applied ${escapeHtml(
        formatDate(item.appliedDate)
      )} (${item.daysElapsed} days ago)`
  );
  const followUpText = digest.followUps.map(
    (item) =>
      `${item.companyName} — ${item.roleTitle} · ${item.status} · applied ${formatDate(item.appliedDate)} (${
        item.daysElapsed
      } days ago)`
  );

  const bodyHtml = [
    `<p style="margin:0 0 4px 0;">${leadHtml}</p>`,
    sectionBlock('Status overview', statusHtml, 'No entries yet.'),
    sectionBlock('Deadlines in the next 7 days', deadlineHtml, 'No "To Apply" deadlines in the next 7 days.'),
    sectionBlock('Follow-ups due', followUpHtml, 'No follow-ups are due right now.'),
    `<p style="margin:16px 0 0 0;color:${PALETTE.mute};font-size:13px;">Follow-ups due lists applied entries that are 10 or more days old or whose follow-up date has arrived.</p>`,
  ].join('');

  const bodyText = [
    leadText,
    '',
    ...sectionText('Status overview', statusText, 'No entries yet.'),
    '',
    ...sectionText('Deadlines in the next 7 days', deadlineText, 'No "To Apply" deadlines in the next 7 days.'),
    '',
    ...sectionText('Follow-ups due', followUpText, 'No follow-ups are due right now.'),
  ];

  return {
    subject,
    preheader: `${total} ${total === 1 ? 'entry' : 'entries'} · weekly summary for ${dateText}`,
    eyebrow: 'Weekly digest',
    heading,
    bodyHtml,
    bodyText,
    ctaLabel: 'Open InternTrack',
    ctaUrl: links.app,
    footerLinks: [{ label: 'Turn off the weekly digest', url: links.settings }],
    textFooterLines: [`Open InternTrack: ${links.app}`, `Turn off the weekly digest: ${links.settings}`],
  };
}

function testEmailContent({ owner, prefs, env }) {
  const links = appLinks(env);
  const subject = 'Your InternTrack email alerts are working';
  const heading = 'Your email alerts are working';

  const leadHtml =
    `This is a quick delivery check from InternTrack. Email is working, and notifications will be sent to ` +
    `<strong>${escapeHtml(owner.email)}</strong>.`;
  const leadText = `This is a quick delivery check from InternTrack. Email is working, and notifications will be sent to ${owner.email}.`;

  const rows = [
    ['Recipient', owner.email],
    ['Send time', `${prefs.sendTime} (${prefs.timezone})`],
    ['Deadline reminders', onOff(prefs.deadlineReminders)],
    ['Missed deadline alerts', onOff(prefs.missedDeadlineAlerts)],
    ['Follow-up reminders', onOff(prefs.followUpReminders)],
    ['Weekly digest', onOff(prefs.weeklyDigest)],
  ];

  const closingHtml =
    'Deadline reminders are sent for <strong>To Apply</strong> entries 7, 3 and 1 days before the deadline, and on the deadline morning. ' +
    'Missed-deadline alerts go out the day after a deadline. Follow-up reminders are sent for entries applied 10 or more days ago, at most once every 7 days. ' +
    'The weekly digest arrives on Monday. Alerts due on the same day are combined into one email.';
  const closingText =
    'Deadline reminders are sent for To Apply entries 7, 3 and 1 days before the deadline, and on the deadline morning. ' +
    'Missed-deadline alerts go out the day after a deadline. Follow-up reminders are sent for entries applied 10 or more days ago, at most once every 7 days. ' +
    'The weekly digest arrives on Monday. Alerts due on the same day are combined into one email.';

  return {
    subject,
    preheader: `Email delivery check for ${owner.email}`,
    eyebrow: 'Email check',
    heading,
    bodyHtml:
      `<p style="margin:0 0 4px 0;">${leadHtml}</p>` +
      detailsTable(rows) +
      `<p style="margin:0 0 4px 0;">${closingHtml}</p>`,
    bodyText: [leadText, '', ...detailsText(rows), '', closingText],
    ctaLabel: 'Open notification settings',
    ctaUrl: links.settings,
    footerLinks: [{ label: 'Turn off notifications', url: links.settings }],
    textFooterLines: [`Open notification settings: ${links.settings}`, `Turn off notifications: ${links.settings}`],
  };
}

/* ------------------------------------------------------------------ */
/* Composition                                                         */
/* ------------------------------------------------------------------ */

function composeSingle(owner, content, env) {
  const links = appLinks(env);
  const greeting = greetingFor(owner);
  const text = [greeting, '', ...content.bodyText, '', ...content.textFooterLines].join('\n');
  const html = htmlShell({
    preheader: content.preheader,
    eyebrow: content.eyebrow,
    heading: content.heading,
    bodyHtml: `<p style="margin:0 0 10px 0;">${escapeHtml(greeting)}</p>${content.bodyHtml}`,
    ctaLabel: content.ctaLabel || 'Open InternTrack',
    ctaUrl: content.ctaUrl || links.app,
    footerLinks: content.footerLinks || [],
  });
  return { subject: content.subject, html, text };
}

function contentForDailyItem(item, model) {
  switch (item.type) {
    case 'deadline_reminder':
      return deadlineReminderContent({ app: item.app, candidate: item.candidate, env: model.env });
    case 'deadline_missed':
      return deadlineMissedContent({ app: item.app, env: model.env });
    case 'follow_up':
      return followUpContent({ app: item.app, candidate: item.candidate, env: model.env });
    case 'weekly_digest':
      return weeklyDigestContent({ digest: item.digest, todayIst: model.todayIst, env: model.env });
    default:
      throw new Error(`Unknown daily summary item type: ${item.type}`);
  }
}

/**
 * Renders one combined email for everything due for an owner on `localDate`.
 * A single item renders exactly like its standalone template; multiple items
 * are stacked as sections inside one shell.
 */
function renderDailySummary({ owner, env, localDate, todayIst, items }) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) throw new Error('Daily summary has no items.');
  const contents = list.map((item) => contentForDailyItem(item, { env, todayIst }));
  if (contents.length === 1) return composeSingle(owner, contents[0], env);

  const links = appLinks(env);
  const dateText = formatDate(localDate || todayIst);
  const greeting = greetingFor(owner);
  const count = contents.length;
  const subject = `InternTrack daily summary — ${count} updates for ${dateText}`;
  const preheader = `${count} updates for ${dateText}: ${contents.map((c) => c.eyebrow.toLowerCase()).join(', ')}`;

  const blocksHtml = contents
    .map(
      (content) =>
        '<div style="margin:18px 0 0 0;padding:14px 0 0 0;border-top:1px dashed #cfc9bb;">' +
        `<div style="font-family:Consolas,'Courier New',monospace;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${PALETTE.brick};">${escapeHtml(content.eyebrow)}</div>` +
        `<h2 style="margin:6px 0 8px 0;font-size:17px;line-height:1.35;color:${PALETTE.ink};">${escapeHtml(content.heading)}</h2>` +
        content.bodyHtml +
        '</div>'
    )
    .join('');

  const bodyHtml =
    `<p style="margin:0 0 10px 0;">${escapeHtml(greeting)}</p>` +
    `<p style="margin:0 0 4px 0;">Here is everything that needs your attention today (${escapeHtml(
      dateText
    )}), combined into one email.</p>` +
    blocksHtml;

  const html = htmlShell({
    preheader,
    eyebrow: 'Daily summary',
    heading: `Your alerts for ${dateText}`,
    bodyHtml,
    ctaLabel: 'Open InternTrack',
    ctaUrl: links.app,
    footerLinks: [{ label: 'Manage notification settings', url: links.settings }],
  });

  const textParts = [
    greeting,
    '',
    `Here is everything that needs your attention today (${dateText}), combined into one email.`,
  ];
  contents.forEach((content) => {
    textParts.push('', `--- ${content.eyebrow}: ${content.heading} ---`, ...content.bodyText);
  });
  textParts.push('', `Open InternTrack: ${links.app}`, `Manage notification settings: ${links.settings}`);

  return { subject, html, text: textParts.join('\n') };
}

function render(templateName, model) {
  const m = model || {};
  switch (templateName) {
    case 'deadline_reminder':
      return composeSingle(m.owner, deadlineReminderContent(m), m.env);
    case 'deadline_missed':
      return composeSingle(m.owner, deadlineMissedContent(m), m.env);
    case 'follow_up':
      return composeSingle(m.owner, followUpContent(m), m.env);
    case 'weekly_digest':
      return composeSingle(m.owner, weeklyDigestContent(m), m.env);
    case 'test_email':
      return composeSingle(m.owner, testEmailContent(m), m.env);
    case 'daily_summary':
      return renderDailySummary(m);
    default:
      throw new Error(`Unknown email template: ${templateName}`);
  }
}

module.exports = {
  DEFAULT_APP_BASE_URL,
  escapeHtml,
  formatDate,
  appLinks,
  render,
  renderDailySummary,
};
