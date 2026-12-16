'use client';
// Top of Contractor & Payments: one graph card per contract (or per vendor) (PO value, invoiced, paid, balance in ₹ as k / L,
// progress % from the Master Schedule), then the vendor-wise table where PO value, invoiced and paid are entered
// by double-clicking. Balance = PO value − paid. No amount is ever filled in by the app.
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { BarChart3, Pencil, Trash2 } from 'lucide-react';
import { Card, Segmented } from '../ui';
import type { Activity } from '@/lib/types';
import type { ContractPackage } from '@/lib/contracts';
import { pct, rupees } from '@/lib/contracts';
import { boardRow, boardTotals, byVendor, shortRupees } from '@/lib/contractBoard';
import { Editable, Tile, num, tableCls, td, th, totalRow } from './contractsUi';

type Field = 'contractValue' | 'invoiced' | 'paid';
/** progress has its own colour (violet), different from all the money bars */
const progressColor = (v: number | null | undefined) => (v == null ? '#64748b' : '#a855f7');
const COL = { po: '#94a3b8', workDone: '#06b6d4', invoiced: '#3b82f6', paid: '#10b981', balance: '#f59e0b' };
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
        title={<span className="flex items-center gap-2"><BarChart3 className="h-5 w-5 text-solar-gold" />{view === 'contract' ? 'Contract-wise' : 'Vendor-wise'} — progress, PO value, work done, invoiced, paid & balance</span>}
        subtitle={noMoney ? 'No amounts entered yet — double-click PO value, Invoiced or Paid in the table below. Progress % is live from the Master Schedule.' : 'Progress % from the Master Schedule · work done value = PO value × progress % · balance = PO value − paid · k = thousand, L = lakh'}
        right={<Segmented value={view} onChange={setView} options={[{ value: 'contract', label: 'By contract' }, { value: 'vendor', label: 'By vendor' }]} />}
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="contract-chart">
          {chart.map((d) => <GraphCard key={`${view}-${d.label}-${d.sub}`} d={d} />)}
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

type GraphRow = { label: string; sub: string; po: number | null; workDone: number | null; invoiced: number | null; paid: number | null; balance: number | null; progress: number | null };
const AMOUNTS = [['po', 'PO value'], ['workDone', 'Work done'], ['invoiced', 'Invoiced'], ['paid', 'Paid'], ['balance', 'Balance']] as const;

/** One contract (or vendor): big progress bar, then a thick bar per amount, all bars of the card on the same ₹ scale. */
function GraphCard({ d }: { d: GraphRow }) {
  const max = Math.max(0, ...AMOUNTS.map(([k]) => Math.abs(d[k] ?? 0)));
  return (
    <div className="rounded-xl border border-dark-600 bg-dark-850/70 p-4" data-testid="graph-card">
      <div className="mb-3">
        <div className="text-[17px] font-extrabold leading-tight text-white">{d.label}</div>
        <div className="mt-0.5 text-[15px] font-bold leading-tight" style={{ color: 'var(--vendor-label, #fbbf24)' }}>{d.sub}</div>
      </div>
      <div className="mb-4">
        <div className="mb-1 flex items-baseline justify-between">
          <span className="text-sm font-semibold text-slate-300">Progress</span>
          <span className="font-mono text-2xl font-extrabold tabular-nums" style={{ color: d.progress == null ? undefined : 'var(--progress-label, #c084fc)' }}>{d.progress == null ? <span className="text-base text-slate-400">No activities</span> : pct(d.progress)}</span>
        </div>
        <div className="h-5 overflow-hidden rounded-full bg-dark-700" role="progressbar" aria-label={`Progress of ${d.label}`} aria-valuenow={d.progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
          {d.progress != null && d.progress > 0 && <div className="h-full rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-500" style={{ width: `${Math.min(100, d.progress)}%` }} />}
        </div>
      </div>
      <div className="space-y-2.5">
        {AMOUNTS.map(([k, name]) => {
          const v = d[k];
          const w = v == null || max === 0 ? 0 : (Math.abs(v) / max) * 100;
          return (
            <div key={k} className="grid grid-cols-[92px_1fr_80px] items-center gap-2">
              <span className="whitespace-nowrap text-sm font-semibold text-slate-300" title={k === 'workDone' ? 'Work done value = PO value × progress %' : undefined}>{name}</span>
              <div className="h-4 overflow-hidden rounded bg-dark-700/70">
                {w > 0 && <div className="h-full rounded" style={{ width: `${Math.max(2, w)}%`, background: k === 'balance' && v != null && v < 0 ? '#f43f5e' : COL[k] }} />}
              </div>
              <span className={clsx('text-right font-mono text-[15px] font-bold tabular-nums', v == null ? 'text-slate-500' : 'text-white')} title={v == null ? 'not entered' : rupees(v)}>{v == null ? '—' : shortRupees(v)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
