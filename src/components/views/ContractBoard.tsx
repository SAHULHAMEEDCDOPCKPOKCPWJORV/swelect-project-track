'use client';
// Top of Contractor & Payments: graphs per contract and per vendor (PO value, invoiced, paid, balance in ₹ lakhs,
// progress % from the Master Schedule), then the vendor-wise table where PO value, invoiced and paid are entered
// by double-clicking. Balance = PO value − paid. No amount is ever filled in by the app.
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { Bar, CartesianGrid, ComposedChart, LabelList, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3 } from 'lucide-react';
import { Card, C, Segmented, tooltipStyle } from '../ui';
import type { Activity } from '@/lib/types';
import type { ContractPackage } from '@/lib/contracts';
import { pct, rupees, snoListText } from '@/lib/contracts';
import { boardRow, boardTotals, byVendor } from '@/lib/contractBoard';
import { Editable, Tile, num, tableCls, td, th, totalRow } from './contractsUi';

type Field = 'contractValue' | 'invoiced' | 'paid';
const COL = { po: '#64748b', invoiced: '#3b82f6', paid: '#10b981', balance: '#f59e0b', progress: '#e879f9' };
const L = (v: number | null) => (v == null ? null : Math.round((v / 1e5) * 100) / 100); // ₹ → lakhs
const lakhTxt = (v: number | null) => (v == null ? '—' : `₹${(v / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L`);

export default function ContractBoard({ packages, activities, canEdit, onAmount, onVendor }: {
  packages: ContractPackage[]; activities: Activity[]; canEdit: boolean;
  onAmount: (pkg: ContractPackage, field: Field, v: number | null) => Promise<unknown>;
  /** rename the vendor of these contracts */
  onVendor: (pkgs: ContractPackage[], vendor: string) => Promise<unknown>;
}) {
  const [view, setView] = useState<'contract' | 'vendor'>('contract');
  const rows = useMemo(() => packages.map((p) => boardRow(p, activities)), [packages, activities]);
  const vendors = useMemo(() => byVendor(rows, activities), [rows, activities]);
  const t = useMemo(() => boardTotals(rows, activities), [rows, activities]);

  const chart = (view === 'contract'
    ? rows.map((r) => ({ label: r.pkg.name, sub: r.vendor, po: L(r.po), invoiced: L(r.invoiced), paid: L(r.paid), balance: L(r.balance), progress: r.progressPct }))
    : vendors.map((v) => ({ label: v.vendor, sub: v.rows.map((r) => r.pkg.name).join(', '), po: L(v.po), invoiced: L(v.invoiced), paid: L(v.paid), balance: L(v.balance), progress: v.progressPct })));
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
        subtitle={noMoney ? 'No amounts entered yet — double-click PO value, Invoiced or Paid in the table below. Progress % is live from the Master Schedule.' : 'Bars: ₹ lakhs (left axis) · dots: progress % of each contract from the Master Schedule (right axis)'}
        right={<Segmented value={view} onChange={setView} options={[{ value: 'contract', label: 'By contract' }, { value: 'vendor', label: 'By vendor' }]} />}
      >
        <div className="h-[340px]" data-testid="contract-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke={C.axis} fontSize={11} tickLine={false} interval={0} height={56}
                tick={(p: { x?: number | string; y?: number | string; payload?: { value?: unknown } }) => {
                  const words = String(p.payload?.value ?? '').split(/\s+/);
                  const lines: string[] = [];
                  for (const w of words) { const last = lines[lines.length - 1]; if (last && (last + ' ' + w).length <= 14) lines[lines.length - 1] = last + ' ' + w; else lines.push(w); }
                  const x = Number(p.x ?? 0), y = Number(p.y ?? 0);
                  return <text x={x} y={y + 12} textAnchor="middle" fill={C.axis} fontSize={11}>{lines.slice(0, 3).map((l, i) => <tspan key={i} x={x} dy={i ? 13 : 0}>{l}</tspan>)}</text>;
                }} />
              <YAxis yAxisId="amt" stroke={C.axis} fontSize={11} tickLine={false} width={52} tickFormatter={(v) => `${v}L`} />
              <YAxis yAxisId="pct" orientation="right" stroke={C.axis} fontSize={11} tickLine={false} width={42} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
              <Tooltip {...tooltipStyle}
                labelFormatter={(l, items) => { const sub = (items?.[0]?.payload as { sub?: string } | undefined)?.sub; return sub ? `${l} — ${sub}` : String(l); }}
                formatter={(v, name) => (v == null ? ['not entered', name] : name === 'Progress %' ? [`${v}%`, name] : [`₹${Number(v).toLocaleString('en-IN')} L`, name])} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="amt" dataKey="po" name="PO value" fill={COL.po} radius={[3, 3, 0, 0]} maxBarSize={26} />
              <Bar yAxisId="amt" dataKey="invoiced" name="Invoiced" fill={COL.invoiced} radius={[3, 3, 0, 0]} maxBarSize={26} />
              <Bar yAxisId="amt" dataKey="paid" name="Paid" fill={COL.paid} radius={[3, 3, 0, 0]} maxBarSize={26} />
              <Bar yAxisId="amt" dataKey="balance" name="Balance" fill={COL.balance} radius={[3, 3, 0, 0]} maxBarSize={26} />
              {/* progress of each contract on its own: a marker with its %, no line between different contracts */}
              <Line yAxisId="pct" type="linear" dataKey="progress" name="Progress %" stroke={COL.progress} strokeWidth={0} legendType="circle" dot={{ r: 6, fill: COL.progress, stroke: '#0b1220', strokeWidth: 2 }} activeDot={{ r: 7 }} isAnimationActive={false}>
                <LabelList dataKey="progress" position="top" offset={10} fill={COL.progress} fontSize={12} fontWeight={700} formatter={(v: unknown) => (v == null ? '' : `${Number(v).toFixed(1)}%`)} />
              </Line>
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card title="Vendor-wise contracts" subtitle={canEdit ? 'Double-click PO value, Invoiced, Paid or the vendor to enter / change it. Balance = PO value − Paid. Progress % comes from the contract’s Master Schedule activities.' : 'Balance = PO value − Paid. Progress % comes from the contract’s Master Schedule activities.'} bodyClass="p-0">
        <div className="overflow-x-auto">
          <table className={tableCls} data-testid="vendor-table">
            <thead>
              <tr>
                {['Vendor', 'Contract', 'Activities (S.No)', 'Progress %', 'PO value', 'Invoiced', 'Paid', 'Balance'].map((h, i) => (
                  <th key={h} className={clsx(th, i >= 3 && 'text-right')}>{h}</th>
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
                    <td className={clsx(td, 'min-w-[120px] whitespace-normal font-mono text-sm text-slate-300')}>{r.sNos.length ? snoListText(r.sNos) : 'N/A'}</td>
                    <td className={clsx(td, num, 'text-sky-300')}>{r.progressPct == null ? '—' : pct(r.progressPct)}</td>
                    <td className={clsx(td, num)}><Editable kind="money" align="right" value={r.po} canEdit={canEdit} label={`PO value of ${r.pkg.name}`} display={rupees(r.po)} onCommit={(x) => onAmount(r.pkg, 'contractValue', x as number | null)} /></td>
                    <td className={clsx(td, num, 'text-blue-300')}><Editable kind="money" align="right" value={r.invoiced} canEdit={canEdit} label={`Invoiced for ${r.pkg.name}`} display={rupees(r.invoiced)} onCommit={(x) => onAmount(r.pkg, 'invoiced', x as number | null)} /></td>
                    <td className={clsx(td, num, 'text-emerald-300')}><Editable kind="money" align="right" value={r.paid} canEdit={canEdit} label={`Paid for ${r.pkg.name}`} display={rupees(r.paid)} onCommit={(x) => onAmount(r.pkg, 'paid', x as number | null)} /></td>
                    <td className={clsx(td, num, 'text-solar-gold', r.balance != null && r.balance < 0 && 'text-rose-300')}>{rupees(r.balance)}</td>
                  </tr>
                )),
                v.rows.length > 1 && (
                  <tr key={`${v.vendor}-sub`} className="bg-dark-800/70 font-semibold">
                    <td className={clsx(td, 'text-slate-300')} colSpan={3}>{v.vendor} — {v.rows.length} contracts</td>
                    <td className={clsx(td, num, 'text-sky-300')}>{v.progressPct == null ? '—' : pct(v.progressPct)}</td>
                    <td className={clsx(td, num)}>{rupees(v.po)}</td>
                    <td className={clsx(td, num, 'text-blue-300')}>{rupees(v.invoiced)}</td>
                    <td className={clsx(td, num, 'text-emerald-300')}>{rupees(v.paid)}</td>
                    <td className={clsx(td, num, 'text-solar-gold')}>{rupees(v.balance)}</td>
                  </tr>
                ),
              ])}
              <tr className={totalRow}>
                <td className={td} colSpan={3}>Total — {vendors.length} vendors, {rows.length} contracts</td>
                <td className={clsx(td, num, 'text-sky-300')}>{t.progressPct == null ? '—' : pct(t.progressPct)}</td>
                <td className={clsx(td, num)}>{rupees(t.po)}</td>
                <td className={clsx(td, num, 'text-blue-300')}>{rupees(t.invoiced)}</td>
                <td className={clsx(td, num, 'text-emerald-300')}>{rupees(t.paid)}</td>
                <td className={clsx(td, num, 'text-solar-gold')}>{rupees(t.balance)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
