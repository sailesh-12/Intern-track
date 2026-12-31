'use strict';

/**
 * Internship Application Tracker API
 * Catalyst Advanced I/O function (raw-http handler, Node.js 20).
 *
 * Security model:
 *  - Authentication is managed by this function (lib/auth.js): accounts are
 *    stored in the AuthUsers table with scrypt-hashed passwords and sign-in
 *    issues an opaque session token that the client sends in the X-App-Token
 *    header. Every /me, /applications and /dashboard route resolves the caller
 *    from that session on the server. Client-supplied user ids are never
 *    trusted or read.
 *  - Data Store / ZCQL operations run in admin scope but are always scoped with
 *    the server-resolved owner id, so one user can never read or mutate another
 *    user's applications.
 *  - Public routes: GET /health, POST /auth/signup, POST /auth/login,
 *    POST /auth/logout. Everything else requires a valid X-App-Token session.
 */

const catalyst = require('zcatalyst-sdk-node');
const {
  ApiError,
  applyLocalCors,
  sendJson,
  errorPayload,
  readJsonBody,
  normalizePath,
} = require('./lib/http');
const auth = require('./lib/auth');
const {
  istToday,
  serializeApplication,
  serializeHistory,
  buildCreateRecord,
  buildUpdateRecord,
  parseListQuery,
  filterAndSortApplications,
  paginate,
} = require('./lib/domain');
const store = require('./lib/store');
const { computeAnalytics } = require('./lib/analytics');
const notifications = require('./lib/notifications');
const resumes = require('./lib/resumes');
const ask = require('./lib/ask');
const conversations = require('./lib/conversations');
const quickml = require('./lib/quickml');

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

/**
 * Resolves the caller from the X-App-Token session header via the
 * AuthSessions / AuthUsers tables. Throws a 401 ApiError when invalid.
 */
async function resolveIdentity(req, adminApp) {
  const token = auth.getRequestToken(req);
  const { user } = await auth.resolveSession(adminApp, token);
  return user;
}

/** Ensures a resume id supplied on an application belongs to the caller. */
async function assertOwnedResumeSelection(adminApp, ownerId, resumeId) {
  if (!resumeId) return;
  const owned = await store.resumeBelongsToOwner(adminApp, ownerId, String(resumeId));
  if (!owned) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Select one of your own resumes.', [
      { field: 'resumeId', message: 'Choose one of your own resumes.' },
    ]);
  }
}

/* ------------------------------------------------------------------ */
/* Auth handlers (public — no session required)                        */
/* ------------------------------------------------------------------ */

async function handleSignup(req, res, ctx) {
  const body = await readJsonBody(req);
  const result = await auth.signup(ctx.adminApp, body);
  sendJson(res, 201, result);
}

async function handleLogin(req, res, ctx) {
  const body = await readJsonBody(req);
  const result = await auth.login(ctx.adminApp, body);
  sendJson(res, 200, result);
}

async function handleLogout(req, res, ctx) {
  const result = await auth.logout(ctx.adminApp, auth.getRequestToken(req));
  sendJson(res, 200, result);
}

/* ------------------------------------------------------------------ */
/* Route handlers                                                      */
/* ------------------------------------------------------------------ */

async function handleMe(req, res, ctx) {
  sendJson(res, 200, { user: ctx.user });
}

async function handleListApplications(req, res, ctx) {
  const filters = parseListQuery(ctx.query);
  const today = istToday();
  const rows = await store.fetchUserApplications(ctx.adminApp, ctx.user.userId);
  const apps = rows.map((row) => serializeApplication(row, today));
  const filtered = filterAndSortApplications(apps, filters);
  const { items, pagination } = paginate(filtered, filters.page, filters.limit);

  sendJson(res, 200, {
    applications: items,
    pagination,
    filters: {
      search: filters.search,
      status: filters.status,
      priority: filters.priority,
      source: filters.source,
      sort: filters.sort,
      order: filters.order,
    },
  });
}

async function handleCreateApplication(req, res, ctx) {
  const body = await readJsonBody(req);
  const today = istToday();
  const { record, status } = buildCreateRecord(body, today);
  await assertOwnedResumeSelection(ctx.adminApp, ctx.user.userId, record.resume_id);
  const inserted = await store.createApplication(ctx.adminApp, ctx.user.userId, record, status);

  let row = inserted;
  try {
    row = await store.fetchOwnedApplicationRow(ctx.adminApp, ctx.user.userId, inserted.ROWID);
  } catch (err) {
    // Fall back to the insert response if the follow-up read fails.
  }
  const application = serializeApplication(row, today);
  if (status === 'To Apply') {
    // Late-added To Apply entries get their nearest due reminder immediately
    // (the worker dedupes and ignores entries with no due reminder).
    await notifications.queueToApplyCatchUp(ctx.adminApp, ctx.user.userId, application.id);
  }
  sendJson(res, 201, { application }, { Location: `/applications/${application.id}` });
}

async function handleGetApplication(req, res, ctx) {
  const today = istToday();
  const row = await store.fetchOwnedApplicationRow(ctx.adminApp, ctx.user.userId, ctx.params.id);
  const historyRows = await store.fetchUserHistory(ctx.adminApp, ctx.user.userId);
  const application = serializeApplication(row, today);
  const history = store
    .historyRowsForApplication(historyRows, ctx.params.id)
    .map(serializeHistory);

  let resume = null;
  if (application.resumeId) {
    try {
      const resumeRow = await store.fetchOwnedResumeRow(ctx.adminApp, ctx.user.userId, application.resumeId);
      resume = { id: String(resumeRow.ROWID), label: resumeRow.label || '' };
    } catch (err) {
      if (!(err instanceof ApiError)) {
        console.error('handleGetApplication: failed to load linked resume', err && err.message);
      }
    }
  }

  sendJson(res, 200, { application, history, resume });
}

async function handleGetApplicationHistory(req, res, ctx) {
  await store.fetchOwnedApplicationRow(ctx.adminApp, ctx.user.userId, ctx.params.id);
  const historyRows = await store.fetchUserHistory(ctx.adminApp, ctx.user.userId);
  const history = store
    .historyRowsForApplication(historyRows, ctx.params.id)
    .map(serializeHistory);
  sendJson(res, 200, { applicationId: String(ctx.params.id), history });
}

async function handleUpdateApplication(req, res, ctx) {
  const body = await readJsonBody(req);
  const existing = await store.fetchOwnedApplicationRow(ctx.adminApp, ctx.user.userId, ctx.params.id);
  const { updates, statusChange } = buildUpdateRecord(body, existing);
  if (Object.prototype.hasOwnProperty.call(updates, 'resume_id') && updates.resume_id) {
    await assertOwnedResumeSelection(ctx.adminApp, ctx.user.userId, updates.resume_id);
  }
  const updatedRow = await store.updateApplication(
    ctx.adminApp,
    ctx.user.userId,
    existing,
    updates,
    statusChange
  );
  const application = serializeApplication(updatedRow, istToday());
  // Re-arm reminders when an entry moves into To Apply or its deadline changes
  // while it is still To Apply (dedupe keys are scoped to the deadline date).
  const movedToToApply = Boolean(statusChange && statusChange.to === 'To Apply');
  const deadlineChanged = Object.prototype.hasOwnProperty.call(updates, 'deadline_date');
  if (application.status === 'To Apply' && (movedToToApply || deadlineChanged)) {
    await notifications.queueToApplyCatchUp(ctx.adminApp, ctx.user.userId, application.id);
  }
  sendJson(res, 200, { application });
}

async function handleDeleteApplication(req, res, ctx) {
  const row = await store.fetchOwnedApplicationRow(ctx.adminApp, ctx.user.userId, ctx.params.id);
  await store.deleteApplication(ctx.adminApp, ctx.user.userId, row);
  sendJson(res, 200, { deleted: true, id: String(row.ROWID) });
}

async function handleAnalytics(req, res, ctx) {
  const today = istToday();
  const [appRows, historyRows] = await Promise.all([
    store.fetchUserApplications(ctx.adminApp, ctx.user.userId),
    store.fetchUserHistory(ctx.adminApp, ctx.user.userId),
  ]);
  const apps = appRows.map((row) => serializeApplication(row, today));
  const analytics = computeAnalytics(apps, historyRows, today);
  sendJson(res, 200, { analytics });
}

/* ------------------------------------------------------------------ */
/* Notification handlers (owner-scoped via the X-App-Token session)    */
/* ------------------------------------------------------------------ */

async function handleGetNotificationPreferences(req, res, ctx) {
  const preferences = await notifications.getPreferences(ctx.adminApp, ctx.user.userId);
  sendJson(res, 200, { preferences });
}

async function handleUpdateNotificationPreferences(req, res, ctx) {
  const body = await readJsonBody(req);
  const preferences = await notifications.updatePreferences(ctx.adminApp, ctx.user.userId, body);
  sendJson(res, 200, { preferences });
}

async function handleTestEmail(req, res, ctx) {
  // Recipient is always resolved server-side from the session owner's account.
  const result = await notifications.queueTestEmail(ctx.adminApp, ctx.user);
  sendJson(res, 202, result);
}

async function handleNotificationLog(req, res, ctx) {
  const rawLimit = ctx.query.get('limit');
  const requested = rawLimit === null || rawLimit === '' ? notifications.LOG_PAGE_LIMIT : Number(rawLimit);
  const limit = Math.min(Math.max(Number.isFinite(requested) ? Math.floor(requested) : notifications.LOG_PAGE_LIMIT, 1), 50);
  const entries = await notifications.getNotificationLog(ctx.adminApp, ctx.user.userId, limit);
  sendJson(res, 200, { entries, limit });
}

/* ------------------------------------------------------------------ */
/* Resume handlers (owner-scoped via the X-App-Token session)         */
/* ------------------------------------------------------------------ */

async function handleListResumes(req, res, ctx) {
  const [rows, appRows] = await Promise.all([
    store.fetchUserResumes(ctx.adminApp, ctx.user.userId),
    store.fetchUserApplications(ctx.adminApp, ctx.user.userId),
  ]);

  const linkedCounts = new Map();
  for (const app of appRows) {
    if (app.resume_id === null || app.resume_id === undefined || String(app.resume_id) === '') continue;
    const key = String(app.resume_id);
    linkedCounts.set(key, (linkedCounts.get(key) || 0) + 1);
  }

  // selectAll returns ascending ROWID order, so reversing shows newest first.
  const list = rows
    .slice()
    .reverse()
    .map((row) => resumes.serializeResume(row, linkedCounts.get(String(row.ROWID)) || 0));

  sendJson(res, 200, { resumes: list });
}

async function handleUploadResume(req, res, ctx) {
  const upload = await resumes.parseUpload(req);
  const label = resumes.resolveLabel(upload.label, upload.filename);
  resumes.assertPdfBuffer(upload.buffer);

  const extracted = await resumes.extractText(upload.buffer);
  const bucketName = resumes.getBucketName();
  const objectKey = resumes.buildObjectKey(ctx.user.userId, label);
  const bucket = ctx.adminApp.stratus().bucket(bucketName);

  try {
    await bucket.putObject(objectKey, upload.buffer, { contentType: 'application/pdf' });
  } catch (err) {
    console.error('handleUploadResume: Stratus putObject failed:', err && err.message);
    throw new ApiError(502, 'UPLOAD_FAILED', 'Could not store the resume file. Please try again.');
  }

  let row;
  try {
    row = await store.createResume(ctx.adminApp, ctx.user.userId, {
      label,
      objectKey,
      uploadedAt: resumes.formatIstDateTime(new Date()),
      extractedText: extracted.text,
    });
  } catch (err) {
    // Remove the just-uploaded object so a failed insert never leaves an orphan.
    try {
      await bucket.deleteObject(objectKey);
    } catch (cleanupErr) {
      console.error('handleUploadResume: failed to clean up Stratus object:', cleanupErr && cleanupErr.message);
    }
    throw err;
  }

  const payload = { resume: resumes.serializeResume(row, 0) };
  if (extracted.warning) payload.warning = extracted.warning;
  sendJson(res, 201, payload, { Location: `/resumes/${String(row.ROWID)}` });
}

async function handleRenameResume(req, res, ctx) {
  const body = await readJsonBody(req);
  const label = resumes.validateLabel(body && body.label);
  const row = await store.fetchOwnedResumeRow(ctx.adminApp, ctx.user.userId, ctx.params.id);
  const updated = await store.updateResumeLabel(ctx.adminApp, row, label);
  sendJson(res, 200, { resume: resumes.serializeResume(updated) });
}

async function handleDownloadResume(req, res, ctx) {
  const row = await store.fetchOwnedResumeRow(ctx.adminApp, ctx.user.userId, ctx.params.id);
  const bucket = ctx.adminApp.stratus().bucket(resumes.getBucketName());
  let signed;
  try {
    signed = await bucket.generatePreSignedUrl(String(row.object_key), 'GET', {
      expiryIn: String(resumes.DOWNLOAD_URL_EXPIRY_SECONDS),
    });
  } catch (err) {
    console.error('handleDownloadResume: generatePreSignedUrl failed:', err && err.message);
    throw new ApiError(502, 'DOWNLOAD_FAILED', 'Could not prepare the download link. Please try again.');
  }
  const url = signed && (signed.signature || signed.url);
  if (!url) {
    throw new ApiError(502, 'DOWNLOAD_FAILED', 'Could not prepare the download link. Please try again.');
  }
  sendJson(res, 200, {
    url,
    expiresIn: resumes.DOWNLOAD_URL_EXPIRY_SECONDS,
    id: String(row.ROWID),
    label: row.label || '',
  });
}

async function handleDeleteResume(req, res, ctx) {
  const row = await store.fetchOwnedResumeRow(ctx.adminApp, ctx.user.userId, ctx.params.id);
  const id = String(row.ROWID);
  const bucket = ctx.adminApp.stratus().bucket(resumes.getBucketName());

  if (row.object_key) {
    try {
      await bucket.deleteObject(String(row.object_key));
    } catch (err) {
      if (!resumes.isObjectMissingError(err)) {
        console.error('handleDeleteResume: Stratus deleteObject failed:', err && err.message);
        throw new ApiError(502, 'DELETE_FAILED', 'Could not delete the resume file. Please try again.');
      }
    }
  }

  try {
    await store.unlinkResumeFromApplications(ctx.adminApp, ctx.user.userId, id);
  } catch (err) {
    // Applications.resume_id also has ON-DELETE-SET-NULL as a safety net.
    console.error('handleDeleteResume: unlink failed (FK still clears links):', err && err.message);
  }

  await store.deleteResumeRow(ctx.adminApp, row);
  sendJson(res, 200, { deleted: true, id });
}

/* ------------------------------------------------------------------ */
/* Ask-my-applications handlers (owner-scoped via X-App-Token session) */
/* ------------------------------------------------------------------ */

async function handleListConversations(req, res, ctx) {
  const result = await conversations.listConversations(ctx.adminApp, ctx.user.userId);
  sendJson(res, 200, result);
}

async function handleGetConversation(req, res, ctx) {
  const result = await conversations.getConversation(
    ctx.adminApp,
    ctx.user.userId,
    ctx.params.id
  );
  sendJson(res, 200, result);
}

async function handleRenameConversation(req, res, ctx) {
  const body = await readJsonBody(req);
  const result = await conversations.renameConversation(
    ctx.adminApp,
    ctx.user.userId,
    ctx.params.id,
    body ? body.title : undefined
  );
  sendJson(res, 200, result);
}

async function handleDeleteConversation(req, res, ctx) {
  const result = await conversations.deleteConversation(
    ctx.adminApp,
    ctx.user.userId,
    ctx.params.id
  );
  sendJson(res, 200, result);
}

async function handleAsk(req, res, ctx) {
  const body = await readJsonBody(req);
  const result = await conversations.askInConversation({
    adminApp: ctx.adminApp,
    ownerId: ctx.user.userId,
    rawQuestion: body ? body.question : undefined,
    conversationId: body ? body.conversationId : undefined,
    generate: (prompt, options) => quickml.generate(prompt, options),
  });
  sendJson(res, 200, result);
}

async function handleAskUsage(req, res, ctx) {
  const usage = await ask.getUsage(ctx.adminApp, ctx.user.userId);
  sendJson(res, 200, { usage });
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

function decodeParam(value) {
  try {
    return decodeURIComponent(value);
  } catch (e) {
    return value;
  }
}

function resolveRoute(method, path) {
  if (path === '/auth/signup') {
    if (method === 'POST') return { methods: ['POST'], handler: handleSignup, allow: 'POST', public: true };
    return { methods: ['POST'], handler: null, allow: 'POST', public: true };
  }
  if (path === '/auth/login') {
    if (method === 'POST') return { methods: ['POST'], handler: handleLogin, allow: 'POST', public: true };
    return { methods: ['POST'], handler: null, allow: 'POST', public: true };
  }
  if (path === '/auth/logout') {
    if (method === 'POST') return { methods: ['POST'], handler: handleLogout, allow: 'POST', public: true };
    return { methods: ['POST'], handler: null, allow: 'POST', public: true };
  }
  if (path === '/me') {
    return { methods: ['GET'], handler: handleMe, allow: 'GET' };
  }
  if (path === '/applications') {
    if (method === 'GET') return { methods: ['GET', 'POST'], handler: handleListApplications, allow: 'GET, POST' };
    if (method === 'POST') return { methods: ['GET', 'POST'], handler: handleCreateApplication, allow: 'GET, POST' };
    return { methods: ['GET', 'POST'], handler: null, allow: 'GET, POST' };
  }
  if (path === '/dashboard/analytics') {
    return { methods: ['GET'], handler: handleAnalytics, allow: 'GET' };
  }
  if (path === '/notifications/preferences') {
    const allow = 'GET, PUT, PATCH';
    if (method === 'GET') {
      return { methods: ['GET', 'PUT', 'PATCH'], handler: handleGetNotificationPreferences, allow };
    }
    if (method === 'PUT' || method === 'PATCH') {
      return { methods: ['GET', 'PUT', 'PATCH'], handler: handleUpdateNotificationPreferences, allow };
    }
    return { methods: ['GET', 'PUT', 'PATCH'], handler: null, allow };
  }
  if (path === '/notifications/test-email') {
    if (method === 'POST') return { methods: ['POST'], handler: handleTestEmail, allow: 'POST' };
    return { methods: ['POST'], handler: null, allow: 'POST' };
  }
  if (path === '/notifications/log') {
    if (method === 'GET') return { methods: ['GET'], handler: handleNotificationLog, allow: 'GET' };
    return { methods: ['GET'], handler: null, allow: 'GET' };
  }
  if (path === '/resumes') {
    if (method === 'GET') return { methods: ['GET', 'POST'], handler: handleListResumes, allow: 'GET, POST' };
    if (method === 'POST') return { methods: ['GET', 'POST'], handler: handleUploadResume, allow: 'GET, POST' };
    return { methods: ['GET', 'POST'], handler: null, allow: 'GET, POST' };
  }
  if (path === '/ask') {
    if (method === 'POST') return { methods: ['POST'], handler: handleAsk, allow: 'POST' };
    return { methods: ['POST'], handler: null, allow: 'POST' };
  }
  if (path === '/ask/usage') {
    if (method === 'GET') return { methods: ['GET'], handler: handleAskUsage, allow: 'GET' };
    return { methods: ['GET'], handler: null, allow: 'GET' };
  }
  if (path === '/conversations') {
    if (method === 'GET') return { methods: ['GET'], handler: handleListConversations, allow: 'GET' };
    return { methods: ['GET'], handler: null, allow: 'GET' };
  }

  const conversationMatch = path.match(/^\/conversations\/([^/]+)$/);
  if (conversationMatch) {
    const id = decodeParam(conversationMatch[1]);
    const allow = 'GET, PATCH, DELETE';
    if (method === 'GET') {
      return { methods: ['GET', 'PATCH', 'DELETE'], handler: handleGetConversation, allow, params: { id } };
    }
    if (method === 'PATCH') {
      return { methods: ['GET', 'PATCH', 'DELETE'], handler: handleRenameConversation, allow, params: { id } };
    }
    if (method === 'DELETE') {
      return { methods: ['GET', 'PATCH', 'DELETE'], handler: handleDeleteConversation, allow, params: { id } };
    }
    return { methods: ['GET', 'PATCH', 'DELETE'], handler: null, allow, params: { id } };
  }

  const resumeDownloadMatch = path.match(/^\/resumes\/([^/]+)\/download$/);
  if (resumeDownloadMatch) {
    const id = decodeParam(resumeDownloadMatch[1]);
    if (method === 'GET') {
      return { methods: ['GET'], handler: handleDownloadResume, allow: 'GET', params: { id } };
    }
    return { methods: ['GET'], handler: null, allow: 'GET', params: { id } };
  }

  const resumeMatch = path.match(/^\/resumes\/([^/]+)$/);
  if (resumeMatch) {
    const id = decodeParam(resumeMatch[1]);
    const allow = 'PATCH, DELETE';
    if (method === 'PATCH') {
      return { methods: ['PATCH', 'DELETE'], handler: handleRenameResume, allow, params: { id } };
    }
    if (method === 'DELETE') {
      return { methods: ['PATCH', 'DELETE'], handler: handleDeleteResume, allow, params: { id } };
    }
    return { methods: ['PATCH', 'DELETE'], handler: null, allow, params: { id } };
  }

  const historyMatch = path.match(/^\/applications\/([^/]+)\/history$/);
  if (historyMatch) {
    let id;
    try {
      id = decodeURIComponent(historyMatch[1]);
    } catch (e) {
      id = historyMatch[1];
    }
    if (method === 'GET') {
      return { methods: ['GET'], handler: handleGetApplicationHistory, allow: 'GET', params: { id } };
    }
    return { methods: ['GET'], handler: null, allow: 'GET', params: { id } };
  }

  const appMatch = path.match(/^\/applications\/([^/]+)$/);
  if (appMatch) {
    let id;
    try {
      id = decodeURIComponent(appMatch[1]);
    } catch (e) {
      id = appMatch[1];
    }
    const allow = 'GET, PUT, PATCH, DELETE';
    if (method === 'GET') return { methods: ['GET', 'PUT', 'PATCH', 'DELETE'], handler: handleGetApplication, allow, params: { id } };
    if (method === 'PUT' || method === 'PATCH') {
      return { methods: ['GET', 'PUT', 'PATCH', 'DELETE'], handler: handleUpdateApplication, allow, params: { id } };
    }
    if (method === 'DELETE') return { methods: ['GET', 'PUT', 'PATCH', 'DELETE'], handler: handleDeleteApplication, allow, params: { id } };
    return { methods: ['GET', 'PUT', 'PATCH', 'DELETE'], handler: null, allow, params: { id } };
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

module.exports = async (req, res) => {
  const method = String(req.method || 'GET').toUpperCase();

  // Localhost-only CORS headers. Production (Slate) is handled by Catalyst
  // Authorized Domains at the gateway, so no manual headers here.
  applyLocalCors(req, res);
  if (method === 'OPTIONS') {
    if (!res.headersSent) res.writeHead(204);
    res.end();
    return;
  }

  let parsed;
  try {
    parsed = normalizePath(req.url);
  } catch (err) {
    sendJson(res, 400, errorPayload('BAD_REQUEST', 'Invalid request URL.'));
    return;
  }
  const { path, query } = parsed;

  try {
    // Unauthenticated health probe (no user data is returned).
    if (path === '/health' && method === 'GET') {
      sendJson(res, 200, { status: 'ok', service: 'internship_api', time: new Date().toISOString() });
      return;
    }
    if (path === '/health') {
      sendJson(res, 405, errorPayload('METHOD_NOT_ALLOWED', 'Method not allowed.'), { Allow: 'GET' });
      return;
    }

    const route = resolveRoute(method, path);
    if (!route) {
      throw new ApiError(404, 'NOT_FOUND', 'Route not found.');
    }
    if (!route.handler) {
      sendJson(
        res,
        405,
        errorPayload('METHOD_NOT_ALLOWED', `Method ${method} is not allowed for ${path}.`),
        { Allow: route.allow }
      );
      return;
    }

    const adminApp = catalyst.initialize(req, { scope: 'admin' });
    const ctx = {
      adminApp,
      query,
      params: route.params || {},
    };
    if (!route.public) {
      ctx.user = await resolveIdentity(req, adminApp);
    }
    await route.handler(req, res, ctx);
  } catch (err) {
    if (res.writableEnded) return;
    if (err instanceof ApiError) {
      const headers = err.status === 405 && err.allow ? { Allow: err.allow } : {};
      sendJson(res, err.status, errorPayload(err.code, err.message, err.details), headers);
      return;
    }
    console.error('[internship_api] Unhandled error:', err && err.stack ? err.stack : err);
    const upstreamStatus = Number(err && (err.statusCode || err.status));
    if (upstreamStatus === 400) {
      sendJson(
        res,
        400,
        errorPayload('INVALID_DATA', 'The request could not be saved because some values are invalid.')
      );
      return;
    }
    sendJson(
      res,
      500,
      errorPayload('INTERNAL_ERROR', 'Something went wrong on the server. Please try again.')
    );
  }
};
