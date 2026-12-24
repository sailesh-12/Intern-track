import { Link } from 'react-router-dom';

/** Four-layer stripe at the very top of every page (red / orange / yellow / ink). */
export function Stripe({ className = '' }) {
  return (
    <div className={`w-full ${className}`} aria-hidden="true">
      <div className="h-3 w-full bg-[#c24b46]" />
      <div className="h-3 w-full bg-[#d67035]" />
      <div className="h-3 w-full bg-[#e8b056]" />
      <div className="h-3 w-full bg-[#2d3235]" />
    </div>
  );
}

/** Retro dot pair used in card headers (red + yellow, like the reference). */
export function Dots({ className = '' }) {
  return (
    <div className={`flex shrink-0 items-center gap-1.5 ${className}`} aria-hidden="true">
      <span className="dot bg-brick" />
      <span className="dot bg-mustard" />
    </div>
  );
}

/** Mono wordmark with a hard drop shadow. */
export function Wordmark({ to = '/', className = '', onClick }) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className={`inline-block whitespace-nowrap font-mono text-2xl font-bold tracking-tight text-brick drop-shadow-[2px_2px_0_#2d3235] sm:text-3xl ${className}`}
    >
      InternTrack<span className="text-ink drop-shadow-none">.</span>
    </Link>
  );
}

/** Small brand lockup used inside the dashboard header. */
export function MiniMark({ className = '' }) {
  return (
    <span
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center border-2 border-ink bg-ink text-parchment shadow-hard-2 ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="#efeadd" strokeWidth="2.5">
        <path d="M5 13l4 4 10-11" strokeLinecap="square" />
      </svg>
    </span>
  );
}
