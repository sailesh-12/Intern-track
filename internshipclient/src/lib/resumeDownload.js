import { api } from './api';

/** Matches the server-side cap (2 MB) for quick client-side feedback. */
export const MAX_RESUME_BYTES = 2 * 1024 * 1024;

/** Returns a user-facing error for the selected file, or '' when it looks uploadable. */
export function validateResumeFile(file) {
  if (!file) return 'Choose a PDF file to upload.';
  if (!/\.pdf$/i.test(file.name || '')) return 'Only PDF files can be uploaded.';
  if (file.size > MAX_RESUME_BYTES) return 'Resume must be 2 MB or smaller.';
  if (file.size === 0) return 'The PDF file is empty.';
  return '';
}

/**
 * Opens a resume's short-lived signed download URL in a new tab.
 *
 * The blank tab is opened synchronously (inside the click) so pop-up blockers
 * allow it; once the API returns the 60-second signed URL the tab is pointed at
 * the PDF. If pop-ups are blocked the current tab navigates to the file.
 */
export async function openResumeDownload(resumeId) {
  let win = null;
  try {
    win = window.open('', '_blank');
    if (win) {
      try {
        win.document.title = 'Opening resume…';
        win.document.body.innerHTML =
          '<p style="font-family:system-ui,sans-serif;padding:24px;color:#2d3235">Preparing your resume…</p>';
      } catch (e) {
        // Cosmetic only.
      }
    }
  } catch (e) {
    win = null;
  }

  try {
    const res = await api.getResumeDownload(resumeId);
    if (!res || !res.url) {
      throw new Error('Could not prepare the download link. Please try again.');
    }
    if (win) {
      try {
        win.opener = null;
      } catch (e) {
        // Ignore cross-window restrictions.
      }
      win.location.href = res.url;
    } else {
      window.location.href = res.url;
    }
    return res;
  } catch (err) {
    if (win) {
      try {
        win.close();
      } catch (e) {
        // Ignore.
      }
    }
    throw err;
  }
}
