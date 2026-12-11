'use client';
// S-curves tab of Contractor & Payments: the whole project, each contractor and each contractor heading, over time —
// planned work vs actual work done vs PO value vs invoiced vs paid vs pending payment (all cumulative ₹).
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LineChart as LineIcon } from 'lucide-react';
import { C, tooltipStyle } from '../ui';
import { useReducedMotion } from '../motion';
import { poByVendor, type PoLine, type PoLinks } from '@/lib/poReport';
import { contractorCurves, headingCurves, type Curve, type CurveAct } from '@/lib/contractCurves';
import { contractWorkLabel, contractorWork, headingFor, poScopeHeading } from '@/lib/workHeading';
import { todayIso } from '@/lib/calendar';

export const SERIES = [
  { key: 'po', name: 'PO value', color: '#94a3b8' },
  { key: 'planned', name: 'Planned work', color: '#a78bfa' },
  { key: 'actual', name: 'Actual work done', color: '#38bdf8' },
  { key: 'invoiced', name: 'Invoiced', color: '#fbbf24' },
  { key: 'paid', name: 'Paid', color: '#34d399' },
  { key: 'pending', name: 'Pending payment', color: '#fb7185' },
] as const;

export const rupees = (v: number) => {
  const a = Math.abs(v);
  return a >= 1e7 ? `₹${(v / 1e7).toFixed(a >= 1e9 ? 0 : 2)} Cr` : a >= 1e5 ? `₹${(v / 1e5).toFixed(a >= 1e7 ? 0 : 1)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`;
};
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dlabel = (t: number) => { const d = new Date(t); return `${String(d.getUTCDate()).padStart(2, '0')} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const mlabel = (t: number) => { const d = new Date(t); return `${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`; };

export function ContractSCurve({ c, height = 380, compact }: { c: Curve; height?: number; compact?: boolean }) {
  const anim = !useReducedMotion();
  const today = c.points.find((p) => p.label === 'Today')?.t;
  const id = `cs-${c.key.replace(/[^\w]/g, '')}`;
  const max = Math.max(1, ...c.points.flatMap((p) => [p.po, p.planned ?? 0, p.actual ?? 0, p.invoiced ?? 0]));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={c.points} margin={{ top: 26, right: compact ? 16 : 26, left: compact ? 0 : 8, bottom: 2 }}>
        <defs>
          <linearGradient id={`${id}-pd`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#fb7185" stopOpacity={0.45} /><stop offset="100%" stopColor="#fb7185" stopOpacity={0.05} /></linearGradient>
          <linearGradient id={`${id}-ac`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#38bdf8" stopOpacity={0.28} /><stop offset="100%" stopColor="#38bdf8" stopOpacity={0.02} /></linearGradient>
        </defs>
        <CartesianGrid stroke={C.grid} strokeDasharray="3 3" />
        <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={mlabel} stroke={C.axis} fontSize={compact ? 11 : 12} tickLine={false} axisLine={{ stroke: C.grid }} minTickGap={compact ? 26 : 34} />
        <YAxis stroke={C.axis} fontSize={compact ? 11 : 12} tickLine={false} axisLine={{ stroke: C.grid }} tickFormatter={(v) => rupees(Number(v))} width={compact ? 64 : 76} domain={[0, Math.ceil(max * 1.08)]} />
        <Tooltip {...tooltipStyle} labelFormatter={(t) => dlabel(Number(t))}
          formatter={(v, name) => (v == null ? ['—', name] : [`${rupees(Number(v))}${c.value ? `  (${((Number(v) / c.value) * 100).toFixed(1)}% of PO)` : ''}`, name])} />
        <Area type="monotone" dataKey="pending" name="Pending payment" stroke="#fb7185" strokeWidth={2} fill={`url(#${id}-pd)`} dot={false} connectNulls={false} isAnimationActive={anim} animationDuration={900} />
        <Area type="monotone" dataKey="actual" name="Actual work done" stroke="#38bdf8" strokeWidth={compact ? 3 : 3.5} fill={`url(#${id}-ac)`} dot={false} activeDot={{ r: 5 }} connectNulls={false} isAnimationActive={anim} animationDuration={900} />
        <Line type="stepAfter" dataKey="po" name="PO value" stroke="#94a3b8" strokeWidth={2.5} strokeDasharray="8 5" dot={false} isAnimationActive={anim} animationDuration={900} />
        {c.hasPlan && <Line type="monotone" dataKey="planned" name="Planned work" stroke="#a78bfa" strokeWidth={compact ? 2.5 : 3} strokeDasharray="6 4" dot={false} isAnimationActive={anim} animationDuration={900} />}
        <Line type="stepAfter" dataKey="invoiced" name="Invoiced" stroke="#fbbf24" strokeWidth={compact ? 2.5 : 3} dot={false} connectNulls={false} isAnimationActive={anim} animationDuration={900} />
        <Line type="stepAfter" dataKey="paid" name="Paid" stroke="#34d399" strokeWidth={compact ? 2.5 : 3} dot={false} connectNulls={false} isAnimationActive={anim} animationDuration={900} />
        {today != null && <ReferenceLine x={today} stroke={C.gold} strokeWidth={1.5} strokeDasharray="3 3" label={{ value: 'Today', fill: C.gold, fontSize: 12, fontWeight: 700, position: 'top' }} />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm font-semibold text-slate-200">
      {SERIES.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-1 w-6 rounded" style={{ background: s.key === 'po' || s.key === 'planned' ? `repeating-linear-gradient(90deg, ${s.color} 0 6px, transparent 6px 10px)` : s.color, height: s.key === 'pending' ? 10 : 4, opacity: s.key === 'pending' ? 0.7 : 1 }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

function Kpis({ c, small }: { c: Curve; small?: boolean }) {
  const n = c.now;
  const items: { k: string; v: number; p: number | null; color: string; show: boolean }[] = [
    { k: 'PO value', v: n.po, p: null, color: '#94a3b8', show: true },
    { k: 'Planned to date', v: n.planned, p: n.plannedPct, color: '#a78bfa', show: c.hasPlan },
    { k: 'Actual work done', v: n.actual, p: n.actualPct, color: '#38bdf8', show: c.hasActual },
    { k: 'Invoiced', v: n.invoiced, p: n.invoicedPct, color: '#fbbf24', show: true },
    { k: 'Paid', v: n.paid, p: n.paidPct, color: '#34d399', show: true },
    { k: 'Pending payment', v: n.pending, p: n.pendingPct, color: '#fb7185', show: c.hasActual },
  ];
  return (
    <div className={clsx('grid gap-2', small ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-6')}>
      {items.filter((i) => i.show).map((i) => (
        <div key={i.k} className="rounded-xl border border-dark-700 bg-dark-900/50 px-3 py-2" style={{ boxShadow: `inset 3px 0 0 ${i.color}` }}>
          <div className={clsx('font-semibold uppercase tracking-wide text-slate-400', small ? 'text-[10px]' : 'text-[11px]')}>{i.k}</div>
          <div className={clsx('font-mono font-extrabold text-white', small ? 'text-sm' : 'text-lg')}>{rupees(i.v)}</div>
          {i.p != null && <div className="text-xs font-bold" style={{ color: i.color }}>{i.p.toFixed(1)}% of PO</div>}
        </div>
      ))}
    </div>
  );
}

function Verdict({ c }: { c: Curve }) {
  const n = c.now;
  if (!c.hasActual) return <p className="text-xs text-amber-300">Work progress is not known for this contract: link its PO to Master Schedule activities (Purchase orders tab) to draw the actual work curve.</p>;
  const lag = n.plannedPct != null && n.actualPct != null ? n.actualPct - n.plannedPct : null;
  const parts = [
    lag == null ? null : lag >= 0 ? `Work is ${lag.toFixed(1)} points ahead of plan` : `Work is ${Math.abs(lag).toFixed(1)} points behind plan`,
    n.pending > 0 ? `${rupees(n.pending)} is due for the work done but not yet paid` : n.paid > n.actual ? `paid ${rupees(n.paid - n.actual)} ahead of the work done` : 'payments are in step with the work done',
    n.actual > n.invoiced ? `${rupees(n.actual - n.invoiced)} of work done is not yet invoiced` : null,
  ].filter(Boolean);
  return <p className={clsx('text-sm', lag != null && lag < -5 ? 'text-rose-300' : 'text-slate-300')}>{parts.join(' · ')}.</p>;
}

export default function ContractCurves({ lines, links, activities }: {
  lines: PoLine[]; links: PoLinks; activities: (CurveAct & { sNo: number | string; activityName: string })[];
}) {
  const today = todayIso();
  const vendors = useMemo(() => poByVendor(lines, links, activities), [lines, links, activities]);
  const { project, each } = useMemo(() => contractorCurves(vendors, activities, today), [vendors, activities, today]);
  const [sel, setSel] = useState<string>('__all');
  const work = useMemo(() => new Map(vendors.map((x) => [x.vendor, contractorWork(x.pos, links, new Map())])), [vendors, links]);
  const workText = (vendor: string) => contractWorkLabel(work.get(vendor) ?? []);
  const v = vendors.find((x) => x.vendor === sel);
  const c = sel === '__all' ? project : each.find((x) => x.key === sel) ?? project;
  const heads = useMemo(() => (v ? headingCurves(v, activities, (a, p) => headingFor(links, p, a), today, (p) => poScopeHeading(p, links)) : []), [v, activities, today, links]);

  if (!vendors.length) return <div className="rounded-2xl border border-dark-700 bg-dark-850 p-10 text-center text-slate-400">No contracts yet: import the PO report or add a contract on the Purchase orders tab.</div>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {[{ key: '__all', title: 'All contractors', value: project.value, work: 'Whole project' }, ...each.map((e) => ({ key: e.key, title: e.title, value: e.value, work: workText(e.key) }))].map((x) => (
          <button key={x.key} onClick={() => setSel(x.key)}
            className={clsx('max-w-[22rem] rounded-xl border px-3 py-2 text-left transition', sel === x.key ? 'border-sky-400/70 bg-sky-500/15 ring-1 ring-sky-400/50' : 'border-dark-700 bg-dark-850 hover:border-dark-500')}>
            <div className="text-sm font-bold text-slate-100">{x.title}</div>
            <div className="text-xs font-semibold text-solar-gold">{x.work}</div>
            <div className="font-mono text-xs text-slate-400">{rupees(x.value)}</div>
          </button>
        ))}
      </div>

      <section className="rounded-2xl border border-dark-700 bg-dark-850 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-extrabold text-white"><LineIcon className="h-5 w-5 text-sky-300" />S-curve · {c.title}</h3>
            {v && <p className="text-base font-bold text-solar-gold">Package of work: {workText(v.vendor)}</p>}
            <p className="text-sm text-slate-400">{c.sub} · contract value {rupees(c.value)} · cumulative ₹ over time</p>
          </div>
          <Legend />
        </div>
        <Kpis c={c} />
        <div className="mt-4"><ContractSCurve c={c} height={420} /></div>
        <div className="mt-2"><Verdict c={c} /></div>
      </section>

      {sel === '__all' ? (
        <section>
          <h3 className="mb-3 text-base font-bold text-white">Each contractor</h3>
          <div className="grid gap-4 xl:grid-cols-2">
            {each.map((e) => (
              <button key={e.key} onClick={() => { setSel(e.key); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="rounded-2xl border border-dark-700 bg-dark-850 p-4 text-left transition hover:border-sky-400/50">
                <div className="flex items-baseline justify-between gap-2"><span className="text-base font-bold text-white">{e.title}</span><span className="font-mono text-sm text-slate-400">{rupees(e.value)}</span></div>
                <div className="mb-2 text-sm font-semibold text-solar-gold">{workText(e.key)}</div>
                <Kpis c={e} small />
                <div className="mt-3"><ContractSCurve c={e} height={260} compact /></div>
                <div className="mt-1"><Verdict c={e} /></div>
              </button>
            ))}
          </div>
        </section>
      ) : heads.length > 0 && (
        <section>
          <h3 className="mb-1 text-base font-bold text-white">Package of work · {v?.vendor}</h3>
          <p className="mb-3 text-xs text-slate-400">Each heading (DC works, AC works, Switchyard works, …) comes from the activity names, or from the heading typed on the PO (Purchase orders tab, “Work heading”). A PO&apos;s value, invoices and payments are shared across its headings by number of linked activities.</p>
          <div className="grid gap-4 xl:grid-cols-2">
            {heads.map((h) => (
              <div key={h.key} className="rounded-2xl border border-dark-700 bg-dark-850 p-4">
                <div className="mb-0.5 flex items-baseline justify-between gap-2"><span className="text-lg font-extrabold text-solar-gold">{h.title}</span><span className="font-mono text-sm text-slate-400">{rupees(h.value)}</span></div>
                <div className="text-sm font-semibold text-white">{v?.vendor}</div>
                <p className="mb-2 text-xs text-slate-500">{h.sub}</p>
                <Kpis c={h} small />
                <div className="mt-3"><ContractSCurve c={h} height={280} compact /></div>
                <div className="mt-1"><Verdict c={h} /></div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
