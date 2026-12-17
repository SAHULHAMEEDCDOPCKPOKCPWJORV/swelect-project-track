'use client';
// Below the vendor-wise table: enter a new PO, invoice or payment of a contract.
// Each entry is kept with its date and reference number and is added to the contract's
// PO value / invoiced / paid; deleting an entry takes its amount back off.
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { FilePlus2, Trash2 } from 'lucide-react';
import { Button, Card, Field, Input, Segmented, Select } from '../ui';
import type { ContractPackage, ContractPayment } from '@/lib/contracts';
import { rupees } from '@/lib/contracts';
import { todayIso } from '@/lib/calendar';
import { Editable, dmy, num, tableCls, td, th } from './contractsUi';

type Kind = 'po' | 'invoice' | 'payment';
const KIND: Record<Kind, { label: string; adds: string; cls: string }> = {
  po: { label: 'PO', adds: 'PO value', cls: 'bg-slate-500/20 text-slate-200 ring-slate-400/40' },
  invoice: { label: 'Invoice', adds: 'Invoiced', cls: 'bg-blue-500/15 text-blue-300 ring-blue-400/40' },
  payment: { label: 'Payment', adds: 'Paid', cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/40' },
};

export default function ContractEntries({ packages, entries, canEdit, busy, onAdd, onDelete, onChange }: {
  packages: ContractPackage[];
  entries: ContractPayment[];
  canEdit: boolean;
  busy: boolean;
  onAdd: (e: { packageId: string; kind: Kind; date: string; ref: string; amount: number; note: string }) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  /** change an entry's date or number (double-click) */
  onChange: (id: string, patch: { paidOn?: string; ref?: string }) => Promise<boolean>;
}) {
  const [kind, setKind] = useState<Kind>('po');
  const [packageId, setPackageId] = useState('');
  const [date, setDate] = useState(''); // the PO / invoice / payment's own date, never the day it is entered
  const [ref, setRef] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const byId = useMemo(() => new Map(packages.map((p) => [p.id, p])), [packages]);
  const amt = Number(amount.replace(/[,₹\s]/g, ''));
  const ok = !!packageId && (kind === 'po' || !!date) && Number.isFinite(amt) && amt > 0;
  const list = useMemo(
    () => entries.filter((e) => !filter || e.packageId === filter).slice().sort((a, b) => (b.paidOn || '').localeCompare(a.paidOn || '') || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
    [entries, filter],
  );
  const sel = byId.get(packageId);

  const add = async () => {
    if (!ok) return;
    if (await onAdd({ packageId, kind, date, ref: ref.trim(), amount: Math.round(amt * 100) / 100, note: note.trim() })) {
      setRef(''); setAmount(''); setNote(''); setDate('');
    }
  };

  return (
    <Card
      title={<span className="flex items-center gap-2"><FilePlus2 className="h-5 w-5 text-solar-gold" />PO, invoice & payment entries</span>}
      subtitle={`When a new PO, invoice or payment comes for a contract, enter it here with the date on the PO, invoice or payment: it is added to that contract’s PO value, Invoiced or Paid above. Deleting an entry takes its amount back off.${canEdit ? ' Double-click a number or date to change it.' : ''}`}
    >
      <div className="space-y-5" data-testid="contract-entries">
        {canEdit && (
          <div className="rounded-xl border border-dark-600 bg-dark-850/60 p-4">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="text-sm font-semibold text-slate-300">New entry</span>
              <Segmented value={kind} onChange={setKind} options={(['po', 'invoice', 'payment'] as Kind[]).map((k) => ({ value: k, label: KIND[k].label }))} />
              <span className="text-xs text-slate-400">adds to <b className="text-slate-200">{KIND[kind].adds}</b>{sel ? <> of <b className="text-slate-200">{sel.name}</b></> : null}</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_150px_160px_minmax(0,1.4fr)_auto] lg:items-end">
              <Field label="Contract">
                <Select value={packageId} onChange={(e) => setPackageId(e.target.value)} aria-label="Contract">
                  <option value="">Choose contract…</option>
                  {packages.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.contractor || 'vendor not entered'}</option>)}
                </Select>
              </Field>
              <Field label={kind === 'po' ? 'PO no.' : kind === 'invoice' ? 'Invoice no.' : 'UTR / cheque no.'}>
                <Input value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} aria-label="Reference no." placeholder="optional" />
              </Field>
              <Field label={kind === 'po' ? 'PO date' : kind === 'invoice' ? 'Invoice date' : 'Payment date'}><Input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} aria-label="Date" title={kind === 'po' ? 'Date on the PO (leave empty if not known)' : undefined} /></Field>
              <Field label="Amount (₹)">
                <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} aria-label="Amount" placeholder="e.g. 250000" className="text-right font-mono" />
              </Field>
              <Field label="Remarks"><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} aria-label="Remarks" placeholder="optional" /></Field>
              <Button onClick={add} disabled={!ok} loading={busy} className="h-[42px]"><FilePlus2 className="h-4 w-4" />Add {KIND[kind].label}</Button>
            </div>
            {amount && (!Number.isFinite(amt) || amt <= 0) && <p className="mt-2 text-xs text-rose-300">Enter the amount in ₹ (numbers only).</p>}
            {kind !== 'po' && !date && packageId && amount && <p className="mt-2 text-xs text-amber-300">Enter the {kind === 'invoice' ? 'invoice' : 'payment'} date.</p>}
          </div>
        )}

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-300">{list.length} entr{list.length === 1 ? 'y' : 'ies'}</span>
            <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-auto min-w-[220px]" aria-label="Show entries of">
              <option value="">All contracts</option>
              {packages.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.contractor || 'vendor not entered'}</option>)}
            </Select>
          </div>
          {list.length ? (
            <div className="overflow-x-auto rounded-xl border border-dark-600">
              <table className={tableCls} data-testid="entries-table">
                <thead>
                  <tr>{['Contract', 'Vendor', 'Type', 'PO / invoice / ref. no.', 'PO / invoice / payment date', 'Amount', 'Remarks', ...(canEdit ? [''] : [])].map((h, i) => <th key={h || 'x'} className={clsx(th, i === 5 && 'text-right')}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {list.map((e) => {
                    const p = byId.get(e.packageId);
                    const k = (e.kind ?? 'payment') as Kind;
                    return (
                      <tr key={e.id} className="hover:bg-dark-800/60" data-testid="entry-row">
                        <td className={clsx(td, 'whitespace-normal')}>{p?.name ?? '—'}</td>
                        <td className={clsx(td, 'whitespace-normal text-slate-300')}>{p?.contractor || '—'}</td>
                        <td className={td}><span className={clsx('rounded-full px-2.5 py-0.5 text-xs font-bold ring-1', KIND[k].cls)}>{KIND[k].label}</span></td>
                        <td className={clsx(td, 'font-mono text-slate-300')}><Editable value={e.ref || ''} canEdit={canEdit} label={`${KIND[k].label} no. of ${p?.name ?? 'entry'}`} display={e.ref || '—'} placeholder="number" onCommit={(x) => onChange(e.id, { ref: String(x ?? '') })} /></td>
                        <td className={clsx(td, 'whitespace-nowrap font-mono')}><Editable kind="date" allowEmpty={k === 'po'} value={e.paidOn || null} canEdit={canEdit} label={`${KIND[k].label} date of ${p?.name ?? 'entry'}${e.ref ? ` (${e.ref})` : ''}`} display={e.paidOn ? dmy(e.paidOn) : <span className="text-slate-500">{k === 'po' ? 'not given' : '—'}</span>} onCommit={(x) => onChange(e.id, { paidOn: x == null ? '' : String(x) })} /></td>
                        <td className={clsx(td, num, 'font-bold text-white')}>{rupees(e.amount)}</td>
                        <td className={clsx(td, 'min-w-[140px] whitespace-normal text-slate-400')}>{e.note || '—'}</td>
                        {canEdit && (
                          <td className={clsx(td, 'w-[1%] whitespace-nowrap py-1')}>
                            {confirm === e.id ? (
                              <span className="flex items-center gap-1">
                                <Button size="sm" variant="danger" loading={busy} onClick={async () => { if (await onDelete(e.id)) setConfirm(null); }}>Delete</Button>
                                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                              </span>
                            ) : (
                              <button type="button" onClick={() => setConfirm(e.id)} title="Delete this entry (its amount is taken off the contract)" aria-label={`Delete ${KIND[k].label} entry of ${rupees(e.amount)}`} className="rounded p-2 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-dark-600 px-4 py-6 text-center text-sm text-slate-400">No PO, invoice or payment entries yet.</div>
          )}
        </div>
      </div>
    </Card>
  );
}
