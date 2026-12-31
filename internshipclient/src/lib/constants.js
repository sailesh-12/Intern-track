export const STATUSES = ['To Apply', 'Applied', 'Screening', 'Interview', 'Offer', 'Rejected', 'Withdrawn'];
export const PRIORITIES = ['High', 'Medium', 'Low'];

/** Status of a brand-new entry before the user has applied. */
export const DEFAULT_STATUS = 'To Apply';

export const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 };

/** Statuses that close an application; follow-up/deadline flags stop applying. */
export const TERMINAL_STATUSES = ['Rejected', 'Withdrawn'];

export const SOURCE_SUGGESTIONS = [
  'LinkedIn',
  'Internshala',
  'Company website',
  'Referral',
  'Campus placement',
  'Wellfound',
  'Naukri',
  'Unstop',
];

/**
 * Retro palette for every status. `chart` is the raw hex used by Recharts
 * (SVG fills can't use Tailwind classes); the rest are Tailwind classes.
 */
export const STATUS_META = {
  'To Apply': {
    chart: '#5a5f63',
    badge: 'bg-[#5a5f63] text-white',
    dot: 'bg-[#5a5f63]',
    soft: 'bg-[#5a5f63]/15',
  },
  Applied: {
    chart: '#2d3235',
    badge: 'bg-parchment text-ink',
    dot: 'bg-ink',
    soft: 'bg-parchment',
  },
  Screening: {
    chart: '#e8b056',
    badge: 'bg-mustard text-ink',
    dot: 'bg-mustard',
    soft: 'bg-mustard/40',
  },
  Interview: {
    chart: '#d67035',
    badge: 'bg-tang text-white',
    dot: 'bg-tang',
    soft: 'bg-tang/30',
  },
  Offer: {
    chart: '#1d8f6d',
    badge: 'bg-forest text-white',
    dot: 'bg-forest',
    soft: 'bg-forest/25',
  },
  Rejected: {
    chart: '#c24b46',
    badge: 'bg-brick text-white',
    dot: 'bg-brick',
    soft: 'bg-brick/25',
  },
  Withdrawn: {
    chart: '#a39c8f',
    badge: 'bg-white text-mute',
    dot: 'bg-[#a39c8f]',
    soft: 'bg-[#a39c8f]/20',
  },
};

export const PRIORITY_META = {
  High: { badge: 'bg-brick text-white', chart: '#c24b46' },
  Medium: { badge: 'bg-mustard text-ink', chart: '#e8b056' },
  Low: { badge: 'bg-parchment text-ink', chart: '#8a8175' },
};

export const FUNNEL_META = {
  Applied: { chart: '#2d3235' },
  Screening: { chart: '#e8b056' },
  Interview: { chart: '#d67035' },
  Offer: { chart: '#1d8f6d' },
};

export const SOURCE_COLORS = [
  '#2d3235',
  '#c24b46',
  '#d67035',
  '#e8b056',
  '#1d8f6d',
  '#5a5f63',
  '#8a8175',
  '#a39c8f',
];

export const SORT_OPTIONS = [
  { value: 'appliedDate:desc', label: 'Newest applied' },
  { value: 'appliedDate:asc', label: 'Oldest applied' },
  { value: 'daysElapsed:desc', label: 'Longest waiting' },
  { value: 'deadlineDate:asc', label: 'Deadline soonest' },
  { value: 'priority:asc', label: 'Priority: high first' },
  { value: 'stipend:desc', label: 'Stipend: high first' },
  { value: 'companyName:asc', label: 'Company A–Z' },
  { value: 'status:asc', label: 'Pipeline stage' },
];

export const EMPTY_APPLICATION = {
  companyName: '',
  roleTitle: '',
  status: DEFAULT_STATUS,
  priority: 'Medium',
  appliedDate: '',
  followUpDate: '',
  deadlineDate: '',
  stipend: '',
  source: '',
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  notes: '',
  jobDescription: '',
  resumeId: '',
};
