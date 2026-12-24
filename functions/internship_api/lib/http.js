'use strict';

/**
 * Small HTTP helpers shared by the API handlers.
 * This function uses the raw-http (Advanced I/O) template, so responses are
 * written with res.writeHead()/res.end() instead of Express helpers.
 */

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Adds CORS headers ONLY for localhost origins (used while developing with
 * `catalyst serve`). For the hosted Slate origin, Catalyst Authorized Domains
 * injects CORS headers at the gateway; adding them here would duplicate them
 * and cause browsers to reject the response.
 */
function applyLocalCors(req, res) {
  const origin = req.headers.origin || '';
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Token');
    res.setHeader('Access-Control-Max-Age', '600');
    return true;
  }
  return false;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function errorPayload(code, message, details) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  return { error };
}

function readJsonBody(req, { maxBytes = 512 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (req.body !== undefined) {
      if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
        return resolve(req.body);
      }
      if (Buffer.isBuffer(req.body) || typeof req.body === 'string') {
        const text = req.body.toString().trim();
        if (!text) return resolve({});
        try {
          const parsed = JSON.parse(text);
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return reject(new ApiError(400, 'INVALID_JSON', 'Request body must be a JSON object.'));
          }
          return resolve(parsed);
        } catch (e) {
          return reject(new ApiError(400, 'INVALID_JSON', 'Request body must be valid JSON.'));
        }
      }
    }

    const chunks = [];
    let size = 0;
    let settled = false;

    const finish = (fn) => {
      if (settled) return;
      settled = true;
      fn();
    };

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        finish(() => reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.')));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      finish(() => {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) return resolve({});
        try {
          const parsed = JSON.parse(text);
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return reject(new ApiError(400, 'INVALID_JSON', 'Request body must be a JSON object.'));
          }
          resolve(parsed);
        } catch (e) {
          reject(new ApiError(400, 'INVALID_JSON', 'Request body must be valid JSON.'));
        }
      });
    });

    req.on('error', () => {
      finish(() => reject(new ApiError(400, 'REQUEST_ABORTED', 'Unable to read the request body.')));
    });
  });
}

/**
 * Returns the route path without the /execute prefix and any API-gateway
 * function prefix, plus the parsed query string.
 * Examples:
 *   /execute/applications/123   -> /applications/123
 *   /server/internship_api/execute/me -> /me
 *   /applications               -> /applications
 */
function normalizePath(rawUrl) {
  const parsed = new URL(rawUrl || '/', 'https://placeholder.local');
  let path = parsed.pathname || '/';
  // Strip the function gateway prefix and/or the /execute suffix:
  //   /server/internship_api/execute/applications -> /applications
  //   /server/internship_api/applications         -> /applications
  //   /execute/applications                       -> /applications
  path =
    path
      .replace(/^\/server\/internship_api(?:\/execute)?(?=\/|$)/, '')
      .replace(/^\/execute(?=\/|$)/, '') || '/';
  path = path.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return { path: path || '/', query: parsed.searchParams };
}

function parsePositiveInt(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

function round(value, decimals = 1) {
  if (!Number.isFinite(value)) return 0;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

module.exports = {
  ApiError,
  applyLocalCors,
  sendJson,
  errorPayload,
  readJsonBody,
  normalizePath,
  parsePositiveInt,
  round,
};
