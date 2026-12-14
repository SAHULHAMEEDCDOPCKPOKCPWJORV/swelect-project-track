'use client';
// Management overview of Contractor & Payments: every contractor and every work heading, by
// PO value, actual work done (Master Schedule progress), invoiced, paid and balance to pay —
// graphs first, then one detail table contractor › heading › PO.
import { Fragment, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { C, tooltipStyle } from '../ui';
import { useReducedMotion } from '../motion';
import { contractMatrix, valueSplit, type Matrix, type MatrixContractor, type Money } from '@/lib/contractMatrix';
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

function MoneyBars({ rows, height }: { rows: { name: string; m: Money }[]; height?: number }) {
  const anim = !useReducedMotion();
  const data = rows.map((r) => ({ name: r.name, po: r.m.value, done: r.m.workDone ?? 0, invoiced: r.m.invoiced, paid: r.m.paid, balance: Math.max(0, r.m.balanceToPay), progress: r.m.progress }));
  const h = height ?? Math.max(220, rows.length * 118 + 40);
  const bar = (key: keyof typeof MC, name: string) => (
    <Bar dataKey={key} name={name} fill={MC[key]} barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={anim} animationDuration={900}>
      <LabelList dataKey={key} position="right" formatter={(v: unknown) => (Number(v) > 0 ? inr(Number(v)) : '')} style={{ fill: 'rgb(var(--sl-100))', fontSize: 12, fontWeight: 700, stroke: 'rgb(var(--dk-950))', strokeWidth: 3, paintOrder: 'stroke', strokeLinejoin: 'round' }} />
    </Bar>
  );
  const Tick = ({ x, y, payload }: { x?: number; y?: number; payload?: { value: string } }) => {
    const row = data.find((d) => d.name === payload?.value);
    const words = String(payload?.value ?? '').split(' ');
    const lines: string[] = [];
    for (const w of words) { const l = lines[lines.length - 1]; if (l && (l + ' ' + w).length <= 22) lines[lines.length - 1] = `${l} ${w}`; else lines.push(w); }
    return (
      <g transform={`translate(${x},${y})`}>
        {lines.slice(0, 3).map((l, i) => <text key={i} x={-8} y={(i - (lines.length - 1) / 2) * 14 - 6} textAnchor="end" fill="rgb(var(--sl-100))" fontSize={12} fontWeight={700}>{l}</text>)}
        <text x={-8} y={((Math.min(3, lines.length) - 1) / 2) * 14 + 12} textAnchor="end" fill={MC.done} fontSize={12} fontWeight={700}>{row?.progress == null ? 'progress —' : `${row.progress.toFixed(1)}% done`}</text>
      </g>
    );
  };
  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 86, left: 8, bottom: 4 }} barGap={2} barCategoryGap="18%">
        <CartesianGrid stroke={C.grid} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" stroke={C.axis} fontSize={11} tickFormatter={(v) => inr(Number(v))} tickLine={false} />
        <YAxis type="category" dataKey="name" width={176} tick={Tick as never} tickLine={false} axisLine={false} interval={0} />
        <Tooltip {...tooltipStyle} cursor={{ fill: 'rgba(148, 163, 184, 0.10)' }} formatter={(v, n) => [full(Number(v)), n]} />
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
    ['Actual progress', pc(m.progress), MC.done, m.workDone == null ? 'no Master Schedule activities' : `${inr(m.workDone)} done${m.noProgressCount ? ` · excl. ${m.noProgressCount} unlinked` : ''}`],
    ['Invoiced', inr(m.invoiced), MC.invoiced, m.value ? `${((m.invoiced / m.value) * 100).toFixed(1)}%` : undefined],
    ['Paid', inr(m.paid), MC.paid, m.value ? `${((m.paid / m.value) * 100).toFixed(1)}%` : undefined],
    ['Balance to pay', inr(m.balanceToPay), MC.balance, m.payable == null ? undefined : m.payable >= 0 ? `${inr(m.payable)} due for work done` : `paid ${inr(-m.payable)} ahead`],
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

function ContractorCard({ c, n, anchor }: { c: MatrixContractor; n: number; anchor: string }) {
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
        {c.headings.map((h) => (
          <div key={h.heading}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
              <span className="font-bold text-slate-100">{h.heading}</span>
              <span className="font-mono text-slate-300">{inr(h.value)} · <b className="text-emerald-400">{pc(h.progress)}</b> done · paid <b className="text-violet-300">{inr(h.paid)}</b> · balance <b className="text-rose-300">{inr(h.balanceToPay)}</b></span>
            </div>
            <SplitBar m={h} />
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

/** One table per contractor (its headings and POs, then its own total), with a gap before the next contractor. */
function DetailTable({ mx }: { mx: Matrix }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <div className="space-y-8">
      {mx.contractors.map((c, ci) => {
        const open = !closed.has(c.vendor);
        return (
          <div key={c.vendor} className="overflow-hidden rounded-xl border border-dark-600 bg-dark-900/40">
            <button onClick={() => toggle(c.vendor)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 border-b border-dark-600 bg-dark-750 px-4 py-3 text-left hover:bg-dark-700">
              {open ? <ChevronDown className="h-5 w-5 shrink-0 text-slate-300" /> : <ChevronRight className="h-5 w-5 shrink-0 text-slate-300" />}
              <span className="text-lg font-extrabold text-white"><span className="mr-2 text-slate-500">#{ci + 1}</span>{c.vendor}</span>
              <span className="text-sm font-semibold text-solar-gold">{c.headings.map((h) => h.heading).join(' · ')} · {c.pos} contract{c.pos === 1 ? '' : 's'}</span>
              <span className="ml-auto font-mono text-sm text-slate-300">PO {full(c.value)} · {pc(c.progress)} done · balance to pay <span className="font-bold text-rose-300">{full(c.balanceToPay)}</span></span>
            </button>
            {open && (
              <div className="overflow-x-auto">
                <table className={clsx(tableCls, 'w-full min-w-[1020px] table-fixed')}>
                  <Cols /><Head />
                  <tbody>
                    {c.headings.map((h) => (
                      <Fragment key={h.heading}>
                        <tr className="bg-dark-850">
                          <td className={clsx(td, 'whitespace-normal font-bold text-solar-gold')}>{h.heading}</td>
                          <MoneyCells m={h} />
                        </tr>
                        {h.parts.map((p) => (
                          <tr key={`${p.po.poNo}|${p.heading}`} className="hover:bg-dark-800/60">
                            <td className={clsx(td, 'whitespace-normal pl-7 text-sm text-slate-200')}>
                              <span className="font-mono font-semibold text-white">{poText(p.po.poNo)}</span>{p.po.poDate && <span className="ml-2 whitespace-nowrap font-mono text-xs text-slate-400">{p.po.poDate.split('-').reverse().join('-')}</span>}
                              <span className="block">{p.po.scope || '—'}</span>
                              <span className="block text-xs text-slate-400">{p.share < 1 ? `${(p.share * 100).toFixed(0)}% of this PO · ` : ''}{p.activities ? `${p.activities} Master Schedule activit${p.activities === 1 ? 'y' : 'ies'}` : p.po.progressFrom === 'heading' ? `Master Schedule · all ${p.po.headingActs} ${p.po.progressHeading} activit${p.po.headingActs === 1 ? 'y' : 'ies'}` : 'no Master Schedule activities for this heading'}</span>
                            </td>
                            <MoneyCells m={p} invoices={p.share === 1 ? p.invoices : undefined} />
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                    <tr className={totalRow}>
                      <td className={clsx(td, 'whitespace-normal')}>Total · {c.vendor} · {c.pos} contract{c.pos === 1 ? '' : 's'}</td>
                      <MoneyCells m={c} strong />
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      <div className="overflow-hidden rounded-xl border-2 border-solar-gold/50">
        <div className="overflow-x-auto">
          <table className={clsx(tableCls, 'w-full min-w-[1020px] table-fixed')}>
            <Cols /><Head />
            <tbody>
              <tr className={totalRow}>
                <td className={clsx(td, 'whitespace-normal')}>Grand total · {mx.contractors.length} contractors · {mx.pos} contracts</td>
                <MoneyCells m={mx} strong />
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ---------------- page section ---------------- */

export default function ContractOverview({ vendors, links }: { vendors: VendorSummary[]; links: PoLinks }) {
  const mx = useMemo(() => contractMatrix(vendors, links), [vendors, links]);
  const [view, setView] = useState<'contractor' | 'heading'>('contractor');
  return (
    <div className="space-y-5">
      {/* 1. totals */}
      <section className="rounded-2xl border border-dark-700 bg-dark-850 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-xl font-extrabold text-white">All contracts at a glance</h3>
            <p className="text-sm text-slate-300">{mx.contractors.length} contractors · {mx.headings.length} work headings · {mx.pos} contracts. Actual progress from the Master Schedule. Amounts on invoice basic value.</p>
            {mx.noProgressCount > 0 && <p className="mt-1 text-sm font-semibold text-amber-300">{mx.noProgressCount} contract part{mx.noProgressCount === 1 ? '' : 's'} ({inr(mx.noProgressValue)}) {mx.noProgressCount === 1 ? 'has' : 'have'} no Master Schedule activities (none linked and none under {mx.noProgressCount === 1 ? 'its' : 'their'} work heading), so {mx.noProgressCount === 1 ? 'it is' : 'they are'} left out of actual progress and payable. Link S.No in the contract tables below.</p>}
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
            <p className="mt-0.5 text-sm text-slate-300">{view === 'contractor' ? 'Every contractor (all its contracts together).' : 'Every work heading, all contractors together.'} Balance to pay = PO value − paid.</p>
          </div>
          <div className="flex rounded-lg border border-dark-600 bg-dark-900 p-1">
            {([['contractor', 'By contractor'], ['heading', 'By heading']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setView(k)} className={clsx('rounded-md px-3 py-1.5 text-sm font-semibold', view === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white')}>{l}</button>
            ))}
          </div>
        </header>
        <div className="p-4">
          <Legend />
          <div className="mt-3">
            <MoneyBars rows={view === 'contractor' ? mx.contractors.map((c) => ({ name: c.vendor, m: c })) : mx.headings.map((h) => ({ name: h.heading, m: h }))} />
          </div>
        </div>
      </section>

      {/* 3. contractor × heading */}
      <section className="rounded-2xl border border-dark-700 bg-dark-850">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-dark-700/70 px-5 py-3.5">
          <div>
            <h3 className="text-xl font-bold text-white">Each contractor, heading by heading</h3>
            <p className="mt-0.5 text-sm text-slate-300">Each bar is the PO value: what is paid, invoiced but not paid, done but not invoiced, and not yet done.</p>
          </div>
          <SplitLegend />
        </header>
        <div className="grid gap-4 p-4 xl:grid-cols-2">
          {mx.contractors.map((c, i) => <ContractorCard key={c.vendor} c={c} n={i + 1} anchor={`po-${vendors.findIndex((v) => v.vendor === c.vendor)}`} />)}
        </div>
      </section>

      {/* 4. detail table */}
      <section className="rounded-2xl border border-dark-700 bg-dark-850">
        <header className="border-b border-dark-700/70 px-5 py-3.5">
          <h3 className="text-xl font-bold text-white">Contract-wise detail — contractor › heading › PO</h3>
          <p className="mt-0.5 text-sm text-slate-300">Each contractor has its own table; click its name to fold it. A PO that covers several headings is shown under each, with its share. Payable as per work = work done − paid (negative = paid ahead of the work). Invoices and editing: contractor tables below.</p>
        </header>
        <div className="p-4"><DetailTable mx={mx} /></div>
      </section>
    </div>
  );
}
