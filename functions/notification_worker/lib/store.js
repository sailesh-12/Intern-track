'use strict';

/**
 * Data access for notification_worker.
 * Runs with an admin-scoped Catalyst app, but every query is either a full
 * system sweep (cron ticks over all owners) or explicitly scoped to the owner
 * id stored on the job / resolved from AuthUsers. Recipients are never taken
 * from job params — they are always read from AuthUsers here.
 */

const { escapeSqlString } = require('./dates');

const USERS_TABLE = 'AuthUsers';
const APPS_TABLE = 'Applications';
const PREFS_TABLE = 'NotificationPreferences';
const LOG_TABLE = 'NotificationLog';

const PAGE_SIZE = 200;

function unwrapRows(batch, tableName) {
  if (!Array.isArray(batch)) return [];
  return batch.map((entry) => (entry && entry[tableName] ? entry[tableName] : null)).filter(Boolean);
}

async function getPagedRows(app, tableName) {
  const table = app.datastore().table(tableName);
  const rows = [];
  let nextToken;
  for (let guard = 0; guard < 100; guard += 1) {
    const page = await table.getPagedRows({ nextToken, maxRows: PAGE_SIZE });
    const data = (page && page.data) || [];
    rows.push(...data);
    if (!page || !page.more_records || !page.next_token) break;
    nextToken = page.next_token;
  }
  return rows;
}

async function selectAll(app, tableName, whereSql, maxPages = 50) {
  const zcql = app.zcql();
  const rows = [];
  let offset = 0;
  for (let guard = 0; guard < maxPages; guard += 1) {
    const query = `SELECT * FROM ${tableName} WHERE ${whereSql} ORDER BY ROWID ASC LIMIT ${offset}, ${PAGE_SIZE}`;
    const batch = await zcql.executeZCQLQuery(query);
    const page = unwrapRows(batch, tableName);
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
}

function isNotFoundError(err) {
  if (!err) return false;
  const status = err.statusCode || err.status || (err.response && err.response.status);
  if (status === 404) return true;
  const message = String(err.message || '');
  return /not\s*found|no\s+row|does\s+not\s+exist|does\s*not\s+exist|doesn'?t\s+exist|invalid\s+row/i.test(message);
}

function isUniqueViolation(err) {
  if (!err) return false;
  const status = err.statusCode || err.status || (err.response && err.response.status);
  if (status === 409) return true;
  const message = String(err.message || '');
  return /duplicate|unique|already\s+exists/i.test(message);
}

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

/** All accounts (only the fields needed for addressing mail). */
async function listUsers(app) {
  return getPagedRows(app, USERS_TABLE);
}

async function getUserById(app, ownerId) {
  const id = String(ownerId === null || ownerId === undefined ? '' : ownerId);
  if (!/^\d{1,30}$/.test(id)) return null;
  try {
    return await app.datastore().table(USERS_TABLE).getRow(id);
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Preferences                                                         */
/* ------------------------------------------------------------------ */

async function listPreferences(app) {
  return getPagedRows(app, PREFS_TABLE);
}

async function findPreferencesByOwner(app, ownerId) {
  const zcql = app.zcql();
  const query = `SELECT * FROM ${PREFS_TABLE} WHERE owner_user_id = '${escapeSqlString(ownerId)}' LIMIT 1`;
  const batch = await zcql.executeZCQLQuery(query);
  return unwrapRows(batch, PREFS_TABLE)[0] || null;
}

/* ------------------------------------------------------------------ */
/* Applications                                                        */
/* ------------------------------------------------------------------ */

async function listOwnerApplications(app, ownerId) {
  return selectAll(app, APPS_TABLE, `owner_user_id = '${escapeSqlString(ownerId)}'`);
}

/** Loads one application and enforces that it belongs to ownerId. */
async function getApplicationForOwner(app, ownerId, applicationId) {
  const id = String(applicationId === null || applicationId === undefined ? '' : applicationId);
  if (!/^\d{1,30}$/.test(id)) return null;
  let row;
  try {
    row = await app.datastore().table(APPS_TABLE).getRow(id);
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
  if (!row || String(row.owner_user_id) !== String(ownerId)) return null;
  return row;
}

/* ------------------------------------------------------------------ */
/* NotificationLog                                                     */
/* ------------------------------------------------------------------ */

/** Existing log rows for the given dedupe keys (max 300 rows per query). */
async function findLogsByDedupeKeys(app, dedupeKeys) {
  const keys = Array.from(new Set((dedupeKeys || []).map((k) => String(k)).filter(Boolean)));
  const rows = [];
  const zcql = app.zcql();
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    const list = chunk.map((key) => `'${escapeSqlString(key)}'`).join(', ');
    const query = `SELECT * FROM ${LOG_TABLE} WHERE dedupe_key IN (${list}) LIMIT 0, 300`;
    const batch = await zcql.executeZCQLQuery(query);
    rows.push(...unwrapRows(batch, LOG_TABLE));
  }
  return rows;
}

/** Counts delivered emails of the given types whose IST `sent_at` falls in [startIst, endIst). */
async function countSentEmailsInRange(app, types, startIst, endIst) {
  const list = Array.from(new Set((types || []).map((type) => String(type)).filter(Boolean)));
  if (!list.length) return 0;
  const quoted = list.map((type) => `'${escapeSqlString(type)}'`).join(', ');
  const query =
    `SELECT COUNT(ROWID) AS cnt FROM ${LOG_TABLE} WHERE status = 'sent' ` +
    `AND notification_type IN (${quoted}) ` +
    `AND sent_at >= '${escapeSqlString(startIst)}' AND sent_at < '${escapeSqlString(endIst)}'`;
  const batch = await app.zcql().executeZCQLQuery(query);
  const rows = unwrapRows(batch, LOG_TABLE);
  if (!rows.length) return 0;
  const row = rows[0];
  const raw =
    row.cnt !== undefined && row.cnt !== null
      ? row.cnt
      : row['COUNT(ROWID)'] !== undefined
        ? row['COUNT(ROWID)']
        : Object.values(row)[0];
  const count = Number(raw);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

async function deleteLogRow(app, rowId) {
  return app.datastore().table(LOG_TABLE).deleteRow(String(rowId));
}

async function insertLogRow(app, row) {
  const record = {
    owner_user_id: String(row.owner_user_id),
    notification_type: row.notification_type,
    dedupe_key: row.dedupe_key,
    status: row.status,
    attempt_count: row.attempt_count,
  };
  if (row.application_id) record.application_id = String(row.application_id);
  if (row.milestone) record.milestone = String(row.milestone);
  return app.datastore().table(LOG_TABLE).insertRow(record);
}

async function updateLogRow(app, rowId, updates) {
  return app.datastore().table(LOG_TABLE).updateRow({ ROWID: String(rowId), ...updates });
}

module.exports = {
  USERS_TABLE,
  APPS_TABLE,
  PREFS_TABLE,
  LOG_TABLE,
  listUsers,
  getUserById,
  listPreferences,
  findPreferencesByOwner,
  listOwnerApplications,
  getApplicationForOwner,
  findLogsByDedupeKeys,
  countSentEmailsInRange,
  deleteLogRow,
  insertLogRow,
  updateLogRow,
  isNotFoundError,
  isUniqueViolation,
};
