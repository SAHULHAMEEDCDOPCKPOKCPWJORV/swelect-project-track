'use client';
// PURCHASE ORDERS BY CONTRACTOR — rows of the company "Project-wise PO report" for this project (matched by Project ID),
// one table per contractor, with a progress-based payment view: each PO is linked to its Master Schedule activities
// (S.No) or given an entered progress %, and
//   work done value         = PO value × progress %
//   payable as per progress = work done value − paid (invoice basic value of paid invoices)
import { useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { FileUp, Info, Plus, ReceiptText, Trash2 } from 'lucide-react';
import { Button, Empty, Field, Input, Modal, Progress } from '../ui';
import type { Activity, Project } from '@/lib/types';
import { contractWorkLabel, contractorWork, headingFor, poScopeHeading } from '@/lib/workHeading';
import { NO_PO_PREFIX, bundlesOf, hasInvoice, isPaid, poByVendor, poTotals, readPoReport, type PoGroup, type PoImportInfo, type PoLine, type PoLineInput, type PoLink, type PoLinks, type VendorSummary } from '@/lib/poReport';
import { lakhs, parseSnoList, pct, rupees, snoListText } from '@/lib/contracts';
import { Editable, Tile, num, tableCls, td, th, totalRow } from './contractsUi';
import { WorkPayBars } from '../charts';

const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : s || '—');
const money = (n: number | null | undefined) => (n == null ? '—' : rupees(n));

export type PoField = 'vendor' | 'poNo' | 'poDate' | 'scope' | 'poValue';
export type LineField = 'invoiceNo' | 'invoiceDate' | 'invoiceValue' | 'paymentValue' | 'paymentDate' | 'status';
type EditPo = (vendor: string, poNo: string, field: PoField, value: string | number | null) => Promise<boolean>;
type EditLine = (lineId: string, field: LineField, value: string | number | null) => Promise<boolean>;

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);
const vendorShort = (v: string) => v.split(/\s+/).slice(0, 2).join(' ');
/** "PO 4500018382", or "PO not issued" for a contract entered without a PO number. */
export const poLabel = (poNo: string) => (poNo.startsWith(NO_PO_PREFIX) ? 'PO not issued' : `PO ${poNo}`);
const pctBar = (p: PoGroup) => ({ work: p.progress, invoiced: p.invoicedPct ?? 0, paid: p.paidPct ?? 0, pending: p.pendingPct });

export interface ContractInput { vendor: string; poNo?: string; poDate?: string; scope: string; poValue?: number | null; sNos?: number[]; sections?: string[] }

export default function PoContractors({ project, activities, lines, links, info, canEdit, onImport, onLink, onEditPo, onEditLine, toast, packageOf, onAddContract, onAddInvoice, onDeleteLine }: {
  onAddContract: (c: ContractInput) => Promise<boolean>;
  onAddInvoice: (vendor: string, poNo: string) => Promise<boolean>;
  onDeleteLine: (lineId: string) => Promise<boolean>;
  /** name of the contractor package (Contractor packages tab) an activity is in, if any */
  packageOf: (activityId: string) => string | null;
  project: Project; activities: Activity[]; lines: PoLine[]; links: PoLinks; info: PoImportInfo | null; canEdit: boolean;
  onImport: (p: { fileName: string; projectCode: string; lines: PoLineInput[] }) => Promise<boolean>;
  onLink: (poNo: string, patch: { sNos?: number[] | null; manualPct?: number | null; workHeading?: string | null }) => Promise<boolean>;
  onEditPo: EditPo; onEditLine: EditLine;
  toast: (m: string, kind?: 'ok' | 'err') => void;
}) {
  const vendors = useMemo(() => poByVendor(lines, links, activities), [lines, links, activities]);
  const t = useMemo(() => poTotals(vendors), [vendors]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ fileName: string; sheet: string; lines: PoLineInput[]; totalRows: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const code = project.projectCode?.trim() ?? '';

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      const r = await readPoReport(f, code);
      if (!r.lines.length) { toast(`No rows for Project ID ${code} in "${f.name}" (${r.totalRows} rows read).`, 'err'); return; }
      setPending({ fileName: f.name, ...r });
    } catch (e) { toast((e as Error).message, 'err'); }
    finally { if (fileRef.current) fileRef.current.value = ''; }
  };

  const addBtn = canEdit ? <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add contract</Button> : null;
  const importBtn = canEdit && code ? (
    <>
      <input ref={fileRef} type="file" accept=".xlsx,.xlsm" className="hidden" aria-label="PO report Excel file" onChange={(e) => pick(e.target.files?.[0])} />
      <Button variant="outline" onClick={() => fileRef.current?.click()}><FileUp className="h-4 w-4" />Import PO report</Button>
    </>
  ) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dark-600 bg-dark-900/60 px-4 py-3 text-base text-slate-100">
        <Info className="h-5 w-5 shrink-0 text-sky-300" />
        <div className="min-w-[16rem] flex-1">
          From the <b>Project-wise PO report</b>, rows with Project ID <b className="font-mono text-solar-gold">{code || 'not set'}</b>.
          {info && <span className="text-slate-300"> Imported from “{info.fileName}” on {day(info.importedAt.slice(0, 10))} by {info.importedBy}.</span>}
          <div className="mt-0.5 text-sm text-slate-300">Work done value = PO value × work progress %. Payable as per work progress = work done value − paid (invoice basic value). Work progress comes live from the Master Schedule activities linked to each PO.</div>
        </div>
        <div className="flex flex-wrap gap-2">{importBtn}{addBtn}</div>
      </div>

      {!code && <Empty icon={<ReceiptText className="h-8 w-8" />} title="No company Project ID" text="Enter the company Project ID (e.g. S001PR0195) in the project details; the PO report rows are matched by it." />}
      {code && !lines.length && <Empty icon={<ReceiptText className="h-8 w-8" />} title="No purchase orders yet" text={`Import the Project-wise PO report (Excel). Only the rows with Project ID ${code} are taken. A contract without a PO in the report can be added with “Add contract”.`} action={importBtn ?? undefined} />}

      {lines.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Tile label="PO value" value={lakhs(t.poValue)} sub={`${t.pos} POs · ${t.contractors} contractors`} />
            <Tile label="Work progress" value={pct(t.progress)} sub={t.unlinkedPos ? `${t.unlinkedPos} PO(s) without work progress` : 'work done ÷ PO value'} tone="sky" />
            <Tile label="Work done value" value={t.workDone == null ? '—' : lakhs(t.workDone)} sub="PO value × work progress %" tone="sky" />
            <Tile label="Invoiced" value={lakhs(t.invoiced)} sub={`${pct(t.invoicedPct)} of PO value`} />
            <Tile label="Paid" value={lakhs(t.paidBasic)} sub={`${pct(t.paidPct)} of PO value (basic)`} tone="emerald" />
            <Tile label="Payable as per work progress" value={t.payable == null ? '—' : lakhs(t.payable)} sub="work done − paid" tone={t.payable != null && t.payable < 0 ? 'rose' : 'amber'} />
          </div>

          {/* graph: actual work progress vs invoiced vs paid, every contractor */}
          <section id="po-graphs" className="scroll-mt-24 rounded-2xl border border-dark-700 bg-dark-850">
            <header className="border-b border-dark-700/70 px-5 py-3.5">
              <h3 className="text-xl font-bold text-white">Actual work progress vs invoiced vs paid vs pending — every contract</h3>
              <p className="mt-0.5 text-sm text-slate-300">One group per contract (PO), % of that contract&apos;s PO value. Work progress from the Master Schedule. Pending payment = work done − paid. A Paid bar taller than the Work progress bar means payment is ahead of the work.</p>
            </header>
            <div className="p-4">
              <WorkPayBars data={vendors.flatMap((v) => v.pos.map((p) => ({ name: `${vendorShort(v.vendor)}\n${short(p.activities.length ? contractWorkLabel(contractorWork([p], links, new Map())) : poScopeHeading(p, links), 28)}\n${poLabel(p.poNo)}`, ...pctBar(p) })))} />
              <div className="mt-5 text-base font-bold uppercase tracking-wide text-slate-100">Each contract — work progress by activity bundle (Master Schedule)</div>
              <div className="mt-2 grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
                {vendors.flatMap((v, vi) => v.pos.map((p, pi) => <ContractBox key={`${v.vendor}|${p.poNo}`} vendor={v.vendor} anchor={`po-${vi}`} n={v.pos.length > 1 ? pi + 1 : null} p={p} links={links} />))}
              </div>
            </div>
          </section>

          {/* summary of all contractors */}
          <section className="rounded-2xl border border-dark-700 bg-dark-850">
            <header className="border-b border-dark-700/70 px-5 py-3.5">
              <h3 className="text-xl font-bold text-white">Summary — work progress based payment, all contractors</h3>
              <p className="mt-0.5 text-sm text-slate-300">Paid and payable are on invoice basic value. Payment value (with tax, after deductions) is shown in each contractor&apos;s invoice table.</p>
            </header>
            <div className="overflow-x-auto">
              <table className={tableCls}>
                <thead>
                  <tr>{['#', 'Contractor', 'PO value', 'Work progress %', 'Work done value', 'Invoiced', 'Paid', 'Payable as per work progress', 'Invoices not yet paid'].map((h, i) => <th key={h} className={clsx(th, i >= 2 && 'text-right')}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {vendors.map((v, i) => (
                    <tr key={v.vendor} className="hover:bg-dark-800/60">
                      <td className={td}>{i + 1}</td>
                      <td className={clsx(td, 'min-w-[200px] whitespace-normal font-semibold text-white')}><a href={`#po-${i}`} className="hover:text-solar-gold">{v.vendor}</a><span className="block text-sm font-normal text-slate-300">{v.pos.length} PO{v.pos.length === 1 ? '' : 's'}</span></td>
                      <td className={clsx(td, num)}>{rupees(v.poValue)}</td>
                      <td className={clsx(td, num, 'text-sky-300')}>{pct(v.progress)}</td>
                      <td className={clsx(td, num)}>{money(v.workDone)}</td>
                      <td className={clsx(td, num)}>{rupees(v.invoiced)}</td>
                      <td className={clsx(td, num, 'text-emerald-300')}>{rupees(v.paidBasic)}<span className="block text-sm font-normal text-slate-300">{pct(v.paidPct)}</span></td>
                      <PayableCell value={v.payable} />
                      <td className={clsx(td, num, v.notPaidValue > 0 && 'text-amber-300')}>{v.notPaidInvoices ? <>{rupees(v.notPaidValue)}<span className="block text-sm font-normal text-slate-300">{v.notPaidInvoices} invoice{v.notPaidInvoices === 1 ? '' : 's'}</span></> : '—'}</td>
                    </tr>
                  ))}
                  <tr className={totalRow}>
                    <td className={td} />
                    <td className={td}>Total · {t.pos} POs</td>
                    <td className={clsx(td, num)}>{rupees(t.poValue)}</td>
                    <td className={clsx(td, num, 'text-sky-300')}>{pct(t.progress)}</td>
                    <td className={clsx(td, num)}>{money(t.workDone)}</td>
                    <td className={clsx(td, num)}>{rupees(t.invoiced)}</td>
                    <td className={clsx(td, num, 'text-emerald-300')}>{rupees(t.paidBasic)}<span className="block text-sm font-normal text-slate-300">{pct(t.paidPct)}</span></td>
                    <PayableCell value={t.payable} />
                    <td className={clsx(td, num, t.notPaidValue > 0 && 'text-amber-300')}>{t.notPaidInvoices ? <>{rupees(t.notPaidValue)}<span className="block text-sm font-normal text-slate-300">{t.notPaidInvoices} invoices</span></> : '—'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {vendors.map((v, i) => <VendorCard key={v.vendor} n={i + 1} anchor={`po-${i}`} v={v} links={links} canEdit={canEdit} onLink={onLink} onEditPo={onEditPo} onEditLine={onEditLine} toast={toast} packageOf={packageOf} onAddInvoice={onAddInvoice} onDeleteLine={onDeleteLine} />)}
        </>
      )}

      {adding && <AddContract sections={[...new Set(activities.map((a) => a.section))]} onClose={() => setAdding(false)} toast={toast}
        onSave={async (c) => { setBusy(true); const ok = await onAddContract(c); setBusy(false); if (ok) setAdding(false); }} busy={busy} />}

      <Modal open={!!pending} onClose={() => setPending(null)} title="Import PO report?">
        {pending && (
          <div className="space-y-4 text-base text-slate-200">
            <p>
              <b className="text-white">{pending.fileName}</b> (sheet “{pending.sheet}”): <b className="text-white">{pending.lines.length}</b> of {pending.totalRows} rows have Project ID <b className="font-mono text-solar-gold">{code}</b> —{' '}
              {new Set(pending.lines.map((l) => l.poNo)).size} POs, {new Set(pending.lines.map((l) => l.vendor)).size} contractors.
            </p>
            <p className="text-sm text-slate-300">They replace the {lines.filter((l) => l.source !== 'manual').length} PO report rows now on this page; contracts and invoice rows added here are kept. The S.No linked to each PO and entered progress % are kept; figures changed here by double-click are replaced by the report&apos;s. Recorded in Activity History.</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPending(null)}>Cancel</Button>
              <Button loading={busy} onClick={async () => { setBusy(true); const ok = await onImport({ fileName: pending.fileName, projectCode: code, lines: pending.lines }); setBusy(false); if (ok) setPending(null); }}>
                <FileUp className="h-4 w-4" />Import {pending.lines.length} rows
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function PayableCell({ value }: { value: number | null }) {
  if (value == null) return <td className={clsx(td, num, 'italic text-slate-400')}>—</td>;
  if (value < -0.5) return <td className={clsx(td, num, 'text-rose-300')} title="Paid more than the work done as per work progress">{rupees(-value)}<span className="block text-sm font-normal">paid ahead of work progress</span></td>;
  return <td className={clsx(td, num, 'text-solar-gold')}>{rupees(Math.max(0, value))}</td>;
}

function VendorCard({ n, anchor, v, links, canEdit, onLink, onEditPo, onEditLine, toast, packageOf, onAddInvoice, onDeleteLine }: {
  onAddInvoice: (vendor: string, poNo: string) => Promise<boolean>; onDeleteLine: (lineId: string) => Promise<boolean>;
  n: number; anchor: string; v: VendorSummary; links: PoLinks; canEdit: boolean; packageOf: (activityId: string) => string | null;
  onLink: (poNo: string, patch: { sNos?: number[] | null; manualPct?: number | null; workHeading?: string | null }) => Promise<boolean>;
  onEditPo: EditPo; onEditLine: EditLine; toast: (m: string, kind?: 'ok' | 'err') => void;
}) {
  const lineCount = v.invoices;
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  return (
    <section id={anchor} className="scroll-mt-24 rounded-2xl border border-dark-700 bg-dark-850">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-dark-700/70 px-4 py-3.5 sm:px-5">
        <div className="min-w-[14rem] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-solar-amber/15 px-2 py-0.5 font-mono text-sm font-bold text-solar-gold">#{n}</span>
            <h3 className="text-xl font-bold text-white">
              <Editable label={`Contractor name ${v.vendor}`} value={v.vendor} canEdit={canEdit} onCommit={(val) => { if (String(val ?? '').trim()) return onEditPo(v.vendor, v.pos[0].poNo, 'vendor', String(val)); }} />
            </h3>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-bold uppercase tracking-wide text-slate-300">Package of work:</span>
            {contractorWork(v.pos, links, new Map()).map((w) => (
              <span key={w.heading} className="rounded-md border border-solar-amber/40 bg-solar-amber/10 px-2 py-0.5 text-sm font-bold text-solar-gold">{w.heading}{v.poValue ? <span className="ml-1 font-mono text-xs font-semibold text-slate-300">{rupees(w.value)}</span> : null}</span>
            ))}
          </div>
          <p className="mt-1 text-base text-slate-200">{v.pos.length} PO{v.pos.length === 1 ? '' : 's'} · {v.invoices} invoice{v.invoices === 1 ? '' : 's'} · PO value <b className="font-mono">{rupees(v.poValue)}</b></p>
          {canEdit && <p className="mt-0.5 text-sm text-slate-300">Double-click any value in the tables to change it (Enter saves, Esc cancels). “Work progress from” takes Master Schedule S.No, e.g. 86-96.</p>}
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="rounded-md bg-dark-900/70 px-2.5 py-1">Work progress <b className="font-mono text-sky-300">{pct(v.progress)}</b></span>
          <span className="rounded-md bg-dark-900/70 px-2.5 py-1">Invoiced <b className="font-mono text-amber-300">{pct(v.invoicedPct)}</b></span>
          <span className="rounded-md bg-dark-900/70 px-2.5 py-1">Paid <b className="font-mono text-emerald-300">{pct(v.paidPct)}</b></span>
          <span className="rounded-md bg-dark-900/70 px-2.5 py-1">Graph: <a href="#po-graphs" className="font-semibold text-sky-300 hover:underline">top of page</a></span>
        </div>
      </header>

      <div className="space-y-4 p-4 sm:p-5">
        {/* work progress based payment, one row per PO */}
        <div>
          <h4 className="mb-2 text-base font-bold uppercase tracking-wide text-slate-100">Work progress based payment</h4>
          <div className="overflow-x-auto rounded-xl border border-dark-600">
            <table className={tableCls}>
              <thead>
                <tr>{['PO No / date', 'Scope of work', 'Work heading', 'Work progress from', 'Work progress %', 'PO value', 'Work done value', 'Paid', 'Payable as per work progress'].map((h, i) => <th key={h} className={clsx(th, i >= 4 && 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {v.pos.map((p) => {
                  const link: PoLink | undefined = links[p.poNo];
                  const snos = (link?.activityIds?.length ? p.activities.map((a) => Number(a.sNo)) : []);
                  return (
                    <tr key={p.poNo} className="hover:bg-dark-800/60">
                      <td className={clsx(td, 'whitespace-nowrap font-mono')}>
                        <Editable label={`PO No ${p.poNo}`} value={p.poNo.startsWith(NO_PO_PREFIX) ? '' : p.poNo} display={p.poNo.startsWith(NO_PO_PREFIX) ? <span className="italic text-amber-300">PO not issued</span> : undefined} placeholder="PO not issued" canEdit={canEdit} className="font-semibold" onCommit={(val) => { if (String(val ?? '').trim()) return onEditPo(v.vendor, p.poNo, 'poNo', String(val)); }} />
                        {p.lines[0]?.source === 'package' && <span className="block font-sans text-xs font-semibold text-sky-300" title="Shown from the Contractor packages tab; saved as a contract when you change any value">from Contractor packages</span>}
                        <Editable label={`PO date of ${p.poNo}`} kind="date" allowEmpty value={p.poDate} display={day(p.poDate)} canEdit={canEdit} className="text-sm text-slate-300" onCommit={(val) => onEditPo(v.vendor, p.poNo, 'poDate', String(val ?? ''))} />
                      </td>
                      <td className={clsx(td, 'min-w-[170px] max-w-[260px] whitespace-normal')}>
                        <Editable label={`Scope of work of ${p.poNo}`} value={p.scope} canEdit={canEdit} onCommit={(val) => onEditPo(v.vendor, p.poNo, 'scope', String(val ?? ''))} />
                      </td>
                      <td className={clsx(td, 'min-w-[150px] max-w-[220px] whitespace-normal')}>
                        <Editable label={`Work heading of ${p.poNo}`} canEdit={canEdit} value={link?.workHeading ?? ''} allowEmpty placeholder="automatic"
                          display={link?.workHeading ? <span className="font-bold text-solar-gold">{link.workHeading}</span>
                            : <span><span className="font-semibold text-solar-gold">{contractWorkLabel(contractorWork([p], links, new Map()))}</span><span className="block text-xs text-slate-400">automatic{canEdit ? ' · double-click to type' : ''}</span></span>}
                          onCommit={(val) => onLink(p.poNo, { workHeading: String(val ?? '').trim() || null })} />
                      </td>
                      <td className={clsx(td, 'min-w-[140px] max-w-[220px] whitespace-normal')} title={p.activities.map((a) => `${a.sNo} ${a.activityName} – ${Number(a.progressPercent) || 0}%`).join('\n')}>
                        <Editable label={`Master Schedule S.No for PO ${p.poNo}`} canEdit={canEdit} value={snos.length ? snoListText(snos) : ''} placeholder={canEdit ? 'Double-click: S.No' : 'Not linked'}
                          display={snos.length ? <span><span className="font-mono font-semibold">S.No {snoListText(snos)}</span><span className="block text-sm text-slate-300">{p.activities.length === 1 ? p.activities[0].activityName : `${p.activities.length} activities (average)`}</span></span> : undefined}
                          onCommit={(val) => {
                            const txt = String(val ?? '').trim();
                            const list = txt ? parseSnoList(txt) : [];
                            if (list === null) { toast('Write S.No like 86-96 or 112, 113, 120', 'err'); return; }
                            return onLink(p.poNo, { sNos: list });
                          }} />
                      </td>
                      <td className={clsx(td, num, 'min-w-[6.5rem] text-sky-300')}>
                        <Editable label={`Work progress % for PO ${p.poNo}`} kind="percent" align="right" max={100} canEdit={canEdit} value={link?.manualPct ?? null} placeholder={canEdit ? 'Enter' : '—'}
                          display={p.progress == null ? undefined : <span>{pct(p.progress)}{p.progressFrom === 'entered' && <span className="block text-xs font-normal text-slate-300">entered</span>}</span>}
                          onCommit={(val) => onLink(p.poNo, { manualPct: val as number | null })} />
                      </td>
                      <td className={clsx(td, num, 'min-w-[8.5rem]')}>
                        <Editable label={`PO value of ${p.poNo}`} kind="money" align="right" value={p.poValue} display={p.poValue ? rupees(p.poValue) : undefined} placeholder={canEdit ? 'Enter' : '—'} canEdit={canEdit} onCommit={(val) => onEditPo(v.vendor, p.poNo, 'poValue', val as number | null)} />
                      </td>
                      <td className={clsx(td, num)}>{money(p.workDone)}</td>
                      <td className={clsx(td, num, 'text-emerald-300')}>{rupees(p.paidBasic)}</td>
                      <PayableCell value={p.payable} />
                    </tr>
                  );
                })}
                <tr className={totalRow}>
                  <td className={td} colSpan={3}>Contractor total</td>
                  <td className={clsx(td, num, 'text-sky-300')}>{pct(v.progress)}</td>
                  <td className={clsx(td, num)}>{rupees(v.poValue)}</td>
                  <td className={clsx(td, num)}>{money(v.workDone)}</td>
                  <td className={clsx(td, num, 'text-emerald-300')}>{rupees(v.paidBasic)}</td>
                  <PayableCell value={v.payable} />
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* invoices & payments as in the PO report */}
        <div>
          <h4 className="mb-2 text-base font-bold uppercase tracking-wide text-slate-100">Invoices & payments</h4>
          <div className="overflow-x-auto rounded-xl border border-dark-600">
            <table className={tableCls}>
              <thead>
                <tr>{['PO No', 'Invoice no', 'Invoice date', 'Invoice basic value', 'Payment value', 'Payment date', 'Status', ...(canEdit ? [''] : [])].map((h, i) => <th key={i} className={clsx(th, (i === 3 || i === 4) && 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {v.pos.map((p) => p.lines.map((l, k) => (
                  <tr key={l.id} className="hover:bg-dark-800/60">
                    {k === 0 && (
                      <td rowSpan={p.lines.length} className={clsx(td, 'whitespace-nowrap bg-dark-850 align-middle font-mono font-semibold')}>
                        {poLabel(p.poNo).replace(/^PO /, '')}
                        {canEdit && <button onClick={() => onAddInvoice(v.vendor, p.poNo)} className="mt-1.5 flex items-center gap-1 rounded border border-dark-500 px-2 py-0.5 font-sans text-xs font-semibold text-slate-200 hover:border-solar-amber hover:text-solar-gold"><Plus className="h-3 w-3" />Invoice row</button>}
                      </td>
                    )}
                    <td className={clsx(td, 'whitespace-nowrap font-mono')}><Editable placeholder={canEdit && !hasInvoice(l) ? 'Double-click to enter' : '—'} label={`Invoice no (${p.poNo})`} value={l.invoiceNo} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'invoiceNo', String(val ?? ''))} /></td>
                    <td className={clsx(td, 'whitespace-nowrap font-mono')}><Editable label={`Invoice date ${l.invoiceNo}`} kind="date" allowEmpty value={l.invoiceDate} display={day(l.invoiceDate)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'invoiceDate', String(val ?? ''))} /></td>
                    <td className={clsx(td, num, 'min-w-[8.5rem]')}><Editable label={`Invoice basic value ${l.invoiceNo}`} kind="money" align="right" value={l.invoiceValue} display={money(l.invoiceValue)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'invoiceValue', val as number | null)} /></td>
                    <td className={clsx(td, num, 'min-w-[8.5rem] text-emerald-300')}><Editable label={`Payment value ${l.invoiceNo}`} kind="money" align="right" value={l.paymentValue} display={money(l.paymentValue)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'paymentValue', val as number | null)} /></td>
                    <td className={clsx(td, 'whitespace-nowrap font-mono')}><Editable label={`Payment date ${l.invoiceNo}`} kind="date" allowEmpty value={l.paymentDate} display={day(l.paymentDate)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'paymentDate', String(val ?? ''))} /></td>
                    <td className={td}><Editable label={`Status ${l.invoiceNo || p.poNo}`} value={isPaid(l.status) ? 'PAYMENT DONE' : 'WIP'} display={<Status s={l.status} />} canEdit={canEdit} options={[['PAYMENT DONE', 'Payment done'], ['WIP', 'Not paid (WIP)']]} onCommit={(val) => onEditLine(l.id, 'status', String(val))} /></td>
                    {canEdit && (
                      <td className={clsx(td, 'w-24 text-right')}>
                        {l.source === 'manual' && (confirmDel === l.id
                          ? <span className="inline-flex gap-1"><Button size="sm" variant="danger" onClick={async () => { await onDeleteLine(l.id); setConfirmDel(null); }}>Remove</Button><Button size="sm" variant="ghost" onClick={() => setConfirmDel(null)}>No</Button></span>
                          : <button aria-label={`Remove row ${l.invoiceNo || p.poNo}`} title={p.lines.length === 1 ? 'Remove this contract (added here)' : 'Remove this invoice row (added here)'} onClick={() => setConfirmDel(l.id)} className="rounded p-1 text-slate-500 hover:bg-dark-700 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>)}
                      </td>
                    )}
                  </tr>
                )))}
                <tr className={totalRow}>
                  <td className={td} colSpan={3}>Total · {lineCount} invoice{lineCount === 1 ? '' : 's'}</td>
                  <td className={clsx(td, num)}>{rupees(v.invoiced)}</td>
                  <td className={clsx(td, num, 'text-emerald-300')}>{rupees(v.paid)}</td>
                  <td className={td} colSpan={canEdit ? 3 : 2}>{!lineCount ? <span className="text-slate-300">No invoices yet</span> : v.notPaidInvoices ? <span className="text-amber-300">{v.notPaidInvoices} not yet paid: {rupees(v.notPaidValue)}</span> : <span className="text-emerald-300">All paid</span>}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function Status({ s }: { s: string }) {
  const paid = isPaid(s);
  return (
    <span className={clsx('inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-sm font-bold', paid ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300')}>
      {paid ? 'Payment done' : s ? `Not paid (${s})` : 'Not paid'}
    </span>
  );
}


/** One contract: its four figures and its work progress by activity bundle (contractor package, else Master Schedule section). */
function ContractBox({ vendor, anchor, n, p, links }: { vendor: string; anchor: string; n: number | null; p: PoGroup; links: PoLinks }) {
  const headingOf = (a: { activityId: string; section?: string; activityName?: string }) => headingFor(links, p, a);
  const bundles = bundlesOf(p, headingOf);
  const work = p.activities.length ? contractWorkLabel(contractorWork([p], links, new Map())) : poScopeHeading(p, links);
  return (
    <div className="rounded-lg border border-dark-600 bg-dark-900/40 p-3">
      <a href={`#${anchor}`} className="text-sm font-bold uppercase tracking-wide text-solar-gold hover:underline">{vendor}</a>
      {p.lines[0]?.source === 'package' && <span className="ml-2 rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-300">from Contractor packages · PO not issued</span>}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h5 className="text-base font-bold text-white">{n ? `Contract ${n}: ` : ''}<span className="text-solar-gold">{work}</span>{p.scope ? <span className="block text-sm font-semibold text-slate-300">{p.scope}</span> : null}</h5>
        <span className="font-mono text-sm text-slate-300">{poLabel(p.poNo)} · {p.poValue ? rupees(p.poValue) : 'PO value not entered'}</span>
      </div>
      <div className="mt-1.5 grid grid-cols-4 gap-2 text-center text-sm">
        {([['Work progress', p.progress, 'text-sky-300'], ['Invoiced', p.invoicedPct, 'text-amber-300'], ['Paid', p.paidPct, 'text-emerald-300'], ['Pending', p.pendingPct, 'text-rose-300']] as const).map(([l, val, c]) => (
          <div key={l} className="rounded-md bg-dark-900/70 px-1 py-1.5"><div className="text-xs font-bold uppercase text-slate-300">{l}</div><div className={clsx('font-mono text-lg font-bold', c)}>{pct(val)}</div></div>
        ))}
      </div>
      {bundles.length ? (
        <div className="mt-2.5 space-y-2">
          {bundles.map((b) => (
            <div key={b.heading} title={b.activities.map((a) => `${a.sNo} ${a.activityName} – ${Number(a.progressPercent) || 0}%`).join('\n')}>
              <div className="flex justify-between gap-2 text-sm text-slate-100">
                <span className="min-w-0 truncate font-semibold">{b.heading} <span className="font-mono font-normal text-slate-300">· S.No {snoListText(b.activities.map((a) => Number(a.sNo)))}</span></span>
                <span className="font-mono font-bold text-sky-300">{pct(b.progress)}</span>
              </div>
              <Progress value={b.progress} color="#38bdf8" height={8} />
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-sm italic text-slate-300">{p.progressFrom === 'entered' ? `Work progress entered: ${pct(p.progress)} (no activities linked)` : 'Not linked to Master Schedule activities — double-click “Work progress from” in this contractor’s table.'}</p>
      )}
    </div>
  );
}

function AddContract({ sections, onClose, onSave, busy, toast }: { sections: string[]; onClose: () => void; onSave: (c: ContractInput) => void; busy: boolean; toast: (m: string, kind?: 'ok' | 'err') => void }) {
  const [vendor, setVendor] = useState('');
  const [scope, setScope] = useState('');
  const [poNo, setPoNo] = useState('');
  const [poDate, setPoDate] = useState('');
  const [value, setValue] = useState('');
  const [snos, setSnos] = useState('');
  const [secs, setSecs] = useState<string[]>([]);
  const parsed = snos.trim() ? parseSnoList(snos) : [];
  const ok = !!vendor.trim() && !!scope.trim() && parsed !== null;
  return (
    <Modal open onClose={onClose} title="Add contract">
      <div className="space-y-3">
        <p className="text-sm text-slate-300">For work given to a contractor that is not (yet) in the PO report. It stays when a new report is imported. Invoices and payments are entered by double-click.</p>
        <Field label="Contractor"><Input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="e.g. GG ENGG CORP" /></Field>
        <Field label="Scope of work"><Input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="e.g. Statutory approvals & CEIG inspection" /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="PO No" hint="empty = PO not issued"><Input value={poNo} onChange={(e) => setPoNo(e.target.value)} /></Field>
          <Field label="PO date"><Input type="date" value={poDate} onChange={(e) => setPoDate(e.target.value)} /></Field>
          <Field label="PO value (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        </div>
        <Field label="Activities by S.No (Master Schedule)" hint="e.g. 126-138"><Input value={snos} onChange={(e) => setSnos(e.target.value)} className={parsed === null ? 'border-rose-500' : ''} /></Field>
        <Field label="Or whole sections">
          <div className="grid gap-1 sm:grid-cols-2">
            {sections.map((x) => (
              <label key={x} className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={secs.includes(x)} onChange={(e) => setSecs(e.target.checked ? [...secs, x] : secs.filter((y) => y !== x))} />{x}
              </label>
            ))}
          </div>
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={!ok} onClick={() => {
            const pv = value.trim() === '' ? null : Number(value.replace(/[,₹\s]/g, ''));
            if (pv != null && !(pv >= 0)) { toast('PO value must be an amount', 'err'); return; }
            onSave({ vendor: vendor.trim(), scope: scope.trim(), poNo: poNo.trim() || undefined, poDate: poDate || undefined, poValue: pv, sNos: parsed ?? [], sections: secs });
          }}><Plus className="h-4 w-4" />Add contract</Button>
        </div>
      </div>
    </Modal>
  );
}
