'use client';
// S-curves tab of Contractor & Payments: the whole project, each contractor and each contractor heading, over time —
// planned work vs actual work done vs PO value vs invoiced vs paid vs pending payment (all cumulative ₹).
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LineChart as LineIcon } from 'lucide-react';
import { C, tooltipStyle } from '../ui';
import { useReducedMotion } from '../motion';
import { poByVendor, type PoLine, type PoLinks } from '@/lib/poReport';
import { contractorCurves, headingCurves, type Curve, type CurveAct } from '@/lib/contractCurves';
import { contractWorkLabel, contractorWork, headingFor, poScopeHeading } from '@/lib/workHeading';
import { todayIso } from '@/lib/calendar';

export const SERIES = [
  { key: 'planned', name: 'Planned work %', color: '#3b82f6' },
  { key: 'actual', name: 'Actual work done %', color: '#10b981' },
  { key: 'forecast', name: 'Forecast %', color: '#10b981' },
  { key: 'invoiced', name: 'Invoiced %', color: '#f59e0b' },
  { key: 'paid', name: 'Paid %', color: '#8b5cf6' },
  { key: 'pending', name: 'Pending payment %', color: '#f43f5e' },
  { key: 'po', name: 'PO value', color: '#94a3b8' },
] as const;

export const rupees = (v: number) => {
  const a = Math.abs(v);
  return a >= 1e7 ? `₹${(v / 1e7).toFixed(a >= 1e9 ? 0 : 2)} Cr` : a >= 1e5 ? `₹${(v / 1e5).toFixed(a >= 1e7 ? 0 : 1)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`;
};
const dmy = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '');

/** Contract S-curve in the same style as the project S-curve: % of contract value, dots at each checkpoint,
 *  dotted Today line, dashed planned-finish line and a dashed forecast after today. */
export function ContractSCurve({ c, height = 380, compact }: { c: Curve; height?: number; compact?: boolean }) {
  const anim = !useReducedMotion();
  const base = c.value || 1;
  const p = (v: number | null) => (v == null ? null : Math.round((v / base) * 1000) / 10);
  const data = c.points.map((x) => ({ label: x.label, planned: p(x.planned), actual: p(x.actual), forecast: p(x.forecast), invoiced: p(x.invoiced), paid: p(x.paid), pending: p(x.pending), po: p(x.po), raw: x }));
  const endLabel = c.plannedEnd ? c.points.find((x) => x.date === c.plannedEnd)?.label : undefined;
  const top = Math.max(100, ...data.flatMap((d) => [d.paid ?? 0, d.invoiced ?? 0, d.po ?? 0]));
  const dotR = compact ? 2.5 : c.mode === 'month' ? 4 : 3;
  const line = (key: 'planned' | 'actual' | 'invoiced' | 'paid' | 'pending', w = 2.5, r = dotR) => {
    const s = SERIES.find((x) => x.key === key)!;
    return <Line type="monotone" dataKey={key} name={s.name} stroke={s.color} strokeWidth={w} dot={{ r, fill: s.color, strokeWidth: 0 }} activeDot={{ r: r + 2 }} connectNulls={false} isAnimationActive={anim} animationDuration={1200} animationEasing="ease-out" />;
  };
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: endLabel ? 26 : 10, right: 20, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={C.grid} strokeDasharray="3 3" />
        <XAxis dataKey="label" stroke={C.axis} fontSize={11} tickLine={false} minTickGap={compact ? 28 : 36} />
        <YAxis stroke={C.axis} fontSize={11} domain={[0, Math.ceil(top / 10) * 10]} tickFormatter={(v) => `${v}%`} tickLine={false} width={46} />
        <Tooltip {...tooltipStyle} formatter={(v, name, item) => {
          if (v == null) return ['—', name];
          const k = String((item as { dataKey?: string }).dataKey ?? '');
          const raw = (item as { payload?: { raw?: Record<string, number | null> } }).payload?.raw?.[k];
          return [`${Number(v).toFixed(1)}%${raw != null ? `  ·  ${rupees(raw)}` : k === 'forecast' ? `  ·  ${rupees((Number(v) / 100) * base)}` : ''}`, name];
        }} />
        <Line type="stepAfter" dataKey="po" name="PO value" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="2 4" dot={false} legendType={compact ? 'none' : 'line'} isAnimationActive={anim} animationDuration={1200} />
        {c.hasPlan && line('planned')}
        {c.hasActual && line('actual', 2.75)}
        {c.hasActual && c.hasPlan && <Line type="monotone" dataKey="forecast" name="Forecast %" stroke="#10b981" strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls isAnimationActive={anim} animationDuration={1200} animationEasing="ease-out" />}
        {line('invoiced', 2, Math.max(2, dotR - 1))}
        {line('paid', 2, Math.max(2, dotR - 1))}
        {c.hasActual && line('pending', 2, Math.max(2, dotR - 1))}
        {endLabel && <ReferenceLine x={endLabel} stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="6 3" label={(lp: { viewBox?: { x?: number; y?: number } }) => {
          const right = data.findIndex((d) => d.label === endLabel) / Math.max(1, data.length - 1) > 0.5;
          const x = (lp.viewBox?.x ?? 0) + (right ? -6 : 6), y = (lp.viewBox?.y ?? 0) - 8;
          return <text x={x} y={y} textAnchor={right ? 'end' : 'start'} fill="#f59e0b" fontSize={11} fontWeight={700}>{`Planned finish ${dmy(c.plannedEnd)}`}</text>;
        }} />}
        {c.todayLabel && <ReferenceLine x={c.todayLabel} stroke="#34d399" strokeDasharray="2 3" label={{ value: 'Today', fill: '#34d399', fontSize: 11, position: 'insideTopRight' }} />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function Legend2() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm font-semibold text-slate-200">
      {SERIES.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <svg width="26" height="10" aria-hidden><line x1="1" y1="5" x2="25" y2="5" stroke={s.color} strokeWidth={s.key === 'po' ? 1.5 : 2.5} strokeDasharray={s.key === 'forecast' ? '5 4' : s.key === 'po' ? '2 4' : undefined} />{s.key !== 'forecast' && s.key !== 'po' && <circle cx="13" cy="5" r="3" fill={s.color} />}</svg>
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
    { k: 'Planned to date', v: n.planned, p: n.plannedPct, color: '#3b82f6', show: c.hasPlan },
    { k: 'Actual work done', v: n.actual, p: n.actualPct, color: '#10b981', show: c.hasActual },
    { k: 'Invoiced', v: n.invoiced, p: n.invoicedPct, color: '#f59e0b', show: true },
    { k: 'Paid', v: n.paid, p: n.paidPct, color: '#8b5cf6', show: true },
    { k: 'Pending payment', v: n.pending, p: n.pendingPct, color: '#f43f5e', show: c.hasActual },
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
  const [mode, setMode] = useState<'week' | 'month'>('week'); // weekly first, like the project S-curve
  const vendors = useMemo(() => poByVendor(lines, links, activities), [lines, links, activities]);
  const { project, each } = useMemo(() => contractorCurves(vendors, activities, today, mode), [vendors, activities, today, mode]);
  const [sel, setSel] = useState<string>('__all');
  const work = useMemo(() => new Map(vendors.map((x) => [x.vendor, contractorWork(x.pos, links, new Map())])), [vendors, links]);
  const workText = (vendor: string) => contractWorkLabel(work.get(vendor) ?? []);
  const v = vendors.find((x) => x.vendor === sel);
  const c = sel === '__all' ? project : each.find((x) => x.key === sel) ?? project;
  const heads = useMemo(() => (v ? headingCurves(v, activities, (a, p) => headingFor(links, p, a), today, (p) => poScopeHeading(p, links), mode) : []), [v, activities, today, links, mode]);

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
          <div className="flex rounded-lg border border-dark-600 bg-dark-900 p-1">
            {(['week', 'month'] as const).map((k) => (
              <button key={k} onClick={() => setMode(k)} className={clsx('rounded-md px-3 py-1.5 text-sm font-semibold', mode === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white')}>{k === 'week' ? 'Weekly S-Curve' : 'Monthly S-Curve'}</button>
            ))}
          </div>
        </div>
        {(c.plannedEnd || c.forecastEnd) && <p className="mb-2 font-mono text-xs text-slate-400">Planned finish: <b className="text-solar-gold">{dmy(c.plannedEnd)}</b>{c.forecastEnd && <> <span className="mx-1 text-slate-600">|</span> Forecast finish: <b className={c.forecastEnd > (c.plannedEnd ?? '') ? 'text-rose-300' : 'text-emerald-300'}>{dmy(c.forecastEnd)}</b></>}</p>}
        <div className="mb-3"><Legend2 /></div>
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
