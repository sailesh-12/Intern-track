/**
 * Persists the InternTrack session token issued by the backend.
 *
 * The token is an opaque random value (not a password, not a Catalyst token).
 * It is sent to the API in the `X-App-Token` header and can be revoked
 * server-side at any time (sign-out deletes the session row).
 */

const TOKEN_KEY = 'interntrack.session_token';

export function getToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || '';
  } catch (e) {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, String(token));
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch (e) {
    /* storage may be blocked (private mode) — the user will simply have to sign in again */
  }
}

export function clearToken() {
  setToken('');
}

export function hasToken() {
  return Boolean(getToken());
}
