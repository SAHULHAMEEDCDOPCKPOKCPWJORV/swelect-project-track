'use client';
// Management overview of Contractor & Payments: every contractor and every work heading, by
// PO value, actual work done (Master Schedule progress), invoiced, paid and balance to pay —
// graphs first (by contract, contractor or heading), then one detail table per contract.
import { Fragment, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { C, tooltipStyle } from '../ui';
import { useReducedMotion } from '../motion';
import { contractMatrix, valueSplit, type Matrix, type MatrixContract, type MatrixContractor, type Money } from '@/lib/contractMatrix';
import { NO_PO_PREFIX, type PoLinks, type VendorSummary } from '@/lib/poReport';
import { num, tableCls, td, th, totalRow } from './contractsUi';

export const MC = { po: '#94a3b8', done: '#10b981', invoiced: '#f59e0b', paid: '#8b5cf6', balance: '#f43f5e', rest: '#334155' } as const;
const SPLIT_COLOR: Record<string, string> = { paid: MC.paid, invNotPaid: MC.invoiced, doneNotInv: MC.done, rest: 'rgb(var(--dk-700, 51 65 85))' };

export const inr = (v: number | null | undefined) => {
  if (v == null) return '—';
  const a = Math.abs(v);
  return a >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `₹${(v / 1e5).toFixed(2)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`;
};
const full = (v: number | null | undefined) => (v == null ? '—' : `₹${Math.round(v).toLocaleString('en-IN')}`);
const pc = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)}%`);
const poText = (poNo: string) => (poNo.startsWith(NO_PO_PREFIX) ? 'PO not issued' : poNo);

/* ---------------- graphs ---------------- */

/** title = contractor / heading; work = its work headings (DC works, AC works…); sub = contract number */
type BarRow = { key: string; title: string; work?: string; sub?: string; m: Money };
function MoneyBars({ rows, height }: { rows: BarRow[]; height?: number }) {
  const anim = !useReducedMotion();
  const data = rows.map((r) => ({ name: r.key, title: r.title, work: r.work, sub: r.sub, po: r.m.value, done: r.m.workDone ?? 0, invoiced: r.m.invoiced, paid: r.m.paid, balance: Math.max(0, r.m.balanceToPay), progress: r.m.progress }));
  const h = height ?? Math.max(220, rows.length * 124 + 40);
  const bar = (key: keyof typeof MC, name: string) => (
    <Bar dataKey={key} name={name} fill={MC[key]} barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={anim} animationDuration={900}>
      <LabelList dataKey={key} position="right" formatter={(v: unknown) => (Number(v) > 0 ? inr(Number(v)) : '')} style={{ fill: 'rgb(var(--sl-100))', fontSize: 12, fontWeight: 700, stroke: 'rgb(var(--dk-950))', strokeWidth: 3, paintOrder: 'stroke', strokeLinejoin: 'round' }} />
    </Bar>
  );
  const Tick = ({ x, y, payload }: { x?: number; y?: number; payload?: { value: string } }) => {
    const row = data.find((d) => d.name === payload?.value);
    const wrap = (t: string, n: number, max: number) => {
      const out: string[] = [];
      for (const w of t.split(' ')) { const l = out[out.length - 1]; if (l != null && (l + ' ' + w).length <= n) out[out.length - 1] = `${l} ${w}`; else out.push(w); }
      return out.length > max ? [...out.slice(0, max - 1), `${out.slice(max - 1).join(' ').slice(0, n - 1)}…`] : out;
    };
    const lines = [
      ...wrap(row?.title ?? '', 24, 2).map((t) => ({ t, fill: 'rgb(var(--sl-100))', w: 700 })),
      ...(row?.work ? wrap(row.work, 26, 2).map((t) => ({ t, fill: '#fbbf24', w: 800 })) : []),
      ...(row?.sub ? wrap(row.sub, 28, 1).map((t) => ({ t, fill: 'rgb(var(--sl-400))', w: 600 })) : []),
      { t: row?.progress == null ? 'progress —' : `${row.progress.toFixed(1)}% done`, fill: MC.done, w: 700 },
    ];
    return (
      <g transform={`translate(${x},${y})`}>
        {lines.map((l, i) => <text key={i} x={-8} y={(i - (lines.length - 1) / 2) * 14 + 4} textAnchor="end" fill={l.fill} fontSize={12} fontWeight={l.w}>{l.t}</text>)}
      </g>
    );
  };
  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 86, left: 8, bottom: 4 }} barGap={2} barCategoryGap="18%">
        <CartesianGrid stroke={C.grid} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" stroke={C.axis} fontSize={11} tickFormatter={(v) => inr(Number(v))} tickLine={false} />
        <YAxis type="category" dataKey="name" width={196} tick={Tick as never} tickLine={false} axisLine={false} interval={0} />
        <Tooltip {...tooltipStyle} cursor={{ fill: 'rgba(148, 163, 184, 0.10)' }} labelFormatter={(k) => { const r = data.find((d) => d.name === k); return r ? [r.title, r.work, r.sub].filter(Boolean).join(' · ') : String(k); }} formatter={(v, n) => [full(Number(v)), n]} />
        {bar('po', 'PO value')}
        {bar('done', 'Actual work done')}
        {bar('invoiced', 'Invoiced')}
        {bar('paid', 'Paid')}
        {bar('balance', 'Balance to pay')}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function Legend() {
  const items: [string, string][] = [['PO value', MC.po], ['Actual work done', MC.done], ['Invoiced', MC.invoiced], ['Paid', MC.paid], ['Balance to pay (PO − paid)', MC.balance]];
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-slate-200">{items.map(([l, c]) => <span key={l} className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm" style={{ background: c }} />{l}</span>)}</div>;
}

/** One bar = the PO value, split into paid | invoiced not paid | work done not invoiced | not yet done. */
function SplitBar({ m, big }: { m: Money; big?: boolean }) {
  const s = valueSplit(m);
  return (
    <div>
      <div className={clsx('flex w-full overflow-hidden rounded-md bg-dark-700', big ? 'h-5' : 'h-3.5')}>
        {s.parts.map((p) => p.amount > 0 && <div key={p.key} title={`${p.label}: ${full(p.amount)}`} style={{ width: `${(p.amount / s.total) * 100}%`, background: SPLIT_COLOR[p.key] }} />)}
      </div>
      {s.invoicedAhead > 0 && <div className="mt-0.5 text-xs font-semibold text-amber-300">Invoiced {inr(s.invoicedAhead)} ahead of the work done</div>}
    </div>
  );
}

function SplitLegend() {
  const items: [string, string][] = [['Paid', MC.paid], ['Invoiced, not paid', MC.invoiced], ['Work done, not invoiced', MC.done], ['Work not yet done', '#475569']];
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-slate-200">{items.map(([l, c]) => <span key={l} className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm" style={{ background: c }} />{l}</span>)}</div>;
}

function Figures({ m, small }: { m: Money; small?: boolean }) {
  const f: [string, string, string, string?][] = [
    ['PO value', inr(m.value), MC.po],
    [small ? 'Progress' : 'Actual progress', pc(m.progress), MC.done, m.workDone == null ? 'no Master Schedule activities' : `${inr(m.workDone)} done${m.noProgressCount ? ` · excl. ${m.noProgressCount} unlinked` : ''}`],
    ['Invoiced', inr(m.invoiced), MC.invoiced, m.value ? `${((m.invoiced / m.value) * 100).toFixed(1)}%` : undefined],
    ['Paid', inr(m.paid), MC.paid, m.value ? `${((m.paid / m.value) * 100).toFixed(1)}%` : undefined],
    [small ? 'Balance' : 'Balance to pay', inr(m.balanceToPay), MC.balance, m.payable == null ? undefined : m.payable >= 0 ? `${inr(m.payable)} due for work done` : `paid ${inr(-m.payable)} ahead`],
  ];
  return (
    <div className={clsx('grid gap-1.5', small ? 'grid-cols-5' : 'grid-cols-2 sm:grid-cols-5')}>
      {f.map(([k, v, c, sub]) => (
        <div key={k} className="min-w-0 rounded-lg bg-dark-900/60 px-2 py-1.5" style={{ boxShadow: `inset 3px 0 0 ${c}` }}>
          <div className="truncate text-[10.5px] font-bold uppercase tracking-wide text-slate-400">{k}</div>
          <div className={clsx('truncate font-mono font-extrabold text-white', small ? 'text-sm' : 'text-base')}>{v}</div>
          {sub && <div className="truncate text-[11px] font-semibold" style={{ color: c === MC.po ? undefined : c }}>{sub}</div>}
        </div>
      ))}
    </div>
  );
}

const poDay = (d: string) => (d ? d.split('-').reverse().join('-') : '');
const contractName = (k: MatrixContract) => `${poText(k.po.poNo) === 'PO not issued' ? 'PO not issued' : `PO ${k.po.poNo}`}`;

function ContractorCard({ c, n, anchor }: { c: MatrixContractor; n: number; anchor: string }) {
  const many = c.contracts.length > 1;
  return (
    <div className="rounded-2xl border border-dark-700 bg-dark-900/40 p-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <a href={`#${anchor}`} className="text-lg font-extrabold text-white hover:text-solar-gold"><span className="mr-1.5 text-slate-500">#{n}</span>{c.vendor}</a>
        <span className="font-mono text-sm text-slate-300">{c.pos} contract{c.pos === 1 ? '' : 's'}</span>
      </div>
      <div className="mb-2 text-sm font-bold text-solar-gold">{c.headings.map((h) => h.heading).join(' · ')}</div>
      <SplitBar m={c} big />
      <div className="mt-2"><Figures m={c} small /></div>
      <div className="mt-3 space-y-3 border-t border-dark-700 pt-3">
        {c.contracts.map((k, i) => (
          <div key={k.po.poNo} className={clsx(many && 'rounded-xl border border-dark-600 bg-dark-850/70 p-3')}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
              <span className="min-w-0">
                {many && <span className="mr-1.5 font-bold text-slate-500">Contract {i + 1}</span>}
                <span className="font-mono font-bold text-white">{contractName(k)}</span>
                {k.po.poDate && <span className="ml-1.5 font-mono text-xs text-slate-400">{poDay(k.po.poDate)}</span>}
                <span className="block text-slate-200">{k.po.scope || '—'}</span>
              </span>
              <span className="font-mono text-slate-300">{inr(k.value)} · <b className="text-emerald-400">{pc(k.progress)}</b> done · paid <b className="text-violet-300">{inr(k.paid)}</b> · balance <b className="text-rose-300">{inr(k.balanceToPay)}</b></span>
            </div>
            <SplitBar m={k} />
            {k.headings.length > 1 && (
              <div className="mt-2 space-y-1.5 pl-3">
                {k.headings.map((h) => (
                  <div key={h.heading}>
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-bold text-solar-gold">{h.heading}</span>
                      <span className="font-mono text-slate-300">{inr(h.value)} · <b className="text-emerald-400">{pc(h.progress)}</b> done</span>
                    </div>
                    <SplitBar m={h} />
                  </div>
                ))}
              </div>
            )}
            {k.headings.length === 1 && <div className="mt-1 text-xs font-bold text-solar-gold">{k.headings[0].heading}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- detail table ---------------- */

const COLS = ['Heading › PO · scope of work', 'PO value', 'Actual progress', 'Work done value', 'Invoiced', 'Paid', 'Balance to invoice', 'Balance to pay', 'Payable as per work'];

function MoneyCells({ m, invoices, strong }: { m: Money; invoices?: number; strong?: boolean }) {
  const cls = clsx(td, num, '!px-2 !text-[13px]', strong && 'font-extrabold');
  return (
    <>
      <td className={cls}>{full(m.value)}</td>
      <td className={clsx(cls, 'text-emerald-400')}>
        {pc(m.progress)}
        <span className="mt-1 ml-auto block h-1.5 w-full max-w-[72px] overflow-hidden rounded bg-dark-700"><span className="block h-full bg-emerald-500" style={{ width: `${Math.min(100, m.progress ?? 0)}%` }} /></span>
      </td>
      <td className={cls}>{full(m.workDone)}</td>
      <td className={clsx(cls, 'text-amber-300')}>{full(m.invoiced)}{invoices != null && <span className="block text-xs font-normal text-slate-400">{invoices} invoice{invoices === 1 ? '' : 's'}</span>}</td>
      <td className={clsx(cls, 'text-violet-300')}>{full(m.paid)}{m.value > 0 && <span className="block text-xs font-normal text-slate-400">{((m.paid / m.value) * 100).toFixed(1)}%</span>}</td>
      <td className={cls}>{full(m.balanceToInvoice)}</td>
      <td className={clsx(cls, 'text-rose-300')}>{full(m.balanceToPay)}</td>
      <td className={clsx(cls, m.payable != null && m.payable < 0 ? 'text-sky-300' : 'text-amber-200')}>{m.payable == null ? '—' : m.payable < 0 ? <>{full(m.payable)}<span className="block text-xs font-normal text-slate-400">paid ahead</span></> : full(m.payable)}</td>
    </>
  );
}

// Same column widths in every contractor table, so the figures line up from one table to the next.
const COL_W = ['19%', '11.5%', '8%', '10.5%', '10.5%', '10%', '10%', '10.5%', '10%'];
const Cols = () => <colgroup>{COL_W.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>;
const Head = () => <thead><tr>{COLS.map((h, i) => <th key={h} className={clsx(th, '!px-2 !text-xs', i >= 1 && 'text-right')}>{h}</th>)}</tr></thead>;

const COLS2 = ['Work heading · Master Schedule', ...COLS.slice(1)];
const Head2 = () => <thead><tr>{COLS2.map((h, i) => <th key={h} className={clsx(th, '!px-2 !text-xs', i >= 1 && 'text-right')}>{h}</th>)}</tr></thead>;
const actsNote = (p: MatrixContract['headings'][number]['parts'][number]) =>
  `${p.share < 1 ? `${(p.share * 100).toFixed(0)}% of this PO · ` : ''}${p.activities ? `${p.activities} Master Schedule activit${p.activities === 1 ? 'y' : 'ies'}` : p.po.progressFrom === 'heading' ? `all ${p.po.headingActs} ${p.po.progressHeading} activities` : 'no Master Schedule activities'}`;

/** One table per contract (PO): its work headings and its total. A contractor's contracts follow one another with a gap, then the contractor total. */
function ContractTable({ k, i, many }: { k: MatrixContract; i: number; many: boolean }) {
  return (
    <div className="overflow-hidden rounded-xl border border-dark-600 bg-dark-900/40">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-dark-600 bg-dark-800 px-4 py-2.5">
        {many && <span className="rounded-md bg-brand-blue/20 px-2 py-0.5 text-sm font-bold text-sky-300">Contract {i + 1}</span>}
        <span className="font-mono text-base font-extrabold text-white">{contractName(k)}</span>
        {k.po.poDate && <span className="font-mono text-sm text-slate-400">{poDay(k.po.poDate)}</span>}
        <span className="text-base font-semibold text-slate-100">{k.po.scope || '—'}</span>
        <span className="ml-auto text-sm font-semibold text-solar-gold">{k.headings.map((h) => h.heading).join(' · ')}</span>
      </div>
      <div className="overflow-x-auto">
        <table className={clsx(tableCls, 'w-full min-w-[1020px] table-fixed')}>
          <Cols /><Head2 />
          <tbody>
            {k.headings.map((h) => (
              <tr key={h.heading} className="hover:bg-dark-800/60">
                <td className={clsx(td, 'whitespace-normal')}>
                  <span className="font-bold text-solar-gold">{h.heading}</span>
                  <span className="block text-xs text-slate-400">{actsNote(h.parts[0])}</span>
                </td>
                <MoneyCells m={h} />
              </tr>
            ))}
            <tr className={totalRow}>
              <td className={clsx(td, 'whitespace-normal')}>Total · {contractName(k)}</td>
              <MoneyCells m={k} invoices={k.invoices} strong />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TotalTable({ label, m, gold }: { label: string; m: Money; gold?: boolean }) {
  return (
    <div className={clsx('overflow-hidden rounded-xl border-2', gold ? 'border-solar-gold/50' : 'border-dark-500')}>
      <div className="overflow-x-auto">
        <table className={clsx(tableCls, 'w-full min-w-[1020px] table-fixed')}>
          <Cols /><Head />
          <tbody><tr className={totalRow}><td className={clsx(td, 'whitespace-normal')}>{label}</td><MoneyCells m={m} strong /></tr></tbody>
        </table>
      </div>
    </div>
  );
}

function DetailTable({ mx }: { mx: Matrix }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <div className="space-y-8">
      {mx.contractors.map((c, ci) => {
        const open = !closed.has(c.vendor);
        const many = c.contracts.length > 1;
        return (
          <div key={c.vendor} id={`contractor-${ci}`} className="scroll-mt-24 rounded-2xl border border-dark-600 bg-dark-900/20">
            <button onClick={() => toggle(c.vendor)} className={clsx('flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-t-2xl bg-dark-750 px-4 py-3 text-left hover:bg-dark-700', !open && 'rounded-b-2xl')}>
              {open ? <ChevronDown className="h-5 w-5 shrink-0 text-slate-300" /> : <ChevronRight className="h-5 w-5 shrink-0 text-slate-300" />}
              <span className="text-lg font-extrabold text-white"><span className="mr-2 text-slate-500">#{ci + 1}</span>{c.vendor}</span>
              <span className="text-sm font-semibold text-solar-gold">{c.pos} contract{c.pos === 1 ? '' : 's'} · {c.headings.map((h) => h.heading).join(' · ')}</span>
              <span className="ml-auto font-mono text-sm text-slate-300">PO {full(c.value)} · {pc(c.progress)} done · balance to pay <span className="font-bold text-rose-300">{full(c.balanceToPay)}</span></span>
            </button>
            {open && (
              <div className="space-y-6 p-3">
                {c.contracts.map((k, i) => <ContractTable key={k.po.poNo} k={k} i={i} many={many} />)}
                {many && <TotalTable label={`Total · ${c.vendor} · ${c.pos} contracts`} m={c} />}
              </div>
            )}
          </div>
        );
      })}
      <TotalTable label={`Grand total · ${mx.contractors.length} contractors · ${mx.pos} contracts`} m={mx} gold />
    </div>
  );
}

/* ---------------- page section ---------------- */

export default function ContractOverview({ vendors, links }: { vendors: VendorSummary[]; links: PoLinks }) {
  const mx = useMemo(() => contractMatrix(vendors, links), [vendors, links]);
  const [view, setView] = useState<'work' | 'contract' | 'contractor' | 'heading'>('work');
  return (
    <div className="space-y-5">
      {/* 1. totals */}
      <section className="rounded-2xl border border-dark-700 bg-dark-850 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-xl font-extrabold text-white">All contracts at a glance</h3>
            <p className="text-sm text-slate-300">{mx.contractors.length} contractors · {mx.headings.length} work headings · {mx.pos} contracts. Actual progress from the Master Schedule. Amounts on invoice basic value.</p>
            {mx.noProgressCount > 0 && <p className="mt-1 text-sm font-semibold text-amber-300">{mx.noProgressCount} contract part{mx.noProgressCount === 1 ? '' : 's'} ({inr(mx.noProgressValue)}) {mx.noProgressCount === 1 ? 'has' : 'have'} no Master Schedule activities (none linked and none under {mx.noProgressCount === 1 ? 'its' : 'their'} work heading), so {mx.noProgressCount === 1 ? 'it is' : 'they are'} left out of actual progress and payable.</p>}
          </div>
          <SplitLegend />
        </div>
        <SplitBar m={mx} big />
        <div className="mt-3"><Figures m={mx} /></div>
      </section>

      {/* 2. graphs */}
      <section id="po-graphs" className="scroll-mt-24 rounded-2xl border border-dark-700 bg-dark-850">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-dark-700/70 px-5 py-3.5">
          <div>
            <h3 className="text-xl font-bold text-white">PO value · actual work done · invoiced · paid · balance to pay</h3>
            <p className="mt-0.5 text-sm text-slate-300">{view === 'work' ? 'Every contractor and work heading on its own, e.g. Pyramid · DC works and Pyramid · AC works as separate groups (all their contracts together).' : view === 'contract' ? 'Every contract on its own — a contractor with several contracts has one group per contract.' : view === 'contractor' ? 'Every contractor (all its contracts together).' : 'Every work heading, all contractors together.'} Balance to pay = PO value − paid.</p>
          </div>
          <div className="flex rounded-lg border border-dark-600 bg-dark-900 p-1">
            {([['work', 'Contractor × heading'], ['contract', 'By contract'], ['contractor', 'By contractor'], ['heading', 'By heading']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setView(k)} className={clsx('rounded-md px-3 py-1.5 text-sm font-semibold', view === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white')}>{l}</button>
            ))}
          </div>
        </header>
        <div className="p-4">
          <Legend />
          <div className="mt-3">
            <MoneyBars rows={view === 'work'
              ? mx.contractors.flatMap((c) => c.headings.map((h) => { const pos = [...new Set(h.parts.map((p) => contractName({ po: p.po } as MatrixContract)))]; return { key: `${c.vendor}|${h.heading}`, title: c.vendor, work: h.heading, sub: pos.length > 1 ? `${pos.length} contracts` : pos[0], m: h }; }))
              : view === 'contract'
              ? mx.contractors.flatMap((c) => c.contracts.map((k, i) => ({ key: `${k.vendor}|${k.po.poNo}`, title: k.vendor, work: k.headings.map((h) => h.heading).join(' · '), sub: `${c.contracts.length > 1 ? `Contract ${i + 1} · ` : ''}${contractName(k)}`, m: k })))
              : view === 'contractor' ? mx.contractors.map((c) => ({ key: c.vendor, title: c.vendor, work: c.headings.map((h) => h.heading).join(' · '), sub: `${c.pos} contract${c.pos === 1 ? '' : 's'}`, m: c }))
              : mx.headings.map((h) => ({ key: h.heading, title: h.heading, sub: (() => { const n = mx.contractors.filter((c) => c.headings.some((x) => x.heading === h.heading)).length; return `${n} contractor${n === 1 ? '' : 's'}`; })(), m: h }))} />
          </div>
        </div>
      </section>

      {/* 3. contractor × heading */}
      <section className="rounded-2xl border border-dark-700 bg-dark-850">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-dark-700/70 px-5 py-3.5">
          <div>
            <h3 className="text-xl font-bold text-white">Each contractor, contract by contract</h3>
            <p className="mt-0.5 text-sm text-slate-300">Each bar is the PO value: what is paid, invoiced but not paid, done but not invoiced, and not yet done.</p>
          </div>
          <SplitLegend />
        </header>
        <div className="grid gap-4 p-4 xl:grid-cols-2">
          {mx.contractors.map((c, i) => <ContractorCard key={c.vendor} c={c} n={i + 1} anchor={`contractor-${i}`} />)}
        </div>
      </section>

      {/* 4. detail table */}
      <section className="rounded-2xl border border-dark-700 bg-dark-850">
        <header className="border-b border-dark-700/70 px-5 py-3.5">
          <h3 className="text-xl font-bold text-white">Contract-wise detail — contractor › contract › heading</h3>
          <p className="mt-0.5 text-sm text-slate-300">Every contract has its own table, split by work heading; a contractor with several contracts shows them one after another, then its total. Click a contractor to fold it. Payable as per work = work done − paid (negative = paid ahead of the work).</p>
        </header>
        <div className="p-4"><DetailTable mx={mx} /></div>
      </section>
    </div>
  );
}
