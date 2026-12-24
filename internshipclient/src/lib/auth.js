import { api, ApiClientError } from './api';
import { clearToken, getToken } from './session';

/**
 * Session helpers built on the backend-managed auth API.
 *
 * A signed-in browser holds an opaque session token (lib/session.js). There is
 * no SDK cookie, iframe, or cross-origin session to keep in sync — sign-out
 * revokes the session on the server and removes the token locally.
 */

/**
 * Returns the signed-in user from the API, or null when there is no valid
 * session. Clears a stale/invalid token automatically.
 */
export async function fetchSession() {
  if (!getToken()) return null;
  try {
    const res = await api.me();
    return res.user;
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 401) clearToken();
    return null;
  }
}

/**
 * Revokes the session on the server (best effort), clears the local token,
 * and returns to the login page. Always resolves the local session even if
 * the network call fails.
 */
export async function signOut() {
  try {
    await api.logout();
  } catch (e) {
    /* best effort — local token is still cleared below */
  }
  clearToken();
  window.location.href = '/login';
}
