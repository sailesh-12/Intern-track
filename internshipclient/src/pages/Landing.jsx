import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlarmClock,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Contact,
  History,
  ListChecks,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Dots, Stripe, Wordmark } from '../components/Chrome';
import { fetchSession } from '../lib/auth';

const TICKER_ITEMS = [
  { icon: CalendarClock, tone: 'text-forest', label: 'Deadline radar' },
  { icon: BellRing, tone: 'text-mustard', label: 'Follow-up nudges' },
  { icon: Lock, tone: 'text-brick', label: 'Private workspace' },
  { icon: History, tone: 'text-tang', label: 'Status timelines' },
];

const FEATURES = [
  {
    icon: ListChecks,
    box: 'bg-brick text-white',
    title: 'One pipeline, every stage',
    body: 'Log a role before you apply and move it from To Apply → Applied → Screening → Interview → Offer. Every move is timestamped in a status timeline.',
  },
  {
    icon: AlarmClock,
    box: 'bg-mustard text-ink',
    title: 'Deadline radar',
    body: 'Roles marked To Apply appear under “Needs applying soon”, soonest deadline first. Optional email reminders go out 7, 3 and 1 days before — plus one nudge if a deadline slips.',
  },
  {
    icon: BellRing,
    box: 'bg-forest text-white',
    title: 'Follow-up nudges',
    body: "Give each application a follow-up date. We'll list overdue check-ins, longest-waiting first, so nothing goes cold.",
  },
  {
    icon: BarChart3,
    box: 'bg-mustard text-ink',
    title: 'Analytics that make sense',
    body: 'See your response rate, interview conversion, applications over time and which sources actually lead to interviews.',
  },
  {
    icon: Contact,
    box: 'bg-forest text-white',
    title: 'Contacts stay attached',
    body: 'Recruiter names, emails and phone numbers live on the role — not lost in an inbox thread or a notebook margin.',
  },
  {
    icon: ShieldCheck,
    box: 'bg-brick text-white',
    title: 'Yours alone',
    body: 'Every read and write is scoped to your signed-in account on the server. No shared boards, no peeking at anyone else’s applications.',
  },
];

const STEPS = [
  {
    n: '1',
    tone: 'bg-brick text-white',
    title: 'Log the role',
    body: 'Company, role, deadline and source — or just company and role if you have already applied. Twenty seconds, tops.',
  },
  {
    n: '2',
    tone: 'bg-tang text-ink',
    title: 'Work the follow-ups',
    body: 'Set check-in and deadline dates. The dashboard tells you what needs attention today, and optional email reminders cover deadlines and follow-ups.',
  },
  {
    n: '3',
    tone: 'bg-mustard text-ink',
    title: 'Watch the pipeline move',
    body: 'Hear back? Update the status. Your funnel, response rate and interview count update instantly.',
  },
];

const SHEET_ROWS = [
  { company: 'Zomato', role: 'Product Design Intern', status: 'Interview', days: '12', followUp: 'Today', tone: 'bg-tang text-white' },
  { company: 'Razorpay', role: 'Frontend Engineering Intern', status: 'Screening', days: '4', followUp: '22 Dec', tone: 'bg-mustard text-ink' },
  { company: 'Freshworks', role: 'Data Analyst Intern', status: 'Offer', days: '21', followUp: '—', tone: 'bg-forest text-white' },
  { company: 'Swiggy', role: 'Backend Intern', status: 'Applied', days: '1', followUp: '24 Dec', tone: 'bg-parchment text-ink' },
  { company: 'Zerodha', role: 'Ops Intern', status: 'Rejected', days: '18', followUp: '—', tone: 'bg-brick text-white' },
];

const FAQS = [
  {
    q: 'Is my application data private?',
    a: 'Yes. Every request is authenticated with your own InternTrack session, and the server resolves your user ID from that session before reading or writing data. You only ever see your own applications — even if you guess another record’s ID.',
  },
  {
    q: 'How are “days elapsed” calculated?',
    a: 'They are computed at read time from your applied date and today’s date in IST, so the counter is always current. Roles you have not applied to yet show days left to apply instead, and analytics only count entries that have an application date.',
  },
  {
    q: 'Can I get email reminders?',
    a: 'Yes. InternTrack can email deadline reminders for To Apply entries (7, 3 and 1 days before and on the deadline morning), one missed-deadline alert, follow-up reminders for applications 10+ days old and a Monday digest. Each one can be switched on or off under Notifications after you sign in.',
  },
  {
    q: 'How does the funnel count interviews?',
    a: 'The funnel reflects each application’s current status. Moving a role from Applied to Screening raises the Screening bar; moving it back to Applied lowers it again. The full transition log stays available in the application’s status history.',
  },
  {
    q: 'Can I correct a status I set by mistake?',
    a: 'Absolutely. Change the status from the table or the detail panel and the correction is appended to the timeline, keeping the full history intact.',
  },
  {
    q: 'Does it work on my phone?',
    a: 'Yes. The landing page, forms and dashboard all reflow for small screens, and the applications table becomes a stack of touch-friendly cards on mobile.',
  },
];

function HeroPreviewCard() {
  const rows = [
    { company: 'Zomato', role: 'Product Design Intern', status: 'Interview', badge: 'bg-tang text-white', day: 'Day 12', note: null },
    { company: 'Razorpay', role: 'Frontend Engineering Intern', status: 'Screening', badge: 'bg-mustard text-ink', day: 'Day 4', note: null },
    { company: 'Freshworks', role: 'Data Analyst Intern', status: 'Offer', badge: 'bg-forest text-white', day: 'Day 21', note: null },
    { company: 'Swiggy', role: 'Backend Intern', status: 'Applied', badge: 'bg-parchment text-ink', day: 'Today', note: 'Follow up' },
  ];

  return (
    <div className="relative mx-auto w-full min-w-0 max-w-md md:ml-auto">
      <div className="panel w-full bg-white p-5 shadow-mustard sm:p-6 md:p-8">
        <div className="mb-6 flex items-center justify-between gap-3 border-b-2 border-ink pb-4">
          <h3 className="font-display text-xl font-semibold tracking-tight md:text-2xl">Today’s pipeline</h3>
          <Dots />
        </div>

        <ul className="space-y-3">
          {rows.map((row) => (
            <li
              key={row.company}
              className="flex items-center gap-3 border-2 border-ink/10 bg-parchment/40 p-2.5 transition-colors hover:border-ink/40"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center border-2 border-ink bg-parchment font-display text-base font-bold">
                {row.company[0]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-sm font-semibold leading-tight">{row.role}</span>
                <span className="mt-0.5 block truncate text-xs text-mute">
                  {row.company} · {row.day}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className={`chip ${row.badge}`}>{row.status}</span>
                {row.note ? (
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-brick">{row.note}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-5 grid grid-cols-3 gap-2 border-t-2 border-ink pt-4 text-center">
          <div>
            <div className="font-display text-2xl font-bold leading-none">24</div>
            <div className="mt-1 text-[10px] uppercase tracking-wide text-mute">Applied</div>
          </div>
          <div className="border-x-2 border-ink/15">
            <div className="font-display text-2xl font-bold leading-none text-tang">6</div>
            <div className="mt-1 text-[10px] uppercase tracking-wide text-mute">Interviews</div>
          </div>
          <div>
            <div className="font-display text-2xl font-bold leading-none text-forest">2</div>
            <div className="mt-1 text-[10px] uppercase tracking-wide text-mute">Offers</div>
          </div>
        </div>
      </div>

      <div className="absolute -bottom-5 -left-3 hidden -rotate-3 items-center gap-1.5 border-2 border-ink bg-forest px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-white shadow-hard-sm sm:inline-flex">
        <Sparkles size={14} aria-hidden="true" /> Deadline radar on
      </div>
      <div className="absolute -right-3 -top-5 hidden rotate-3 items-center gap-1.5 border-2 border-ink bg-mustard px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink shadow-hard-sm sm:inline-flex">
        <CheckCircle2 size={14} aria-hidden="true" /> Synced to your account
      </div>
    </div>
  );
}

export default function Landing() {
  const [session, setSession] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchSession().then((user) => {
      if (!alive) return;
      setSession(user);
      setAuthChecked(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const primaryHref = session ? '/dashboard' : '/signup';

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-parchment text-ink">
      <Stripe />

      {/* ------------------------------------------------------------ */}
      {/* Navigation                                                   */}
      {/* ------------------------------------------------------------ */}
      <header>
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-5 sm:gap-4 sm:px-6 sm:py-6 md:flex-row">
          <Wordmark />
          <nav
            aria-label="Primary"
            className="flex w-full flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm font-medium sm:w-auto sm:gap-x-6 sm:gap-y-3 sm:text-base md:text-lg"
          >
            <a href="#features" className="underline-offset-4 transition-colors hover:text-brick hover:underline">
              Features
            </a>
            <a href="#workflow" className="underline-offset-4 transition-colors hover:text-brick hover:underline">
              How it works
            </a>
            <a href="#faq" className="underline-offset-4 transition-colors hover:text-brick hover:underline">
              FAQ
            </a>
            {session ? (
              <Link to="/dashboard" className="btn btn-dark btn-press px-4 py-2 sm:px-5 sm:py-2.5">
                Open dashboard <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <a href="/login" className="underline-offset-4 transition-colors hover:text-brick hover:underline">
                  Log in
                </a>
                <Link to="/signup" className="btn btn-dark btn-press px-4 py-2 sm:px-5 sm:py-2.5">
                  Sign Up
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        {/* ---------------------------------------------------------- */}
        {/* Hero                                                       */}
        {/* ---------------------------------------------------------- */}
        <section aria-labelledby="hero-title" className="relative overflow-hidden">
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 pb-14 pt-8 sm:px-6 sm:pb-16 sm:pt-10 md:grid-cols-2 md:gap-12 md:py-24">
            <div className="min-w-0">
              <p className="mb-5 inline-block border-2 border-ink bg-mustard px-3 py-1 text-[11px] font-semibold uppercase tracking-wide sm:mb-6 sm:text-xs">
                Built for internship season
              </p>
              <h1
                id="hero-title"
                className="text-balance font-display text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl md:text-7xl"
              >
                The <span className="italic text-brick">lightweight</span> tracker for your internship hunt.
              </h1>
              <p className="mt-5 max-w-xl text-base text-mute sm:mt-6 sm:text-lg md:text-xl lg:text-2xl">
                Stop juggling spreadsheets, bookmarks and sticky notes. Log every role you apply to, see exactly how long
                it’s been, and never miss a follow-up or deadline again.
              </p>

              <div className="mt-7 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:gap-4">
                <Link to={primaryHref} className="btn btn-green btn-press px-6 py-4 text-base md:text-lg">
                  {session ? 'Open dashboard' : 'Start tracking free'}
                  <ArrowRight size={20} aria-hidden="true" />
                </Link>
                <a href="#workflow" className="btn btn-light btn-press px-6 py-4 text-base md:text-lg">
                  See how it works
                </a>
              </div>

              <p className="mt-5 text-xs text-mute">
                Free to use · Private by default · No credit card, ever
              </p>
            </div>

            <HeroPreviewCard />
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* Ticker                                                     */}
        {/* ---------------------------------------------------------- */}
        <section aria-label="Highlights" className="border-y-2 border-ink bg-white py-4">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-6 gap-y-3 px-4 sm:gap-x-10 sm:px-6 md:justify-around">
            {TICKER_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <span
                  key={item.label}
                  className="inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-wide sm:text-base md:text-lg"
                >
                  <Icon size={22} className={item.tone} aria-hidden="true" />
                  {item.label}
                </span>
              );
            })}
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* Features                                                   */}
        {/* ---------------------------------------------------------- */}
        <section id="features" aria-labelledby="features-title" className="scroll-mt-6">
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 md:py-24">
            <div className="max-w-3xl">
              <p className="eyebrow mb-3">Features</p>
              <h2 id="features-title" className="text-balance font-display text-3xl font-semibold tracking-tight sm:text-4xl md:text-5xl">
                Everything you need to stay on top of your search
              </h2>
              <p className="mt-4 max-w-2xl text-base text-mute sm:text-lg md:text-xl">
                Purpose-built for internship applications — not adapted from a sales CRM. Every screen answers one
                question: what should I do next?
              </p>
            </div>

            <div className="mt-10 grid gap-5 sm:mt-12 sm:gap-8 md:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature, index) => {
                const Icon = feature.icon;
                return (
                  <article
                    key={feature.title}
                    className="group relative flex min-w-0 flex-col border-2 border-ink bg-white p-5 shadow-soft transition-transform duration-150 hover:-translate-y-1 sm:p-7"
                  >
                    <span className="absolute right-5 top-5 font-mono text-xs font-semibold text-mute/60 sm:right-6 sm:top-6">
                      0{index + 1}
                    </span>
                    <span className={`mb-5 inline-flex w-fit border-2 border-ink p-3 shadow-hard-sm sm:mb-6 ${feature.box}`}>
                      <Icon size={26} aria-hidden="true" />
                    </span>
                    <h3 className="font-display text-xl font-semibold tracking-tight sm:text-2xl">{feature.title}</h3>
                    <p className="mt-3 text-sm leading-relaxed text-mute sm:text-base">{feature.body}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* Dark workflow                                              */}
        {/* ---------------------------------------------------------- */}
        <section id="workflow" aria-labelledby="workflow-title" className="scroll-mt-0 border-y-2 border-black bg-ink py-16 text-parchment sm:py-20 md:py-24">
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:gap-14 sm:px-6 lg:grid-cols-2 lg:gap-16">
            <div className="min-w-0">
              <p className="mb-3 inline-block border-2 border-parchment px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-mustard sm:text-xs">
                How it works
              </p>
              <h2 id="workflow-title" className="text-balance font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl md:text-5xl">
                From first application to signed offer — without the chaos.
              </h2>
              <p className="mt-4 max-w-xl text-base text-parchment/70 sm:mt-5 sm:text-lg">
                Three habits, one dashboard. The tracker does the date math so you can spend your energy on interviews
                and take-homes.
              </p>

              <ol className="mt-8 space-y-6 sm:mt-10 sm:space-y-8">
                {STEPS.map((step) => (
                  <li key={step.n} className="flex gap-4 sm:gap-5">
                    <span
                      className={`flex h-11 w-11 shrink-0 items-center justify-center border-2 border-parchment font-display text-lg font-bold shadow-[4px_4px_0_0_#efeadd] sm:h-12 sm:w-12 sm:text-xl ${step.tone}`}
                      aria-hidden="true"
                    >
                      {step.n}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-display text-lg font-semibold sm:text-xl md:text-2xl">{step.title}</h3>
                      <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-parchment/70 sm:text-base">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {/* Sheet mockup */}
            <div className="relative mx-auto w-full min-w-0 max-w-xl lg:ml-auto">
              <div className="rotate-0 border-2 border-parchment bg-white p-2.5 text-ink shadow-[6px_6px_0px_0px_#c24b46] sm:p-4 sm:shadow-[10px_10px_0px_0px_#c24b46] lg:rotate-1">
                <div className="mb-3 flex items-center justify-between gap-3 border-b-2 border-ink pb-2.5">
                  <span className="min-w-0 truncate font-display text-sm font-semibold tracking-tight sm:text-base">
                    internship-pipeline · Dec
                  </span>
                  <Dots />
                </div>

                <ul className="space-y-2 sm:hidden">
                  {SHEET_ROWS.map((row) => (
                    <li key={row.company} className="border-2 border-ink p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-semibold leading-tight">{row.company}</p>
                          <p className="mt-0.5 truncate text-xs text-mute">{row.role}</p>
                        </div>
                        <span className={`chip shrink-0 ${row.tone}`}>{row.status}</span>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2 border-t border-ink/10 pt-2 text-[11px] text-mute">
                        <span>Day {row.days}</span>
                        <span className={row.followUp === 'Today' ? 'font-semibold text-brick' : ''}>
                          Follow-up · {row.followUp}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="hidden max-w-full overflow-x-auto pb-1 sm:block">
                  <table className="w-full min-w-[440px] border-collapse text-left text-xs sm:text-sm">
                    <thead>
                      <tr>
                        <th className="border border-ink bg-parchment px-2.5 py-2 font-semibold">Company</th>
                        <th className="border border-ink bg-parchment px-2.5 py-2 font-semibold">Role</th>
                        <th className="border border-ink bg-parchment px-2.5 py-2 font-semibold">Status</th>
                        <th className="border border-ink bg-parchment px-2.5 py-2 font-semibold">Days</th>
                        <th className="border border-ink bg-parchment px-2.5 py-2 font-semibold">Follow-up</th>
                      </tr>
                    </thead>
                    <tbody>
                      {SHEET_ROWS.map((row) => (
                        <tr key={row.company}>
                          <td className="border border-ink px-2.5 py-2 font-semibold">{row.company}</td>
                          <td className="border border-ink px-2.5 py-2 text-mute">{row.role}</td>
                          <td className="border border-ink p-1">
                            <span className={`block px-2 py-1 text-center text-[11px] font-semibold uppercase tracking-wide ${row.tone}`}>
                              {row.status}
                            </span>
                          </td>
                          <td className="border border-ink px-2.5 py-2 text-center">{row.days}</td>
                          <td className={`border border-ink px-2.5 py-2 ${row.followUp === 'Today' ? 'font-semibold text-brick' : 'text-mute'}`}>
                            {row.followUp}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-mute">
                  <span>days elapsed · follow-ups · deadlines — computed on every load</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-forest">
                    <span className="dot bg-forest" /> live view
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* FAQ                                                        */}
        {/* ---------------------------------------------------------- */}
        <section id="faq" aria-labelledby="faq-title" className="scroll-mt-6">
          <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20 md:py-24">
            <div className="text-center">
              <p className="eyebrow mb-3">FAQ</p>
              <h2 id="faq-title" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl md:text-5xl">
                Questions, answered plainly
              </h2>
            </div>

            <div className="mt-8 space-y-3 sm:mt-10 sm:space-y-4">
              {FAQS.map((item, index) => (
                <details
                  key={item.q}
                  className="group border-2 border-ink bg-white p-0 shadow-hard-sm open:shadow-hard"
                  open={index === 0}
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 font-display text-base font-semibold marker:content-none sm:gap-4 sm:px-5 sm:py-4 sm:text-lg [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <span
                      className="grid h-7 w-7 shrink-0 place-items-center border-2 border-ink bg-parchment text-lg font-bold leading-none transition-transform group-open:rotate-45"
                      aria-hidden="true"
                    >
                      +
                    </span>
                  </summary>
                  <p className="border-t-2 border-ink/10 px-4 py-3.5 text-sm leading-relaxed text-mute sm:px-5 sm:py-4 sm:text-base">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* CTA                                                        */}
        {/* ---------------------------------------------------------- */}
        <section aria-labelledby="cta-title">
          <div className="mx-auto max-w-4xl px-4 pb-16 text-center sm:px-6 sm:pb-24">
            <h2 id="cta-title" className="text-balance font-display text-3xl font-semibold tracking-tight sm:text-4xl md:text-5xl">
              Ready to run a calmer internship search?
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base text-mute sm:text-lg md:text-xl">
              Join in, log your first application in under a minute, and let the dashboard keep watch over every
              deadline and follow-up.
            </p>

            <div className="panel mx-auto mt-8 max-w-lg p-5 text-left shadow-hard-lg sm:mt-10 sm:p-7 md:p-8">
              {session ? (
                <>
                  <div className="mb-5 flex items-center justify-between gap-3 border-b-2 border-ink pb-4">
                    <span className="min-w-0 break-words font-display text-base font-semibold sm:text-lg">
                      Signed in as {session.firstName || session.email}
                    </span>
                    <Dots />
                  </div>
                  <Link to="/dashboard" className="btn btn-green btn-press w-full py-4 text-base">
                    Open your dashboard <ArrowRight size={19} aria-hidden="true" />
                  </Link>
                </>
              ) : (
                <>
                  <div className="mb-5 flex items-center justify-between gap-3 border-b-2 border-ink pb-4">
                    <span className="font-display text-base font-semibold sm:text-lg">Create your tracker</span>
                    <Dots />
                  </div>
                  <Link to="/signup" className="btn btn-green btn-press w-full px-3 py-4 text-sm sm:text-base">
                    Create your free account <ArrowRight size={19} aria-hidden="true" />
                  </Link>
                  <div className="my-4 flex items-center gap-3 text-xs uppercase tracking-wide text-mute">
                    <span className="h-px flex-1 bg-ink/15" />
                    or
                    <span className="h-px flex-1 bg-ink/15" />
                  </div>
                  <a href="/login" className="btn btn-light btn-press w-full py-4 text-base">
                    Sign in to your tracker
                  </a>
                </>
              )}
              <ul className="mt-6 space-y-1.5 text-xs text-mute">
                <li className="flex items-center gap-2">
                  <CheckCircle2 size={14} className="text-forest" aria-hidden="true" /> Free while you’re hunting
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 size={14} className="text-forest" aria-hidden="true" /> Your applications are visible only to you
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 size={14} className="text-forest" aria-hidden="true" /> Works on laptop, tablet and phone
                </li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      {/* ------------------------------------------------------------ */}
      {/* Footer                                                       */}
      {/* ------------------------------------------------------------ */}
      <footer className="border-t-2 border-ink bg-white py-10 sm:py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid gap-8 sm:gap-10 md:grid-cols-4">
            <div className="md:col-span-2">
              <Wordmark />
              <p className="mt-4 max-w-sm text-sm leading-relaxed text-mute">
                A private, no-nonsense tracker for internship applications. Parchment, ink and hard shadows on the
                outside; fast, isolated data on the inside.
              </p>
            </div>

            <div>
              <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-mute">Product</h3>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  <a href="#features" className="underline-offset-4 hover:text-brick hover:underline">
                    Features
                  </a>
                </li>
                <li>
                  <a href="#workflow" className="underline-offset-4 hover:text-brick hover:underline">
                    How it works
                  </a>
                </li>
                <li>
                  <a href="#faq" className="underline-offset-4 hover:text-brick hover:underline">
                    FAQ
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-mute">Account</h3>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  <Link to="/signup" className="underline-offset-4 hover:text-brick hover:underline">
                    Create an account
                  </Link>
                </li>
                <li>
                  <a href="/login" className="underline-offset-4 hover:text-brick hover:underline">
                    Log in
                  </a>
                </li>
                <li>
                  <Link to="/dashboard" className="underline-offset-4 hover:text-brick hover:underline">
                    Dashboard
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col justify-between gap-2 border-t-2 border-ink/10 pt-6 text-xs text-mute md:flex-row">
            <span>© {new Date().getFullYear()} InternTrack. Built for interns, by people who remember the wait.</span>
            <span>{authChecked && session ? 'Session active on this browser.' : 'Private by default · No ad trackers.'}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
