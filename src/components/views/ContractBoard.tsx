'use client';
// Top of Contractor & Payments: summary tiles, the vendor-wise graph (PO value, invoiced, paid, balance in ₹ as k / L,
// progress % from the Master Schedule), then the vendor-wise table where PO value, invoiced and paid are entered
// by double-clicking. Balance = PO value − paid. No amount is ever filled in by the app.
import { useMemo } from 'react';
import clsx from 'clsx';
import { Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import { Button, Card } from '../ui';
import VendorGraph from './VendorGraph';
import type { Activity } from '@/lib/types';
import type { ContractPackage, ContractPayment } from '@/lib/contracts';
import { isAdvance, pct, rupees } from '@/lib/contracts';
import { boardRow, boardTotals, byVendor, eligibility, eligibleSplit, shortRupees } from '@/lib/contractBoard';
import { Editable, Tile, dmy, num, tableCls, td, th, totalRow } from './contractsUi';

type Field = 'contractValue' | 'eligible' | 'invoiced' | 'paid';
/** progress has its own colour (violet), different from all the money bars */
const progressColor = (v: number | null | undefined) => (v == null ? '#64748b' : '#a855f7');
const lakhTxt = shortRupees;

export default function ContractBoard({ packages, activities, entries = [], canEdit, onAmount, onVendor, onEdit, onDelete, onAdd, onPo }: {
  packages: ContractPackage[]; activities: Activity[]; canEdit: boolean;
  /** PO / invoice / payment entries: the POs are shown under each contract's name */
  entries?: ContractPayment[];
  /** change a PO's number or date (double-click) */
  onPo?: (entryId: string, patch: { paidOn?: string; ref?: string }) => Promise<unknown>;
  onAmount: (pkg: ContractPackage, field: Field, v: number | null) => Promise<unknown>;
  /** rename the vendor of these contracts */
  onVendor: (pkgs: ContractPackage[], vendor: string) => Promise<unknown>;
  onEdit: (pkg: ContractPackage) => void;
  onDelete: (pkg: ContractPackage) => void;
  /** open the form to add a vendor, or a contract (for a given vendor) */
  onAdd: (add: 'contract' | 'vendor', vendor?: string) => void;
}) {
  const rows = useMemo(() => packages.map((p) => boardRow(p, activities)), [packages, activities]);
  const vendors = useMemo(() => byVendor(rows, activities), [rows, activities]);
  const t = useMemo(() => boardTotals(rows, activities), [rows, activities]);
  const split = useMemo(() => eligibleSplit(rows), [rows]);
  // serial no. of each contract, the same in the graph and the table
  const sno = useMemo(() => new Map(vendors.flatMap((v) => v.rows).map((r, i) => [r.pkg.id, i + 1])), [vendors]);
  // POs, invoices and payments of each contract, oldest date first (no date last)
  const byKind = useMemo(() => {
    const m = { po: new Map<string, ContractPayment[]>(), invoice: new Map<string, ContractPayment[]>(), payment: new Map<string, ContractPayment[]>() };
    for (const e of entries) { const k = m[e.kind ?? 'payment']; k.set(e.packageId, [...(k.get(e.packageId) ?? []), e]); }
    for (const k of Object.values(m)) for (const l of k.values()) l.sort((a, b) => (a.paidOn || '9999').localeCompare(b.paidOn || '9999') || (a.ref || '').localeCompare(b.ref || ''));
    return m;
  }, [entries]);
  const pos = byKind.po;
  const advOf = (id: string) => (byKind.payment.get(id) ?? []).filter(isAdvance).reduce((x, e) => x + e.amount, 0);


  return (
    <div className="space-y-4" data-testid="contract-board">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile label="Total PO value" value={lakhTxt(t.po)} sub={`${t.withPo} of ${rows.length} contracts entered`} tone="slate" />
        <Tile label="Progress" value={t.progressPct == null ? '—' : pct(t.progressPct)} sub="Master Schedule, all contracts" tone="sky" />
        <Tile label="Invoiced" value={lakhTxt(t.invoiced)} tone="sky" />
        <Tile label="Paid" value={lakhTxt(t.paid)} tone="emerald" />
        <Tile label="Balance" value={lakhTxt(t.balance)} sub="PO value − paid" tone="amber" />
      </div>

      <VendorGraph vendors={vendors} sno={sno} />


      <Card title="Vendor-wise contracts" subtitle={canEdit ? 'Double-click PO value, Eligible, Invoiced, Paid, the vendor, or a PO no. / PO date to enter / change it. Work done = PO value × Progress %. Eligible / Not eligible: the actual progress % has or has not reached the share of the PO value to be paid. Balance = PO value − Paid. Progress % comes from the contract’s Master Schedule activities.' : 'Work done = PO value × Progress %. Eligible / Not eligible: the actual progress % has or has not reached the share of the PO value to be paid. Balance = PO value − Paid. Progress % comes from the contract’s Master Schedule activities.'} bodyClass="p-0"
        right={canEdit ? <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => onAdd('vendor')}><UserPlus className="h-4 w-4" />Add vendor</Button><Button size="sm" onClick={() => onAdd('contract')}><Plus className="h-4 w-4" />Add contract</Button></div> : undefined}>
        <div className="overflow-x-auto">
          <table className={clsx(tableCls, '[&_td]:px-2 [&_td]:text-sm [&_th]:px-2 [&_th]:text-xs')} data-testid="vendor-table">
            <thead>
              <tr>
                {[...['S.No', 'Vendor', 'Contract', 'Progress %', 'PO value', 'Work done', 'Eligible', 'Invoiced', 'Paid', 'Balance'], ...(canEdit ? [''] : [])].map((h, i) => (
                  <th key={h || 'actions'} className={clsx(th, 'whitespace-nowrap', i >= 3 && 'text-right')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {vendors.map((v) => [
                ...v.rows.map((r, i) => (
                  <tr key={r.pkg.id} className="hover:bg-dark-800/60" data-testid="vendor-row">
                    <td className={clsx(td, 'w-[1%] text-right align-top font-mono text-slate-400')}>{sno.get(r.pkg.id)}</td>
                    <td className={clsx(td, 'min-w-[100px] whitespace-normal align-top font-semibold text-white')}>
                        <Editable value={r.pkg.contractor} canEdit={canEdit} label={`Vendor of ${r.pkg.name}`} onCommit={(x) => onVendor(v.rows.map((o) => o.pkg), String(x ?? ''))} />
                        {i === 0 && canEdit && !/^n\/?a$/i.test(v.vendor.trim()) && (
                          <button type="button" onClick={() => onAdd('contract', r.pkg.contractor)} className="mt-1 flex items-center gap-1 rounded px-1 py-0.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/10" title={`Add another contract for ${r.pkg.contractor}`}>
                            <Plus className="h-3.5 w-3.5" />contract
                          </button>
                        )}
                      </td>
                    <td className={clsx(td, 'min-w-[190px] whitespace-normal align-top')}>
                      <div className="font-medium">{r.pkg.name}</div>
                      <EntryLines pos={pos.get(r.pkg.id)} canEdit={canEdit && !!onPo} name={r.pkg.name} onPo={onPo} />
                    </td>
                    <td className={clsx(td, 'min-w-[120px]')}><ProgressCell v={r.progressPct} /></td>
                    <td className={clsx(td, num)}><Editable kind="money" align="right" value={r.po} canEdit={canEdit} label={`PO value of ${r.pkg.name}`} display={rupees(r.po)} onCommit={(x) => onAmount(r.pkg, 'contractValue', x as number | null)} /></td>
                    <td className={clsx(td, num, 'text-cyan-300')} title="PO value × progress %">{rupees(r.workDone)}</td>
                    <td className={clsx(td, num, 'text-pink-300')}><Editable kind="money" align="right" value={r.eligible} canEdit={canEdit} label={`Eligible amount of ${r.pkg.name}`} display={rupees(r.eligible)} onCommit={(x) => onAmount(r.pkg, 'eligible', x as number | null)} /><EligibleTag e={eligibility(r)} /></td>
                    <td className={clsx(td, num, 'align-top text-blue-300')}>
                      <Editable kind="money" align="right" value={r.invoiced} canEdit={canEdit} label={`Invoiced for ${r.pkg.name}`} display={rupees(r.invoiced)} onCommit={(x) => onAmount(r.pkg, 'invoiced', x as number | null)} />
                      <AmountLines list={byKind.invoice.get(r.pkg.id)} testId="contract-invoices" />
                    </td>
                    <td className={clsx(td, num, 'align-top text-emerald-300')}>
                      <Editable kind="money" align="right" value={r.paid} canEdit={canEdit} label={`Paid for ${r.pkg.name}`} display={rupees(r.paid)} onCommit={(x) => onAmount(r.pkg, 'paid', x as number | null)} />
                      {advOf(r.pkg.id) > 0 && <div className="mt-0.5 text-xs font-semibold text-amber-300" title="Part of the paid amount is advance">(Advance {rupees(advOf(r.pkg.id))})</div>}
                      <AmountLines list={byKind.payment.get(r.pkg.id)} testId="contract-payments" />
                    </td>
                    <td className={clsx(td, num, 'text-solar-gold', r.balance != null && r.balance < 0 && 'text-rose-300')}>{rupees(r.balance)}</td>
                    {canEdit && (
                      <td className={clsx(td, 'w-[1%] whitespace-nowrap py-1')}>
                        <button type="button" onClick={() => onEdit(r.pkg)} title={`Edit ${r.pkg.name} (name, vendor, activities)`} aria-label={`Edit ${r.pkg.name}`} className="rounded p-2 text-slate-400 hover:bg-dark-700 hover:text-white"><Pencil className="h-4 w-4" /></button>
                        <button type="button" onClick={() => onDelete(r.pkg)} title={`Delete ${r.pkg.name}`} aria-label={`Delete ${r.pkg.name}`} className="rounded p-2 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
                      </td>
                    )}
                  </tr>
                )),
              ])}
              <tr className={totalRow}>
                <td className={td} colSpan={3}>Total — {vendors.length} vendor{vendors.length === 1 ? '' : 's'}, {rows.length} contracts</td>
                <td className={clsx(td, 'min-w-[120px]')}><ProgressCell v={t.progressPct} /></td>
                <td className={clsx(td, num)}>{rupees(t.po)}</td>
                <td className={clsx(td, num, 'text-cyan-300')}>{rupees(t.workDone)}</td>
                <td className={clsx(td, num, 'text-pink-300')}>{rupees(t.eligible)}
                  {split.yesCount + split.noCount > 0 && <div className="mt-1 space-y-0.5 text-xs" data-testid="eligible-split"><div className="text-emerald-300">Eligible ({split.yesCount}): {shortRupees(split.yes)}</div><div className="text-rose-300">Not eligible ({split.noCount}): {shortRupees(split.no)}</div></div>}
                </td>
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

/** Under the contract name: its POs (number, date, amount); PO no. and PO date can be changed by double-click. */
function EntryLines({ pos = [], canEdit, name, onPo }: {
  pos?: ContractPayment[]; canEdit: boolean; name: string;
  onPo?: (entryId: string, patch: { paidOn?: string; ref?: string }) => Promise<unknown>;
}) {
  if (!pos.length) return null;
  const row = (e: ContractPayment, tag: string, tone: string, editable: boolean) => (
    <tr key={e.id} className="align-top">
      <td className={clsx('whitespace-nowrap py-0.5 pr-2 font-semibold', tone)}>{tag}</td>
      <td className="whitespace-nowrap py-0.5 pr-2 font-mono text-slate-200" title={e.note || undefined}>
        {editable ? <Editable value={e.ref || ''} canEdit={canEdit} label={`PO no. of ${name}`} display={e.ref || <span className="text-slate-500">no. not given</span>} placeholder="PO no." onCommit={(x) => onPo?.(e.id, { ref: String(x ?? '') })} /> : (e.ref || <span className="text-slate-500">—</span>)}
      </td>
      <td className="whitespace-nowrap py-0.5 pr-2 font-mono text-slate-400">
        {editable ? <Editable kind="date" allowEmpty value={e.paidOn || null} canEdit={canEdit} label={`PO date of ${name}${e.ref ? ` (${e.ref})` : ''}`} display={e.paidOn ? dmy(e.paidOn) : <span className="text-slate-500">date not given</span>} onCommit={(x) => onPo?.(e.id, { paidOn: x == null ? '' : String(x) })} />
          : e.paidOn ? dmy(e.paidOn) : <span className="text-slate-500">date not given</span>}
      </td>
      <td className="whitespace-nowrap py-0.5 text-right font-mono text-slate-200">{rupees(e.amount)}</td>
    </tr>
  );
  return (
    <table className="mt-1.5 w-full text-xs" data-testid="contract-pos">
      <tbody>
        {pos.map((e) => row(e, 'PO', 'text-slate-400', true))}
      </tbody>
    </table>
  );
}

/** Under the Invoiced / Paid total: each invoice or payment — its number, then date and amount; advances in brackets. */
function AmountLines({ list, testId }: { list?: ContractPayment[]; testId: string }) {
  if (!list?.length) return null;
  return (
    <div className="mt-1.5 space-y-1 text-right text-xs font-normal" data-testid={testId}>
      {list.map((e) => (
        <div key={e.id} className="border-t border-dark-600/60 pt-1" title={e.note || undefined}>
          <div className="whitespace-nowrap font-mono text-slate-200">{e.ref || '—'}</div>
          <div className="whitespace-nowrap font-mono text-slate-400">{e.paidOn ? dmy(e.paidOn) : 'date not given'} · <span className="text-slate-200">{rupees(e.amount)}</span>{isAdvance(e) && <span className="ml-1 text-amber-300">(Advance)</span>}</div>
        </div>
      ))}
    </div>
  );
}

/** Eligible / Not eligible as per the actual progress, with the reason. */
function EligibleTag({ e }: { e: ReturnType<typeof eligibility> }) {
  if (!e) return null;
  return (
    <div className="mt-1 text-right font-sans" data-testid="eligible-tag">
      <span className={clsx('inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ring-1', e.ok ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/50' : 'bg-rose-500/15 text-rose-300 ring-rose-400/50')}>{e.ok ? 'Eligible' : 'Not eligible'}</span>
      <div className="ml-auto mt-0.5 max-w-[150px] whitespace-normal text-[11px] font-normal leading-tight text-slate-400">{e.why}</div>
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
