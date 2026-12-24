import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Save, X } from 'lucide-react';
import { Dots } from '../Chrome';
import { DEFAULT_STATUS, EMPTY_APPLICATION, PRIORITIES, SOURCE_SUGGESTIONS, STATUSES } from '../../lib/constants';
import { istTodayIso } from '../../lib/format';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  return errors;
}

function buildPayload(values) {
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

  const isEdit = mode === 'edit';
  const isToApply = values.status === DEFAULT_STATUS;

  useEffect(() => {
    if (!open) return undefined;
    setValues(toFormValues(initial));
    setErrors({});
    setFormError('');
    setSubmitting(false);
    const timer = setTimeout(() => {
      if (firstFieldRef.current) firstFieldRef.current.focus();
    }, 80);
    return () => clearTimeout(timer);
    // Only re-initialise when the dialog opens or switches to another record.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial && initial.id, isEdit]);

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

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;

    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    setSubmitting(true);
    setFormError('');
    try {
      await onSubmit(buildPayload(values));
    } catch (err) {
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
