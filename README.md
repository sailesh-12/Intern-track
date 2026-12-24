# InternTrack — Internship Application Tracker

A private, per-user internship application tracker built on **Zoho Catalyst** (India DC, Development environment).  
**Live app:** [internshipclient-hmzzpusg.onslate.in](https://internshipclient-hmzzpusg.onslate.in/)

- **Frontend:** React 18 + Vite 5 + Tailwind CSS 3 + Recharts 3 + lucide-react, hosted on Catalyst **Slate**.
- **Backend:** a Catalyst **Advanced I/O** Node.js 20 function (`functions/internship_api`) exposing a small JSON REST API, plus a **Job** function (`functions/notification_worker`, Node.js 22) that sends email alerts.
- **Data:** Catalyst **Data Store** (`Applications`, `ApplicationStatusHistory`, `AuthUsers`, `AuthSessions`, `NotificationPreferences`, `NotificationLog`) queried with ZCQL.
- **Email:** SMTP via `nodemailer` (`smtp.gmail.com`, port 465, SSL), behind the existing provider interface (`MAIL_PROVIDER=smtp`). A `log` mode is the default when unset; `catalyst-mail` is kept for reference. Credentials (`SMTP_USER`, `SMTP_PASS`) come from environment variables only, never hardcoded or logged.
- **Auth:** backend-managed email/password sessions in `functions/internship_api/lib/auth.js`. The React app no longer uses the Catalyst embedded sign-in iframe or Web SDK.

Design language: parchment `#efeadd` surfaces, `#2d3235` ink borders, hard offset shadows, JetBrains Mono body + Space Grotesk headings, with red / orange / yellow / green accents.

---

## Repository layout

```
.
├── catalyst.json                  # Catalyst CLI deploy map (functions + slate)
├── .catalystrc                    # CLI project link (project/env index)
├── functions/
│   ├── internship_api/            # Advanced I/O function (Node.js 20, raw-http)
│   │   ├── catalyst-config.json
│   │   ├── index.js               # Router + handlers (auth, CRUD, analytics)
│   │   └── lib/
│   │       ├── auth.js            # Signup/login/logout/session resolution, scrypt hashing, token hashing
│   │       ├── http.js            # ApiError, JSON responses, localhost CORS, path normalization
│   │       ├── domain.js          # Constants, IST date math, validation, serializers, list query
│   │       ├── store.js           # Paginated ZCQL reads, admin-scoped writes, history rows
│   │       ├── analytics.js       # KPIs, status/priority/source breakdowns, trend, funnel, alerts
│   │       └── notifications.js   # Preferences, visible alert log, rate limits, immediate job queueing (manual test-email API)
│   └── notification_worker/       # Catalyst Job function (Node.js 22) — email alerts
│       ├── catalyst-config.json   # type "job", node22, env vars (APP_BASE_URL, MAIL_PROVIDER, SMTP_USER, blank SMTP_PASS, MAIL_FROM_*, EMAIL_HTML_MODE, MONTHLY_EMAIL_CAP)
│       ├── package.json           # @zcatalyst/auth, @zcatalyst/mail (legacy), nodemailer, zcatalyst-sdk-node
│       ├── index.js               # Job entry point: mode dispatch, SDK wiring, closeWithSuccess/Failure
│       └── lib/
│           ├── dates.js           # IST date math + timezone-aware local hour/weekday helpers
│           ├── store.js           # Owner / application / preference / log queries (paginated)
│           ├── mailer.js          # nodemailer SMTP provider + legacy @zcatalyst/mail/log adapters and payload builder
│           ├── templates.js       # HTML + plain-text email templates (daily summary, reminders, digest, manual test email)
│           └── engine.js          # Reminder engine: hourly tick, weekly digest, daily batch/dedupe, immediate catch-up, manual test email
└── internshipclient/              # Slate-hosted frontend (Vite React SPA)
    ├── index.html                 # Fonts only (no Catalyst Web SDK)
    ├── public/_redirects          # SPA fallback: /* /index.html 200
    ├── tailwind.config.js         # Design tokens (colors, fonts, hard shadows)
    └── src/
        ├── config.js              # API_BASE (VITE_API_BASE override)
        ├── index.css              # Tailwind layers + component classes (btn, panel, field, chip…)
        ├── App.jsx                # Routes: /, /login, /signup, /dashboard, /notifications, /app* → /dashboard
        ├── lib/
        │   ├── api.js             # fetch wrapper; sends X-App-Token; auth + CRUD + analytics + notifications calls
        │   ├── auth.js            # fetchSession + signOut on top of the backend auth API
        │   ├── session.js         # Stores the opaque session token in localStorage
        │   ├── constants.js       # Statuses, priorities, chart colors, sort options
        │   └── format.js          # IST dates, currency (₹), elapsed/deadline helpers
        ├── components/
        │   ├── Chrome.jsx         # Stripe, Dot pattern, Wordmark
        │   └── dashboard/         # Overview KPIs, Charts, ActionLists, ApplicationsPanel,
        │                          # ApplicationFormModal, ApplicationDrawer, ConfirmDialog
        └── pages/                 # Landing, Login, Signup, Dashboard, Notifications
```

---

## Features

- **Landing page** with product overview, workflow, FAQ, and session-aware CTAs.
- **Email sign-up** with backend validation and immediate session; **email/password sign-in**; server-revocable sign-out.
- **Dashboard**
  - Greeting with IST date and a plain-language pipeline summary.
  - Eight KPI cards: total applications, To Apply, Needs applying soon (due within 7 days or missed), interviews reached, offers, response rate, follow-ups due, deadlines within 7 days.
  - Charts: status donut, monthly applications over time, interview funnel (current stage per application), source analytics. Charts and rates only count entries that have an application date.
  - Action lists: **Needs applying soon** (all To Apply roles sorted by deadline, red when ≤3 days or missed), follow-ups due/overdue and **Deadline watch** (To Apply deadlines that are missed or due within 7 days). Deadline urgency applies only while an entry is `To Apply` — after moving to `Applied` (or later/closed) the deadline date stays as reference info with no overdue/due-soon badge.
  - Applications table (desktop) / cards (mobile) with search, status/priority/source filters, sorting, and pagination.
  - Add/edit modal with client-side validation mirroring the server, quick inline status change, detail drawer with full status history, delete confirmation, and toasts.
  - **To Apply stage:** new roles default to `To Apply` and require a deadline. Moving to `Applied` sets the application date to today (still editable). Non-To Apply entries created without a date default to today.
- **Notification settings page (`/notifications`):** toggles for deadline reminders, missed-deadline alerts, follow-up reminders and the weekly digest; send-hour + timezone pickers; and the last 20 alert emails attempted (sent, failed, or sending) with error messages. (The `POST /notifications/test-email` API still exists for manual/ops use, but is not exposed in the UI.)
- **Server-computed dates (IST):** `daysElapsed` since applying (null when no application date), `daysLeftToApply` / `applyingSoon` / `applyUrgent` / `deadlineMissed` for To Apply, `followUpDue` / `followUpOverdueDays`, and `daysToDeadline` (plain day difference to today, kept for sorting/reference; it never marks a submitted entry overdue) — calculated at read time, never stored as stale values.
- **Status history:** every status transition appends a row to `ApplicationStatusHistory` (previous → new); rows are removed when the application is deleted.
- **Email alerts (opt-out per type, all on by default):**
  - Deadline reminders for `To Apply` entries at 7, 3 and 1 days before the deadline, and on the deadline morning (IST). An entry added inside a reminder window gets the nearest missed reminder once, straight away. Reminders stop as soon as the status leaves `To Apply`.
  - One “deadline missed” email the day after the deadline if the entry is still `To Apply`; no further deadline emails for that deadline.
  - Follow-up reminders for `Applied`, `Screening` and `Interview` entries from day 10 after applying, at most once every 7 days per entry.
  - A weekly digest every Monday: status counts, To Apply deadlines in the next 7 days and follow-ups due. Skipped when the account has no entries.
  - Every email is minimal (company, role, dates, app link, turn-off link), has HTML and plain-text versions, and never changes application data.

---

## Data model (Catalyst Data Store)

### `Applications` (table ID `115443000000033003`)

| Column | Purpose |
| --- | --- |
| `company_name`, `role_title` | Required, trimmed strings |
| `status` | `To Apply` (default), `Applied`, `Screening`, `Interview`, `Offer`, `Rejected`, `Withdrawn` |
| `priority_level` | `High`, `Medium`, `Low` |
| `applied_date` | Optional `YYYY-MM-DD`; always empty for `To Apply`; required for submitted entries (defaults to today on create) |
| `follow_up_date`, `deadline_date` | Optional `YYYY-MM-DD`; `deadline_date` is required while status is `To Apply`. Follow-up cannot precede applied date. A deadline before the applied date is allowed (you can apply late to a missed-deadline role). |
| `stipend` | Optional monthly stipend number |
| `source` | Optional, e.g. `LinkedIn`, `Internshala`, `Referral` |
| `contact_name`, `contact_email`, `contact_phone`, `notes` | Optional contact details and notes |
| `owner_user_id` | Server-resolved `AuthUsers.ROWID`; every read/write is filtered by it |
| `CREATEDTIME`, `MODIFIEDTIME` | Managed by Catalyst |

Dates are stored as calendar dates and interpreted in `Asia/Kolkata` (IST). `Rejected` and `Withdrawn` are terminal statuses: follow-up and deadline alerts stop applying to them.

### `ApplicationStatusHistory` (table ID `115443000000034081`)

`application_id` (mandatory FK to `Applications.ROWID`), `owner_user_id`, `previous_status` (empty on creation), `new_status`, `CREATEDTIME`.

The API uses camelCase JSON keys (`companyName`, `roleTitle`, `followUpDate`, `deadlineDate`, …) and also accepts snake_case on write. Required create fields: `companyName`, `roleTitle`, plus `deadlineDate` when status is `To Apply`. `appliedDate` is optional (blank defaults to today for non-To Apply entries; ignored for To Apply).

### `NotificationPreferences` (table ID `115443000000026012`)

One optional row per owner (`owner_user_id`, unique). A missing row means defaults: all four alerts on, `send_time` `08:00`, `timezone` `Asia/Kolkata`, `last_test_sent_at_ms` null. Columns: `deadline_reminders`, `missed_deadline_alerts`, `follow_up_reminders`, `weekly_digest` (boolean), `send_time` (`HH:MM`), `timezone` (IANA name), `last_test_sent_at_ms` (epoch ms, used for test-email cooldown).

### `NotificationLog` (table ID `115443000000022023`)

One row per email attempt plus the dedupe ledger: `owner_user_id`, `application_id` (optional), `notification_type` (`daily_summary`, `batch_item`, `deadline_reminder`, `deadline_missed`, `follow_up`, `weekly_digest`, `test_email`), `milestone` (`7d`, `3d`, `1d`, `0d`, `missed`, `followup`, `digest`, `daily`, `test`), `dedupe_key` (unique), `status` (`sending`, `sent`, `failed`), `attempt_count`, `error_message`, `sent_at` (IST timestamp). Each delivered email is recorded as a `daily_summary` row (or a `test_email` row for the manual API); `batch_item` rows are per-milestone `sending`/`sent`/`failed` ledger entries attached to a daily summary, not separate emails. The worker inserts a `sending` row *before* sending; a duplicate `dedupe_key` means the alert was already claimed and is skipped. Failed rows are retried up to 3 attempts in total.

Dedupe keys: `daily:<ownerId>:<localDate>` (one combined email per owner per local day; the `batch_item` rows reuse the per-item keys below), `deadline:<appId>:<deadlineDate>:<milestone>`, `missed:<appId>:<deadlineDate>`, `followup:<appId>:<appliedDate>:<weekBucket>`, `digest:<ownerId>:<localMondayDate>`, `test:<ownerId>:<requestId>`.

### Dev schema note (2026-12-21)

`Applications.applied_date` was made non-mandatory (column ID `115443000000018069`) and the two notification tables were created in **Development** only. Existing rows were not modified; a pre-change JSON export of `Applications` (1 row), `ApplicationStatusHistory` (13 rows), `AuthUsers` and `AuthSessions` is at `C:\Users\Hp\AppData\Local\Temp\opencode\interntrack-backup-2026-12-21.json`. Production was not touched.

### `AuthUsers` (table ID `115443000000031004`)

`email` (unique, normalized lowercase), `password_hash` + `password_salt` (scrypt, 64-byte key, per-user 16-byte salt), `first_name`, `last_name`, `created_at`. `ROWID` is the user's internal ID used as `owner_user_id`.

### `AuthSessions` (table ID `115443000000024015`)

`token_hash` (unique SHA-256 of the opaque 256-bit session token; raw tokens are never stored), `user_id` (AuthUsers ROWID), `created_at`, `expires_at_ms` (epoch ms). Sessions live for **7 days**, expire lazily on use, and expired rows are cleaned up when a new session is created for that user.

---

## API

Base URL (Development):

```
https://internshiptracker-60101033886.development.catalystserverless.in/server/internship_api/execute
```

The router normalizes paths after both the function base (`/server/internship_api`) and the `/execute` suffix, so `/server/internship_api/me` and `/server/internship_api/execute/me` both work.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Liveness check |
| `POST` | `/auth/signup` | Public | `{ firstName, lastName, email, password }` → `201 { user, token, expiresAt }`; starts a session |
| `POST` | `/auth/login` | Public | `{ email, password }` → `200 { user, token, expiresAt }` |
| `POST` | `/auth/logout` | Public (uses token if present) | Revokes the session sent in `X-App-Token`; idempotent → `{ ok: true }` |
| `GET` | `/me` | Session | Current user `{ user: { id, userId, email, firstName, lastName, fullName } }` |
| `GET` | `/applications` | User | List with `search`, `status`, `priority`, `source`, `sort`, `order`, `page`, `limit`; returns `{ applications, pagination, filters }` |
| `POST` | `/applications` | User | Create; returns `201 { application }` |
| `GET` | `/applications/:id` | User | One application plus its status history `{ application, history }` |
| `PUT` / `PATCH` | `/applications/:id` | User | Partial update; returns `{ application }` |
| `DELETE` | `/applications/:id` | User | Delete application and its history; returns `{ deleted: true, id }` |
| `GET` | `/applications/:id/history` | User | Status timeline for one application |
| `GET` | `/dashboard/analytics` | User | `{ analytics }` — see below |
| `GET` | `/notifications/preferences` | User | `{ preferences: { deadlineReminders, missedDeadlineAlerts, followUpReminders, weeklyDigest, sendTime, timezone, lastTestSentAtMs, updatedAt } }` (defaults when no row exists) |
| `PUT` / `PATCH` | `/notifications/preferences` | User | Partial update of any of the six settings (camelCase or snake_case); returns `{ preferences }`. Creates the owner's row on first save |
| `POST` | `/notifications/test-email` | User | Queues an immediate test email to the signed-in account's own email → `202 { queued, requestId, lastTestSentAtMs, cooldownSeconds, hourlyLimit }`. `429 RATE_LIMITED` (with `details.retryAfterSeconds`) once per 5 min / max 5 per hour; `503 EMAIL_UNAVAILABLE` if the job cannot be queued |
| `GET` | `/notifications/log?limit=` | User | Recently attempted emails, newest first; `limit` defaults to 20 (1–50) → `{ entries: [{ id, applicationId, type, milestone, status, attemptCount, errorMessage, sentAt, createdAt }], limit }` |

**List parameters**

- `sort`: `appliedDate` (default, `desc`), `companyName`, `roleTitle`, `status`, `priority`, `deadlineDate`, `followUpDate`, `stipend`, `createdAt`, `daysElapsed`. `order`: `asc` / `desc`.
- `status`, `priority`: exact match on allowed values. `source`: exact (case-insensitive) match. `search`: case-insensitive substring across company, role, source, contact fields and notes.
- `page` (default 1), `limit` (default 10, max 100). Pagination object: `{ page, limit, total, totalPages, hasNext, hasPrev }`.

**Analytics response**

```
{
  generatedAt, timezone: "Asia/Kolkata", today,
  kpis: { total, active, applied, screening, interviewing, offers, rejected, withdrawn,
          toApply, needsApplyingSoon,          // needsApplyingSoon = To Apply rows due within 7 days or already missed
          offersEver, interviewsEver, responded, followUpsDue, upcomingDeadlines,
          overdueDeadlines, responseRate, interviewRate, offerRate, avgDaysElapsed,
          totalStipend, avgStipend },
  statusBreakdown: [{ status, count, percentage }],          // rates count only entries with an applied date
  priorityBreakdown: [{ priority, count, percentage }],
  applicationsOverTime: [{ month, label, count }],          // last 12 months (applied-date entries only)
  funnel: [{ stage, count, percentage }],                   // Applied → Screening → Interview → Offer (current status at/after stage)
  sourceBreakdown: [{ source, count, percentage, interviews, offers }],
  needsApplyingSoon: [{ id, companyName, roleTitle, status, priority, appliedDate,
                        daysElapsed, deadlineDate, daysLeft, deadlineMissed,
                        applyingSoon, applyUrgent }],       // ALL To Apply entries, sorted by deadline asc
  followUpsDue: [{ id, companyName, roleTitle, status, priority, appliedDate,
                   daysElapsed, followUpDate, daysOverdue }],
  upcomingDeadlines: [{ …, deadlineDate, daysLeft }],       // To Apply entries due within 7 days (not missed)
  overdueDeadlines: [{ …, deadlineDate, daysOverdue }],     // To Apply entries whose deadline has passed
  recentApplications: [ … ]                                  // 5 most recent with an applied date
}
```

Every serialized application also carries To Apply helpers: `daysLeftToApply` (null when missed/absent), `applyingSoon` (deadline within 7 days), `applyUrgent` (within 3 days, including missed), `deadlineMissed` (deadline before today). Deadline urgency exists only for `To Apply` rows: once an entry is `Applied` (or any other status) its `deadlineDate` is plain reference data — no `deadlineSoon`/`deadlinePassed` fields, no overdue chips, and the dashboard's `deadline watch` / `overdueDeadlines` / `upcomingDeadlines` ignore it. `followUpDue` is false for To Apply and terminal rows, and `daysElapsed` is null when there is no applied date.

**Errors** are JSON: `{ error: { code, message, details? } }` with codes such as `UNAUTHENTICATED` (401), `INVALID_CREDENTIALS` (401), `VALIDATION_ERROR` (400), `EMAIL_TAKEN` (409), `TOO_MANY_ATTEMPTS` (429), `RATE_LIMITED` (429), `EMAIL_UNAVAILABLE` (503), `NOT_FOUND` (404), `METHOD_NOT_ALLOWED` (405), `PAYLOAD_TOO_LARGE` / `INVALID_JSON` (4xx). Validation failures return `details` as an array of `{ field, message }` on both application and notification routes; the Notifications page maps that array back into field errors and reads `details.retryAfterSeconds` for `429 RATE_LIMITED`.

**Session header:** all session-protected routes expect `X-App-Token: <token>` (the opaque token returned by signup/login). A custom header is used instead of `Authorization` so Catalyst's gateway does not try to validate it as a Zoho OAuth token.

---

## Email alerts (`notification_worker`)

### Jobs and crons

The worker is a Catalyst **Job** function (`type: "job"`, `node22`, entry `index.js`) that reads all parameters as strings via `jobRequest.getAllJobParams()` and always ends with `context.closeWithSuccess()` / `context.closeWithFailure()`.

| `mode` param | Trigger | What it does |
| --- | --- | --- |
| `hourly_tick` | Cron `notify_tick_hourly` — `CronExpression` `0 * * * *`, timezone `Asia/Kolkata`, job `notify_tick_hourly` in pool `NotificationPool` | For every owner whose local hour (in their saved timezone) equals their `send_time` hour (default `08:00`), evaluates deadline reminders, missed deadlines and follow-ups. Also sends the weekly digest when it is Monday locally for an owner whose digest has not gone out yet. |
| `weekly_digest` | Cron `weekly_digest_mon` — `CronExpression` `0 8 * * 1`, timezone `Asia/Kolkata`, job `weekly_digest_mon` in pool `NotificationPool` | Sends the Monday digest to owners for whom it is Monday in their timezone (IST owners at 08:00; other zones are caught by the hourly tick when their local Monday/hour arrives). |
| `immediate` | Queued by `internship_api` (`notify_immediate`, pool `NotificationPool`, retries 1 / 120 s) when a To Apply entry is created or moved to To Apply / its deadline changes | Runs the reminder check for that one owner + application so late-added entries get the nearest missed reminder once immediately. |
| `test_email` | Queued by `POST /notifications/test-email` for manual/ops use (no UI control) | Sends a sample email to the owner's account address (resolved server-side); recorded in `NotificationLog` but hidden from the Recent alerts API/UI. |

Optional params for manual runs: `owner_user_id=<AuthUsers ROWID>` restricts a tick to one owner; `force=true` bypasses the local-hour gate (hourly tick) or the Monday gate (weekly digest). `force` + `owner_user_id` is the recommended manual smoke test (see below).

### Worker rules

- **Owner scope:** recipients are resolved only from `AuthUsers.email` for the logged-in owner; no email address is ever accepted from the client. The worker only ever reads the owner's own `Applications` and `NotificationPreferences` rows.
- **Deadline reminders** (`To Apply` only): milestone = smallest `t ∈ {0, 1, 3, 7}` with `t >= daysLeft` (IST). Dedupe `deadline:<appId>:<deadlineDate>:<milestone>`; the email shows the actual days left. Late-added entries get exactly one catch-up email for the nearest missed milestone.
- **Missed deadline** (`To Apply` only): one email when `daysLeft === -1` (the day after the deadline); dedupe `missed:<appId>:<deadlineDate>`. Entries already more than a day overdue when added do not get a missed email.
- **Follow-ups:** statuses `Applied`, `Screening`, `Interview` with an applied date and `daysElapsed >= 10`; bucket = `floor((daysElapsed - 10) / 7)`; dedupe `followup:<appId>:<appliedDate>:<bucket>` — so at most once per 7 days per entry.
- **Weekly digest:** status counts (only non-zero statuses, in pipeline order), To Apply deadlines with `0 <= daysLeft <= 7` sorted by deadline, and follow-ups due (follow-up date reached or 10+ days applied). Dedupe `digest:<ownerId>:<localMondayDate>`. No row is written and nothing is sent when the owner has no entries or has the digest switched off.
- **Claim-first delivery:** `NotificationLog` gets a `sending` row (unique `dedupe_key`) before the mail call; a duplicate key means another run already claimed it, so it is skipped. Success → `sent` + `sent_at`; failure → `failed` + truncated error, retried on a later tick while `attempt_count < 3`.
- **Stop conditions:** leaving `To Apply` stops all deadline/missed reminders; switching a toggle off stops future emails of that type (nothing already sent is re-sent); the manual `POST /notifications/test-email` endpoint is rate-limited (5-minute cooldown + 5/hour) and keyed `test:<ownerId>:<requestId>`; test-email rows are excluded from the visible Recent alerts log.
- **Mail payload:** depends on `MAIL_PROVIDER`:
  - `smtp` (current default in Development): Gmail SMTP via `nodemailer` (`smtp.gmail.com`, port 465, SSL). Credentials come from `SMTP_USER` / `SMTP_PASS`; `MAIL_FROM_EMAIL` defaults to `SMTP_USER`. When `EMAIL_HTML_MODE=true` the message is multipart (HTML + plain-text fallback); `false` sends plain-text only.
  - `log`: safe fallback when unset; logs a masked preview and sends nothing.
  - `catalyst-mail` (legacy, unused): `new Mail(authApp).sendMail({ from_email, display_name, to_email, subject, content, html_mode })` — single `content` field, no plain-text part.

### Deliverability (Gmail inbox placement)

SMTP sends from `notification_worker` include `Reply-To` (the sender address), `Auto-Submitted: auto-generated`, `X-Auto-Response-Suppress: All`, and `List-Unsubscribe: <APP_BASE_URL/notifications>` (a real settings page, not a dead one-click endpoint). Emails are multipart (plain text + compact HTML with one CTA link). The manual test-email endpoint's sample uses the subject "Your InternTrack email alerts are working" (no "test" trigger words).

These help, but no header can guarantee inbox placement when sending from a personal Gmail account to another Gmail account with no prior contact history. For the recipient mailbox: mark the first message **Not spam**, add the sender to **Contacts**, and (most reliable) create a Gmail filter for the sender with **Never send it to Spam**. For guaranteed reputation at scale, use a transactional provider on a verified custom domain (SPF/DKIM/DMARC aligned) and swap the `smtp` provider in `lib/mailer.js`.

### Cron parameters (required)

Both crons target `notification_worker` in `NotificationPool`, timezone `Asia/Kolkata`, and **must carry a `mode` job param** (the Catalyst Console cron form does not always expose a params field; set it via the Console job config, the Catalyst API, or MCP `Update_Cron_Job`):

| Cron | Expression | Required `params` |
| --- | --- | --- |
| `notify_tick_hourly` | `0 * * * *` | `{ "mode": "hourly_tick" }` |
| `weekly_digest_mon` | `0 8 * * 1` | `{ "mode": "weekly_digest" }` |

Without `params.mode` the worker logs `Unknown notification job mode: (missing)` and the cron run is marked failed. As a safety net the worker now defaults to `hourly_tick` when `mode` is absent, but always configure the explicit `mode` on each cron.

### Manual setup (Development) — required before real SMTP emails work

1. **Set `MAIL_PROVIDER=smtp`** in `functions/notification_worker/catalyst-config.json` (already set) and provide the Gmail credentials. For local development, create a root `.env` (ignored by git) with `SMTP_USER` / `SMTP_PASS` (a 16-character Google **App Password**, not the account password) and the other worker variables for local harness runs.
2. **Create the Gmail App Password:** Google Account → Security → 2-Step Verification (must be on) → App passwords → generate one for "Mail" and copy the 16 characters.
3. **Set runtime env vars on the deployed function** in Catalyst Console → **Functions → `notification_worker` → Configuration → Environment Variables**: `SMTP_USER`, `SMTP_PASS`, and (optionally) `MAIL_FROM_EMAIL`. `SMTP_PASS` must **never** be put in `catalyst-config.json` or any source file.
4. **Optional** `MAIL_FROM_EMAIL`: defaults to `SMTP_USER` in `smtp` mode because Gmail requires the authenticated account or a verified "Send mail as" alias. Set to any other address only if you have a verified alias in Gmail.
5. **Optional** `MAIL_FROM_NAME`: defaults to `'InternTrack'`.
6. **Optional** `EMAIL_HTML_MODE=false`: sends plain-text only.
7. **Optional** `MONTHLY_EMAIL_CAP=<n>`: calendar-month limit for delivered emails, default 100 (IST month based on `NotificationLog`). Set to `0` to disable all sending.
8. Create the Function job pool `NotificationPool` with memory `512` MB (worker memory must be ≤ pool memory).
9. Deploy the worker, the API and Slate (`catalyst deploy --only functions:notification_worker`, `--only functions:internship_api`, `--only slate`).
10. **Re-check env vars after every deploy:** `catalyst deploy` overwrites the function's runtime env vars with the values from `catalyst-config.json`. `SMTP_USER` and `MAIL_FROM_EMAIL` are kept in `catalyst-config.json` (non-secret) so they survive deploys. `SMTP_PASS` is intentionally blank in that file, so it is reset to empty by every deploy of `notification_worker` — re-enter it in Console afterwards.
11. **Create the crons** (`notify_tick_hourly` and `weekly_digest_mon`) targeting `notification_worker` in `NotificationPool` with the `params.mode` values in the table above, timezone `Asia/Kolkata`.
12. **Manual trigger before relying on crons:** in Catalyst Console (or via MCP `Submit_Cron_Job` / `Create_Immediate_Job`) trigger `notify_tick_hourly` and confirm the function log shows `finished {"mode":"hourly_tick",...}`. Then wait for the next real alert (or trigger an immediate job) and confirm `NotificationLog` shows `sent`.

### Why the combined daily email?

When multiple alert types are due for the same owner on the same local day (deadline reminders, follow-ups, weekly digest), they are now merged into **one email** instead of separate sends. This reduces email volume and is the default behavior across both `hourly_tick` and `weekly_digest` modes. The per-milestone dedupe keys (`deadline:`, `missed:`, `followup:`, `digest:`) still prevent repeats across different days and milestones.

### Email changes

- All alerts due for one owner on the same local day (deadline reminders, missed deadlines, follow-ups, Monday digest) are sent as one combined `daily_summary` email; the owner-local day is deduped by `daily:<ownerId>:<localDate>`.
- When 1 item is due that day, the combined email renders that item's content; when 2+ items are due, each appears as a section in the combined email.
- The manual `POST /notifications/test-email` sample (ops-only, no UI button) bypasses the daily batch but still counts toward the monthly cap; its `test_email` row is hidden from Recent alerts.
- Recipient is always the authenticated owner's email resolved from `AuthUsers` server-side.

### Local tests

The API/worker unit harnesses are ad-hoc scripts kept outside this repository in the local temp folder; update the paths if they move.

```powershell
node --check functions/notification_worker/index.js
node C:\Users\Hp\AppData\Local\Temp\opencode\notif_test\worker_test.js   # 14 worker test groups, fake Data Store + fake mailer
node C:\Users\Hp\AppData\Local\Temp\opencode\notif_test\api_test.js     # serializers, validation, preferences, analytics
```

---

## Security model

1. **Authentication is owned by the backend.** `lib/auth.js` validates input, hashes passwords with Node's `crypto.scrypt` (unique random salt per user, constant-time comparison), and stores only a SHA-256 hash of each opaque session token in `AuthSessions`. Unknown-email logins still run a dummy scrypt so timing does not reveal whether an account exists. Repeated failures are throttled per email per warm instance (10 failures / 10 minutes → `429`).
2. **Caller identity is resolved only on the server.** Every non-public request hashes the `X-App-Token` header, looks up the session, checks expiry, and loads the owning `AuthUsers` row. Client-supplied user IDs are ignored.
3. **Defence in depth on data access.** Data Store/ZCQL calls run in admin scope but every query and write is constrained by the server-resolved owner ID (`owner_user_id` on `Applications`; `owner_user_id` + ownership of the parent application on history rows). A user can never read, update, or delete another user's application; cross-user IDs return `404 NOT_FOUND`.
4. **Frontend session handling.** Sign-in/sign-up responses store the opaque token in `localStorage` (`interntrack.session_token`) via `lib/session.js`; `lib/api.js` attaches it as `X-App-Token`. Sign-out calls `POST /auth/logout` to delete the session row, clears the token, and navigates to `/login`. Because nothing is cookie/iframe-based, signing in as a different account after sign-out always uses only that account's token and data. A `401` clears the token and redirects to `/login`.
5. **CORS.** The Slate origin `internshipclient-hmzzpusg.onslate.in` is registered as an authorized domain on the project so the Catalyst gateway emits CORS headers (verified: preflight allows `x-app-token` and `content-type`). The function itself only emits CORS headers for localhost development and never uses wildcard origins.
6. **Production hardening still recommended:** rate limiting is in-memory per warm instance; for production, move it to a shared store (e.g. Catalyst Cache/Data Store), add email verification/password reset, and consider serving the SPA and API under one site so the token can live in an HttpOnly cookie.

> Existing applications created under the earlier Catalyst app-user identity are not visible to new `AuthUsers` accounts because the owner IDs differ. Accounts created through the new `/signup` flow start with a clean tracker.

---

## Frontend routes

| Route | Page |
| --- | --- |
| `/` | Landing (session-aware nav/CTAs) |
| `/login` | Native email/password form calling `POST /auth/login` |
| `/signup` | Native sign-up form calling `POST /auth/signup` |
| `/dashboard` | The tracker (requires a valid session token) |
| `/notifications` | Notification settings and last 20 alert attempts (requires a session) |
| `/app`, `/app/*` | Legacy redirect guard → `/dashboard` |

Client-side routing is served through Slate's SPA fallback (`public/_redirects`: `/* /index.html 200`). The dashboard chunk is lazy-loaded so the landing page doesn't download Recharts.

### Environment variables

| Variable | Where | Default | Description |
| --- | --- | --- | --- |
| `VITE_API_BASE` | Frontend build time (`internshipclient/.env*` or shell) | `https://internshiptracker-60101033886.development.catalystserverless.in/server/internship_api/execute` | Frontend API base URL. |
| `MAIL_PROVIDER` | `notification_worker` env (`catalyst-config.json`) | `log` when unset (Development config sets `smtp`) | Mail transport: `smtp` (Gmail SMTP via nodemailer), `log` (preview only, no send), or `catalyst-mail` (legacy). |
| `SMTP_USER` | `notification_worker` env (`catalyst-config.json`) | set in config | Gmail address owning the App Password. Non-secret; kept in `catalyst-config.json` so deploys don't wipe it. |
| `SMTP_PASS` | `notification_worker` env (Console only) | _(blank in config)_ | Gmail 16-character App Password. Never stored in `catalyst-config.json` or source files; set it in Catalyst Console → `notification_worker` → Configuration → Environment Variables. **Re-enter after every deploy** because `catalyst deploy` resets Console-only values to the (blank) value in `catalyst-config.json`. |
| `MAIL_FROM_EMAIL` | `notification_worker` env (`catalyst-config.json`) | falls back to `SMTP_USER` in smtp mode | Sender address. In `smtp` mode it defaults to the `SMTP_USER` address. Set to a verified alias if different; non-secret, kept in config so deploys don't wipe it. |
| `MAIL_FROM_NAME` | `notification_worker` env | `InternTrack` | Sender display name. |
| `EMAIL_HTML_MODE` | `notification_worker` env | `true` | `true` → multipart HTML + plain-text (SMTP); `false` → plain-text only. |
| `MONTHLY_EMAIL_CAP` | `notification_worker` env | `100` | Calendar-month cap for delivered emails (IST). `0` disables sending. |
| `APP_BASE_URL` | `notification_worker` env | `https://internshipclient-hmzzpusg.onslate.in` | Used for dashboard and turn-off links in emails. |
| `NOTIFICATION_FUNCTION_NAME` | `internship_api` env (optional) | `notification_worker` | Job function name. |
| `NOTIFICATION_JOBPOOL_NAME` | `internship_api` env (optional) | `NotificationPool` | Job pool name. |

`internship_api` needs no other runtime env. It submits jobs through `adminApp.jobScheduling().job().submitJob(...)`; if the job pool or worker is missing, the test-email endpoint returns `503 EMAIL_UNAVAILABLE` and To Apply catch-up queueing fails soft (logged, request still succeeds).

---

## Local development

Prerequisites: Node.js 20+ (the deployed function targets `node20`), npm, and the Catalyst CLI logged into the org.

```powershell
# Frontend
cd internshipclient
npm install
npm run dev          # Vite dev server
npm run build        # production build into dist/

# Backend: syntax checks
node --check functions/internship_api/index.js
node --check functions/notification_worker/index.js

# Worker unit tests (local harness scripts kept outside this repo)
node C:\Users\Hp\AppData\Local\Temp\opencode\notif_test\worker_test.js
node C:\Users\Hp\AppData\Local\Temp\opencode\notif_test\api_test.js
```

The frontend no longer loads the Catalyst Web SDK, so plain `npm run dev` works for UI work; API calls from localhost origins are accepted by the function's localhost-only CORS branch. `functions/notification_worker` targets Node.js 22; local runs need `nodemailer` installed and the `@zcatalyst/mail` dependency is only used by the legacy provider.

### Deploying (Development only)

```powershell
# from the repository root
catalyst deploy --only functions:notification_worker   # job function (node22)
catalyst deploy --only functions:internship_api        # backend API function
catalyst deploy --only slate                           # frontend (internshipclient)
```

`catalyst.json` maps the `internship_api` and `notification_worker` function targets and the `internshipclient` Slate app (whose source is `internshipclient/`). Never pass `--production` for this project. Slate serves HTML with a long cache lifetime, so hard-refresh (or cache-bust) after deploying the frontend.

**Deploy order and env vars:** deploy `notification_worker`, then re-enter `SMTP_PASS` in Console → `notification_worker` → Configuration → Environment Variables (the deploy resets it to the blank value in `catalyst-config.json`; `SMTP_USER` and `MAIL_FROM_EMAIL` are kept in the config and survive). Deploy `internship_api` before (or together with) Slate — the Notifications page calls `/notifications/*`, which return `404 Route not found` on an older API deployment. After the first deploy, create the `NotificationPool` job pool and the two crons described under **Email alerts → Manual setup**.

---

## Catalyst project facts (Development)

| Item | Value |
| --- | --- |
| Project | `InternshipTracker` — ID `115443000000018034` |
| Org / Development env | `60101033886` (India DC, `console.catalyst.zoho.in`) |
| Function | `internship_api` — Advanced I/O, Node 20, ID `115443000000028006` |
| Function URL | `https://internshiptracker-60101033886.development.catalystserverless.in/server/internship_api` |
| Job function | `notification_worker` — Job, Node 22, `functions/notification_worker` (deployed on approval) |
| Job pool | `NotificationPool` (Function pool, memory `512` MB) — create before queueing jobs |
| Crons | `notify_tick_hourly` (`0 * * * *`, mode `hourly_tick`), `weekly_digest_mon` (`0 8 * * 1`, mode `weekly_digest`), timezone `Asia/Kolkata` |
| Data Store tables | `Applications` `115443000000033003`, `ApplicationStatusHistory` `115443000000034081`, `AuthUsers` `115443000000031004`, `AuthSessions` `115443000000024015`, `NotificationPreferences` `115443000000026012`, `NotificationLog` `115443000000022023` |
| Mail service | SMTP via nodemailer (`smtp.gmail.com`, port 465, SSL), selected with `MAIL_PROVIDER=smtp` in `catalyst-config.json` and env vars `SMTP_USER`/`SMTP_PASS` (Gmail App Password). A `log` mode is the default when unset; `catalyst-mail` is kept for reference. Monthly cap configurable via `MONTHLY_EMAIL_CAP` env var, default 100 emails per calendar month (IST). Email sender defaults to `SMTP_USER` in smtp mode; verified alias may be set via `MAIL_FROM_EMAIL`. |
| Slate app | `internshipclient` → `https://internshipclient-hmzzpusg.onslate.in/` |
| Catalyst app auth (legacy) | Embedded auth still exists in the project but is unused by the app; `AuthUsers` / `AuthSessions` now back InternTrack logins |
| Authorized CORS origin | `internshipclient-hmzzpusg.onslate.in` (ID `115443000000028010`) |

### Auth notes

- Accounts are created in `AuthUsers` by `POST /auth/signup` and are usable immediately (no email confirmation step in the current dev build).
- Passwords must be 8–128 characters with at least one letter and one number; emails are normalized to lowercase and unique.
- There is no password-reset flow yet. `AuthUsers` rows are managed in Data Store.
- New auth code does not depend on Catalyst app-user auth, `getCurrentUser()`, or the Web SDK.

---

## Testing checklist

- `GET /server/internship_api/health` → `200 { status: "ok" }`.
- `POST /auth/signup` → `201` with `{ user, token, expiresAt }`; duplicate email → `409 EMAIL_TAKEN`; weak password → `400 VALIDATION_ERROR`.
- `POST /auth/login` with the wrong password → `401 INVALID_CREDENTIALS`; correct password → `200` with a new token.
- Protected endpoints without `X-App-Token` or with a bad token → `401 UNAUTHENTICATED`.
- After sign-in: `/dashboard` loads KPIs/charts, create → edit → quick status → history timeline → delete.
- Filters/search/sort/pagination update the list and the URL-encoded query sent to the API.
- Sign out → `/login`; sign in as a second account → only the second account's applications are visible; refreshing keeps the second account signed in.
- `POST /auth/logout` revokes only the token that was sent; that token then returns `401`.

**To Apply & dashboard**

- Create without choosing a status → saved as `To Apply`; omitting the deadline → `400 VALIDATION_ERROR` on `deadlineDate`; an applied date sent with To Apply is ignored.
- To Apply row shows “Not applied yet”, deadline chip “X days left to apply” (red when ≤3) or “Deadline missed”, and appears in **Needs applying soon** sorted by deadline (missed/urgent first).
- KPIs: `To apply` counts all To Apply rows; `Needs applying soon` counts To Apply rows due within 7 days or already missed. Charts, rates and deadline watch ignore To Apply rows.
- Move To Apply → Applied with a blank date → server stores today; date remains editable; changing status back to To Apply clears the applied date and requires a deadline.
- Existing entry (`RazorPay` / Frontend engineer, applied `2026-12-20`) is unchanged: still `Applied` with the same dates.

**Notifications**

- `GET /notifications/preferences` with a fresh account → defaults (all on, `08:00`, `Asia/Kolkata`, `lastTestSentAtMs: null`).
- Save toggles/time/timezone from `/notifications` → `PUT` returns updated preferences; reload persists; invalid time/timezone → `400 VALIDATION_ERROR` with field messages shown inline.
- The `/notifications` page shows no test-email button; its **Recent alerts** list shows only real alert emails (deadline reminder, deadline missed, follow-up, weekly digest, daily summary) — `test_email` rows are hidden from the log API.
- The `POST /notifications/test-email` API endpoint still works for manual/ops use (rate-limited 1 per 5 min, 5 per hour → `429 RATE_LIMITED`; cap reached → recorded as a failed `test_email` row, not shown in the UI log).

**Worker / email lifecycle** (also covered by `worker_test.js`)

- To Apply deadline at 7/3/1/0 days → one reminder per milestone in the owner's send hour; re-running the tick sends nothing (dedupe); moving out of To Apply stops reminders.
- Late-added entry with deadline in 2 days → one immediate catch-up email for the 3-day milestone; already-missed entry → no missed email if more than a day overdue.
- Deadline passes while still To Apply → exactly one `deadline_missed` email the next day, none after.
- Applied/Screening/Interview entry at day 10 → follow-up; next follow-up no earlier than day 17; terminal statuses never get follow-ups.
- Monday digest contains non-zero status counts, To Apply deadlines within 7 days and follow-ups due; empty accounts are skipped; running the Monday cron and the hourly tick the same day sends one digest.
- Moved/different timezones: an owner outside IST receives emails at their local `send_time` and on their local Monday.

### Known limitations / notes

- Follow-ups apply only to active submitted statuses (`Applied`, `Screening`, `Interview`) that have an applied date; `To Apply` and terminal statuses (`Rejected`, `Withdrawn`) never get follow-ups. Deadline urgency (chips, dashboard `upcomingDeadlines`/`overdueDeadlines`, Deadline watch) and missed-deadline emails apply only while status is `To Apply`; applied/closed entries keep `deadlineDate` as plain reference data only.
- The account-wide monthly email cap is configurable via `MONTHLY_EMAIL_CAP` (default 100 per calendar month in IST). Sent emails are counted from `NotificationLog` (`daily_summary` + `test_email` rows). When the cap is reached, scheduled and immediate emails are skipped; manual test emails are recorded as failed with the cap reason (`test_email` rows stay hidden from the Recent alerts UI/API).
- The combined daily email merges all alerts (deadline reminders, missed deadlines, follow-ups, weekly digest) due for one owner on one local day into a single `daily_summary` email. Per-milestone dedupe keys (`deadline:`, `missed:`, `followup:`, `digest:`) are still claimed as `batch_item` rows to prevent repeats across different days and milestones. Manual test emails bypass the daily batch but count toward the monthly cap.
- `@zcatalyst/mail` supports only one `content` field + `html_mode`, so the legacy provider sends as either HTML or plain text (not multipart). SMTP via nodemailer sends multipart HTML + plain-text fallback when `EMAIL_HTML_MODE=true` (the default), and plain-text only when `false`.
- The alert log endpoint returns only rows with `notification_type` in `daily_summary`, `deadline_reminder`, `deadline_missed`, `follow_up`, `weekly_digest` (visible types). `batch_item` and `test_email` rows are excluded from the UI log.
- The test-email hourly guard reads the latest 20 `test_email` rows for the owner directly from `NotificationLog`, while the 5-minute cooldown is enforced from `NotificationPreferences.last_test_sent_at_ms`.
- Catalyst free-tier quotas are account-wide (roughly 100 emails/month, 10k SELECTs / 5k INSERTs / 1k UPDATEs per month); the hourly tick only processes owners whose local hour matches their send time, and the worker queries per owner conservatively.
- To Apply catch-up and test-email jobs are queued through Job Scheduling; if `NotificationPool`/the worker is not deployed, `POST /notifications/test-email` returns `503 EMAIL_UNAVAILABLE` and catch-up queueing is skipped with a log warning.
- The build emits Vite's chunk-size warning for the lazy dashboard chunk (Recharts); it does not affect behavior.
- Login throttling is in-memory per function instance, and the session token is kept in `localStorage` (not an HttpOnly cookie) because frontend and API are on different origins. Add email verification, password reset, and shared throttling before a real production launch.
- Applications created under the earlier Catalyst app-user auth are not linked to new `AuthUsers` accounts.
- Custom domain, production auth rules, and transactional email branding are out of scope for this development build.
