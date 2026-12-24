import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, Loader2, Lock, UserPlus } from 'lucide-react';
import { Dots, Stripe, Wordmark } from '../components/Chrome';
import { api, ApiClientError } from '../lib/api';
import { fetchSession } from '../lib/auth';
import { hasToken, setToken } from '../lib/session';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(values) {
  const errors = {};
  const firstName = values.firstName.trim();
  const lastName = values.lastName.trim();
  const email = values.email.trim();

  if (!firstName) errors.firstName = 'First name is required.';
  else if (firstName.length > 100) errors.firstName = 'First name is too long.';

  if (!lastName) errors.lastName = 'Last name is required.';
  else if (lastName.length > 100) errors.lastName = 'Last name is too long.';

  if (!email) errors.email = 'Email is required.';
  else if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';
  else if (email.length > 254) errors.email = 'Email is too long.';

  if (!values.password) errors.password = 'Password is required.';
  else if (values.password.length < 8) errors.password = 'Password must be at least 8 characters.';
  else if (values.password.length > 128) errors.password = 'Password must be 128 characters or fewer.';
  else if (!/[A-Za-z]/.test(values.password) || !/[0-9]/.test(values.password)) {
    errors.password = 'Password must include at least one letter and one number.';
  }

  if (!values.confirmPassword) errors.confirmPassword = 'Confirm your password.';
  else if (values.confirmPassword !== values.password) errors.confirmPassword = 'Passwords do not match.';

  return errors;
}

function describeSignupError(err) {
  if (!(err instanceof ApiClientError)) {
    return 'Something went wrong. Please try again.';
  }
  if (err.status === 0) return 'Unable to reach the server. Check your connection and try again.';
  if (err.code === 'EMAIL_TAKEN') {
    return 'An account with this email already exists. Try signing in instead.';
  }
  return err.message || 'We could not create your account. Please try again.';
}

export default function Signup() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(() => hasToken());
  const [values, setValues] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Create account — InternTrack';
    if (!hasToken()) return undefined;
    let alive = true;
    (async () => {
      // A browser that already has a valid session goes straight to the tracker.
      const user = await fetchSession();
      if (!alive) return;
      if (user) navigate('/dashboard', { replace: true });
      else setChecking(false);
    })();
    return () => {
      alive = false;
    };
  }, [navigate]);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    if (formError) setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setFormError('');
    setBusy(true);
    try {
      const res = await api.signup({
        firstName: values.firstName.trim(),
        lastName: values.lastName.trim(),
        email: values.email.trim().toLowerCase(),
        password: values.password,
      });
      setToken(res.token);
      navigate('/dashboard', { replace: true });
      return;
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'VALIDATION_ERROR' && err.details) {
        setErrors(err.details);
      }
      setFormError(describeSignupError(err));
    }
    setBusy(false);
  };

  return (
    <div className="flex min-h-screen flex-col bg-parchment text-ink">
      <Stripe />

      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-6 py-6">
        <Wordmark />
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm font-medium underline-offset-4 transition-colors hover:text-brick hover:underline"
        >
          <ArrowLeft size={16} aria-hidden="true" /> Back home
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col items-center px-6 pb-20 pt-4 md:pt-10">
        <div className="w-full max-w-lg">
          <div className="panel bg-white p-6 shadow-hard-lg md:p-8">
            <div className="mb-6 flex items-center justify-between gap-3 border-b-2 border-ink pb-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">Create your account</h1>
                <p className="mt-1 text-sm text-mute">Free forever. Your applications stay private to you.</p>
              </div>
              <Dots />
            </div>

            {checking ? (
              <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 text-mute" role="status">
                <Loader2 size={26} className="animate-spin" aria-hidden="true" />
                <span className="text-sm">Checking your session…</span>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="space-y-5">
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="firstName" className="label">
                      First name
                    </label>
                    <input
                      id="firstName"
                      name="firstName"
                      type="text"
                      className="field"
                      placeholder="Ananya"
                      autoComplete="given-name"
                      maxLength={100}
                      value={values.firstName}
                      onChange={handleChange}
                      aria-invalid={errors.firstName ? 'true' : 'false'}
                      aria-describedby={errors.firstName ? 'firstName-error' : undefined}
                      disabled={busy}
                    />
                    {errors.firstName ? (
                      <p id="firstName-error" className="mt-1.5 text-xs font-medium text-brick">
                        {errors.firstName}
                      </p>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="lastName" className="label">
                      Last name
                    </label>
                    <input
                      id="lastName"
                      name="lastName"
                      type="text"
                      className="field"
                      placeholder="Sharma"
                      autoComplete="family-name"
                      maxLength={100}
                      value={values.lastName}
                      onChange={handleChange}
                      aria-invalid={errors.lastName ? 'true' : 'false'}
                      aria-describedby={errors.lastName ? 'lastName-error' : undefined}
                      disabled={busy}
                    />
                    {errors.lastName ? (
                      <p id="lastName-error" className="mt-1.5 text-xs font-medium text-brick">
                        {errors.lastName}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div>
                  <label htmlFor="email" className="label">
                    Email address
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    className="field"
                    placeholder="you@college.edu"
                    autoComplete="email"
                    inputMode="email"
                    maxLength={254}
                    value={values.email}
                    onChange={handleChange}
                    aria-invalid={errors.email ? 'true' : 'false'}
                    aria-describedby={errors.email ? 'email-error' : undefined}
                    disabled={busy}
                  />
                  {errors.email ? (
                    <p id="email-error" className="mt-1.5 text-xs font-medium text-brick">
                      {errors.email}
                    </p>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="password" className="label">
                      Password
                    </label>
                    <div className="relative">
                      <Lock
                        size={16}
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
                        aria-hidden="true"
                      />
                      <input
                        id="password"
                        name="password"
                        type="password"
                        className="field pl-10"
                        placeholder="At least 8 characters"
                        autoComplete="new-password"
                        maxLength={128}
                        value={values.password}
                        onChange={handleChange}
                        aria-invalid={errors.password ? 'true' : 'false'}
                        aria-describedby={errors.password ? 'password-error' : 'password-hint'}
                        disabled={busy}
                      />
                    </div>
                    {errors.password ? (
                      <p id="password-error" className="mt-1.5 text-xs font-medium text-brick">
                        {errors.password}
                      </p>
                    ) : (
                      <p id="password-hint" className="mt-1.5 text-xs text-mute">
                        8+ characters with a letter and a number.
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="confirmPassword" className="label">
                      Confirm password
                    </label>
                    <input
                      id="confirmPassword"
                      name="confirmPassword"
                      type="password"
                      className="field"
                      placeholder="Repeat password"
                      autoComplete="new-password"
                      maxLength={128}
                      value={values.confirmPassword}
                      onChange={handleChange}
                      aria-invalid={errors.confirmPassword ? 'true' : 'false'}
                      aria-describedby={errors.confirmPassword ? 'confirmPassword-error' : undefined}
                      disabled={busy}
                    />
                    {errors.confirmPassword ? (
                      <p id="confirmPassword-error" className="mt-1.5 text-xs font-medium text-brick">
                        {errors.confirmPassword}
                      </p>
                    ) : null}
                  </div>
                </div>

                {formError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 border-2 border-brick bg-brick/10 px-3 py-2.5 text-sm font-medium text-brick"
                  >
                    <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{formError}</span>
                  </div>
                ) : null}

                <button type="submit" disabled={busy} className="btn btn-dark btn-press w-full py-4 text-base">
                  {busy ? (
                    <>
                      <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Creating your account…
                    </>
                  ) : (
                    <>
                      <UserPlus size={18} aria-hidden="true" /> Create account
                    </>
                  )}
                </button>

                <p className="text-center text-xs leading-relaxed text-mute">
                  Your password is hashed on the server and never stored in plain text.
                </p>
              </form>
            )}
          </div>

          <div className="mt-7 text-center text-sm text-mute">
            Already tracking with us?{' '}
            <Link to="/login" className="font-semibold text-brick underline underline-offset-4 hover:text-ink">
              Log in <ArrowRight size={14} className="inline" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
