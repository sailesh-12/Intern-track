import { API_BASE } from '../config';
import { getToken } from './session';

/**
 * Thin client for the Internship Tracker Advanced I/O function.
 *
 * Authentication is handled entirely by the backend: sign-in/sign-up return an
 * opaque session token which is stored via lib/session.js and sent on every
 * request as the `X-App-Token` header. No Catalyst Web SDK or cookies are
 * involved, so switching accounts is deterministic.
 */

export class ApiClientError extends Error {
  constructor(status, code, message, details) {
    super(message || 'Something went wrong.');
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code || 'UNKNOWN';
    this.details = details || null;
  }
}

async function request(path, { method = 'GET', body, query } = {}) {
  let url = `${API_BASE}${path}`;
  if (query) {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    });
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }

  const headers = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers['X-App-Token'] = token;

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch (err) {
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }

  let payload = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch (e) {
      payload = null;
    }
  }

  if (!response.ok) {
    const error = (payload && payload.error) || {};
    throw new ApiClientError(
      response.status,
      error.code || `HTTP_${response.status}`,
      error.message || 'Something went wrong. Please try again.',
      error.details
    );
  }

  return payload;
}

export const api = {
  // Auth (public routes)
  signup: (body) => request('/auth/signup', { method: 'POST', body }),
  login: (body) => request('/auth/login', { method: 'POST', body }),
  logout: () => request('/auth/logout', { method: 'POST' }),

  // Session-protected routes
  me: () => request('/me'),
  listApplications: (query) => request('/applications', { query }),
  createApplication: (body) => request('/applications', { method: 'POST', body }),
  getApplication: (id) => request(`/applications/${encodeURIComponent(id)}`),
  updateApplication: (id, body) => request(`/applications/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteApplication: (id) => request(`/applications/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getHistory: (id) => request(`/applications/${encodeURIComponent(id)}/history`),
  analytics: () => request('/dashboard/analytics'),

  // Notification settings and alerts log
  getNotificationPreferences: () => request('/notifications/preferences'),
  updateNotificationPreferences: (body) => request('/notifications/preferences', { method: 'PUT', body }),
  getNotificationLog: (query) => request('/notifications/log', { query }),

  // Resumes (stored privately in Stratus; PDF only, max 2 MB)
  listResumes: () => request('/resumes'),
  uploadResume: (file, label) => {
    const form = new FormData();
    form.append('file', file);
    if (label !== undefined && label !== null && label !== '') form.append('label', label);
    return request('/resumes', { method: 'POST', body: form });
  },
  renameResume: (id, label) =>
    request(`/resumes/${encodeURIComponent(id)}`, { method: 'PATCH', body: { label } }),
  deleteResume: (id) => request(`/resumes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getResumeDownload: (id) => request(`/resumes/${encodeURIComponent(id)}/download`),

  // Ask my applications + saved chat history (owner-scoped server-side)
  ask: (question, conversationId) => {
    const body = { question };
    if (conversationId !== undefined && conversationId !== null && conversationId !== '') {
      body.conversationId = String(conversationId);
    }
    return request('/ask', { method: 'POST', body });
  },
  getAskUsage: () => request('/ask/usage'),
  listConversations: () => request('/conversations'),
  getConversation: (id) => request(`/conversations/${encodeURIComponent(id)}`),
  renameConversation: (id, title) =>
    request(`/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: { title } }),
  deleteConversation: (id) =>
    request(`/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
