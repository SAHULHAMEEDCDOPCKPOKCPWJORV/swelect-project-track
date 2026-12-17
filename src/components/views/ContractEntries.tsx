'use client';
// Below the vendor-wise table: enter a new PO, invoice or payment of a contract.
// Each entry is kept with its date and reference number and is added to the contract's
// PO value / invoiced / paid. (The list of entries is not shown on the page.)
import { useMemo, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import { Button, Card, Field, Input, Segmented, Select } from '../ui';
import type { ContractPackage } from '@/lib/contracts';
import { todayIso } from '@/lib/calendar';

type Kind = 'po' | 'invoice' | 'payment';
const KIND: Record<Kind, { label: string; adds: string; cls: string }> = {
  po: { label: 'PO', adds: 'PO value', cls: 'bg-slate-500/20 text-slate-200 ring-slate-400/40' },
  invoice: { label: 'Invoice', adds: 'Invoiced', cls: 'bg-blue-500/15 text-blue-300 ring-blue-400/40' },
  payment: { label: 'Payment', adds: 'Paid', cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/40' },
};

export default function ContractEntries({ packages, canEdit, busy, onAdd }: {
  packages: ContractPackage[];
  canEdit: boolean;
  busy: boolean;
  onAdd: (e: { packageId: string; kind: Kind; date: string; ref: string; amount: number; note: string }) => Promise<boolean>;
}) {
  const [kind, setKind] = useState<Kind>('po');
  const [packageId, setPackageId] = useState('');
  const [date, setDate] = useState(''); // the PO / invoice / payment's own date, never the day it is entered
  const [ref, setRef] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [advance, setAdvance] = useState(false);

  const byId = useMemo(() => new Map(packages.map((p) => [p.id, p])), [packages]);
  const amt = Number(amount.replace(/[,₹\s]/g, ''));
  const ok = !!packageId && (kind === 'po' || !!date) && Number.isFinite(amt) && amt > 0;
  const sel = byId.get(packageId);

  const add = async () => {
    if (!ok) return;
    if (await onAdd({ packageId, kind, date, ref: ref.trim(), amount: Math.round(amt * 100) / 100, note: (kind === 'payment' && advance ? `Advance${note.trim() ? ` · ${note.trim()}` : ''}` : note.trim()) })) {
      setRef(''); setAmount(''); setNote(''); setDate(''); setAdvance(false);
    }
  };

  if (!canEdit) return null; // only the entry form is on this card
  return (
    <Card
      title={<span className="flex items-center gap-2"><FilePlus2 className="h-5 w-5 text-solar-gold" />PO, invoice & payment entries</span>}
      subtitle={`When a new PO, invoice or payment comes for a contract, enter it here with the date on the PO, invoice or payment: it is added to that contract’s PO value, Invoiced or Paid above.`}
    >
      <div className="space-y-5" data-testid="contract-entries">
        {canEdit && (
          <div className="rounded-xl border border-dark-600 bg-dark-850/60 p-4">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="text-sm font-semibold text-slate-300">New entry</span>
              <Segmented value={kind} onChange={setKind} options={(['po', 'invoice', 'payment'] as Kind[]).map((k) => ({ value: k, label: KIND[k].label }))} />
              <span className="text-xs text-slate-400">adds to <b className="text-slate-200">{KIND[kind].adds}</b>{sel ? <> of <b className="text-slate-200">{sel.name}</b></> : null}</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_150px_160px_minmax(0,1.4fr)_auto_auto] lg:items-end">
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
              {kind === 'payment' && <label className="flex h-[42px] items-center gap-2 text-sm text-amber-200"><input type="checkbox" checked={advance} onChange={(e) => setAdvance(e.target.checked)} className="h-4 w-4 accent-amber-400" aria-label="Advance payment" />Advance</label>}
              <Button onClick={add} disabled={!ok} loading={busy} className="h-[42px]"><FilePlus2 className="h-4 w-4" />Add {KIND[kind].label}</Button>
            </div>
            {amount && (!Number.isFinite(amt) || amt <= 0) && <p className="mt-2 text-xs text-rose-300">Enter the amount in ₹ (numbers only).</p>}
            {kind !== 'po' && !date && packageId && amount && <p className="mt-2 text-xs text-amber-300">Enter the {kind === 'invoice' ? 'invoice' : 'payment'} date.</p>}
          </div>
        )}

      </div>
    </Card>
  );
}
