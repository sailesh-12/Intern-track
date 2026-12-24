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

async function fetchUserApplications(adminApp, ownerId) {
  return selectAll(adminApp, APPS_TABLE, `owner_user_id = '${escapeSqlString(ownerId)}'`);
}

async function fetchUserHistory(adminApp, ownerId) {
  return selectAll(adminApp, HISTORY_TABLE, `owner_user_id = '${escapeSqlString(ownerId)}'`);
}

function isNotFoundError(err) {
  if (!err) return false;
  const status = err.statusCode || err.status || (err.response && err.response.status);
  if (status === 404) return true;
  const message = String(err.message || '');
  return /not\s*found|no\s+row|does\s+not\s+exist|doesn'?t\s+exist|invalid\s+row/i.test(message);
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
  PAGE_SIZE,
  fetchUserApplications,
  fetchUserHistory,
  fetchOwnedApplicationRow,
  historyRowsForApplication,
  createApplication,
  updateApplication,
  deleteApplication,
  isNotFoundError,
};
