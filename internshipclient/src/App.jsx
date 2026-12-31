import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Landing from './pages/Landing.jsx';

// The dashboard (Recharts, modals) and auth pages are split into their own
// chunks so the landing page stays light.
const Login = lazy(() => import('./pages/Login.jsx'));
const Signup = lazy(() => import('./pages/Signup.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Notifications = lazy(() => import('./pages/Notifications.jsx'));
const Resumes = lazy(() => import('./pages/Resumes.jsx'));
const Ask = lazy(() => import('./pages/Ask.jsx'));

function RouteFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-parchment">
      <div
        className="h-9 w-9 animate-spin border-2 border-ink border-t-brick"
        role="status"
        aria-label="Loading"
      />
    </div>
  );
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/resumes" element={<Resumes />} />
        <Route path="/ask" element={<Ask />} />
        {/* The Catalyst SDK occasionally redirects to legacy /app/ paths on Slate. */}
        <Route path="/app" element={<Navigate to="/dashboard" replace />} />
        <Route path="/app/*" element={<Navigate to="/dashboard" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
