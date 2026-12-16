'use client';
// Top of Contractor & Payments: graphs per contract and per vendor (PO value, invoiced, paid, balance in ₹ as k / L,
// progress % from the Master Schedule), then the vendor-wise table where PO value, invoiced and paid are entered
// by double-clicking. Balance = PO value − paid. No amount is ever filled in by the app.
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, Pencil, Trash2 } from 'lucide-react';
import { Card, C, Segmented, tooltipStyle } from '../ui';
import type { Activity } from '@/lib/types';
import type { ContractPackage } from '@/lib/contracts';
import { pct, rupees } from '@/lib/contracts';
import { boardRow, boardTotals, byVendor, moneyTicks, shortRupees } from '@/lib/contractBoard';
import { Editable, Tile, num, tableCls, td, th, totalRow } from './contractsUi';

type Field = 'contractValue' | 'invoiced' | 'paid';
/** progress has its own colour (violet), different from all the money bars */
const progressColor = (v: number | null | undefined) => (v == null ? '#64748b' : '#a855f7');
const LEGEND_ORDER = ['PO value', 'Work done value', 'Invoiced', 'Paid', 'Balance', 'Progress %'];
/** amount above a bar, written upwards so labels of bars side by side never overlap */
function AmountLabel(p: { x?: number | string; y?: number | string; width?: number | string; value?: unknown }) {
  const v = p.value;
  if (v == null || v === '' || Number(v) === 0) return null;
  const x = Number(p.x ?? 0) + Number(p.width ?? 0) / 2, y = Number(p.y ?? 0) - 6;
  return <text x={x} y={y} transform={`rotate(-90 ${x} ${y})`} textAnchor="start" dominantBaseline="central" fill="rgb(var(--sl-100))" fontSize={12} fontWeight={700}>{shortRupees(Number(v))}</text>;
}
const COL = { po: '#94a3b8', workDone: '#06b6d4', invoiced: '#3b82f6', paid: '#10b981', balance: '#f59e0b', progress: '#e879f9' };
/** split text into lines of about n characters (at most max lines, the last one shortened with …) */
const wrap = (t: string, n: number, max: number) => {
  const out: string[] = [];
  for (const w of String(t ?? '').split(/\s+/).filter(Boolean)) { const last = out[out.length - 1]; if (last != null && (last + ' ' + w).length <= n) out[out.length - 1] = last + ' ' + w; else out.push(w); }
  if (out.length > max) { out.length = max; out[max - 1] = out[max - 1].slice(0, n - 1) + '…'; }
  return out;
};
const L = (v: number | null) => v; // amounts stay in ₹; shown short with shortRupees (₹60k, ₹1.25L)
const lakhTxt = shortRupees;

export default function ContractBoard({ packages, activities, canEdit, onAmount, onVendor, onEdit, onDelete }: {
  packages: ContractPackage[]; activities: Activity[]; canEdit: boolean;
  onAmount: (pkg: ContractPackage, field: Field, v: number | null) => Promise<unknown>;
  /** rename the vendor of these contracts */
  onVendor: (pkgs: ContractPackage[], vendor: string) => Promise<unknown>;
  onEdit: (pkg: ContractPackage) => void;
  onDelete: (pkg: ContractPackage) => void;
}) {
  const [view, setView] = useState<'contract' | 'vendor'>('contract');
  const rows = useMemo(() => packages.map((p) => boardRow(p, activities)), [packages, activities]);
  const vendors = useMemo(() => byVendor(rows, activities), [rows, activities]);
  const t = useMemo(() => boardTotals(rows, activities), [rows, activities]);

  const chart = (view === 'contract'
    ? rows.map((r) => ({ label: r.pkg.name, sub: r.vendor, po: L(r.po), workDone: L(r.workDone), invoiced: L(r.invoiced), paid: L(r.paid), balance: L(r.balance), progress: r.progressPct }))
    : vendors.map((v) => ({ label: v.vendor, sub: v.rows.map((r) => r.pkg.name).join(', '), po: L(v.po), workDone: L(v.workDone), invoiced: L(v.invoiced), paid: L(v.paid), balance: L(v.balance), progress: v.progressPct })));
  // round ₹ steps for the left scale, a little head-room above the tallest bar for its amount
  const ticks = moneyTicks(Math.max(0, ...chart.flatMap((d) => [d.po, d.workDone, d.invoiced, d.paid, d.balance].map((x) => x ?? 0))));
  const noMoney = t.po == null && t.invoiced == null && t.paid == null;

  return (
    <div className="space-y-4" data-testid="contract-board">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile label="Total PO value" value={lakhTxt(t.po)} sub={`${t.withPo} of ${rows.length} contracts entered`} tone="slate" />
        <Tile label="Progress" value={t.progressPct == null ? '—' : pct(t.progressPct)} sub="Master Schedule, all contracts" tone="sky" />
        <Tile label="Invoiced" value={lakhTxt(t.invoiced)} tone="sky" />
        <Tile label="Paid" value={lakhTxt(t.paid)} tone="emerald" />
        <Tile label="Balance" value={lakhTxt(t.balance)} sub="PO value − paid" tone="amber" />
      </div>

      <Card
        title={<span className="flex items-center gap-2"><BarChart3 className="h-5 w-5 text-solar-gold" />{view === 'contract' ? 'Contract-wise' : 'Vendor-wise'} — PO value, invoiced, paid, balance & progress</span>}
        subtitle={noMoney ? 'No amounts entered yet — double-click PO value, Invoiced or Paid in the table below. Progress % is live from the Master Schedule.' : 'Bars in ₹ (k = thousand, L = lakh), left scale: PO value, work done value (PO value × progress %), invoiced, paid, balance · violet bar: progress % from the Master Schedule (right scale)'}
        right={<Segmented value={view} onChange={setView} options={[{ value: 'contract', label: 'By contract' }, { value: 'vendor', label: 'By vendor' }]} />}
      >
        <div className="overflow-x-auto">
        <div className="h-[500px]" style={{ minWidth: Math.max(640, chart.length * 128) }} data-testid="contract-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ top: 52, right: 20, left: 4, bottom: 4 }} barGap={3} barCategoryGap="18%">
              <CartesianGrid stroke="rgb(var(--dk-600))" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" stroke="#94a3b8" tickLine={false} interval={0} height={92}
                tick={(p: { x?: number | string; y?: number | string; index?: number }) => {
                  const x = Number(p.x ?? 0), y = Number(p.y ?? 0);
                  const d = chart[p.index ?? 0];
                  if (!d) return <g />;
                  // first line: contract (or vendor) in bold white; below it: vendor (or its contracts) in gold
                  const head = wrap(d.label, 14, 2), sub = wrap(d.sub, 17, 3);
                  return (
                    <g>
                      <text x={x} y={y + 16} textAnchor="middle" fill="rgb(var(--sl-50))" fontSize={14} fontWeight={800}>
                        {head.map((l, i) => <tspan key={i} x={x} dy={i ? 16 : 0}>{l}</tspan>)}
                      </text>
                      <text x={x} y={y + 18 + head.length * 16} textAnchor="middle" fill="var(--vendor-label, #fbbf24)" fontSize={12.5} fontWeight={700}>
                        {sub.map((l, i) => <tspan key={i} x={x} dy={i ? 15 : 0}>{l}</tspan>)}
                      </text>
                    </g>
                  );
                }} />
              <YAxis yAxisId="amt" stroke="#94a3b8" tick={{ fill: 'rgb(var(--sl-200))', fontSize: 13, fontWeight: 600 }} tickLine={false} width={64} domain={[0, ticks[ticks.length - 1]]} ticks={ticks} allowDataOverflow={false} tickFormatter={(v) => shortRupees(Number(v))} />
              <YAxis yAxisId="pct" orientation="right" stroke="#94a3b8" tick={{ fill: 'rgb(var(--sl-200))', fontSize: 13, fontWeight: 600 }} tickLine={false} width={58} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} />
              <Tooltip {...tooltipStyle} cursor={{ fill: 'rgba(148,163,184,0.08)' }}
                labelFormatter={(l, items) => { const sub = (items?.[0]?.payload as { sub?: string } | undefined)?.sub; return sub ? `${l} — ${sub}` : String(l); }}
                formatter={(v, name) => (name === 'Progress %' ? [v == null ? 'no activities' : `${v}%`, name] : v == null ? ['not entered', name] : [`${rupees(Number(v))} (${shortRupees(Number(v))})`, name])} />
              <Legend verticalAlign="top" height={36} iconSize={14} itemSorter={(it) => LEGEND_ORDER.indexOf(String(it.value))} wrapperStyle={{ fontSize: 14, fontWeight: 700 }} />
              {([['po', 'PO value'], ['workDone', 'Work done value'], ['invoiced', 'Invoiced'], ['paid', 'Paid'], ['balance', 'Balance']] as const).map(([k, name]) => (
                <Bar key={k} yAxisId="amt" dataKey={k} name={name} fill={COL[k]} radius={[4, 4, 0, 0]} maxBarSize={38} isAnimationActive={false}>
                  <LabelList dataKey={k} content={AmountLabel} />
                </Bar>
              ))}
              {/* progress % of each contract from the Master Schedule: its own bar on the right-hand % scale, coloured by progress */}
              <Bar yAxisId="pct" dataKey="progress" name="Progress %" fill="#a855f7" radius={[4, 4, 0, 0]} maxBarSize={38} isAnimationActive={false}>
                {chart.map((d, i) => <Cell key={i} fill={progressColor(d.progress)} />)}
                <LabelList dataKey="progress" position="top" fill="rgb(var(--sl-50))" fontSize={12.5} fontWeight={800} formatter={(v: unknown) => (v == null ? '' : `${Number(v).toFixed(1)}%`)} />
              </Bar>
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        </div>
      </Card>

      <Card title="Vendor-wise contracts" subtitle={canEdit ? 'Double-click PO value, Invoiced, Paid or the vendor to enter / change it. Balance = PO value − Paid. Progress % comes from the contract’s Master Schedule activities.' : 'Balance = PO value − Paid. Progress % comes from the contract’s Master Schedule activities.'} bodyClass="p-0">
        <div className="overflow-x-auto">
          <table className={tableCls} data-testid="vendor-table">
            <thead>
              <tr>
                {[...['Vendor', 'Contract', 'Progress %', 'PO value', 'Invoiced', 'Paid', 'Balance'], ...(canEdit ? [''] : [])].map((h, i) => (
                  <th key={h || 'actions'} className={clsx(th, i >= 2 && 'text-right')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {vendors.map((v) => [
                ...v.rows.map((r, i) => (
                  <tr key={r.pkg.id} className="hover:bg-dark-800/60" data-testid="vendor-row">
                    {i === 0 && (
                      <td className={clsx(td, 'min-w-[170px] whitespace-normal align-top font-semibold text-white')} rowSpan={v.rows.length}>
                        <Editable value={r.pkg.contractor} canEdit={canEdit} label={`Vendor of ${r.pkg.name}`} onCommit={(x) => onVendor(v.rows.map((o) => o.pkg), String(x ?? ''))} />
                      </td>
                    )}
                    <td className={clsx(td, 'min-w-[150px] whitespace-normal')}>{r.pkg.name}</td>
                    <td className={clsx(td, 'min-w-[160px]')}><ProgressCell v={r.progressPct} /></td>
                    <td className={clsx(td, num)}><Editable kind="money" align="right" value={r.po} canEdit={canEdit} label={`PO value of ${r.pkg.name}`} display={rupees(r.po)} onCommit={(x) => onAmount(r.pkg, 'contractValue', x as number | null)} /></td>
                    <td className={clsx(td, num, 'text-blue-300')}><Editable kind="money" align="right" value={r.invoiced} canEdit={canEdit} label={`Invoiced for ${r.pkg.name}`} display={rupees(r.invoiced)} onCommit={(x) => onAmount(r.pkg, 'invoiced', x as number | null)} /></td>
                    <td className={clsx(td, num, 'text-emerald-300')}><Editable kind="money" align="right" value={r.paid} canEdit={canEdit} label={`Paid for ${r.pkg.name}`} display={rupees(r.paid)} onCommit={(x) => onAmount(r.pkg, 'paid', x as number | null)} /></td>
                    <td className={clsx(td, num, 'text-solar-gold', r.balance != null && r.balance < 0 && 'text-rose-300')}>{rupees(r.balance)}</td>
                    {canEdit && (
                      <td className={clsx(td, 'w-[1%] whitespace-nowrap py-1')}>
                        <button type="button" onClick={() => onEdit(r.pkg)} title={`Edit ${r.pkg.name} (name, vendor, activities)`} aria-label={`Edit ${r.pkg.name}`} className="rounded p-2 text-slate-400 hover:bg-dark-700 hover:text-white"><Pencil className="h-4 w-4" /></button>
                        <button type="button" onClick={() => onDelete(r.pkg)} title={`Delete ${r.pkg.name}`} aria-label={`Delete ${r.pkg.name}`} className="rounded p-2 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
                      </td>
                    )}
                  </tr>
                )),
                v.rows.length > 1 && (
                  <tr key={`${v.vendor}-sub`} className="bg-dark-800/70 font-semibold">
                    <td className={clsx(td, 'text-slate-300')} colSpan={2}>{v.vendor} — {v.rows.length} contracts</td>
                    <td className={clsx(td, 'min-w-[160px]')}><ProgressCell v={v.progressPct} /></td>
                    <td className={clsx(td, num)}>{rupees(v.po)}</td>
                    <td className={clsx(td, num, 'text-blue-300')}>{rupees(v.invoiced)}</td>
                    <td className={clsx(td, num, 'text-emerald-300')}>{rupees(v.paid)}</td>
                    <td className={clsx(td, num, 'text-solar-gold')}>{rupees(v.balance)}</td>
                    {canEdit && <td className={td} />}
                  </tr>
                ),
              ])}
              <tr className={totalRow}>
                <td className={td} colSpan={2}>Total — {vendors.length} vendors, {rows.length} contracts</td>
                <td className={clsx(td, 'min-w-[160px]')}><ProgressCell v={t.progressPct} /></td>
                <td className={clsx(td, num)}>{rupees(t.po)}</td>
                <td className={clsx(td, num, 'text-blue-300')}>{rupees(t.invoiced)}</td>
                <td className={clsx(td, num, 'text-emerald-300')}>{rupees(t.paid)}</td>
                <td className={clsx(td, num, 'text-solar-gold')}>{rupees(t.balance)}</td>
                {canEdit && <td className={td} />}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/** Progress % in the table: a coloured bar with the figure beside it. */
function ProgressCell({ v }: { v: number | null }) {
  if (v == null) return <span className="block text-right text-slate-400">—</span>;
  return (
    <div className="flex items-center gap-2">
      <div className="h-3 min-w-[64px] flex-1 overflow-hidden rounded-full bg-dark-700" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, v))}%`, background: progressColor(v) }} />
      </div>
      <span className="w-16 text-right font-mono font-semibold tabular-nums text-white">{pct(v)}</span>
    </div>
  );
}
