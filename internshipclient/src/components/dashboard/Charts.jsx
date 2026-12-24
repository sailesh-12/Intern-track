import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, ListChecks, PieChart as PieChartIcon, Send } from 'lucide-react';
import { FUNNEL_META, SOURCE_COLORS, STATUS_META } from '../../lib/constants';

const TICK_FONT = { fontFamily: '"JetBrains Mono", monospace', fontSize: 11, fill: '#5a5f63' };

function RetroTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0];
  const data = item.payload || {};
  const title = data.status || data.label || data.month || 'Applications';
  const count = Number(item.value) || 0;
  let detail = `${count} ${count === 1 ? 'application' : 'applications'}`;
  if (data.status) detail += ` · ${data.percentage ?? 0}% of all`;
  return (
    <div className="border-2 border-ink bg-white px-3 py-2 text-xs shadow-hard-2">
      <div className="font-display text-sm font-semibold">{title}</div>
      <div className="mt-0.5 text-mute">{detail}</div>
    </div>
  );
}

function PanelHeader({ title, hint, icon: Icon, box }) {
  return (
    <header className="mb-4 flex items-start justify-between gap-3 border-b-2 border-parchment pb-3">
      <div>
        <h3 className="font-display text-xl font-semibold tracking-tight">{title}</h3>
        {hint ? <p className="mt-0.5 text-xs leading-snug text-mute">{hint}</p> : null}
      </div>
      <span className={`grid h-9 w-9 shrink-0 place-items-center border-2 border-ink ${box}`} aria-hidden="true">
        <Icon size={18} />
      </span>
    </header>
  );
}

function Panel({ children }) {
  return <section className="flex flex-col border-2 border-ink bg-white p-5 shadow-soft">{children}</section>;
}

function PanelEmpty({ icon: Icon, title, children }) {
  return (
    <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-2 border-2 border-dashed border-ink/25 bg-parchment/40 px-6 py-8 text-center">
      <Icon size={28} className="text-mute" aria-hidden="true" />
      <p className="font-display text-lg font-semibold">{title}</p>
      <p className="max-w-xs text-xs leading-relaxed text-mute">{children}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Status breakdown — donut                                            */
/* ------------------------------------------------------------------ */

export function StatusBreakdownPanel({ analytics }) {
  const { statusBreakdown, kpis } = analytics;
  const data = statusBreakdown.filter((entry) => entry.count > 0);

  return (
    <Panel>
      <PanelHeader
        title="Status breakdown"
        hint="Where every application stands right now"
        icon={PieChartIcon}
        box="bg-mustard text-ink"
      />
      {data.length === 0 ? (
        <PanelEmpty icon={PieChartIcon} title="No statuses to show yet">
          Log an application and its current stage will show up here as a coloured ring.
        </PanelEmpty>
      ) : (
        <div className="grid flex-1 grid-cols-1 items-center gap-4 sm:grid-cols-[220px_1fr]">
          <div className="relative mx-auto h-[220px] w-full max-w-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="count"
                  nameKey="status"
                  cx="50%"
                  cy="50%"
                  innerRadius={62}
                  outerRadius={92}
                  paddingAngle={2}
                  stroke="#2d3235"
                  strokeWidth={2}
                  isAnimationActive={false}
                >
                  {data.map((entry) => (
                    <Cell key={entry.status} fill={(STATUS_META[entry.status] || {}).chart || '#5a5f63'} />
                  ))}
                </Pie>
                <Tooltip content={<RetroTooltip />} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-display text-3xl font-bold leading-none">{kpis.total}</span>
              <span className="mt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-mute">Total</span>
            </div>
          </div>

          <ul className="space-y-2">
            {statusBreakdown.map((entry) => {
              const meta = STATUS_META[entry.status] || STATUS_META.Applied;
              return (
                <li
                  key={entry.status}
                  className={`flex items-center justify-between gap-2 border-2 border-ink/10 px-3 py-2 ${
                    entry.count === 0 ? 'opacity-55' : 'bg-parchment/40'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <span className={`h-3 w-3 shrink-0 border border-ink ${meta.badge}`} aria-hidden="true" />
                    {entry.status}
                  </span>
                  <span className="whitespace-nowrap text-sm">
                    <span className="font-display font-bold">{entry.count}</span>{' '}
                    <span className="text-xs text-mute">· {entry.percentage}%</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* Applications over time — bar chart                                  */
/* ------------------------------------------------------------------ */

export function OverTimePanel({ analytics }) {
  const data = analytics.applicationsOverTime;
  const hasData = analytics.kpis.total > 0;

  return (
    <Panel>
      <PanelHeader
        title="Applications over time"
        hint="Monthly application volume, up to the last 12 months"
        icon={BarChart3}
        box="bg-ink text-parchment"
      />
      {!hasData ? (
        <PanelEmpty icon={BarChart3} title="No applications over time yet">
          Once you log roles with an applied date, monthly totals build a timeline here automatically.
        </PanelEmpty>
      ) : (
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 10, right: 8, left: -16, bottom: 0 }} barCategoryGap="24%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(45,50,53,0.18)" />
              <XAxis
                dataKey="label"
                tick={TICK_FONT}
                tickLine={false}
                axisLine={{ stroke: '#2d3235', strokeWidth: 2 }}
                interval="preserveStartEnd"
                minTickGap={8}
              />
              <YAxis
                allowDecimals={false}
                tick={TICK_FONT}
                tickLine={false}
                axisLine={false}
                width={36}
              />
              <Tooltip content={<RetroTooltip />} cursor={{ fill: 'rgba(232,176,86,0.28)' }} />
              <Bar
                dataKey="count"
                name="Applications"
                fill="#2d3235"
                stroke="#2d3235"
                strokeWidth={2}
                maxBarSize={46}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* Interview funnel — horizontal retro bars                            */
/* ------------------------------------------------------------------ */

export function FunnelPanel({ analytics }) {
  const { funnel } = analytics;
  const top = funnel[0] ? funnel[0].count : 0;

  return (
    <Panel>
      <PanelHeader
        title="Interview funnel"
        hint="Applications at each stage right now"
        icon={ListChecks}
        box="bg-tang text-white"
      />
      {top === 0 ? (
        <PanelEmpty icon={ListChecks} title="Your funnel is waiting">
          As applications move from Applied to Screening, Interview and Offer, each conversion shows up here.
        </PanelEmpty>
      ) : (
        <div className="space-y-4 py-1">
          {funnel.map((step, index) => {
            const meta = FUNNEL_META[step.stage] || { chart: '#2d3235' };
            const width = Math.max((step.count / top) * 100, step.count > 0 ? 4 : 0);
            const next = funnel[index + 1];
            return (
              <div key={step.stage}>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2 font-medium">
                    <span className="grid h-6 w-6 place-items-center border-2 border-ink bg-parchment text-[11px] font-bold">
                      {index + 1}
                    </span>
                    {step.stage}
                  </span>
                  <span className="whitespace-nowrap">
                    <span className="font-display text-lg font-bold">{step.count}</span>{' '}
                    <span className="text-xs text-mute">{step.percentage}% of all</span>
                  </span>
                </div>
                <div className="h-6 w-full border-2 border-ink bg-parchment/50 p-0.5">
                  <div
                    className="h-full border-r-2 border-ink"
                    style={{ width: `${width}%`, backgroundColor: meta.chart }}
                    title={`${step.stage}: ${step.count}`}
                  />
                </div>
                {next && step.count > 0 && next.count > 0 ? (
                  <p className="mt-1 text-[11px] text-mute">
                    {Math.round((next.count / step.count) * 100)}% moved on to {next.stage}.
                  </p>
                ) : null}
              </div>
            );
          })}
          <p className="border-t-2 border-parchment pt-3 text-[11px] leading-relaxed text-mute">
            Stages follow each application’s current status, so changing a status updates the bars. Full status history
            stays in each application’s timeline.
          </p>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* Source analytics — horizontal retro bars                            */
/* ------------------------------------------------------------------ */

export function SourcesPanel({ analytics }) {
  const sources = analytics.sourceBreakdown.slice(0, 7);
  const totalSources = analytics.sourceBreakdown.length;
  const top = sources[0] ? sources[0].count : 0;

  return (
    <Panel>
      <PanelHeader
        title="Source analytics"
        hint="Where your applications come from — and what they return"
        icon={Send}
        box="bg-forest text-white"
      />
      {sources.length === 0 ? (
        <PanelEmpty icon={Send} title="No sources tracked yet">
          Add a source like LinkedIn, Internshala or Referral when logging a role to see which channels work hardest.
        </PanelEmpty>
      ) : (
        <div className="space-y-3.5">
          {sources.map((entry, index) => {
            const color = SOURCE_COLORS[index % SOURCE_COLORS.length];
            const width = Math.max((entry.count / top) * 100, 3);
            return (
              <div key={entry.source}>
                <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-3 w-3 shrink-0 border border-ink"
                      style={{ backgroundColor: color }}
                      aria-hidden="true"
                    />
                    <span className="truncate font-medium">{entry.source}</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-xs text-mute">
                    <span className="font-display text-sm font-bold text-ink">{entry.count}</span> · {entry.percentage}%
                  </span>
                </div>
                <div className="h-4 w-full border-2 border-ink bg-parchment/50 p-0.5">
                  <div className="h-full" style={{ width: `${width}%`, backgroundColor: color }} />
                </div>
                <p className="mt-1 text-[11px] text-mute">
                  {entry.interviews} at interview or offer · {entry.offers}{' '}
                  {entry.offers === 1 ? 'offer' : 'offers'}
                </p>
              </div>
            );
          })}
          {totalSources > 7 ? (
            <p className="text-[11px] text-mute">+{totalSources - 7} more sources in your data.</p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
