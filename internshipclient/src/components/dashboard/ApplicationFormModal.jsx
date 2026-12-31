import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, FileText, Loader2, Save, X } from 'lucide-react';
import { Dots } from '../Chrome';
import { api } from '../../lib/api';
import { DEFAULT_STATUS, EMPTY_APPLICATION, PRIORITIES, SOURCE_SUGGESTIONS, STATUSES } from '../../lib/constants';
import { istTodayIso } from '../../lib/format';
import { validateResumeFile } from '../../lib/resumeDownload';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const JOB_DESCRIPTION_MAX = 10000;
const UPLOAD_OPTION = '__upload__';

function toFormValues(app) {
  if (!app) return { ...EMPTY_APPLICATION };
  return {
    companyName: app.companyName || '',
    roleTitle: app.roleTitle || '',
    status: STATUSES.includes(app.status) ? app.status : DEFAULT_STATUS,
    priority: PRIORITIES.includes(app.priority) ? app.priority : 'Medium',
    appliedDate: app.appliedDate || '',
    followUpDate: app.followUpDate || '',
    deadlineDate: app.deadlineDate || '',
    stipend: app.stipend === null || app.stipend === undefined ? '' : String(app.stipend),
    source: app.source || '',
    contactName: app.contactName || '',
    contactEmail: app.contactEmail || '',
    contactPhone: app.contactPhone || '',
    notes: app.notes || '',
    jobDescription: app.jobDescription || '',
    resumeId: app.resumeId ? String(app.resumeId) : '',
  };
}

/** Mirrors the server-side validation so most mistakes are caught before a round trip. */
function validate(values) {
  const errors = {};
  const company = values.companyName.trim();
  const role = values.roleTitle.trim();
  const isToApply = values.status === DEFAULT_STATUS;

  if (!company) errors.companyName = 'Company name is required.';
  else if (company.length > 255) errors.companyName = 'Company name must be 255 characters or fewer.';

  if (!role) errors.roleTitle = 'Role title is required.';
  else if (role.length > 255) errors.roleTitle = 'Role title must be 255 characters or fewer.';

  // To Apply entries are defined by their deadline and never carry an applied date.
  if (isToApply) {
    if (!values.deadlineDate) errors.deadlineDate = 'Deadline date is required when status is To Apply.';
  } else {
    if (values.followUpDate && values.appliedDate && values.followUpDate < values.appliedDate) {
      errors.followUpDate = 'Follow-up date cannot be before the applied date.';
    }
    // No deadline-before-applied rule: an entry whose deadline passed can still be
    // applied to late and moved from To Apply to Applied.
  }

  const stipendRaw = values.stipend.trim().replace(/[₹,\s]/g, '');
  if (stipendRaw && !/^\d+(\.\d+)?$/.test(stipendRaw)) {
    errors.stipend = 'Enter a monthly stipend as a number, e.g. 25000.';
  }

  if (values.source.trim().length > 100) errors.source = 'Source must be 100 characters or fewer.';
  if (values.contactName.trim().length > 255) errors.contactName = 'Contact name must be 255 characters or fewer.';
  if (values.contactEmail.trim() && !EMAIL_RE.test(values.contactEmail.trim())) {
    errors.contactEmail = 'Enter a valid email address.';
  }
  if (values.contactPhone.trim().length > 50) errors.contactPhone = 'Contact phone must be 50 characters or fewer.';
  if (values.notes.length > 10000) errors.notes = 'Notes must be 10,000 characters or fewer.';
  if ((values.jobDescription || '').trim().length > JOB_DESCRIPTION_MAX) {
    errors.jobDescription = 'Job description must be 10,000 characters or fewer.';
  }

  return errors;
}

function buildPayload(values, resumeId) {
  const stipendRaw = values.stipend.trim().replace(/[₹,\s]/g, '');
  const isToApply = values.status === DEFAULT_STATUS;
  return {
    companyName: values.companyName.trim(),
    roleTitle: values.roleTitle.trim(),
    status: values.status,
    priority: values.priority,
    // To Apply entries never carry an application date. For other statuses a
    // blank date on a new entry is filled with today by the server, and an
    // explicit blank on an existing entry clears it.
    appliedDate: isToApply ? null : values.appliedDate || null,
    followUpDate: isToApply ? null : values.followUpDate || null,
    deadlineDate: values.deadlineDate || null,
    stipend: stipendRaw === '' ? null : Number(stipendRaw),
    source: values.source.trim(),
    contactName: values.contactName.trim(),
    contactEmail: values.contactEmail.trim(),
    contactPhone: values.contactPhone.trim(),
    notes: values.notes.trim(),
    jobDescription: (values.jobDescription || '').trim(),
    resumeId: resumeId && resumeId !== UPLOAD_OPTION ? String(resumeId) : null,
  };
}

function FieldError({ id, message }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1 text-xs font-medium text-brick">
      <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export default function ApplicationFormModal({ open, mode, initial, onClose, onSubmit }) {
  const [values, setValues] = useState(() => toFormValues(initial));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const firstFieldRef = useRef(null);

  /* Resume picker / upload state */
  const [resumes, setResumes] = useState([]);
  const [resumesLoading, setResumesLoading] = useState(false);
  const [resumesError, setResumesError] = useState('');
  const [resumesTick, setResumesTick] = useState(0);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadLabel, setUploadLabel] = useState('');
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef(null);

  const isEdit = mode === 'edit';
  const isToApply = values.status === DEFAULT_STATUS;

  useEffect(() => {
    if (!open) return undefined;
    setValues(toFormValues(initial));
    setErrors({});
    setFormError('');
    setSubmitting(false);
    setUploadFile(null);
    setUploadLabel('');
    setUploadError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    const timer = setTimeout(() => {
      if (firstFieldRef.current) firstFieldRef.current.focus();
    }, 80);
    return () => clearTimeout(timer);
    // Only re-initialise when the dialog opens or switches to another record.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial && initial.id, isEdit]);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setResumesLoading(true);
    setResumesError('');
    api
      .listResumes()
      .then((res) => {
        if (!alive) return;
        setResumes(Array.isArray(res.resumes) ? res.resumes : []);
      })
      .catch((err) => {
        if (!alive) return;
        setResumesError((err && err.message) || 'Could not load your resumes.');
      })
      .finally(() => {
        if (alive) setResumesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, resumesTick]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const handleChange = (event) => {
    const { name, value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
    if (formError) setFormError('');
  };

  const handleStatusChange = (event) => {
    const nextStatus = event.target.value;
    setValues((prev) => {
      const next = { ...prev, status: nextStatus };
      if (nextStatus === DEFAULT_STATUS) {
        // To Apply entries have no application date or follow-up until applied.
        next.appliedDate = '';
        next.followUpDate = '';
      } else if (prev.status === DEFAULT_STATUS && nextStatus === 'Applied' && !prev.appliedDate) {
        // Moving into Applied sets the application date to today (still editable).
        next.appliedDate = istTodayIso();
      }
      return next;
    });
    setErrors((prev) => {
      const next = { ...prev };
      delete next.status;
      delete next.appliedDate;
      delete next.deadlineDate;
      delete next.followUpDate;
      return next;
    });
    if (formError) setFormError('');
  };

  const handleResumeSelect = (event) => {
    const next = event.target.value;
    setValues((prev) => ({ ...prev, resumeId: next }));
    setErrors((prev) => (prev.resumeId ? { ...prev, resumeId: undefined } : prev));
    setUploadError('');
    if (next !== UPLOAD_OPTION) {
      setUploadFile(null);
      setUploadLabel('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
    if (formError) setFormError('');
  };

  const handleFileChange = (event) => {
    const file = event.target.files && event.target.files[0] ? event.target.files[0] : null;
    setUploadFile(file);
    setUploadError(file ? validateResumeFile(file) : '');
    if (formError) setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;

    const nextErrors = validate(values);
    let resumeId = values.resumeId && values.resumeId !== UPLOAD_OPTION ? String(values.resumeId) : null;
    let fileError = '';
    if (values.resumeId === UPLOAD_OPTION) {
      fileError = uploadFile ? validateResumeFile(uploadFile) : 'Choose a PDF file to upload.';
      if (fileError) nextErrors.resumeId = fileError;
    }
    setErrors(nextErrors);
    setUploadError(fileError);
    if (Object.values(nextErrors).some(Boolean)) return;

    setSubmitting(true);
    setFormError('');
    let uploadingResume = false;
    try {
      if (values.resumeId === UPLOAD_OPTION) {
        uploadingResume = true;
        const uploaded = await api.uploadResume(uploadFile, uploadLabel.trim());
        const savedResume = uploaded && uploaded.resume;
        if (!savedResume || !savedResume.id) {
          throw new Error('The resume was uploaded but no record was returned. Please try again.');
        }
        resumeId = String(savedResume.id);
        uploadingResume = false;
        setResumes((prev) => [savedResume, ...prev.filter((item) => String(item.id) !== resumeId)]);
        setUploadFile(null);
        setUploadLabel('');
        if (fileInputRef.current) fileInputRef.current.value = '';
        setValues((prev) => ({ ...prev, resumeId }));
      }
      await onSubmit(buildPayload(values, resumeId));
    } catch (err) {
      if (uploadingResume) {
        setUploadError((err && err.message) || 'Could not upload the resume. Please try again.');
        return;
      }
      if (err && Array.isArray(err.details) && err.details.length) {
        const mapped = {};
        err.details.forEach((detail) => {
          if (detail && detail.field && !mapped[detail.field]) mapped[detail.field] = detail.message;
        });
        setErrors(mapped);
        setFormError(err.message || 'Please fix the highlighted fields.');
      } else {
        setFormError((err && err.message) || 'Could not save the application. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fieldProps = (name) => ({
    id: `app-${name}`,
    name,
    value: values[name],
    onChange: handleChange,
    disabled: submitting,
    'aria-invalid': errors[name] ? 'true' : 'false',
    'aria-describedby': errors[name] ? `app-${name}-error` : undefined,
  });

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="app-form-title">
      <div
        className="animate-fade fixed inset-0 bg-ink/55"
        onClick={() => {
          if (!submitting) onClose();
        }}
        aria-hidden="true"
      />

      <div className="relative flex min-h-full items-start justify-center p-4 sm:p-6 md:py-10">
        <div className="animate-pop relative w-full max-w-2xl border-2 border-ink bg-parchment shadow-hard-lg">
          <header className="flex items-center justify-between gap-3 border-b-2 border-ink bg-white px-5 py-4 md:px-6">
            <div>
              <h2 id="app-form-title" className="font-display text-2xl font-semibold tracking-tight">
                {isEdit ? 'Edit application' : 'Log an application'}
              </h2>
              <p className="mt-0.5 text-xs text-mute">
                {isEdit
                  ? 'Update the details or move this role to a new stage.'
                  : 'Only company and role are required — add a deadline for roles you have not applied to yet.'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Dots />
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="icon-btn h-8 w-8"
                aria-label="Close dialog"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </header>

          <form onSubmit={handleSubmit} noValidate className="px-5 py-5 md:px-6">
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="app-companyName" className="label">
                    Company name <span className="text-brick">*</span>
                  </label>
                  <input
                    {...fieldProps('companyName')}
                    ref={firstFieldRef}
                    type="text"
                    className="field"
                    placeholder="e.g. Razorpay"
                    autoComplete="organization"
                    maxLength={255}
                  />
                  <FieldError id="app-companyName-error" message={errors.companyName} />
                </div>
                <div>
                  <label htmlFor="app-roleTitle" className="label">
                    Role title <span className="text-brick">*</span>
                  </label>
                  <input
                    {...fieldProps('roleTitle')}
                    type="text"
                    className="field"
                    placeholder="e.g. Frontend Engineering Intern"
                    maxLength={255}
                  />
                  <FieldError id="app-roleTitle-error" message={errors.roleTitle} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
                <div>
                  <label htmlFor="app-status" className="label">
                    Status
                  </label>
                  <select
                    id="app-status"
                    name="status"
                    value={values.status}
                    onChange={handleStatusChange}
                    disabled={submitting}
                    className="field"
                  >
                    {STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="app-priority" className="label">
                    Priority
                  </label>
                  <select {...fieldProps('priority')} className="field">
                    {PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {priority}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="app-appliedDate" className="label">
                    Applied date{' '}
                    <span className="font-normal normal-case tracking-normal text-mute">
                      {isToApply ? '(set when you apply)' : '(optional)'}
                    </span>
                  </label>
                  <input
                    {...fieldProps('appliedDate')}
                    type="date"
                    className="field"
                    disabled={submitting || isToApply}
                    value={isToApply ? '' : values.appliedDate}
                  />
                  {isToApply ? (
                    <p className="mt-1.5 text-xs text-mute">
                      Filled with today automatically when you move this entry to Applied.
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-mute">New entries default to today. Editable any time.</p>
                  )}
                  <FieldError id="app-appliedDate-error" message={errors.appliedDate} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
                <div>
                  <label htmlFor="app-followUpDate" className="label">
                    Follow-up date{' '}
                    <span className="font-normal normal-case tracking-normal text-mute">(optional)</span>
                  </label>
                  <input
                    {...fieldProps('followUpDate')}
                    type="date"
                    className="field"
                    disabled={submitting || isToApply}
                    value={isToApply ? '' : values.followUpDate}
                  />
                  {isToApply ? (
                    <p className="mt-1.5 text-xs text-mute">Available once you have applied.</p>
                  ) : null}
                  <FieldError id="app-followUpDate-error" message={errors.followUpDate} />
                </div>
                <div>
                  <label htmlFor="app-deadlineDate" className="label">
                    Deadline{' '}
                    {isToApply ? (
                      <span className="text-brick">*</span>
                    ) : (
                      <span className="font-normal normal-case tracking-normal text-mute">(optional)</span>
                    )}
                  </label>
                  <input
                    {...fieldProps('deadlineDate')}
                    type="date"
                    className="field"
                    aria-required={isToApply ? 'true' : 'false'}
                  />
                  {isToApply ? (
                    <p className="mt-1.5 text-xs text-mute">
                      Required while To Apply. Email reminders go out 7, 3 and 1 days before, and on the deadline
                      morning (IST).
                    </p>
                  ) : null}
                  <FieldError id="app-deadlineDate-error" message={errors.deadlineDate} />
                </div>
                <div>
                  <label htmlFor="app-stipend" className="label">
                    Stipend (₹ / month)
                  </label>
                  <input
                    {...fieldProps('stipend')}
                    type="text"
                    inputMode="decimal"
                    className="field"
                    placeholder="25000"
                    autoComplete="off"
                  />
                  <FieldError id="app-stipend-error" message={errors.stipend} />
                </div>
              </div>

              <div>
                <label htmlFor="app-source" className="label">
                  Where did you find it?
                </label>
                <input
                  {...fieldProps('source')}
                  type="text"
                  className="field"
                  placeholder="LinkedIn, Internshala, Referral…"
                  list="app-source-suggestions"
                  maxLength={100}
                  autoComplete="off"
                />
                <datalist id="app-source-suggestions">
                  {SOURCE_SUGGESTIONS.map((source) => (
                    <option key={source} value={source} />
                  ))}
                </datalist>
                <FieldError id="app-source-error" message={errors.source} />
              </div>

              <fieldset className="border-2 border-ink bg-white/60 p-4">
                <legend className="px-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">
                  Contact (optional)
                </legend>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <label htmlFor="app-contactName" className="label">
                      Name
                    </label>
                    <input
                      {...fieldProps('contactName')}
                      type="text"
                      className="field"
                      placeholder="Recruiter name"
                      autoComplete="off"
                      maxLength={255}
                    />
                    <FieldError id="app-contactName-error" message={errors.contactName} />
                  </div>
                  <div>
                    <label htmlFor="app-contactEmail" className="label">
                      Email
                    </label>
                    <input
                      {...fieldProps('contactEmail')}
                      type="email"
                      className="field"
                      placeholder="name@company.com"
                      autoComplete="off"
                      maxLength={255}
                    />
                    <FieldError id="app-contactEmail-error" message={errors.contactEmail} />
                  </div>
                  <div>
                    <label htmlFor="app-contactPhone" className="label">
                      Phone
                    </label>
                    <input
                      {...fieldProps('contactPhone')}
                      type="tel"
                      className="field"
                      placeholder="+91 …"
                      autoComplete="off"
                      maxLength={50}
                    />
                    <FieldError id="app-contactPhone-error" message={errors.contactPhone} />
                  </div>
                </div>
              </fieldset>

              <div>
                <label htmlFor="app-notes" className="label">
                  Notes
                </label>
                <textarea
                  {...fieldProps('notes')}
                  rows={3}
                  className="field resize-y"
                  placeholder="Interview rounds, take-home details, referral context, anything worth remembering…"
                />
                <FieldError id="app-notes-error" message={errors.notes} />
              </div>

              <div>
                <label htmlFor="app-jobDescription" className="label">
                  Job description{' '}
                  <span className="font-normal normal-case tracking-normal text-mute">(optional)</span>
                </label>
                <textarea
                  {...fieldProps('jobDescription')}
                  rows={4}
                  className="field resize-y"
                  placeholder="Paste the role description, responsibilities or key requirements…"
                />
                <div className="mt-1.5 flex items-start justify-between gap-3">
                  <FieldError id="app-jobDescription-error" message={errors.jobDescription} />
                  <span className="ml-auto shrink-0 text-[11px] text-mute">
                    {(values.jobDescription || '').length.toLocaleString()} / 10,000
                  </span>
                </div>
              </div>

              <fieldset className="border-2 border-ink bg-white/60 p-4">
                <legend className="px-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">
                  Resume (optional)
                </legend>
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="app-resumeId" className="label">
                      Attach a resume
                    </label>
                    <select
                      id="app-resumeId"
                      name="resumeId"
                      value={values.resumeId}
                      onChange={handleResumeSelect}
                      disabled={submitting}
                      className="field"
                      aria-invalid={errors.resumeId ? 'true' : 'false'}
                      aria-describedby={errors.resumeId ? 'app-resumeId-error' : undefined}
                    >
                      <option value="">
                        {resumesLoading ? 'Loading your resumes…' : 'No resume linked'}
                      </option>
                      {values.resumeId &&
                      values.resumeId !== UPLOAD_OPTION &&
                      !resumesLoading &&
                      !resumes.some((resume) => String(resume.id) === String(values.resumeId)) ? (
                        <option value={values.resumeId}>Linked resume</option>
                      ) : null}
                      {resumes.map((resume) => (
                        <option key={resume.id} value={String(resume.id)}>
                          {resume.label}
                          {resume.hasText ? '' : ' (no text extracted)'}
                        </option>
                      ))}
                      <option value={UPLOAD_OPTION}>Upload a new PDF…</option>
                    </select>
                  </div>
                  <Link
                    to="/resumes"
                    target="_blank"
                    rel="noreferrer"
                    className="mb-2.5 shrink-0 text-xs font-semibold text-brick underline decoration-brick underline-offset-2 hover:text-ink"
                  >
                    Manage resumes
                  </Link>
                </div>

                {resumesError ? (
                  <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium text-brick">
                    <AlertCircle size={13} className="shrink-0" aria-hidden="true" />
                    <span>{resumesError}</span>
                    <button
                      type="button"
                      onClick={() => setResumesTick((tick) => tick + 1)}
                      className="font-semibold underline underline-offset-2"
                    >
                      Try again
                    </button>
                  </p>
                ) : null}

                {values.resumeId === UPLOAD_OPTION ? (
                  <div className="mt-3 space-y-3 border-2 border-dashed border-ink/30 bg-parchment/70 p-3">
                    <div>
                      <label htmlFor="app-resumeFile" className="label">
                        PDF file
                      </label>
                      <input
                        ref={fileInputRef}
                        id="app-resumeFile"
                        name="resumeFile"
                        type="file"
                        accept="application/pdf,.pdf"
                        onChange={handleFileChange}
                        disabled={submitting}
                        aria-invalid={uploadError || errors.resumeId ? 'true' : 'false'}
                        className="block w-full cursor-pointer border-2 border-ink bg-white text-xs font-medium text-ink file:mr-3 file:cursor-pointer file:border-0 file:border-r-2 file:border-ink file:bg-mustard file:px-3 file:py-2 file:text-xs file:font-semibold file:text-ink disabled:cursor-not-allowed disabled:opacity-60"
                      />
                      <p className="mt-1.5 text-[11px] leading-relaxed text-mute">
                        PDF only, 2 MB max. Stored privately in your account — you can download or delete it
                        later under My resumes.
                      </p>
                    </div>
                    <div>
                      <label htmlFor="app-resumeLabel" className="label">
                        Label{' '}
                        <span className="font-normal normal-case tracking-normal text-mute">(optional)</span>
                      </label>
                      <input
                        id="app-resumeLabel"
                        name="resumeLabel"
                        type="text"
                        value={uploadLabel}
                        onChange={(event) => setUploadLabel(event.target.value)}
                        disabled={submitting}
                        maxLength={255}
                        placeholder="e.g. Software Engineer CV"
                        className="field"
                      />
                      <p className="mt-1.5 text-[11px] text-mute">Defaults to the file name if left blank.</p>
                    </div>
                    {uploadFile && !uploadError ? (
                      <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
                        <FileText size={14} className="shrink-0" aria-hidden="true" />
                        <span className="truncate">{uploadFile.name}</span>
                        <span className="shrink-0 text-mute">{Math.max(1, Math.round(uploadFile.size / 1024))} KB</span>
                      </p>
                    ) : null}
                    {uploadError || errors.resumeId ? (
                      <p
                        id="app-resumeId-error"
                        role="alert"
                        className="flex items-start gap-1 text-xs font-medium text-brick"
                      >
                        <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span>{uploadError || errors.resumeId}</span>
                      </p>
                    ) : null}
                  </div>
                ) : errors.resumeId ? (
                  <FieldError id="app-resumeId-error" message={errors.resumeId} />
                ) : null}
              </fieldset>
            </div>

            {formError ? (
              <div
                role="alert"
                className="mt-5 flex items-start gap-2 border-2 border-brick bg-brick/10 px-3 py-2.5 text-sm font-medium text-brick"
              >
                <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            ) : null}

            <div className="mt-6 flex flex-col-reverse gap-3 border-t-2 border-ink/15 pt-5 sm:flex-row sm:items-center sm:justify-end">
              <button type="button" onClick={onClose} disabled={submitting} className="btn btn-light btn-press px-5 py-3">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="btn btn-dark btn-press px-6 py-3">
                {submitting ? (
                  <Loader2 size={17} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Save size={17} aria-hidden="true" />
                )}
                {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Add to tracker'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
