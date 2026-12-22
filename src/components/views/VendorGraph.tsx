'use client';
// Vendor-wise graph (top of Contractor & Payments): one row per contract, grouped under its vendor.
//   Progress % — the vendor's contracts in the Master Schedule (weighted), as a thick bar.
//   Amounts — PO value, work done (PO value × progress %), invoiced, paid, balance (PO value − paid);
//   one ₹ scale for every vendor, so the bars can be compared down the page.
import { useState } from 'react';
import { Info, Users, X } from 'lucide-react';
import { Card } from '../ui';
import { pct, rupees } from '@/lib/contracts';
import { eligibility, shortRupees, type BoardRow, type VendorRow } from '@/lib/contractBoard';

const COL = { po: '#94a3b8', workDone: '#06b6d4', eligible: '#ec4899', invoiced: '#3b82f6', paid: '#10b981', balance: '#f59e0b' };
const AMOUNTS = [['po', 'PO value'], ['workDone', 'Work done'], ['eligible', 'Eligible'], ['invoiced', 'Invoiced'], ['paid', 'Paid'], ['balance', 'Balance']] as const;

type Key = (typeof AMOUNTS)[number][0] | 'progress';

/** What a tapped bar means, in words and with its own numbers. */
function explain(v: VendorRow, k: Key): { title: string; value: string; lines: string[] } {
  const R = (x: number | null | undefined) => (x == null ? 'not entered' : `${rupees(x)} (${shortRupees(x)})`);
  const each = (f: (r: BoardRow) => string | null) => v.rows.map(f).filter((x): x is string => !!x);
  const many = v.rows.length > 1;
  switch (k) {
    case 'progress':
      return { title: 'Progress', value: v.progressPct == null ? 'no activities linked' : pct(v.progressPct), lines: [
        'How much of this contract’s work is done, from the Master Schedule: its activities, weighted like the project progress.',
        ...(many ? each((r) => `${r.pkg.name}: ${r.progressPct == null ? 'no activities' : pct(r.progressPct)} (${r.sNos.length} activities)`) : []),
      ] };
    case 'po':
      return { title: 'PO value', value: R(v.po), lines: [
        'Order value of this contract (all its POs).',
        ...(many ? each((r) => `${r.pkg.name}: ${R(r.po)}`) : []),
      ] };
    case 'workDone':
      return { title: 'Work done value', value: R(v.workDone), lines: [
        'What the work finished so far is worth: PO value × progress %.',
        ...each((r) => (r.po == null ? `${r.pkg.name}: PO value not entered` : `${r.pkg.name}: ${shortRupees(r.po)} × ${pct(r.progressPct ?? 0)} = ${shortRupees(r.workDone ?? 0)}`)),
        ...(v.po ? [`That is ${pct(((v.workDone ?? 0) / v.po) * 100)} of the PO value.`] : []),
      ] };
    case 'eligible':
      return { title: 'Eligible', value: R(v.eligible), lines: [
        'Amount payable now as per the payment terms of the contract (entered in the table).',
        ...(v.po && v.eligible != null ? [`${pct((v.eligible / v.po) * 100)} of the PO value.`] : []),
        ...((e) => (e ? [`${e.ok ? 'Eligible' : 'Not eligible'} as per the actual progress: ${e.why}.`] : []))(eligibility(v)),
      ] };
    case 'invoiced':
      return { title: 'Invoiced', value: R(v.invoiced), lines: [
        'Bills raised by the vendor so far (entered in the table or as invoice entries).',
        ...(v.po && v.invoiced != null ? [`${pct((v.invoiced / v.po) * 100)} of the PO value.`] : []),
        ...(v.workDone != null && v.invoiced != null ? [v.invoiced > v.workDone ? `Invoiced is ${shortRupees(v.invoiced - v.workDone)} more than the work done value.` : `Work worth ${shortRupees(v.workDone - v.invoiced)} is done but not invoiced yet.`] : []),
      ] };
    case 'paid':
      return { title: 'Paid', value: R(v.paid), lines: [
        'Payments made to the vendor so far (entered in the table or as payment entries).',
        ...(v.po && v.paid != null ? [`${pct((v.paid / v.po) * 100)} of the PO value.`] : []),
        ...(v.invoiced != null && v.paid != null ? [`Invoiced but not paid yet: ${shortRupees(Math.max(0, v.invoiced - v.paid))}.`] : []),
      ] };
    case 'balance':
      return { title: 'Balance', value: R(v.balance), lines: [
        `Still to be paid on the PO: PO value ${shortRupees(v.po ?? 0)} − paid ${shortRupees(v.paid ?? 0)} = ${shortRupees(v.balance ?? 0)}.`,
        ...(v.workDone != null ? [`Of this, ${shortRupees(Math.max(0, v.workDone - (v.paid ?? 0)))} is for work already done (work done − paid); the rest is work still to come.`] : []),
      ] };
  }
}

/** One contract shown as its own graph row. */
const asRow = (r: BoardRow): VendorRow => ({ vendor: r.pkg.name, rows: [r], progressPct: r.progressPct, po: r.po, workDone: r.workDone, eligible: r.eligible, invoiced: r.invoiced, paid: r.paid, balance: r.balance });

export default function VendorGraph({ vendors, sno }: { vendors: VendorRow[]; /** serial no. of each contract, the same as in the table below */ sno: Map<string, number> }) {
  const [sel, setSel] = useState<{ id: string; k: Key } | null>(null);
  const tap = (id: string, k: Key) => setSel((o) => (o && o.id === id && o.k === k ? null : { id, k }));
  // a vendor entered as "N/A" (e.g. Bay work) has no work to show
  const groups = vendors.filter((v) => !/^n\/?a$/i.test(v.vendor.trim()));
  if (!groups.length) return null;
  const max = Math.max(0, ...groups.flatMap((v) => v.rows.flatMap((r) => AMOUNTS.map(([k]) => Math.abs(r[k] ?? 0)))));

  return (
    <Card
      title={<span className="flex items-center gap-2"><Users className="h-5 w-5 text-solar-gold" />Vendor-wise — progress & amounts</span>}
      subtitle="Every contract on its own row, under its vendor · tap any bar to see what it means and how it is worked out · progress % from the Master Schedule · work done = PO value × progress % · balance = PO value − paid · k = thousand, L = lakh, Cr = crore"
    >
      <div data-testid="vendor-graph">
        <div className="mb-3 hidden grid-cols-[260px_minmax(0,1fr)_minmax(0,1.25fr)] gap-6 border-b border-dark-600 px-3 pb-2 text-xs font-bold uppercase tracking-wide text-slate-400 lg:grid">
          <span>Contract</span>
          <span>Progress %</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            Amounts
            {AMOUNTS.map(([k, n]) => (
              <span key={k} className="flex items-center gap-1 normal-case tracking-normal text-slate-300"><i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COL[k] }} />{n}</span>
            ))}
          </span>
        </div>

        {max === 0 && (
          <div className="mb-3 rounded-lg border border-dashed border-dark-600 px-3 py-2.5 text-sm text-slate-400">
            No amounts entered yet — double-click PO value, Invoiced or Paid in the vendor-wise table below and the amount bars appear here.
          </div>
        )}
        <div className="space-y-4">
          {groups.map((v) => (
            <section key={v.rows[0].pkg.id} className="overflow-hidden rounded-xl border border-dark-600" data-testid="vendor-graph-group">
              <header className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-dark-600 bg-dark-750 px-3 py-2.5">
                <div className="mr-auto">
                  <span className="text-[17px] font-extrabold text-white">{v.vendor}</span>
                  <span className="ml-2 text-sm font-semibold text-slate-400">{v.rows.length} contract{v.rows.length === 1 ? '' : 's'}</span>
                </div>
                {v.rows.length > 1 && (
                  <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm" data-testid="vendor-graph-total">
                    <div className="flex items-baseline gap-1.5"><dt className="text-slate-400">Progress</dt><dd className="font-mono font-bold" style={{ color: 'var(--progress-label, #c084fc)' }}>{v.progressPct == null ? '—' : pct(v.progressPct)}</dd></div>
                    {AMOUNTS.filter(([k]) => v[k] != null).map(([k, n]) => <div key={k} className="flex items-baseline gap-1.5"><dt className="text-slate-400">{n}</dt><dd className="font-mono font-bold text-white">{shortRupees(v[k])}</dd></div>)}
                  </dl>
                )}
              </header>
              <div className="divide-y divide-dark-700">
                {v.rows.map((r) => <ContractRow key={r.pkg.id} v={asRow(r)} n={sno.get(r.pkg.id) ?? 0} max={max} sel={sel?.id === r.pkg.id ? sel.k : null} onTap={(k) => tap(r.pkg.id, k)} onClose={() => setSel(null)} />)}
              </div>
            </section>
          ))}
        </div>
      </div>
    </Card>
  );
}

function ContractRow({ v, n: sn, max, sel, onTap, onClose }: { v: VendorRow; n: number; max: number; sel: Key | null; onTap: (k: Key) => void; onClose: () => void }) {
  const p = v.progressPct;
  const el = eligibility(v);
  // only the amounts that are entered; the balance bar only when something is paid (before that it is just the PO value)
  const amounts = AMOUNTS.filter(([k]) => v[k] != null && (k !== 'balance' || v.paid != null));
  return (
    <div className="grid gap-2 px-3 py-3 lg:grid-cols-[260px_minmax(0,1fr)_minmax(0,1.25fr)] lg:items-center lg:gap-6" data-testid="vendor-graph-row">
      <div className="flex gap-2.5">
        <span className="w-6 shrink-0 text-right font-mono text-sm font-bold leading-6 text-slate-400">{sn}</span>
        <span className="text-[15px] font-bold leading-6" style={{ color: 'var(--vendor-label, #fbbf24)' }}>{v.vendor}</span>
      </div>

      {p == null ? <span className="px-1 text-sm text-slate-500">No activities linked</span> : (
        <button type="button" onClick={() => onTap('progress')} className={`flex items-center gap-3 rounded-lg p-1 text-left transition hover:bg-dark-800 ${sel === 'progress' ? 'bg-dark-800 ring-1 ring-violet-400/60' : ''}`} aria-label={`Progress of ${v.vendor}: explain`}>
          <div className="h-6 flex-1 overflow-hidden rounded-lg bg-dark-700" role="progressbar" aria-label={`Progress of ${v.vendor}`} aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
            {p > 0 && <div className="h-full rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-500" style={{ width: `${Math.min(100, p)}%` }} />}
          </div>
          <span className="w-[76px] text-right font-mono text-lg font-extrabold tabular-nums" style={{ color: 'var(--progress-label, #c084fc)' }}>{pct(p)}</span>
        </button>
      )}

      <div className="space-y-1.5">
        {amounts.length ? amounts.map(([k, n]) => {
          const a = v[k]!;
          const w = max === 0 ? 0 : (Math.abs(a) / max) * 100;
          return (
            <button type="button" key={k} onClick={() => onTap(k)} aria-label={`${n} of ${v.vendor}: explain`}
              className={`grid w-full grid-cols-[82px_minmax(0,1fr)] items-center gap-2 rounded-md px-1 text-left transition hover:bg-dark-800 ${sel === k ? 'bg-dark-800 ring-1 ring-slate-400/50' : ''}`}>
              <span className="text-xs font-semibold text-slate-400">{n}</span>
              <div className="flex min-h-5 min-w-0 items-center gap-2">
                {/* bar scaled to the room left after its amount, and Eligible / Not eligible, so they always fit at the end of the bar (phones too) */}
                {w > 0 && <div className="h-4 shrink-0 rounded-md" style={{ width: `max(6px, calc((100% - 11rem) * ${w / 100}))`, background: k === 'balance' && a < 0 ? '#f43f5e' : COL[k] }} />}
                <span className="shrink-0 font-mono text-[15px] font-extrabold tabular-nums text-white">{shortRupees(a)}</span>
                {k === 'eligible' && el && <span className={`shrink-0 text-xs font-bold ${el.ok ? 'text-emerald-300' : 'text-rose-300'}`} title={el.why}>{el.ok ? 'Eligible' : 'Not eligible'}</span>}
              </div>
            </button>
          );
        }) : <div className="text-sm text-slate-500">{max > 0 ? 'Amounts not entered yet' : ''}</div>}
      </div>
      {sel && (() => {
        const e = explain(v, sel);
        const color = sel === 'progress' ? '#a855f7' : COL[sel];
        return (
          <div className="rounded-xl border bg-dark-900/90 p-3 lg:col-span-3" style={{ borderColor: `${color}88` }} role="status" data-testid="vendor-graph-explain">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white"><Info className="h-4 w-4 shrink-0" style={{ color }} />{e.title} — {v.vendor}: <span className="font-mono" style={{ color }}>{e.value}</span></div>
              <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-dark-700 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <ul className="mt-1.5 space-y-1 pl-6 text-sm text-slate-300">{e.lines.map((l, i) => <li key={i} className="list-disc">{l}</li>)}</ul>
          </div>
        );
      })()}
    </div>
  );
}
