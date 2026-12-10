'use client';
// CONTRACTOR & PAYMENTS — one table per contractor package. Physical progress (work done %) comes live from the
// Master Schedule; the money side (contract value, retention, payments) is entered here. Figures follow the
// running-account (RA) bill method described in src/lib/contracts.ts.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Banknote, FileSpreadsheet, HandCoins, Pencil, Plus, Trash2, Wallet } from 'lucide-react';
import { useApp } from '../AppShell';
import { PageHeader } from '../Brand';
import { Button, Card, Empty, Field, Input, Modal, Progress, Spinner } from '../ui';
import { api, type ContractsData, type PackageInput } from '@/lib/api';
import { grouped, lakhs, parseSnoList, pct, rupees, snoListText, summarize, totals, type ContractPackage, type PackageSummary } from '@/lib/contracts';
import { todayIso } from '@/lib/calendar';

const dmy = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '—');
// Grid tables (every cell ruled, shaded header, alternate rows, bold total row) like a work-order / RA-bill sheet.
const th = 'whitespace-nowrap border border-dark-500 bg-dark-750 px-3 py-3 text-left text-sm font-bold uppercase tracking-wide text-slate-50';
const td = 'whitespace-nowrap border border-dark-600 px-3 py-3 text-base text-slate-50';
const tableCls = 'w-full border-collapse [&_tbody_tr:nth-child(even)]:bg-dark-900/50';
const totalRow = 'bg-dark-750 font-bold [&>td]:border-t-2 [&>td]:border-t-dark-500 [&>td]:text-slate-50';
const num = 'text-right font-mono font-semibold tabular-nums';

type Kind = 'text' | 'money' | 'percent' | 'date';
/**
 * Shows a value as plain text; editors double-click it (or press Enter on it) to edit.
 * Enter or clicking away saves, Esc cancels. Viewers just see the text.
 */
function Editable({ value, kind = 'text', canEdit, onCommit, label, display, placeholder, className, align, max = 1e12 }: {
  value: string | number | null; kind?: Kind; canEdit: boolean; onCommit: (v: string | number | null) => void | Promise<unknown>;
  label: string; display?: ReactNode; placeholder?: string; className?: string; align?: 'right'; max?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState('');
  const [bad, setBad] = useState(false);
  const start = () => {
    if (!canEdit) return;
    window.getSelection()?.removeAllRanges();
    setV(value == null ? '' : String(value));
    setBad(false);
    setEditing(true);
  };
  const commit = () => {
    const t = kind === 'money' || kind === 'percent' ? v.replace(/[,₹%\s]/g, '') : v.trim();
    if (kind === 'money' || kind === 'percent') {
      if (t !== '' && (!Number.isFinite(Number(t)) || Number(t) < 0 || Number(t) > max)) { setBad(true); return; }
      const n = t === '' ? null : Number(t);
      setEditing(false);
      if (n !== value) onCommit(n);
      return;
    }
    if (kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(t)) { setBad(true); return; }
    setEditing(false);
    if (t !== (value ?? '')) onCommit(t);
  };
  if (editing) {
    return (
      <input autoFocus aria-label={label} type={kind === 'date' ? 'date' : 'text'} inputMode={kind === 'money' || kind === 'percent' ? 'decimal' : undefined}
        value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} placeholder={placeholder}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setEditing(false); setBad(false); } }}
        className={clsx('w-full min-w-[7rem] rounded border bg-dark-950 px-2 py-1.5 text-base text-white focus:outline-none', align === 'right' && 'text-right font-mono', bad ? 'border-rose-500' : 'border-solar-amber')} />
    );
  }
  const empty = value == null || value === '';
  return (
    <span role={canEdit ? 'button' : undefined} tabIndex={canEdit ? 0 : undefined} aria-label={canEdit ? `${label} (double-click to edit)` : undefined}
      title={canEdit ? 'Double-click to edit' : undefined} onDoubleClick={start} onKeyDown={(e) => { if (canEdit && (e.key === 'Enter' || e.key === 'F2')) { e.preventDefault(); start(); } }}
      className={clsx('block min-h-[1.5rem] rounded px-1 -mx-1', canEdit && 'cursor-text select-none hover:bg-solar-amber/10 hover:outline hover:outline-1 hover:outline-solar-amber/50 focus:outline focus:outline-1 focus:outline-solar-amber', align === 'right' && 'text-right', empty && 'italic text-slate-400', className)}>
      {display ?? (empty ? (placeholder ?? '—') : String(value))}
    </span>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'amber' | 'emerald' | 'sky' | 'rose' | 'slate' }) {
  const c = { amber: 'text-solar-gold', emerald: 'text-emerald-300', sky: 'text-sky-300', rose: 'text-rose-300', slate: 'text-slate-200' }[tone ?? 'slate'];
  return (
    <div className="rounded-xl border border-dark-600 bg-dark-900/60 px-5 py-4">
      <div className="text-sm font-bold uppercase tracking-wide text-slate-200">{label}</div>
      <div className={clsx('mt-1 font-mono text-2xl font-bold', c)}>{value}</div>
      {sub && <div className="mt-0.5 text-sm text-slate-300">{sub}</div>}
    </div>
  );
}

export default function ContractsView() {
  const { project, activities, toast } = useApp();
  const [data, setData] = useState<ContractsData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<ContractPackage | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ContractPackage | null>(null);
  const [busy, setBusy] = useState(false);
  const pid = project?.id;

  const load = useCallback(async () => {
    if (!pid) return;
    try { setData(await api.contracts(pid)); setErr(null); } catch (e) { setErr((e as Error).message); }
  }, [pid]);
  useEffect(() => { setData(null); load(); }, [load]);

  const canEdit = !!data?.canEdit;
  const rows = useMemo(() => (data ? data.packages.map((p) => summarize(p, activities, data.payments)) : []), [data, activities]);
  const t = useMemo(() => totals(rows), [rows]);
  const sections = useMemo(() => [...new Set(activities.map((a) => a.section))], [activities]);
  const unassignedCivil = useMemo(() => {
    const used = new Set(rows.flatMap((r) => r.lines.map((l) => l.activity.activityId)));
    return activities.filter((a) => /civil|site execution/i.test(a.section) && !used.has(a.activityId));
  }, [rows, activities]);

  const run = async (f: () => Promise<ContractsData>, msg: string) => {
    setBusy(true);
    try { setData({ ...(await f()), canEdit: data?.canEdit }); toast(msg); return true; } catch (e) { toast((e as Error).message, 'err'); return false; } finally { setBusy(false); }
  };
  const savePkg = (pkg: ContractPackage, patch: Partial<ContractPackage>) =>
    run(() => api.saveContractPackage(pid!, { ...pkg, ...patch }), 'Package saved');

  if (!project) return <Empty icon={<Wallet className="h-8 w-8" />} title="Open a project first" text="Contractor & Payments shows the contractor packages of the open project." />;
  if (err) return <Empty icon={<Wallet className="h-8 w-8" />} title="Could not load Contractor & Payments" text={err} action={<Button variant="outline" onClick={load}>Try again</Button>} />;
  if (!data) return <Spinner label="Loading contractor packages…" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Contractor & Payments"
        badge={`${rows.length} contractor${rows.length === 1 ? '' : 's'}`}
        subtitle={`${project.name} · work done % comes live from the Master Schedule progress · amounts in ₹`}
        right={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => import('@/lib/contractsExport').then((m) => m.exportContracts(project, activities, data.packages, data.payments)).catch((e) => toast(e.message, 'err'))} disabled={!rows.length}>
              <FileSpreadsheet className="h-4 w-4" />Excel
            </Button>
            {canEdit && <Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Add contractor package</Button>}
          </div>
        }
      />

      {!rows.length ? (
        <Empty icon={<HandCoins className="h-8 w-8" />} title="No contractor packages yet" text="A package is a group of Master Schedule activities given to one contractor (by S.No or a whole section). Work done is taken from their progress; enter the contract value and the payments to see what is paid and what is due." action={canEdit ? <Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Add contractor package</Button> : undefined} />
      ) : (
        <>
          {/* ── Project totals ── */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Tile label="Contract value" value={t.contractValue ? lakhs(t.contractValue) : '—'} sub={t.complete ? 'all packages' : `${rows.filter((r) => r.contractValue != null).length} of ${rows.length} packages entered`} tone="slate" />
            <Tile label="Work done" value={pct(t.workDonePct)} sub={t.contractValue ? `${lakhs(t.valueDone)} of work` : 'enter contract values'} tone="sky" />
            <Tile label="Paid to date" value={lakhs(t.paid)} sub={t.paidPct != null ? `${pct(t.paidPct)} of contract` : undefined} tone="emerald" />
            <Tile label="Due now" value={t.contractValue ? lakhs(t.dueNow) : '—'} sub="payable for work done, less retention" tone={t.dueNow < 0 ? 'rose' : 'amber'} />
            <Tile label="Retention held" value={t.contractValue ? lakhs(t.retention) : '—'} tone="slate" />
            <Tile label="Balance to pay" value={t.contractValue ? lakhs(t.balance) : '—'} sub={t.balancePct != null ? `${pct(t.balancePct)} of contract` : undefined} tone="slate" />
          </div>

          {/* ── Summary of all packages ── */}
          <Card title="Summary — all contractors" subtitle="Paid % and balance % are against each contract value. Due now = value of work done − retention − paid." bodyClass="p-0">
            <div className="overflow-x-auto">
              <table className={tableCls}>
                <thead>
                  <tr>
                    {['#', 'Package / scope', 'Contractor', 'S.No', 'Work done %', 'Contract value', 'Value of work done', 'Retention', 'Paid to date', 'Due now', 'Balance to pay', 'Paid %', 'Balance %', 'Last payment'].map((h, i) => (
                      <th key={h} className={clsx(th, i >= 4 && i <= 12 && 'text-right')}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.pkg.id} className="hover:bg-dark-800/60">
                      <td className={td}>{i + 1}</td>
                      <td className={clsx(td, 'min-w-[200px] whitespace-normal font-semibold text-white')}><a href={`#pkg-${r.pkg.id}`} className="hover:text-solar-gold">{r.pkg.name}</a></td>
                      <td className={clsx(td, 'min-w-[150px] whitespace-normal', !r.pkg.contractor && 'italic text-slate-400')}>{r.pkg.contractor || 'Not entered'}</td>
                      <td className={clsx(td, 'font-mono')}>{snoListText(r.lines.map((l) => Number(l.activity.sNo)))}</td>
                      <td className={clsx(td, num, 'text-sky-300')}>{pct(r.workDonePct)}</td>
                      <td className={clsx(td, num)}>{rupees(r.contractValue)}</td>
                      <td className={clsx(td, num)}>{rupees(r.valueDone)}</td>
                      <td className={clsx(td, num)}>{rupees(r.retention)}</td>
                      <td className={clsx(td, num, 'text-emerald-300')}>{rupees(r.paid)}</td>
                      <td className={clsx(td, num, r.dueNow != null && r.dueNow < 0 ? 'text-rose-300' : 'text-solar-gold')}>{rupees(r.dueNow)}</td>
                      <td className={clsx(td, num)}>{rupees(r.balance)}</td>
                      <td className={clsx(td, num)}>{pct(r.paidPct)}</td>
                      <td className={clsx(td, num)}>{pct(r.balancePct)}</td>
                      <td className={clsx(td, 'font-mono')}>{dmy(r.lastPaidOn)}</td>
                    </tr>
                  ))}
                  <tr className={totalRow}>
                    <td className={td} />
                    <td className={clsx(td, 'text-white')}>Total</td>
                    <td className={td} /><td className={td} />
                    <td className={clsx(td, num, 'text-sky-300')}>{pct(t.workDonePct)}</td>
                    <td className={clsx(td, num)}>{t.contractValue ? rupees(t.contractValue) : '—'}</td>
                    <td className={clsx(td, num)}>{t.contractValue ? rupees(t.valueDone) : '—'}</td>
                    <td className={clsx(td, num)}>{t.contractValue ? rupees(t.retention) : '—'}</td>
                    <td className={clsx(td, num, 'text-emerald-300')}>{rupees(t.paid)}</td>
                    <td className={clsx(td, num, 'text-solar-gold')}>{t.contractValue ? rupees(t.dueNow) : '—'}</td>
                    <td className={clsx(td, num)}>{t.contractValue ? rupees(t.balance) : '—'}</td>
                    <td className={clsx(td, num)}>{pct(t.paidPct)}</td>
                    <td className={clsx(td, num)}>{pct(t.balancePct)}</td>
                    <td className={td} />
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>

          {unassignedCivil.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-base font-semibold text-amber-200">
              Civil & site execution activities not in any contractor package: S.No {snoListText(unassignedCivil.map((a) => Number(a.sNo)))}.
            </div>
          )}

          {/* ── One table per package ── */}
          {rows.map((r, i) => (
            <PackageCard key={r.pkg.id} n={i + 1} r={r} canEdit={canEdit} busy={busy}
              onPatch={(patch) => savePkg(r.pkg, patch)}
              onEdit={() => setEditing(r.pkg)} onDelete={() => setDeleting(r.pkg)}
              onPay={(p) => run(() => api.addContractPayment(pid!, { packageId: r.pkg.id, ...p }), 'Payment saved')}
              onRepay={(id, p) => run(() => api.updateContractPayment(pid!, id, p), 'Payment changed')}
              onUnpay={(id) => run(() => api.deleteContractPayment(pid!, id), 'Payment removed')} />
          ))}
        </>
      )}

      {editing && (
        <PackageEditor
          pkg={editing === 'new' ? null : editing}
          sortNext={(data.packages.reduce((m, p) => Math.max(m, p.sort), 0) || 0) + 1}
          sections={sections}
          snoOf={(ids) => activities.filter((a) => ids.includes(a.activityId)).map((a) => Number(a.sNo))}
          onClose={() => setEditing(null)}
          onSave={async (input) => { if (await run(() => api.saveContractPackage(pid!, input), 'Package saved')) setEditing(null); }}
          busy={busy}
        />
      )}
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title="Delete contractor package?">
        {deleting && (
          <div className="space-y-4 text-sm text-slate-300">
            <p>
              <b className="text-white">{deleting.name}</b> ({deleting.contractor || 'contractor not entered'}) and its{' '}
              <b className="text-white">{data.payments.filter((p) => p.packageId === deleting.id).length} payment(s)</b> will be removed. The activities and their progress stay in the Master Schedule. This is recorded in Activity History.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
              <Button variant="danger" loading={busy} onClick={async () => { if (await run(() => api.deleteContractPackage(pid!, deleting.id), 'Package deleted')) setDeleting(null); }}><Trash2 className="h-4 w-4" />Delete package</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function PackageCard({ n, r, canEdit, busy, onPatch, onEdit, onDelete, onPay, onRepay, onUnpay }: {
  n: number; r: PackageSummary; canEdit: boolean; busy: boolean;
  onPatch: (p: Partial<ContractPackage>) => Promise<boolean>; onEdit: () => void; onDelete: () => void;
  onPay: (p: { paidOn: string; ref: string; amount: number; note: string }) => Promise<boolean>;
  onRepay: (id: string, p: { paidOn?: string; ref?: string; amount?: number; note?: string }) => Promise<boolean>; onUnpay: (id: string) => Promise<boolean>;
}) {
  const [pay, setPay] = useState({ paidOn: todayIso(), ref: '', amount: '', note: '' });
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const { pkg } = r;
  let cum = 0;
  const statement: [string, string, string?][] = [
    ['Contract value', rupees(r.contractValue)],
    ['Work done (weighted progress)', pct(r.workDonePct), 'text-sky-300'],
    ['Value of work done', rupees(r.valueDone)],
    [`Less retention @ ${pkg.retentionPct}%`, r.retention == null ? '—' : `− ${rupees(r.retention)}`, 'text-slate-400'],
    ['Payable to date', rupees(r.payable)],
    ['Paid to date', rupees(r.paid), 'text-emerald-300'],
    [r.dueNow != null && r.dueNow < 0 ? 'Paid ahead of work (advance)' : 'Due now', r.dueNow == null ? '—' : rupees(Math.abs(r.dueNow)), r.dueNow != null && r.dueNow < 0 ? 'text-rose-300' : 'text-solar-gold'],
    ['Balance contract value to pay', rupees(r.balance)],
    ['Paid % of contract', pct(r.paidPct)],
    ['Balance to pay %', pct(r.balancePct)],
  ];
  const addPay = async () => {
    const amount = Number(pay.amount.replace(/[,₹\s]/g, ''));
    if (!(amount > 0)) return;
    if (await onPay({ paidOn: pay.paidOn, ref: pay.ref.trim(), amount, note: pay.note.trim() })) setPay({ paidOn: todayIso(), ref: '', amount: '', note: '' });
  };

  return (
    <section id={`pkg-${pkg.id}`} className="scroll-mt-24 rounded-2xl border border-dark-700 bg-dark-850">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-dark-700/70 px-4 py-3.5 sm:px-5">
        <div className="min-w-[14rem] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-solar-amber/15 px-2 py-0.5 font-mono text-sm font-bold text-solar-gold">#{n}</span>
            <h3 className="text-xl font-bold text-white"><Editable label="Package name" value={pkg.name} canEdit={canEdit} onCommit={(v) => { if (String(v).trim()) onPatch({ name: String(v) }); }} /></h3>
          </div>
          <p className="mt-1 text-base text-slate-200">
            S.No {snoListText(r.lines.map((l) => Number(l.activity.sNo)))}{pkg.sections.length ? ` · whole section: ${pkg.sections.join(', ')}` : ''} · {r.lines.length} activities
            {pkg.note ? ` · ${pkg.note}` : ''}
          </p>
          {canEdit && <p className="mt-0.5 text-sm text-slate-300">Double-click a name, amount or payment to edit it.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-base font-semibold text-slate-100">
          <span className="flex items-center gap-2">Contract value
            <span className="min-w-[8rem] rounded-lg border border-dark-600 bg-dark-900 px-2 py-1 font-mono text-base font-bold text-white">
              <Editable label={`Contract value for ${pkg.name}`} kind="money" align="right" value={pkg.contractValue} canEdit={canEdit} placeholder="Double-click to enter"
                display={pkg.contractValue == null ? undefined : rupees(pkg.contractValue)} onCommit={(v) => onPatch({ contractValue: v as number | null })} />
            </span>
          </span>
          <span className="flex items-center gap-2">Retention
            <span className="min-w-[4rem] rounded-lg border border-dark-600 bg-dark-900 px-2 py-1 font-mono text-base font-bold text-white">
              <Editable label={`Retention % for ${pkg.name}`} kind="percent" align="right" max={50} value={pkg.retentionPct} canEdit={canEdit}
                display={`${pkg.retentionPct}%`} onCommit={(v) => onPatch({ retentionPct: (v as number | null) ?? 0 })} />
            </span>
          </span>
          {canEdit && (
            <span className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={onEdit} title="Change name, activities or sections"><Pencil className="h-3.5 w-3.5" />Edit</Button>
              <Button size="sm" variant="ghost" onClick={onDelete} title="Delete package"><Trash2 className="h-3.5 w-3.5" /></Button>
            </span>
          )}
        </div>
      </header>

      <div className="grid gap-5 p-4 sm:p-5">
        <div className="min-w-0 space-y-4">
          <div className="grid gap-2 sm:grid-cols-2">
            <div><div className="mb-1 flex justify-between text-base font-semibold text-slate-100"><span>Work done</span><span className="font-mono text-sky-300">{pct(r.workDonePct)}</span></div><Progress value={r.workDonePct} color="#38bdf8" height={10} /></div>
            <div><div className="mb-1 flex justify-between text-base font-semibold text-slate-100"><span>Paid of contract</span><span className="font-mono text-emerald-300">{pct(r.paidPct)}</span></div><Progress value={r.paidPct ?? 0} color="#34d399" height={10} /></div>
          </div>

          {/* activities */}
          <div className="overflow-x-auto rounded-xl border border-dark-600">
            <table className={tableCls}>
              <thead>
                <tr>
                  {['S.No', 'Activity', 'Contractor', 'Progress %', 'Weight %', 'Value share', 'Work done value'].map((h, i) => (
                    <th key={h} className={clsx(th, i >= 3 && 'text-right')} title={h === 'Weight %' ? "The activity's share of the package (by planned days). Splits the contract value and weights the progress." : undefined}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.lines.map((l, k) => (
                  <tr key={l.activity.activityId} className="hover:bg-dark-800/60">
                    <td className={clsx(td, 'font-mono')}>{l.activity.sNo}</td>
                    <td className={clsx(td, 'min-w-[200px] max-w-[300px] whitespace-normal')} title={l.activity.activityName}>{l.activity.activityName}</td>
                    {k === 0 && (
                      <td rowSpan={r.lines.length} className={clsx(td, 'w-48 min-w-[11rem] whitespace-normal bg-dark-850 align-middle')}>
                        <div className="text-base font-bold text-white">
                          <Editable label={`Contractor for ${pkg.name}`} value={pkg.contractor} canEdit={canEdit} placeholder={canEdit ? 'Double-click to enter' : 'Not entered'}
                            onCommit={(v) => onPatch({ contractor: String(v) })} />
                        </div>
                        <div className="mt-1.5 text-sm text-slate-300">{r.lines.length} activities</div>
                      </td>
                    )}
                    <td className={clsx(td, num, 'font-semibold', l.progress >= 100 ? 'text-emerald-300' : l.progress > 0 ? 'text-sky-300' : 'text-slate-300')}>{pct(l.progress, 0)}</td>
                    <td className={clsx(td, num)}>{pct(l.weightPct)}</td>
                    <td className={clsx(td, num)}>{rupees(l.valueShare)}</td>
                    <td className={clsx(td, num)}>{rupees(l.valueDone)}</td>
                  </tr>
                ))}
                <tr className={totalRow}>
                  <td className={td} colSpan={3}>Package total <span className="text-sm font-normal text-slate-300">· weight % by planned days</span></td>
                  <td className={clsx(td, num, 'text-sky-300')}>{pct(r.workDonePct)}</td>
                  <td className={clsx(td, num)}>100.0%</td>
                  <td className={clsx(td, num)}>{rupees(r.contractValue)}</td>
                  <td className={clsx(td, num)}>{rupees(r.valueDone)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* payments */}
          <div className="overflow-x-auto rounded-xl border border-dark-600">
            <table className={tableCls}>
              <thead>
                <tr>{['#', 'Date', 'RA bill / reference', 'Amount', 'Cumulative paid', 'Remarks', ''].map((h, i) => <th key={i} className={clsx(th, (i === 3 || i === 4) && 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {r.payments.map((p, i) => {
                  cum += p.amount;
                  return (
                    <tr key={p.id} className="hover:bg-dark-800/60">
                      <td className={clsx(td, 'text-slate-400')}>{i + 1}</td>
                      <td className={clsx(td, 'font-mono')}><Editable label="Payment date" kind="date" value={p.paidOn} display={dmy(p.paidOn)} canEdit={canEdit} onCommit={(v) => onRepay(p.id, { paidOn: String(v) })} /></td>
                      <td className={td}><Editable label="RA bill / reference" value={p.ref} canEdit={canEdit} onCommit={(v) => onRepay(p.id, { ref: String(v) })} /></td>
                      <td className={clsx(td, num, 'text-emerald-300')}><Editable label="Amount" kind="money" align="right" value={p.amount} display={rupees(p.amount)} canEdit={canEdit} onCommit={(v) => { if (v != null) onRepay(p.id, { amount: v as number }); }} /></td>
                      <td className={clsx(td, num)}>{rupees(cum)}</td>
                      <td className={clsx(td, 'max-w-[300px] whitespace-normal')}><Editable label="Remarks" value={p.note} canEdit={canEdit} onCommit={(v) => onRepay(p.id, { note: String(v) })} /></td>
                      <td className={clsx(td, 'w-24 text-right')}>
                        {canEdit && (confirmDel === p.id
                          ? <span className="inline-flex gap-1"><Button size="sm" variant="danger" loading={busy} onClick={async () => { await onUnpay(p.id); setConfirmDel(null); }}>Remove</Button><Button size="sm" variant="ghost" onClick={() => setConfirmDel(null)}>No</Button></span>
                          : <button aria-label="Remove payment" onClick={() => setConfirmDel(p.id)} className="rounded p-1 text-slate-500 hover:bg-dark-700 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>)}
                      </td>
                    </tr>
                  );
                })}
                {!r.payments.length && <tr><td className={clsx(td, 'italic text-slate-300')} colSpan={7}>No payments entered yet.</td></tr>}
                {canEdit && (
                  <tr className="bg-dark-900/40">
                    <td className={td}><Banknote className="h-4 w-4 text-slate-500" /></td>
                    <td className={td}><input type="date" aria-label="Payment date" value={pay.paidOn} max={todayIso()} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} className="rounded border border-dark-500 bg-dark-950 px-2 py-2 font-mono text-base text-white focus:border-solar-amber focus:outline-none" /></td>
                    <td className={td}><input aria-label="RA bill or reference" value={pay.ref} placeholder="RA bill 1 / UTR" onChange={(e) => setPay({ ...pay, ref: e.target.value })} className="w-36 rounded border border-dark-500 bg-dark-950 px-2 py-2 text-base text-white placeholder:text-slate-400 focus:border-solar-amber focus:outline-none" /></td>
                    <td className={clsx(td, 'text-right')}><input aria-label="Amount paid" inputMode="decimal" value={pay.amount} placeholder="Amount ₹" onChange={(e) => setPay({ ...pay, amount: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && addPay()} className="w-28 rounded border border-dark-500 bg-dark-950 px-2 py-2 text-right font-mono text-base text-white placeholder:text-slate-400 focus:border-solar-amber focus:outline-none" /></td>
                    <td className={td} />
                    <td className={td}><input aria-label="Payment remarks" value={pay.note} placeholder="Remarks" onChange={(e) => setPay({ ...pay, note: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && addPay()} className="w-full min-w-[10rem] rounded border border-dark-500 bg-dark-950 px-2 py-2 text-base text-white placeholder:text-slate-400 focus:border-solar-amber focus:outline-none" /></td>
                    <td className={clsx(td, 'text-right')}><Button size="sm" onClick={addPay} loading={busy} disabled={!(Number(pay.amount.replace(/[,₹\s]/g, '')) > 0) || !pay.paidOn}><Plus className="h-3.5 w-3.5" />Add</Button></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* RA bill statement */}
        <div className="h-fit max-w-2xl overflow-hidden rounded-xl border border-dark-600">
          <table className={tableCls}>
            <thead><tr><th className={th}>RA bill statement</th><th className={clsx(th, 'text-right')}>Amount / %</th></tr></thead>
            <tbody>
              {statement.map(([k, v, c]) => (
                <tr key={k} className={k === 'Due now' || k.startsWith('Paid ahead') ? 'bg-solar-amber/10' : undefined}>
                  <td className={clsx(td, 'whitespace-normal font-medium')}>{k}</td>
                  <td className={clsx(td, num, 'font-semibold text-slate-100', c)}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.contractValue == null && <p className="border-t border-dark-600 px-4 py-2 text-sm font-medium text-amber-300">Enter the contract value to see the money figures.</p>}
        </div>
      </div>
    </section>
  );
}

function PackageEditor({ pkg, sortNext, sections, snoOf, onClose, onSave, busy }: {
  pkg: ContractPackage | null; sortNext: number; sections: string[]; snoOf: (ids: string[]) => number[];
  onClose: () => void; onSave: (p: PackageInput) => void; busy: boolean;
}) {
  const [name, setName] = useState(pkg?.name ?? '');
  const [contractor, setContractor] = useState(pkg?.contractor ?? '');
  const [snos, setSnos] = useState(pkg ? snoListText(snoOf(pkg.activityIds)) : '');
  const [secs, setSecs] = useState<string[]>(pkg?.sections ?? []);
  const [value, setValue] = useState(pkg?.contractValue == null ? '' : String(pkg.contractValue));
  const [ret, setRet] = useState(String(pkg?.retentionPct ?? 5));
  const [note, setNote] = useState(pkg?.note ?? '');
  const parsed = snos.trim() ? parseSnoList(snos) : [];
  const ok = !!name.trim() && parsed !== null && (parsed.length > 0 || secs.length > 0);
  return (
    <Modal open onClose={onClose} title={pkg ? `Edit package — ${pkg.name}` : 'Add contractor package'}>
      <div className="space-y-3">
        <Field label="Package / scope"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Civil works" /></Field>
        <Field label="Contractor"><Input value={contractor} onChange={(e) => setContractor(e.target.value)} placeholder="Contractor / agency name" /></Field>
        <Field label="Activities by S.No (as in the Master Schedule)" hint="e.g. 88-97 or 111, 112, 115-120">
          <Input value={snos} onChange={(e) => setSnos(e.target.value)} placeholder="88-97" className={parsed === null ? 'border-rose-500' : ''} />
        </Field>
        <Field label="Whole sections (all their activities, also ones added later)">
          <div className="grid gap-1 sm:grid-cols-2">
            {sections.map((s) => (
              <label key={s} className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={secs.includes(s)} onChange={(e) => setSecs(e.target.checked ? [...secs, s] : secs.filter((x) => x !== s))} />{s}
              </label>
            ))}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Contract value (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="As per work order" /></Field>
          <Field label="Retention (%)"><Input inputMode="decimal" value={ret} onChange={(e) => setRet(e.target.value)} /></Field>
        </div>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Work order no., terms…" /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={!ok} onClick={() => onSave({
            id: pkg?.id, sort: pkg?.sort ?? sortNext, name: name.trim(), contractor: contractor.trim(), sNos: parsed ?? [], sections: secs,
            contractValue: value.trim() === '' ? null : Number(value.replace(/[,₹\s]/g, '')), retentionPct: Number(ret) || 0, weights: pkg?.weights ?? {}, note: note.trim(),
          })}>Save package</Button>
        </div>
      </div>
    </Modal>
  );
}
