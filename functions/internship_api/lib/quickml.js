'use strict';

/**
 * QuickML Generative AI client for InternTrack.
 *
 * Calls a published QuickML LLM Serving endpoint over its REST API using a
 * Zoho OAuth access token and the endpoint key. All secret values are read
 * from environment variables; they are never logged or returned in errors.
 *
 * Required env vars:
 *   QUICKML_ENDPOINT_KEY   - published endpoint key from Catalyst Console
 *   QUICKML_CLIENT_ID      - Zoho Self Client client id
 *   QUICKML_CLIENT_SECRET  - Zoho Self Client client secret
 *   QUICKML_REFRESH_TOKEN  - Zoho OAuth refresh token
 *
 * Optional non-secret env vars (IN data center defaults):
 *   QUICKML_ACCOUNTS_URL   - default https://accounts.zoho.in
 *   QUICKML_API_BASE       - default https://api.catalyst.zoho.in
 *   QUICKML_ORG_ID         - default 60101033886
 *   QUICKML_PROJECT_ID     - default 115443000000018034
 *   QUICKML_MODEL_PATH     - default glm-flash-47
 *   QUICKML_ENVIRONMENT    - default Development
 */

const DEFAULT_ACCOUNTS_URL = 'https://accounts.zoho.in';
const DEFAULT_API_BASE = 'https://api.catalyst.zoho.in';
const DEFAULT_ORG_ID = '60101033886';
const DEFAULT_PROJECT_ID = '115443000000018034';
const DEFAULT_MODEL_PATH = 'glm-flash-47';
const DEFAULT_ENVIRONMENT = 'Development';
const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;
// Leave enough room under Catalyst Advanced I/O's 30s limit for retrieval,
// persistence and the response; callers can pass a shorter per-call timeout.
const REQUEST_TIMEOUT_MS = 22 * 1000;
const OAUTH_TIMEOUT_MS = 8 * 1000;

let tokenCache = null;

function isTimeoutError(err) {
  return Boolean(
    err &&
      (err.name === 'TimeoutError' ||
        err.name === 'AbortError' ||
        err.code === 23 ||
        err.code === 'ABORT_ERR')
  );
}

function requestFailure(label, err) {
  if (isTimeoutError(err)) {
    const timeoutError = new Error(`QuickML ${label} timed out.`);
    timeoutError.code = 'QUICKML_TIMEOUT';
    return timeoutError;
  }
  const networkError = new Error(`QuickML ${label} failed (network error).`);
  networkError.code = 'QUICKML_REQUEST_FAILED';
  return networkError;
}

function trimTrailingSlashes(value) {
  return String(value || '').replace(/\/+$/, '');
}

function getConfig(env = process.env) {
  const endpointKey = env.QUICKML_ENDPOINT_KEY;
  const clientId = env.QUICKML_CLIENT_ID;
  const clientSecret = env.QUICKML_CLIENT_SECRET;
  const refreshToken = env.QUICKML_REFRESH_TOKEN;

  const missing = [];
  if (!endpointKey) missing.push('QUICKML_ENDPOINT_KEY');
  if (!clientId) missing.push('QUICKML_CLIENT_ID');
  if (!clientSecret) missing.push('QUICKML_CLIENT_SECRET');
  if (!refreshToken) missing.push('QUICKML_REFRESH_TOKEN');
  if (missing.length) {
    const error = new Error(`QuickML is not configured; missing env vars: ${missing.join(', ')}`);
    error.code = 'QUICKML_NOT_CONFIGURED';
    throw error;
  }

  return {
    endpointKey,
    clientId,
    clientSecret,
    refreshToken,
    accountsUrl: trimTrailingSlashes(env.QUICKML_ACCOUNTS_URL || DEFAULT_ACCOUNTS_URL),
    apiBase: trimTrailingSlashes(env.QUICKML_API_BASE || DEFAULT_API_BASE),
    orgId: env.QUICKML_ORG_ID || DEFAULT_ORG_ID,
    projectId: env.QUICKML_PROJECT_ID || DEFAULT_PROJECT_ID,
    modelPath: env.QUICKML_MODEL_PATH || DEFAULT_MODEL_PATH,
    environment: env.QUICKML_ENVIRONMENT || DEFAULT_ENVIRONMENT,
  };
}

function safeErrorCode(status, payload) {
  if (payload && typeof payload === 'object') {
    if (typeof payload.error === 'string') return payload.error;
    if (payload.error && typeof payload.error === 'object') {
      if (typeof payload.error.code === 'string') return payload.error.code;
      if (typeof payload.error.error === 'string') return payload.error.error;
    }
    if (typeof payload.code === 'string') return payload.code;
  }
  return `HTTP_${status}`;
}

async function fetchAccessToken(config, fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: config.refreshToken,
  });

  let res;
  try {
    res = await fetchImpl(`${config.accountsUrl}/oauth/v2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      const timeoutError = new Error('QuickML OAuth token refresh timed out.');
      timeoutError.code = 'QUICKML_TIMEOUT';
      throw timeoutError;
    }
    const networkError = new Error('QuickML OAuth token refresh failed (network error).');
    networkError.code = 'QUICKML_OAUTH_FAILED';
    throw networkError;
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch (err) {
    if (isTimeoutError(err)) {
      const timeoutError = new Error('QuickML OAuth token refresh timed out.');
      timeoutError.code = 'QUICKML_TIMEOUT';
      throw timeoutError;
    }
    payload = null;
  }

  if (!res.ok || !payload || typeof payload.access_token !== 'string' || !payload.access_token) {
    const code = safeErrorCode(res.status, payload);
    const error = new Error(`QuickML OAuth token refresh failed (${code})`);
    error.code = 'QUICKML_OAUTH_FAILED';
    error.status = res.status;
    throw error;
  }

  const expiresIn = Number(payload.expires_in) > 0 ? Number(payload.expires_in) : 3600;
  return {
    accessToken: payload.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

async function getAccessToken(
  config,
  { fetchImpl = fetch, forceRefresh = false, timeoutMs = REQUEST_TIMEOUT_MS } = {}
) {
  if (
    !forceRefresh &&
    tokenCache &&
    tokenCache.expiresAt - Date.now() > TOKEN_REFRESH_SKEW_MS
  ) {
    return tokenCache.accessToken;
  }
  const fresh = await fetchAccessToken(config, fetchImpl, timeoutMs);
  tokenCache = fresh;
  return fresh.accessToken;
}

function buildEndpointUrl(config) {
  return `${config.apiBase}/quickml/v1/project/${config.projectId}/genai/endpoints/${config.modelPath}/generate`;
}

/**
 * Calls the QuickML single-shot LLM endpoint.
 * Returns { text, model, usage } and never returns credentials.
 */
async function generate(prompt, { env = process.env, fetchImpl = fetch, timeoutMs } = {}) {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    const error = new Error('QuickML prompt is required.');
    error.code = 'QUICKML_INVALID_PROMPT';
    throw error;
  }

  const requestedTimeout = Number(timeoutMs);
  const effectiveTimeout =
    Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? requestedTimeout
      : REQUEST_TIMEOUT_MS;

  const startedAt = Date.now();
  const config = getConfig(env);
  const accessToken = await getAccessToken(config, {
    fetchImpl,
    timeoutMs: Math.min(effectiveTimeout, OAUTH_TIMEOUT_MS),
  });
  // Bound the whole generate step (including OAuth refresh and reading the
  // reply body) by the per-call timeout so callers stay under the 30s limit.
  const remainingMs = Math.max(1000, effectiveTimeout - (Date.now() - startedAt));

  let res;
  try {
    res = await fetchImpl(buildEndpointUrl(config), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Zoho-oauthtoken ${accessToken}`,
        'CATALYST-ORG': config.orgId,
        Environment: config.environment,
        'x-quickml-endpoint-key': config.endpointKey,
      },
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(remainingMs),
    });
  } catch (err) {
    throw requestFailure('request', err);
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch (err) {
    if (isTimeoutError(err)) {
      throw requestFailure('response', err);
    }
    payload = null;
  }

  if (!res.ok || !payload) {
    const code = safeErrorCode(res.status, payload);
    const error = new Error(`QuickML request failed (${code})`);
    error.code = 'QUICKML_REQUEST_FAILED';
    error.status = res.status;
    throw error;
  }

  const text =
    Array.isArray(payload.data) &&
    payload.data[0] &&
    typeof payload.data[0].data === 'string'
      ? payload.data[0].data
      : null;
  if (text === null) {
    const error = new Error('QuickML returned an unexpected response shape.');
    error.code = 'QUICKML_BAD_RESPONSE';
    throw error;
  }

  return {
    text,
    model: typeof payload.model === 'string' ? payload.model : null,
    usage: payload.usage && typeof payload.usage === 'object' ? payload.usage : null,
  };
}

/** Test-only helper to clear the in-memory access-token cache. */
function _resetTokenCache() {
  tokenCache = null;
}

module.exports = {
  REQUEST_TIMEOUT_MS,
  OAUTH_TIMEOUT_MS,
  getConfig,
  generate,
  _resetTokenCache,
};
