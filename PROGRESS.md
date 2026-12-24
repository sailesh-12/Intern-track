# PROGRESS.md — InternTrack Email Alerts (SMTP) Feature

Last updated: 2026-12-22 (IST)

## Overall status

**Code: complete. Deployment: done (worker, API, Slate). Crons: enabled with `mode` params and verified by manual trigger. Live SMTP send from the Catalyst runtime: verified (test email `sent`).**

## What is done

### Code
- `functions/notification_worker/lib/mailer.js` — provider abstraction:
  - `smtp` — Gmail SMTP via `nodemailer` (`smtp.gmail.com`, port 465, SSL), credentials from `SMTP_USER` / `SMTP_PASS`.
  - `log` — safe default when `MAIL_PROVIDER` is unset (masked preview, no send).
  - `catalyst-mail` — legacy wrapper, kept for reference, not used.
  - Secret redaction (`redactSecrets`, `maskEmail`, `summarizeMailError`); injectable `transport`/`mailClient` for tests.
- `functions/notification_worker/lib/engine.js` — combined daily email (`daily_summary`), per-milestone dedupe (`batch_item` rows), cross-day dedupe (`daily:<ownerId>:<localDate>`), monthly cap (`MONTHLY_EMAIL_CAP`, default 100, calendar month IST, `0` disables sending), retries up to 3 attempts.
- `functions/notification_worker/lib/templates.js` — `renderDailySummary` (1 item = standalone template; 2+ = stacked sections), HTML + plain text.
- `functions/notification_worker/index.js` — mode dispatch (`hourly_tick`, `weekly_digest`, `immediate`, `test_email`); falls back to `hourly_tick` when `mode` is missing (safety net; crons now carry explicit `mode` params).
- `functions/internship_api/lib/notifications.js` — `VISIBLE_LOG_TYPES` filter (excludes `batch_item` from the alert log), test-email queueing + rate limits.
- `internshipclient/src/pages/Notifications.jsx` — combined-email copy, `daily_summary`/`daily` labels, removed Catalyst Mail verification text.
- `.env.example`, `.gitignore` created.

### Tests
- Worker harness: **14 test groups pass** (`C:\Users\Hp\AppData\Local\Temp\opencode\notif_test\worker_test.js`).
- API module tests pass (`C:\Users\Hp\AppData\Local\Temp\opencode\notif_test\api_test.js`).
- Frontend `npm run build` succeeds (only Vite's chunk-size warning for the lazy Dashboard chunk); ESLint exit 0.
- Local real SMTP send succeeded with Gmail App Password.

### Deployment (Development only)
| Resource | State |
| --- | --- |
| `notification_worker` (Job, node22) | Deployed 2026-12-22 20:14 IST — includes the missing-mode fallback fix |
| `internship_api` (Advanced I/O, node20) | Deployed 2026-12-22 20:15 IST — now serves `/notifications/preferences`, `/notifications/test-email`, `/notifications/log` (previously 404 on the older deployment) |
| Slate `internshipclient` | Build `38384000000005032` **Success** at 2026-12-22 20:17 IST; live site serves the new bundle (`assets/index-DO0ESCg5.js`) |
| `NotificationPool` (Function pool, 512 MB) | Exists |
| Cron `notify_tick_hourly` (`0 * * * *`, `Asia/Kolkata`) | Enabled; `params: { "mode": "hourly_tick" }` |
| Cron `weekly_digest_mon` (`0 8 * * 1`, `Asia/Kolkata`) | Enabled; `params: { "mode": "weekly_digest" }` |

### Cron verification (manual triggers via Job Scheduling)
- `notify_tick_hourly` manual run: job `SUCCESS`, log `[notification_worker] finished {"mode":"hourly_tick",... "errors":0,"mailProvider":"smtp","mailFromConfigured":true}`.
- `weekly_digest_mon` manual run: job `SUCCESS`, log `[notification_worker] finished {"mode":"weekly_digest","summary":{"checkedOwners":2,"sent":0,"failed":0,"skipped":2,...},"errors":0}`.
- Historical failure (fixed): cron runs at 20:00 IST logged `fatal error: Unknown notification job mode: (missing)` because the crons had `params: {}`. Both crons now have the `mode` param set via Catalyst API (`Update_Cron_Job`).

### Live SMTP verification (2026-12-22)
- `SMTP_PASS` was re-entered in Console after the worker redeploy (`SMTP_PASS=set`, `SMTP_USER=set`, `MAIL_FROM_EMAIL=set`, `MAIL_PROVIDER=smtp`).
- An earlier test email at 20:23 IST (before `SMTP_PASS` was restored) failed with `Gmail SMTP credentials are not configured` — expected, recorded in `NotificationLog` as `failed`.
- After `SMTP_PASS` was saved, a `test_email` job (`mode: test_email`, owner `115443000000032027`) was run on the deployed worker: job `SUCCESS`, `NotificationLog` row `115443000000058194` → `status: sent`, `sent_at: 2026-12-22 20:25:19`, `error_message: null`. Outbound Gmail SMTP works from the Catalyst runtime.

## What is pending

| Item | Action |
| --- | --- |
| **Scheduled cron proof** | The crons are enabled and manual triggers succeed (both `hourly_tick` and `weekly_digest` modes logged with `errors: 0`); the next scheduled runs will confirm the schedule end-to-end. Nothing else is outstanding. |

## Known limits / operational notes

- **Deploy wipes Console env vars.** `catalyst deploy` overwrites the function's runtime environment with `env_variables` from `catalyst-config.json`. `SMTP_PASS` is intentionally blank there, so it must be re-entered in Console after every deploy of `notification_worker`. (`SMTP_USER` / `MAIL_FROM_EMAIL` are also blank in `catalyst-config.json`; they were restored via the API and must be re-entered after a deploy too unless added to the config.)
- **Crons need `mode` params.** The Console cron form does not expose a params field in this project. Crons were updated through the Catalyst API (`Update_Cron_Job`) to `params: {"mode": "..."}`. If crons are ever recreated, set the params again or the worker's fallback will run them as `hourly_tick`.
- **Gmail App Password** must come from Google Account → Security → App passwords (2-Step Verification on). Rotate it if it is ever exposed; note that a Catalyst function-config API response displayed env values during verification on 2026-12-22, so rotating the App Password is recommended.
- **API must be deployed before Slate.** The live frontend calls `/notifications/*`; an older `internship_api` deployment returns `404 Route not found` and the Notifications page shows errors.
- **Monthly cap** is calendar month in IST, counted from `NotificationLog.sent_at`; `MONTHLY_EMAIL_CAP=0` disables sending.
- **Combined daily email**: 1 item = standalone template; 2+ items = sections in one HTML shell. Test emails bypass the daily batch but count toward the cap.
- **Catalyst free-tier quotas** are account-wide (roughly 100 emails/month, 10K SELECTs / 5K INSERTs / 1K UPDATEs per month).

## Spam-placement hardening (2026-12-22, later)

- Problem observed: alerts to `sailesh223018@gmail.com` (sent from `saileshkarthikeyan8@gmail.com` via Gmail SMTP) landed in Spam. Auth (SPF/DKIM/DMARC) passes; cause is reputation heuristics (first-time sender→recipient pair, burst of automated HTML messages, "test email" wording, no unsubscribe/auto-generated headers).
- Code changes: `lib/mailer.js` adds `Reply-To`, `Auto-Submitted: auto-generated`, `X-Auto-Response-Suppress: All`, `List-Unsubscribe: <APP_BASE_URL/notifications>`; `lib/templates.js` removes the duplicate "or open <url>" line and rewrites the test email (subject "Your InternTrack email alerts are working", eyebrow "Email check", no "test" wording).
- `catalyst-config.json` now carries `SMTP_USER` and `MAIL_FROM_EMAIL` (non-secret) so deploys no longer wipe them; `SMTP_PASS` still must be re-entered in Console after each worker deploy.
- Worker redeployed with these changes (tests: 14 groups pass). `SMTP_PASS` was empty after the deploy — user needs to re-enter it in Console, then verify inbox placement with a test email.

## Deadline-overdue bug fix (2026-12-24)

- Bug: a To Apply entry with a past deadline (e.g. PayPal — AI/ML engineer intern, deadline 2026-12-23) moved to `Applied` still showed "1 day overdue" in the table, drawer, dashboard KPI ("1 already overdue") and Deadline watch.
- Cause: `serializeApplication` set `deadlinePassed`/`deadlineSoon` for every non-terminal, non-To Apply row, and analytics built `overdueDeadlines`/`upcomingDeadlines` from submitted entries.
- Fix: deadline urgency is now **To Apply only**. Removed `deadlinePassed`/`deadlineSoon` from the serialized application; analytics computes `upcomingDeadlines` (To Apply, 0–7 days left) and `overdueDeadlines` (To Apply, missed) from To Apply rows; table/drawer show the deadline date for applied/closed entries with no overdue/due chip; Deadline watch panel explains it covers To Apply deadlines.
- Tests updated and passing (`api_test.js`, 14 worker groups, frontend build + ESLint). Deployed `internship_api` and Slate on 2026-12-24.

## Test email removed from UI (2026-12-24)

- Removed the "Test email" section/button, cooldown timer and related state/handlers from `internshipclient/src/pages/Notifications.jsx`; removed `sendTestEmail` from `internshipclient/src/lib/api.js`.
- `VISIBLE_LOG_TYPES` in `functions/internship_api/lib/notifications.js` no longer includes `test_email`, so past test-email rows are hidden from **Recent alerts** (data stays in `NotificationLog`).
- Backend route `POST /notifications/test-email` and worker `mode: test_email` remain for manual/ops use but are not referenced by the UI.
- Deployed `internship_api` and Slate; frontend ESLint + build clean, API tests pass.

## Key file map

| File | Purpose |
| --- | --- |
| `functions/notification_worker/lib/mailer.js` | Provider abstraction (`smtp`/`log`/`catalyst-mail`), SMTP transport, redaction |
| `functions/notification_worker/lib/engine.js` | Daily batch, monthly cap, dedupe, all modes |
| `functions/notification_worker/lib/templates.js` | `renderDailySummary` + standalone templates |
| `functions/notification_worker/lib/dates.js` | IST date math, `istMonthRange()` |
| `functions/notification_worker/lib/store.js` | `countSentEmailsInRange`, log queries |
| `functions/notification_worker/index.js` | Mode dispatch, conditional SDK loading |
| `functions/notification_worker/catalyst-config.json` | Deployed non-secret `env_variables` |
| `functions/internship_api/lib/notifications.js` | Test-email queueing, `VISIBLE_LOG_TYPES`, rate limits |
| `internshipclient/src/pages/Notifications.jsx` | Settings UI, test-email button, alert log |
| `README.md` | Setup, env var names, SMTP/app-password steps, deploy, cron schedule, manual checklist |
