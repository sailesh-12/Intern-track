import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, Lock, LogIn, Mail } from 'lucide-react';
import { Dots, Stripe, Wordmark } from '../components/Chrome';
import { api, ApiClientError } from '../lib/api';
import { fetchSession } from '../lib/auth';
import { setToken } from '../lib/session';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(values) {
  const errors = {};
  const email = values.email.trim();
  if (!email) errors.email = 'Email is required.';
  else if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';
  if (!values.password) errors.password = 'Password is required.';
  return errors;
}

function describeLoginError(err) {
  if (!(err instanceof ApiClientError)) {
    return 'Something went wrong. Please try again.';
  }
  if (err.status === 0) return 'Unable to reach the server. Check your connection and try again.';
  if (err.status === 401) return err.message || 'Incorrect email or password.';
  if (err.status === 429) return err.message || 'Too many sign-in attempts. Please wait a few minutes and try again.';
  return err.message || 'We could not sign you in. Please try again.';
}

export default function Login() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [values, setValues] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    document.title = 'Log in — InternTrack';
    let alive = true;
    (async () => {
      // If this browser already holds a valid session token, go straight to
      // the dashboard. An invalid/expired token is cleared by fetchSession().
      const user = await fetchSession();
      if (!alive) return;
      if (user) {
        navigate('/dashboard', { replace: true });
        return;
      }
      setChecking(false);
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
      const res = await api.login({
        email: values.email.trim().toLowerCase(),
        password: values.password,
      });
      setToken(res.token);
      navigate('/dashboard', { replace: true });
      return;
    } catch (err) {
      setFormError(describeLoginError(err));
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
          <div className="panel bg-white p-6 shadow-mustard md:p-8">
            <div className="mb-6 flex items-center justify-between gap-3 border-b-2 border-ink pb-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">Welcome back</h1>
                <p className="mt-1 text-sm text-mute">Sign in to open your application tracker.</p>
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
                <div>
                  <label htmlFor="email" className="label">
                    Email address
                  </label>
                  <div className="relative">
                    <Mail
                      size={16}
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
                      aria-hidden="true"
                    />
                    <input
                      id="email"
                      name="email"
                      type="email"
                      className="field pl-10"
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
                  </div>
                  {errors.email ? (
                    <p id="email-error" className="mt-1.5 text-xs font-medium text-brick">
                      {errors.email}
                    </p>
                  ) : null}
                </div>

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
                      type={showPassword ? 'text' : 'password'}
                      className="field px-10"
                      placeholder="Your password"
                      autoComplete="current-password"
                      maxLength={128}
                      value={values.password}
                      onChange={handleChange}
                      aria-invalid={errors.password ? 'true' : 'false'}
                      aria-describedby={errors.password ? 'password-error' : undefined}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-mute transition-colors hover:text-ink"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                    </button>
                  </div>
                  {errors.password ? (
                    <p id="password-error" className="mt-1.5 text-xs font-medium text-brick">
                      {errors.password}
                    </p>
                  ) : null}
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
                      <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Signing you in…
                    </>
                  ) : (
                    <>
                      <LogIn size={18} aria-hidden="true" /> Sign in
                    </>
                  )}
                </button>

                <p className="flex items-center justify-center gap-1.5 text-xs leading-relaxed text-mute">
                  <Lock size={13} aria-hidden="true" /> Passwords are stored only as salted scrypt hashes.
                </p>
              </form>
            )}
          </div>

          <div className="mt-7 text-center text-sm text-mute">
            New to InternTrack?{' '}
            <Link to="/signup" className="font-semibold text-brick underline underline-offset-4 hover:text-ink">
              Create an account <ArrowRight size={14} className="inline" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
