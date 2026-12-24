/**
 * Build-time configuration.
 *
 * VITE_API_BASE can override the default deployed function URL (e.g. when
 * pointing the frontend at a different project/environment).
 */
const DEFAULT_API_BASE =
  'https://internshiptracker-60101033886.development.catalystserverless.in/server/internship_api/execute';

export const API_BASE = String(import.meta.env.VITE_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');

export const APP_NAME = 'InternTrack';
