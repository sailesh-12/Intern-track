'use strict';

/**
 * Data access layer. Every function takes the admin-scoped Catalyst app and an
 * explicit ownerId (resolved server-side from the authenticated user) and
 * scopes every read/write to that owner. Client supplied owner fields are
 * never read.
 */

const { ApiError } = require('./http');

const APPS_TABLE = 'Applications';
const HISTORY_TABLE = 'ApplicationStatusHistory';
const RESUMES_TABLE = 'Resumes';
const ASK_USAGE_TABLE = 'AskUsage';
const CONVERSATIONS_TABLE = 'Conversations';
const CHAT_MESSAGES_TABLE = 'ChatMessages';
const PAGE_SIZE = 200; // safe margin below ZCQL's 300-row query limit

function escapeSqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function assertRowId(id) {
  const text = String(id === null || id === undefined ? '' : id);
  if (!/^\d{1,30}$/.test(text)) {
    throw new ApiError(404, 'NOT_FOUND', 'Application not found.');
  }
  return text;
}

/** Runs a SELECT with offset pagination and unwraps the table-name key ZCQL adds. */
async function selectAll(adminApp, tableName, whereSql) {
  const zcql = adminApp.zcql();
  const rows = [];
  let offset = 0;

  for (let guard = 0; guard < 500; guard += 1) {
    const query = `SELECT * FROM ${tableName} WHERE ${whereSql} ORDER BY ROWID ASC LIMIT ${offset}, ${PAGE_SIZE}`;
    const batch = await zcql.executeZCQLQuery(query);
    const page = Array.isArray(batch) ? batch.map((entry) => entry[tableName]).filter(Boolean) : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
}

function compareRowIdsAsc(a, b) {
  const left = String(a && a.ROWID !== undefined ? a.ROWID : '');
  const right = String(b && b.ROWID !== undefined ? b.ROWID : '');
  try {
    const x = BigInt(left);
    const y = BigInt(right);
    if (x === y) return 0;
    return x < y ? -1 : 1;
  } catch (e) {
    return left.localeCompare(right);
  }
}

/**
 * Ask usage is tracked as one owner+month row (day_key / day_questions reset
 * logically when the IST date changes; monthly token counters accumulate).
 * Only the authenticated owner's row is ever selected.
 */
async function fetchAskUsageRow(adminApp, ownerId, monthKey) {
  const rows = await selectAll(
    adminApp,
    ASK_USAGE_TABLE,
    `owner_user_id = '${escapeSqlString(ownerId)}' AND month_key = '${escapeSqlString(monthKey)}'`
  );
  if (!rows.length) return null;
  // If a race ever created a duplicate owner+month row, use the oldest one
  // deterministically so limits stay consistent.
  return rows.slice().sort(compareRowIdsAsc)[0];
}

async function createAskUsageRow(adminApp, record) {
  const table = adminApp.datastore().table(ASK_USAGE_TABLE);
  return table.insertRow({
    owner_user_id: String(record.owner_user_id),
    month_key: String(record.month_key),
    day_key: String(record.day_key),
    day_questions: Number(record.day_questions) || 0,
    month_questions: Number(record.month_questions) || 0,
    prompt_tokens: Number(record.prompt_tokens) || 0,
    completion_tokens: Number(record.completion_tokens) || 0,
    total_tokens: Number(record.total_tokens) || 0,
  });
}

async function updateAskUsageRow(adminApp, rowId, updates) {
  const table = adminApp.datastore().table(ASK_USAGE_TABLE);
  return table.updateRow({
    ROWID: String(rowId),
    day_key: String(updates.day_key),
    day_questions: Number(updates.day_questions) || 0,
    month_questions: Number(updates.month_questions) || 0,
    prompt_tokens: Number(updates.prompt_tokens) || 0,
    completion_tokens: Number(updates.completion_tokens) || 0,
    total_tokens: Number(updates.total_tokens) || 0,
  });
}

async function fetchUserApplications(adminApp, ownerId) {
  return selectAll(adminApp, APPS_TABLE, `owner_user_id = '${escapeSqlString(ownerId)}'`);
}

async function fetchUserHistory(adminApp, ownerId) {
  return selectAll(adminApp, HISTORY_TABLE, `owner_user_id = '${escapeSqlString(ownerId)}'`);
}

async function fetchUserResumes(adminApp, ownerId) {
  return selectAll(adminApp, RESUMES_TABLE, `owner_user_id = '${escapeSqlString(ownerId)}'`);
}

function isNotFoundError(err) {
  if (!err) return false;
  const status = err.statusCode || err.status || (err.response && err.response.status);
  if (status === 404) return true;
  const message = String(err.message || '');
  return /not\s*found|no\s+row|does\s+not\s+exist|doesn'?t\s+exist|invalid\s+row/i.test(message);
}

function assertConversationId(id) {
  const text = String(id === null || id === undefined ? '' : id);
  if (!/^\d{1,30}$/.test(text)) {
    throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  }
  return text;
}

/**
 * Loads a single conversation row and enforces ownership. Another user's
 * conversation is reported as 404 so its existence is never revealed.
 */
async function fetchOwnedConversationRow(adminApp, ownerId, id) {
  const rowId = assertConversationId(id);
  const table = adminApp.datastore().table(CONVERSATIONS_TABLE);
  let row;
  try {
    row = await table.getRow(rowId);
  } catch (err) {
    if (isNotFoundError(err)) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
    throw err;
  }
  if (!row || String(row.owner_user_id) !== String(ownerId)) {
    throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  }
  return row;
}

async function fetchUserConversations(adminApp, ownerId) {
  return selectAll(adminApp, CONVERSATIONS_TABLE, `owner_user_id = '${escapeSqlString(ownerId)}'`);
}

async function fetchConversationMessages(adminApp, ownerId, conversationId) {
  const conversation = assertConversationId(conversationId);
  return selectAll(
    adminApp,
    CHAT_MESSAGES_TABLE,
    `owner_user_id = '${escapeSqlString(ownerId)}' AND conversation_id = '${escapeSqlString(conversation)}'`
  );
}

function activityRowTimestamp(row) {
  if (!row || typeof row !== 'object') return null;
  const keys = Object.keys(row);
  const exact = keys.find((key) => /^max\s*\(\s*(?:[A-Za-z0-9_]+\.)?created_at\s*\)$/i.test(key.trim()));
  const fuzzy = exact || keys.find((key) => /max/i.test(key) && /created_at/i.test(key));
  if (fuzzy && row[fuzzy] !== undefined && row[fuzzy] !== null && row[fuzzy] !== '') {
    return row[fuzzy];
  }
  if (row.last_activity_at !== undefined) return row.last_activity_at;
  if (row.lastActivityAt !== undefined) return row.lastActivityAt;
  return null;
}

/**
 * Returns Map<conversationId, latestMessageTimestamp> for the owner in one
 * owner-filtered GROUP BY query over ChatMessages. Falls back to a paginated
 * owner-scoped scan only if the aggregate query mode is unavailable.
 */
async function fetchConversationActivityMap(adminApp, ownerId) {
  const owner = escapeSqlString(ownerId);
  const zcql = adminApp.zcql();
  const query = `SELECT conversation_id, MAX(created_at) FROM ${CHAT_MESSAGES_TABLE} WHERE owner_user_id = '${owner}' GROUP BY conversation_id`;
  let batch = null;
  let lastError = null;
  const runners = ['executeZCQLQuery', 'executeOLAPQuery'];
  for (const method of runners) {
    if (typeof zcql[method] !== 'function') continue;
    try {
      batch = await zcql[method](query);
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (batch !== null) {
    const map = new Map();
    for (const entry of Array.isArray(batch) ? batch : []) {
      const row = entry && entry[CHAT_MESSAGES_TABLE] ? entry[CHAT_MESSAGES_TABLE] : entry;
      if (!row || row.conversation_id === undefined || row.conversation_id === null) continue;
      const timestamp = activityRowTimestamp(row);
      if (timestamp !== null && timestamp !== undefined && String(timestamp) !== '') {
        map.set(String(row.conversation_id), timestamp);
      }
    }
    return map;
  }

  console.error(
    'fetchConversationActivityMap: aggregate query failed; falling back to owner scan:',
    lastError && lastError.message
  );
  const messages = await selectAll(adminApp, CHAT_MESSAGES_TABLE, `owner_user_id = '${owner}'`);
  const map = new Map();
  for (const row of messages) {
    if (row.conversation_id === undefined || row.conversation_id === null) continue;
    const key = String(row.conversation_id);
    const timestamp = row.created_at != null ? row.created_at : row.CREATEDTIME;
    const existing = map.get(key);
    if (!existing || String(timestamp) > String(existing)) map.set(key, timestamp);
  }
  return map;
}

async function createConversation(adminApp, ownerId, { title, applicationId, createdAt }) {
  const table = adminApp.datastore().table(CONVERSATIONS_TABLE);
  const record = {
    owner_user_id: String(ownerId),
    title: String(title),
    created_at: String(createdAt),
  };
  if (applicationId) record.application_id = String(applicationId);
  const inserted = await table.insertRow(record);
  const rowId =
    inserted && inserted.ROWID
      ? String(inserted.ROWID)
      : inserted && inserted.id
        ? String(inserted.id)
        : '';
  if (!rowId) {
    throw new ApiError(500, 'CHAT_SAVE_FAILED', 'Could not save the conversation. Please try again.');
  }
  return {
    ...record,
    ...(inserted && typeof inserted === 'object' ? inserted : {}),
    ROWID: rowId,
    application_id: applicationId ? String(applicationId) : null,
  };
}

async function updateConversationTitle(adminApp, row, title) {
  const id = String(row.ROWID);
  const table = adminApp.datastore().table(CONVERSATIONS_TABLE);
  const updated = await table.updateRow({ ROWID: id, title });
  if (updated && updated.title !== undefined) return { ...row, ...updated, ROWID: id };
  return { ...row, title, ROWID: id };
}

async function updateConversationApplication(adminApp, row, applicationId) {
  const id = String(row.ROWID);
  const table = adminApp.datastore().table(CONVERSATIONS_TABLE);
  const next = applicationId ? String(applicationId) : null;
  const updated = await table.updateRow({ ROWID: id, application_id: next });
  if (updated && updated.ROWID !== undefined) return { ...row, ...updated, ROWID: id };
  return { ...row, application_id: next, ROWID: id };
}

async function createChatMessage(adminApp, ownerId, { conversationId, role, content, createdAt }) {
  const table = adminApp.datastore().table(CHAT_MESSAGES_TABLE);
  const record = {
    owner_user_id: String(ownerId),
    conversation_id: String(conversationId),
    role: String(role),
    content: String(content),
    created_at: String(createdAt),
  };
  const inserted = await table.insertRow(record);
  const rowId =
    inserted && inserted.ROWID
      ? String(inserted.ROWID)
      : inserted && inserted.id
        ? String(inserted.id)
        : '';
  if (!rowId) {
    throw new ApiError(500, 'CHAT_SAVE_FAILED', 'Could not save the chat message. Please try again.');
  }
  return {
    ...record,
    ...(inserted && typeof inserted === 'object' ? inserted : {}),
    ROWID: rowId,
  };
}

async function deleteChatMessageRow(adminApp, row) {
  if (!row || !row.ROWID) return;
  const table = adminApp.datastore().table(CHAT_MESSAGES_TABLE);
  try {
    await table.deleteRow(String(row.ROWID));
  } catch (err) {
    if (isNotFoundError(err)) return;
    throw err;
  }
}

/**
 * Deletes only the conversation row. ChatMessages rows are removed by the
 * ChatMessages.conversation_id FK (ON DELETE CASCADE).
 */
async function deleteConversation(adminApp, row) {
  const table = adminApp.datastore().table(CONVERSATIONS_TABLE);
  try {
    await table.deleteRow(String(row.ROWID));
  } catch (err) {
    if (isNotFoundError(err)) return;
    throw err;
  }
}

/**
 * Loads a single application and enforces ownership.
 * Returns the raw Data Store row (snake_case columns) or throws a 404 ApiError.
 */
async function fetchOwnedApplicationRow(adminApp, ownerId, id) {
  const rowId = assertRowId(id);
  const table = adminApp.datastore().table(APPS_TABLE);
  let row;
  try {
    row = await table.getRow(rowId);
  } catch (err) {
    if (isNotFoundError(err)) throw new ApiError(404, 'NOT_FOUND', 'Application not found.');
    throw err;
  }
  if (!row || String(row.owner_user_id) !== String(ownerId)) {
    // Do not reveal whether a row with this id exists for another user.
    throw new ApiError(404, 'NOT_FOUND', 'Application not found.');
  }
  return row;
}

function assertResumeId(id) {
  const text = String(id === null || id === undefined ? '' : id);
  if (!/^\d{1,30}$/.test(text)) {
    throw new ApiError(404, 'NOT_FOUND', 'Resume not found.');
  }
  return text;
}

/**
 * Loads a single resume row and enforces ownership. Another user's resume is
 * reported as 404 so its existence is never revealed.
 */
async function fetchOwnedResumeRow(adminApp, ownerId, id) {
  const rowId = assertResumeId(id);
  const table = adminApp.datastore().table(RESUMES_TABLE);
  let row;
  try {
    row = await table.getRow(rowId);
  } catch (err) {
    if (isNotFoundError(err)) throw new ApiError(404, 'NOT_FOUND', 'Resume not found.');
    throw err;
  }
  if (!row || String(row.owner_user_id) !== String(ownerId)) {
    throw new ApiError(404, 'NOT_FOUND', 'Resume not found.');
  }
  return row;
}

async function resumeBelongsToOwner(adminApp, ownerId, id) {
  try {
    await fetchOwnedResumeRow(adminApp, ownerId, id);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
}

async function createResume(adminApp, ownerId, { label, objectKey, uploadedAt, extractedText }) {
  const table = adminApp.datastore().table(RESUMES_TABLE);
  const record = {
    owner_user_id: String(ownerId),
    label,
    object_key: objectKey,
    uploaded_at: uploadedAt,
  };
  if (extractedText) record.extracted_text = extractedText;
  const inserted = await table.insertRow(record);
  if (inserted && inserted.ROWID) return inserted;
  if (inserted && inserted.id) return { ...record, ROWID: String(inserted.id) };
  throw new ApiError(500, 'UPLOAD_FAILED', 'Could not save the resume record. Please try again.');
}

async function updateResumeLabel(adminApp, row, label) {
  const id = String(row.ROWID);
  const table = adminApp.datastore().table(RESUMES_TABLE);
  const updated = await table.updateRow({ ROWID: id, label });
  if (updated && updated.label !== undefined) {
    return { ...row, ...updated, ROWID: id };
  }
  try {
    return await table.getRow(id);
  } catch (e) {
    return { ...row, label, ROWID: id };
  }
}

async function deleteResumeRow(adminApp, row) {
  const table = adminApp.datastore().table(RESUMES_TABLE);
  try {
    await table.deleteRow(String(row.ROWID));
  } catch (err) {
    if (isNotFoundError(err)) return;
    throw err;
  }
}

/**
 * Clears resume_id on the owner's applications that point at this resume.
 * The FK also has ON-DELETE-SET-NULL, but clearing explicitly keeps links
 * consistent even if the constraint is unavailable. Best-effort per row.
 */
async function unlinkResumeFromApplications(adminApp, ownerId, resumeId) {
  const target = String(resumeId);
  const apps = await fetchUserApplications(adminApp, ownerId);
  const linked = apps.filter(
    (row) => row.resume_id !== null && row.resume_id !== undefined && String(row.resume_id) === target
  );
  if (!linked.length) return 0;
  const appsTable = adminApp.datastore().table(APPS_TABLE);
  let cleared = 0;
  for (const row of linked) {
    try {
      await appsTable.updateRow({ ROWID: String(row.ROWID), resume_id: null });
      cleared += 1;
    } catch (err) {
      console.error('unlinkResumeFromApplications: failed to clear resume_id on application', String(row.ROWID), err && err.message);
    }
  }
  return cleared;
}

function historyRowsForApplication(historyRows, applicationId) {
  const wanted = String(applicationId);
  return historyRows
    .filter((row) => String(row.application_id) === wanted)
    .sort(compareHistoryRows);
}

function compareHistoryRows(a, b) {
  try {
    const x = BigInt(String(a.ROWID));
    const y = BigInt(String(b.ROWID));
    if (x === y) return 0;
    return x < y ? -1 : 1;
  } catch (e) {
    return String(a.ROWID).localeCompare(String(b.ROWID));
  }
}

async function createApplication(adminApp, ownerId, record, status) {
  const owner = String(ownerId);
  const appsTable = adminApp.datastore().table(APPS_TABLE);
  const inserted = await appsTable.insertRow({ ...record, owner_user_id: owner });
  const id = String(inserted.ROWID);

  try {
    await adminApp.datastore().table(HISTORY_TABLE).insertRow({
      application_id: id,
      owner_user_id: owner,
      previous_status: '',
      new_status: status,
    });
  } catch (err) {
    // The application itself was created; don't fail the request because the
    // initial timeline entry could not be written. Log it for follow-up.
    console.error('createApplication: failed to write initial status history', err && err.message);
  }

  if (inserted && inserted.ROWID && inserted.owner_user_id) return inserted;
  try {
    return await appsTable.getRow(id);
  } catch (e) {
    return { ...record, ROWID: id, owner_user_id: owner };
  }
}

async function updateApplication(adminApp, ownerId, row, updates, statusChange) {
  const id = String(row.ROWID);
  const appsTable = adminApp.datastore().table(APPS_TABLE);
  const updated = await appsTable.updateRow({ ROWID: id, ...updates });

  if (statusChange) {
    try {
      await adminApp.datastore().table(HISTORY_TABLE).insertRow({
        application_id: id,
        owner_user_id: String(ownerId),
        previous_status: statusChange.from,
        new_status: statusChange.to,
      });
    } catch (err) {
      console.error('updateApplication: failed to write status history', err && err.message);
    }
  }

  if (updated && updated.ROWID && updated.company_name !== undefined) return updated;
  try {
    return await appsTable.getRow(id);
  } catch (e) {
    return { ...row, ...updates, ROWID: id, MODIFIEDTIME: new Date().toISOString() };
  }
}

async function deleteApplication(adminApp, ownerId, row) {
  const id = String(row.ROWID);

  // Remove the timeline explicitly (in addition to the ON-DELETE-CASCADE FK)
  // so history never outlives its application even if the FK is unavailable.
  try {
    const historyRows = await fetchUserHistory(adminApp, String(ownerId));
    const ids = historyRowsForApplication(historyRows, id).map((h) => String(h.ROWID));
    const historyTable = adminApp.datastore().table(HISTORY_TABLE);
    for (let i = 0; i < ids.length; i += 100) {
      await historyTable.deleteRows(ids.slice(i, i + 100));
    }
  } catch (err) {
    console.error('deleteApplication: history cleanup failed (cascade may still remove it)', err && err.message);
  }

  const appsTable = adminApp.datastore().table(APPS_TABLE);
  try {
    await appsTable.deleteRow(id);
  } catch (err) {
    if (isNotFoundError(err)) return;
    throw err;
  }
}

module.exports = {
  APPS_TABLE,
  HISTORY_TABLE,
  RESUMES_TABLE,
  ASK_USAGE_TABLE,
  CONVERSATIONS_TABLE,
  CHAT_MESSAGES_TABLE,
  PAGE_SIZE,
  fetchUserApplications,
  fetchUserHistory,
  fetchUserResumes,
  fetchAskUsageRow,
  createAskUsageRow,
  updateAskUsageRow,
  fetchOwnedConversationRow,
  fetchUserConversations,
  fetchConversationMessages,
  fetchConversationActivityMap,
  createConversation,
  updateConversationTitle,
  updateConversationApplication,
  createChatMessage,
  deleteChatMessageRow,
  deleteConversation,
  fetchOwnedApplicationRow,
  fetchOwnedResumeRow,
  resumeBelongsToOwner,
  createResume,
  updateResumeLabel,
  deleteResumeRow,
  unlinkResumeFromApplications,
  historyRowsForApplication,
  createApplication,
  updateApplication,
  deleteApplication,
  isNotFoundError,
};
