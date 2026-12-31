'use strict';

/**
 * Resume upload helpers: multipart parsing, PDF validation/extraction,
 * Stratus object key generation and response serialization.
 *
 * Security notes:
 *  - Files are validated by their PDF signature, not by filename or MIME type.
 *  - Object keys are always generated on the server from the session owner id.
 *  - Uploads are capped at 2 MB while streaming (never buffered beyond the cap).
 *  - Extracted text is trimmed to the Data Store `text` column limit (10,000).
 */

const crypto = require('crypto');
const Busboy = require('busboy');
const { ApiError } = require('./http');
const { normalizeTimestamp } = require('./domain');

const MAX_RESUME_BYTES = 2 * 1024 * 1024;
const MAX_LABEL_LENGTH = 255;
const MAX_EXTRACTED_TEXT = 10000;
const DOWNLOAD_URL_EXPIRY_SECONDS = 60;
const EXTRACTION_TIMEOUT_MS = 12000;
const PDF_PARSE_MAX_PAGES = 100;

const EXTRACTION_WARNING =
  'We could not extract text from this PDF (it may be scanned or image-only). ' +
  'The resume was saved, and you can still attach and download it.';

/** Bucket name comes from the function's non-secret RESUME_BUCKET env variable. */
function getBucketName(env = process.env) {
  const name = env && typeof env.RESUME_BUCKET === 'string' ? env.RESUME_BUCKET.trim() : '';
  if (!name) {
    throw new ApiError(500, 'STORAGE_NOT_CONFIGURED', 'Resume storage is not configured.');
  }
  return name;
}

function cleanText(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function cleanLabel(value) {
  return cleanText(String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' '));
}

/* ------------------------------------------------------------------ */
/* Multipart upload parsing                                            */
/* ------------------------------------------------------------------ */

/**
 * Parses a multipart/form-data upload from the raw-http request stream.
 * Enforces a single file of at most 2 MB while reading (excess data is
 * drained, not buffered). Returns { buffer, filename, mimeType, label }.
 */
function parseUpload(req) {
  const contentType = String((req.headers && req.headers['content-type']) || '');
  if (!/^multipart\/form-data/i.test(contentType)) {
    return Promise.reject(
      new ApiError(400, 'VALIDATION_ERROR', 'Upload the resume as multipart/form-data.', [
        { field: 'file', message: 'Choose a PDF file to upload.' },
      ])
    );
  }

  const contentLength = Number(req.headers && req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > MAX_RESUME_BYTES + 128 * 1024) {
    return Promise.reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Resume must be 2 MB or smaller.'));
  }

  return new Promise((resolve, reject) => {
    let busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: {
          // One byte over the limit lets us accept an exactly 2 MB file while
          // still stopping (and discarding) anything larger.
          fileSize: MAX_RESUME_BYTES + 1,
          files: 1,
          fields: 4,
          fieldSize: 4096,
          parts: 6,
        },
      });
    } catch (err) {
      reject(new ApiError(400, 'INVALID_UPLOAD', 'Could not read the uploaded file.'));
      return;
    }

    let done = false;
    let tooLarge = false;
    let tooManyFiles = false;
    let file = null;
    const chunks = [];
    const fields = {};

    const finish = (fn, value) => {
      if (done) return;
      done = true;
      fn(value);
    };

    busboy.on('field', (name, value) => {
      if (name === 'label' && fields.label === undefined) fields.label = value;
    });

    busboy.on('filesLimit', () => {
      tooManyFiles = true;
    });

    busboy.on('file', (name, stream, info) => {
      if (file) {
        stream.resume();
        return;
      }
      const current = {
        field: name,
        filename: info && info.filename ? String(info.filename) : 'resume.pdf',
        mimeType: info && info.mimeType ? String(info.mimeType) : '',
      };
      file = current;
      let truncated = false;
      let received = 0;

      stream.on('limit', () => {
        truncated = true;
        tooLarge = true;
        chunks.length = 0;
      });
      stream.on('data', (chunk) => {
        if (truncated || done) return;
        received += chunk.length;
        if (received > MAX_RESUME_BYTES) {
          truncated = true;
          tooLarge = true;
          chunks.length = 0;
          return;
        }
        chunks.push(chunk);
      });
      stream.on('error', () => {
        finish(reject, new ApiError(400, 'INVALID_UPLOAD', 'Could not read the uploaded file.'));
      });
    });

    busboy.on('error', () => {
      finish(reject, new ApiError(400, 'INVALID_UPLOAD', 'Could not read the uploaded file.'));
    });

    busboy.on('close', () => {
      finish(() => {
        if (tooLarge) {
          reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Resume must be 2 MB or smaller.'));
          return;
        }
        if (tooManyFiles) {
          reject(
            new ApiError(400, 'VALIDATION_ERROR', 'Upload one PDF file at a time.', [
              { field: 'file', message: 'Upload one PDF file at a time.' },
            ])
          );
          return;
        }
        if (!file) {
          reject(
            new ApiError(400, 'VALIDATION_ERROR', 'Choose a PDF file to upload.', [
              { field: 'file', message: 'Choose a PDF file to upload.' },
            ])
          );
          return;
        }
        const buffer = Buffer.concat(chunks);
        if (!buffer.length) {
          reject(
            new ApiError(400, 'VALIDATION_ERROR', 'The PDF file is empty.', [
              { field: 'file', message: 'The PDF file is empty.' },
            ])
          );
          return;
        }
        resolve({
          buffer,
          filename: file.filename,
          mimeType: file.mimeType,
          label: fields.label !== undefined ? String(fields.label) : undefined,
        });
      });
    });

    req.on('aborted', () => {
      finish(reject, new ApiError(400, 'REQUEST_ABORTED', 'The upload was interrupted. Please try again.'));
    });
    req.on('error', () => {
      finish(reject, new ApiError(400, 'REQUEST_ABORTED', 'The upload was interrupted. Please try again.'));
    });

    req.pipe(busboy);
  });
}

/* ------------------------------------------------------------------ */
/* PDF validation & text extraction                                    */
/* ------------------------------------------------------------------ */

function isPdfBuffer(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length >= 8 &&
    buffer.subarray(0, 5).toString('latin1') === '%PDF-'
  );
}

function assertPdfBuffer(buffer) {
  if (!isPdfBuffer(buffer)) {
    throw new ApiError(400, 'UNSUPPORTED_FILE_TYPE', 'Only PDF files can be uploaded.', [
      { field: 'file', message: 'Only PDF files can be uploaded.' },
    ]);
  }
}

function normalizeExtractedText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts selectable text from a PDF buffer. Never throws for bad/scanned
 * PDFs: returns { text: null, warning } so the upload is still saved.
 */
async function extractText(buffer) {
  let pdfParse;
  try {
    // Required lazily so non-upload routes don't load pdf.js on cold start.
    pdfParse = require('pdf-parse');
  } catch (err) {
    console.error('resumes: pdf-parse is unavailable:', err && err.message);
    return { text: null, warning: EXTRACTION_WARNING };
  }

  let timer = null;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF text extraction timed out.')), EXTRACTION_TIMEOUT_MS);
      if (timer && typeof timer.unref === 'function') timer.unref();
    });
    const parsed = await Promise.race([pdfParse(buffer, { max: PDF_PARSE_MAX_PAGES }), timeout]);
    const text = normalizeExtractedText(parsed && parsed.text);
    if (!text) return { text: null, warning: EXTRACTION_WARNING };
    return { text: text.slice(0, MAX_EXTRACTED_TEXT), warning: null };
  } catch (err) {
    console.error('resumes: PDF text extraction failed:', err && err.message);
    return { text: null, warning: EXTRACTION_WARNING };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Labels & object keys                                                */
/* ------------------------------------------------------------------ */

function labelFromFilename(filename) {
  const name = String(filename || '').split(/[\\/]/).pop() || '';
  const base = name.replace(/\.pdf$/i, '');
  const cleaned = cleanLabel(base);
  return (cleaned || 'Resume').slice(0, MAX_LABEL_LENGTH).trim();
}

/**
 * Picks the stored label: explicit form field when given, otherwise derived
 * from the uploaded filename (with a "Resume" fallback).
 */
function resolveLabel(rawLabel, filename) {
  if (rawLabel !== undefined && rawLabel !== null && String(rawLabel).trim() !== '') {
    const label = cleanLabel(rawLabel);
    if (label.length > MAX_LABEL_LENGTH) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        `Label must be ${MAX_LABEL_LENGTH} characters or fewer.`,
        [{ field: 'label', message: `Label must be ${MAX_LABEL_LENGTH} characters or fewer.` }]
      );
    }
    if (label) return label;
  }
  return labelFromFilename(filename);
}

/** Validates a label supplied to the rename endpoint. */
function validateLabel(raw) {
  if (raw === null || raw === undefined) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Label is required.', [
      { field: 'label', message: 'Label is required.' },
    ]);
  }
  if (typeof raw !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Label must be text.', [
      { field: 'label', message: 'Label must be text.' },
    ]);
  }
  const label = cleanLabel(raw);
  if (!label) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Label is required.', [
      { field: 'label', message: 'Label is required.' },
    ]);
  }
  if (label.length > MAX_LABEL_LENGTH) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `Label must be ${MAX_LABEL_LENGTH} characters or fewer.`,
      [{ field: 'label', message: `Label must be ${MAX_LABEL_LENGTH} characters or fewer.` }]
    );
  }
  return label;
}

function slugify(label) {
  return String(label || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

/** Server-generated Stratus key: resumes/<ownerId>/<uuid>-<slug>.pdf */
function buildObjectKey(ownerId, label) {
  const owner = String(ownerId || '').replace(/[^0-9A-Za-z_-]/g, '');
  if (!owner) throw new Error('buildObjectKey requires an owner id.');
  const id = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
  const slug = slugify(label) || 'resume';
  return `resumes/${owner}/${id}-${slug}.pdf`;
}

/* ------------------------------------------------------------------ */
/* Timestamps & serialization                                          */
/* ------------------------------------------------------------------ */

/**
 * Formats a Date as project-timezone (IST) wall-clock datetime, matching the
 * "YYYY-MM-DD HH:mm:ss" shape Data Store returns and normalizeTimestamp reads.
 */
function formatIstDateTime(now = new Date()) {
  try {
    const parts = {};
    for (const part of new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)) {
      if (part.type !== 'literal') parts[part.type] = part.value;
    }
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  } catch (e) {
    const ist = new Date(now.getTime() + 330 * 60000).toISOString();
    return `${ist.slice(0, 10)} ${ist.slice(11, 19)}`;
  }
}

/** Converts a raw Resumes row into the camelCase API shape. */
function serializeResume(row, linkedApplications) {
  const out = {
    id: String(row.ROWID),
    label: row.label || '',
    uploadedAt: normalizeTimestamp(row.uploaded_at != null ? row.uploaded_at : row.CREATEDTIME),
    hasText: Boolean(row.extracted_text && String(row.extracted_text).trim()),
  };
  if (linkedApplications !== undefined) out.linkedApplications = linkedApplications;
  return out;
}

/** True when a Stratus error means the object (or bucket) is already gone. */
function isObjectMissingError(err) {
  if (!err) return false;
  const status = err.statusCode || err.status || (err.response && err.response.status);
  if (status === 404) return true;
  const code = String(err.code || err.errorCode || '').toUpperCase();
  if (/NOSUCHKEY|NOSUCHBUCKET|NOT_FOUND|NOTFOUND/.test(code)) return true;
  const message = String(err.message || '');
  return /no\s*such\s*key|no\s*such\s*bucket|not\s*found|does\s*not\s*exist/i.test(message);
}

module.exports = {
  MAX_RESUME_BYTES,
  MAX_LABEL_LENGTH,
  MAX_EXTRACTED_TEXT,
  DOWNLOAD_URL_EXPIRY_SECONDS,
  EXTRACTION_WARNING,
  getBucketName,
  parseUpload,
  isPdfBuffer,
  assertPdfBuffer,
  extractText,
  normalizeExtractedText,
  resolveLabel,
  validateLabel,
  buildObjectKey,
  formatIstDateTime,
  serializeResume,
  isObjectMissingError,
};
