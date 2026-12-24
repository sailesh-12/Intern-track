'use strict';

/**
 * Backend-managed authentication for InternTrack.
 *
 * Design:
 *  - Accounts live in the `AuthUsers` Data Store table. Passwords are never
 *    stored in plain text: each password is hashed with scrypt using a unique
 *    random salt per user and compared with timingSafeEqual.
 *  - Sign-in creates a random, opaque session token (256 bits). Only the
 *    SHA-256 hash of the token is persisted (in `AuthSessions`); the raw token
 *    is returned to the client once and sent back on every request in the
 *    `X-App-Token` header.
 *  - Sessions expire after SESSION_TTL_MS and are revoked immediately on
 *    sign-out (the session row is deleted).
 *
 * This replaces the Catalyst embedded-auth iframe flow, so there is no SDK
 * cookie/iframe state to get stuck when switching accounts.
 */

const crypto = require('crypto');
const { ApiError } = require('./http');

const AUTH_USERS_TABLE = 'AuthUsers';
const AUTH_SESSIONS_TABLE = 'AuthSessions';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const NAME_MAX = 100;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function escapeSqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function isNotFoundError(err) {
  if (!err) return false;
  const status = err.statusCode || err.status || (err.response && err.response.status);
  if (status === 404) return true;
  const message = String(err.message || '');
  return /not\s*found|no\s+row|does\s+not\s+exist|doesn'?t\s+exist|invalid\s+row/i.test(message);
}

function isUniqueViolation(err) {
  if (!err) return false;
  const message = String(err.message || '');
  return /duplicate|unique|already\s+exists/i.test(message);
}

/* ------------------------------------------------------------------ */
/* Password hashing                                                    */
/* ------------------------------------------------------------------ */

function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scryptAsync(password, salt)).toString('hex');
  return { hash, salt };
}

// Fixed salt/hash used to equalise work when an email is not registered.
const DUMMY_SALT = '00000000000000000000000000000000';
const DUMMY_HASH = '00'.repeat(SCRYPT_KEYLEN);

async function verifyPassword(password, salt, expectedHashHex) {
  let expected;
  try {
    expected = Buffer.from(String(expectedHashHex || ''), 'hex');
  } catch (e) {
    expected = null;
  }
  if (!expected || expected.length !== SCRYPT_KEYLEN) return false;
  const actual = await scryptAsync(password, String(salt || ''));
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function validateSignup(payload) {
  const body = payload && typeof payload === 'object' ? payload : {};
  const errors = {};

  const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : '';
  const lastName = typeof body.lastName === 'string' ? body.lastName.trim() : '';
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!firstName) errors.firstName = 'First name is required.';
  else if (firstName.length > NAME_MAX) errors.firstName = `First name must be ${NAME_MAX} characters or fewer.`;

  if (!lastName) errors.lastName = 'Last name is required.';
  else if (lastName.length > NAME_MAX) errors.lastName = `Last name must be ${NAME_MAX} characters or fewer.`;

  if (!email) errors.email = 'Email is required.';
  else if (email.length > 254 || !EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';

  if (!password) errors.password = 'Password is required.';
  else if (password.length < PASSWORD_MIN) errors.password = `Password must be at least ${PASSWORD_MIN} characters.`;
  else if (password.length > PASSWORD_MAX) errors.password = `Password must be ${PASSWORD_MAX} characters or fewer.`;
  else if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    errors.password = 'Password must include at least one letter and one number.';
  }

  return { errors, values: { firstName, lastName, email, password } };
}

function validateLogin(payload) {
  const body = payload && typeof payload === 'object' ? payload : {};
  const errors = {};
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email) errors.email = 'Email is required.';
  else if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';
  if (!password) errors.password = 'Password is required.';

  return { errors, values: { email, password } };
}

/* ------------------------------------------------------------------ */
/* Data access                                                         */
/* ------------------------------------------------------------------ */

function unwrapRows(batch, tableName) {
  if (!Array.isArray(batch)) return [];
  return batch.map((entry) => (entry && entry[tableName] ? entry[tableName] : null)).filter(Boolean);
}

async function findUserByEmail(adminApp, email) {
  const zcql = adminApp.zcql();
  const query = `SELECT * FROM ${AUTH_USERS_TABLE} WHERE email = '${escapeSqlString(email)}' LIMIT 1`;
  const batch = await zcql.executeZCQLQuery(query);
  return unwrapRows(batch, AUTH_USERS_TABLE)[0] || null;
}

async function findUserById(adminApp, id) {
  const text = String(id === null || id === undefined ? '' : id);
  if (!/^\d{1,30}$/.test(text)) return null;
  try {
    return await adminApp.datastore().table(AUTH_USERS_TABLE).getRow(text);
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

async function createUserRow(adminApp, { firstName, lastName, email, passwordHash, passwordSalt }) {
  const table = adminApp.datastore().table(AUTH_USERS_TABLE);
  return table.insertRow({
    email,
    password_hash: passwordHash,
    password_salt: passwordSalt,
    first_name: firstName,
    last_name: lastName,
    created_at: new Date().toISOString(),
  });
}

async function findSessionByTokenHash(adminApp, tokenHash) {
  const zcql = adminApp.zcql();
  const query = `SELECT * FROM ${AUTH_SESSIONS_TABLE} WHERE token_hash = '${escapeSqlString(tokenHash)}' LIMIT 1`;
  const batch = await zcql.executeZCQLQuery(query);
  return unwrapRows(batch, AUTH_SESSIONS_TABLE)[0] || null;
}

async function deleteSessionRow(adminApp, rowId) {
  try {
    await adminApp.datastore().table(AUTH_SESSIONS_TABLE).deleteRow(String(rowId));
    return true;
  } catch (err) {
    if (isNotFoundError(err)) return false;
    throw err;
  }
}

async function cleanupExpiredSessions(adminApp, userId) {
  try {
    const zcql = adminApp.zcql();
    const query = `SELECT ROWID, expires_at_ms FROM ${AUTH_SESSIONS_TABLE} WHERE user_id = '${escapeSqlString(userId)}' LIMIT 300`;
    const batch = await zcql.executeZCQLQuery(query);
    const rows = unwrapRows(batch, AUTH_SESSIONS_TABLE);
    const now = Date.now();
    const expired = rows.filter((row) => Number(row.expires_at_ms) <= now).map((row) => String(row.ROWID));
    for (let i = 0; i < expired.length; i += 100) {
      await adminApp.datastore().table(AUTH_SESSIONS_TABLE).deleteRows(expired.slice(i, i + 100));
    }
  } catch (err) {
    console.warn('[internship_api] session cleanup skipped:', err && err.message ? err.message : err);
  }
}

async function createSession(adminApp, userId) {
  const ownerId = String(userId);
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const now = Date.now();
  const expiresAtMs = now + SESSION_TTL_MS;

  await adminApp.datastore().table(AUTH_SESSIONS_TABLE).insertRow({
    token_hash: tokenHash,
    user_id: ownerId,
    created_at: new Date(now).toISOString(),
    expires_at_ms: expiresAtMs,
  });

  cleanupExpiredSessions(adminApp, ownerId);
  return { token, expiresAt: new Date(expiresAtMs).toISOString() };
}

/* ------------------------------------------------------------------ */
/* Public shapes / request helpers                                     */
/* ------------------------------------------------------------------ */

function publicUser(row) {
  const firstName = (row && row.first_name) || '';
  const lastName = (row && row.last_name) || '';
  const email = (row && row.email) || '';
  const id = String((row && row.ROWID) || '');
  return {
    id,
    userId: id,
    email,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`.trim() || email || 'User',
  };
}

function getRequestToken(req) {
  const headers = (req && req.headers) || {};
  let raw = headers['x-app-token'] || headers['X-App-Token'] || '';
  if (Array.isArray(raw)) raw = raw[0];
  return raw ? String(raw).trim() : '';
}

/* ------------------------------------------------------------------ */
/* Login throttling (best effort, per warm function instance)          */
/* ------------------------------------------------------------------ */

const MAX_FAILED_ATTEMPTS = 10;
const FAILURE_WINDOW_MS = 10 * 60 * 1000;
const failedAttempts = new Map(); // email -> { count, resetAt }

function checkLoginThrottle(email) {
  const entry = failedAttempts.get(email);
  if (!entry) return;
  if (Date.now() >= entry.resetAt) {
    failedAttempts.delete(email);
    return;
  }
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    throw new ApiError(429, 'TOO_MANY_ATTEMPTS', 'Too many sign-in attempts. Please wait a few minutes and try again.');
  }
}

function recordLoginFailure(email) {
  if (failedAttempts.size > 500) failedAttempts.clear();
  const entry = failedAttempts.get(email);
  if (!entry || Date.now() >= entry.resetAt) {
    failedAttempts.set(email, { count: 1, resetAt: Date.now() + FAILURE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(email) {
  failedAttempts.delete(email);
}

/* ------------------------------------------------------------------ */
/* Core operations                                                     */
/* ------------------------------------------------------------------ */

/**
 * Creates an account and immediately starts a session.
 * Returns { user, token, expiresAt }.
 */
async function signup(adminApp, payload) {
  const { errors, values } = validateSignup(payload);
  if (Object.keys(errors).length) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', errors);
  }

  const existing = await findUserByEmail(adminApp, values.email);
  if (existing) {
    throw new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Try signing in instead.');
  }

  const { hash, salt } = await hashPassword(values.password);
  let inserted;
  try {
    inserted = await createUserRow(adminApp, {
      firstName: values.firstName,
      lastName: values.lastName,
      email: values.email,
      passwordHash: hash,
      passwordSalt: salt,
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Try signing in instead.');
    }
    throw err;
  }

  const userId = String(inserted && inserted.ROWID ? inserted.ROWID : '');
  if (!userId) throw new Error('User insert did not return a ROWID.');

  const userRow = {
    ROWID: userId,
    email: values.email,
    first_name: values.firstName,
    last_name: values.lastName,
  };
  const session = await createSession(adminApp, userId);
  return { user: publicUser(userRow), token: session.token, expiresAt: session.expiresAt };
}

/**
 * Verifies email + password and starts a session.
 * Returns { user, token, expiresAt }.
 */
async function login(adminApp, payload) {
  const { errors, values } = validateLogin(payload);
  if (Object.keys(errors).length) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please enter your email and password.', errors);
  }

  checkLoginThrottle(values.email);

  const row = await findUserByEmail(adminApp, values.email);
  let ok = false;
  if (row) {
    ok = await verifyPassword(values.password, row.password_salt, row.password_hash);
  } else {
    // Equalise work for unknown emails so response timing does not leak existence.
    await verifyPassword(values.password, DUMMY_SALT, DUMMY_HASH);
  }

  if (!ok || !row) {
    recordLoginFailure(values.email);
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
  }

  clearLoginFailures(values.email);
  const session = await createSession(adminApp, row.ROWID);
  return { user: publicUser(row), token: session.token, expiresAt: session.expiresAt };
}

/**
 * Revokes the session belonging to the request's token. Idempotent.
 */
async function logout(adminApp, rawToken) {
  if (!rawToken) return { ok: true };
  const session = await findSessionByTokenHash(adminApp, sha256Hex(rawToken));
  if (session) await deleteSessionRow(adminApp, session.ROWID);
  return { ok: true };
}

/**
 * Resolves the user for a raw session token, or throws a 401 ApiError.
 */
async function resolveSession(adminApp, rawToken) {
  if (!rawToken) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to access your tracker.');
  }
  const session = await findSessionByTokenHash(adminApp, sha256Hex(rawToken));
  if (!session) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Your session is invalid or has expired. Please sign in again.');
  }
  if (!(Number(session.expires_at_ms) > Date.now())) {
    await deleteSessionRow(adminApp, session.ROWID);
    throw new ApiError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
  }
  const userRow = await findUserById(adminApp, session.user_id);
  if (!userRow) {
    await deleteSessionRow(adminApp, session.ROWID);
    throw new ApiError(401, 'UNAUTHENTICATED', 'Your account could not be found. Please sign in again.');
  }
  return { user: publicUser(userRow), session };
}

module.exports = {
  AUTH_USERS_TABLE,
  AUTH_SESSIONS_TABLE,
  SESSION_TTL_MS,
  validateSignup,
  validateLogin,
  hashPassword,
  verifyPassword,
  publicUser,
  getRequestToken,
  signup,
  login,
  logout,
  resolveSession,
};
