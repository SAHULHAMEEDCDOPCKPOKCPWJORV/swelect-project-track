'use client';
// PURCHASE ORDERS BY CONTRACTOR — rows of the company "Project-wise PO report" for this project (matched by Project ID),
// one table per contractor, with a progress-based payment view: each PO is linked to its Master Schedule activities
// (S.No) or given an entered progress %, and
//   work done value         = PO value × progress %
//   payable as per progress = work done value − paid (invoice basic value of paid invoices)
import { useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { FileUp, Info, ReceiptText } from 'lucide-react';
import { Button, Empty, Modal, Progress } from '../ui';
import type { Activity, Project } from '@/lib/types';
import { isPaid, poByVendor, poTotals, readPoReport, type PoImportInfo, type PoLine, type PoLineInput, type PoLink, type PoLinks, type VendorSummary } from '@/lib/poReport';
import { lakhs, parseSnoList, pct, rupees, snoListText } from '@/lib/contracts';
import { Editable, Tile, num, tableCls, td, th, totalRow } from './contractsUi';
import { WorkPayBars, WorkPayCurve } from '../charts';
import { useApp } from '../AppShell';
import { contractorCurve } from '@/lib/poCurve';
import { todayIso } from '@/lib/calendar';

const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : s || '—');
const money = (n: number | null | undefined) => (n == null ? '—' : rupees(n));

export type PoField = 'vendor' | 'poNo' | 'poDate' | 'scope' | 'poValue';
export type LineField = 'invoiceNo' | 'invoiceDate' | 'invoiceValue' | 'paymentValue' | 'paymentDate' | 'status';
type EditPo = (vendor: string, poNo: string, field: PoField, value: string | number | null) => Promise<boolean>;
type EditLine = (lineId: string, field: LineField, value: string | number | null) => Promise<boolean>;

export default function PoContractors({ project, activities, lines, links, info, canEdit, onImport, onLink, onEditPo, onEditLine, toast }: {
  project: Project; activities: Activity[]; lines: PoLine[]; links: PoLinks; info: PoImportInfo | null; canEdit: boolean;
  onImport: (p: { fileName: string; projectCode: string; lines: PoLineInput[] }) => Promise<boolean>;
  onLink: (poNo: string, patch: { sNos?: number[] | null; manualPct?: number | null }) => Promise<boolean>;
  onEditPo: EditPo; onEditLine: EditLine;
  toast: (m: string, kind?: 'ok' | 'err') => void;
}) {
  const vendors = useMemo(() => poByVendor(lines, links, activities), [lines, links, activities]);
  const t = useMemo(() => poTotals(vendors), [vendors]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ fileName: string; sheet: string; lines: PoLineInput[]; totalRows: number } | null>(null);
  const [busy, setBusy] = useState(false);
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
        {importBtn}
      </div>

      {!code && <Empty icon={<ReceiptText className="h-8 w-8" />} title="No company Project ID" text="Enter the company Project ID (e.g. S001PR0195) in the project details; the PO report rows are matched by it." />}
      {code && !lines.length && <Empty icon={<ReceiptText className="h-8 w-8" />} title="No purchase orders yet" text={`Import the Project-wise PO report (Excel). Only the rows with Project ID ${code} are taken.`} action={importBtn ?? undefined} />}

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
          <section className="rounded-2xl border border-dark-700 bg-dark-850">
            <header className="border-b border-dark-700/70 px-5 py-3.5">
              <h3 className="text-xl font-bold text-white">Actual work progress vs invoiced vs paid vs pending — by contractor</h3>
              <p className="mt-0.5 text-sm text-slate-300">% of each contractor&apos;s PO value. Pending payment = work done − paid (payable as per work progress). A Paid bar taller than the Work progress bar means payment is ahead of the work.</p>
            </header>
            <div className="p-4">
              <WorkPayBars data={vendors.map((v) => ({ name: v.vendor.split(/\s+/).slice(0, 2).join(' '), work: v.progress, invoiced: v.invoicedPct ?? 0, paid: v.paidPct ?? 0, pending: v.payable == null || !(v.poValue > 0) ? null : Math.round((Math.max(0, v.payable) / v.poValue) * 1000) / 10 }))} />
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

          {vendors.map((v, i) => <VendorCard key={v.vendor} n={i + 1} anchor={`po-${i}`} v={v} links={links} canEdit={canEdit} onLink={onLink} onEditPo={onEditPo} onEditLine={onEditLine} toast={toast} />)}
        </>
      )}

      <Modal open={!!pending} onClose={() => setPending(null)} title="Import PO report?">
        {pending && (
          <div className="space-y-4 text-base text-slate-200">
            <p>
              <b className="text-white">{pending.fileName}</b> (sheet “{pending.sheet}”): <b className="text-white">{pending.lines.length}</b> of {pending.totalRows} rows have Project ID <b className="font-mono text-solar-gold">{code}</b> —{' '}
              {new Set(pending.lines.map((l) => l.poNo)).size} POs, {new Set(pending.lines.map((l) => l.vendor)).size} contractors.
            </p>
            <p className="text-sm text-slate-300">They replace the {lines.length} PO rows now on this page. The S.No linked to each PO and entered progress % are kept; figures changed here by double-click are replaced by the report&apos;s. Recorded in Activity History.</p>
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

function VendorCard({ n, anchor, v, links, canEdit, onLink, onEditPo, onEditLine, toast }: {
  n: number; anchor: string; v: VendorSummary; links: PoLinks; canEdit: boolean;
  onLink: (poNo: string, patch: { sNos?: number[] | null; manualPct?: number | null }) => Promise<boolean>;
  onEditPo: EditPo; onEditLine: EditLine; toast: (m: string, kind?: 'ok' | 'err') => void;
}) {
  const lineCount = v.pos.reduce((s, p) => s + p.lines.length, 0);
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
          <p className="mt-1 text-base text-slate-200">{v.pos.length} PO{v.pos.length === 1 ? '' : 's'} · {v.invoices} invoice{v.invoices === 1 ? '' : 's'} · PO value <b className="font-mono">{rupees(v.poValue)}</b></p>
          {canEdit && <p className="mt-0.5 text-sm text-slate-300">Double-click any value in the tables to change it (Enter saves, Esc cancels). “Work progress from” takes Master Schedule S.No, e.g. 86-96.</p>}
        </div>
        <div className="grid min-w-[22rem] flex-1 gap-3 sm:grid-cols-3">
          <Bar label="Work progress" value={v.progress} color="#38bdf8" text="text-sky-300" />
          <Bar label="Invoiced" value={v.invoicedPct} color="#fbbf24" text="text-amber-300" />
          <Bar label="Paid" value={v.paidPct} color="#34d399" text="text-emerald-300" />
        </div>
      </header>

      <div className="space-y-4 p-4 sm:p-5">
        <WorkPayBlock v={v} n={n} />

        {/* work progress based payment, one row per PO */}
        <div>
          <h4 className="mb-2 text-base font-bold uppercase tracking-wide text-slate-100">Work progress based payment</h4>
          <div className="overflow-x-auto rounded-xl border border-dark-600">
            <table className={tableCls}>
              <thead>
                <tr>{['PO No / date', 'Scope of work', 'Work progress from', 'Work progress %', 'PO value', 'Work done value', 'Paid', 'Payable as per work progress'].map((h, i) => <th key={h} className={clsx(th, i >= 3 && 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {v.pos.map((p) => {
                  const link: PoLink | undefined = links[p.poNo];
                  const snos = (link?.activityIds?.length ? p.activities.map((a) => Number(a.sNo)) : []);
                  return (
                    <tr key={p.poNo} className="hover:bg-dark-800/60">
                      <td className={clsx(td, 'whitespace-nowrap font-mono')}>
                        <Editable label={`PO No ${p.poNo}`} value={p.poNo} canEdit={canEdit} className="font-semibold" onCommit={(val) => { if (String(val ?? '').trim()) return onEditPo(v.vendor, p.poNo, 'poNo', String(val)); }} />
                        <Editable label={`PO date of ${p.poNo}`} kind="date" allowEmpty value={p.poDate} display={day(p.poDate)} canEdit={canEdit} className="text-sm text-slate-300" onCommit={(val) => onEditPo(v.vendor, p.poNo, 'poDate', String(val ?? ''))} />
                      </td>
                      <td className={clsx(td, 'min-w-[170px] max-w-[260px] whitespace-normal')}>
                        <Editable label={`Scope of work of ${p.poNo}`} value={p.scope} canEdit={canEdit} onCommit={(val) => onEditPo(v.vendor, p.poNo, 'scope', String(val ?? ''))} />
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
                        <Editable label={`PO value of ${p.poNo}`} kind="money" align="right" value={p.poValue} display={rupees(p.poValue)} canEdit={canEdit} onCommit={(val) => onEditPo(v.vendor, p.poNo, 'poValue', val as number | null)} />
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
                <tr>{['PO No', 'Invoice no', 'Invoice date', 'Invoice basic value', 'Payment value', 'Payment date', 'Status'].map((h, i) => <th key={h} className={clsx(th, (i === 3 || i === 4) && 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {v.pos.map((p) => p.lines.map((l, k) => (
                  <tr key={l.id} className="hover:bg-dark-800/60">
                    {k === 0 && <td rowSpan={p.lines.length} className={clsx(td, 'whitespace-nowrap bg-dark-850 align-middle font-mono font-semibold')}>{p.poNo}</td>}
                    <td className={clsx(td, 'whitespace-nowrap font-mono')}><Editable label={`Invoice no (${p.poNo})`} value={l.invoiceNo} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'invoiceNo', String(val ?? ''))} /></td>
                    <td className={clsx(td, 'whitespace-nowrap font-mono')}><Editable label={`Invoice date ${l.invoiceNo}`} kind="date" allowEmpty value={l.invoiceDate} display={day(l.invoiceDate)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'invoiceDate', String(val ?? ''))} /></td>
                    <td className={clsx(td, num, 'min-w-[8.5rem]')}><Editable label={`Invoice basic value ${l.invoiceNo}`} kind="money" align="right" value={l.invoiceValue} display={money(l.invoiceValue)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'invoiceValue', val as number | null)} /></td>
                    <td className={clsx(td, num, 'min-w-[8.5rem] text-emerald-300')}><Editable label={`Payment value ${l.invoiceNo}`} kind="money" align="right" value={l.paymentValue} display={money(l.paymentValue)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'paymentValue', val as number | null)} /></td>
                    <td className={clsx(td, 'whitespace-nowrap font-mono')}><Editable label={`Payment date ${l.invoiceNo}`} kind="date" allowEmpty value={l.paymentDate} display={day(l.paymentDate)} canEdit={canEdit} onCommit={(val) => onEditLine(l.id, 'paymentDate', String(val ?? ''))} /></td>
                    <td className={td}><Editable label={`Status ${l.invoiceNo}`} value={isPaid(l.status) ? 'PAYMENT DONE' : 'WIP'} display={<Status s={l.status} />} canEdit={canEdit} options={[['PAYMENT DONE', 'Payment done'], ['WIP', 'Not paid (WIP)']]} onCommit={(val) => onEditLine(l.id, 'status', String(val))} /></td>
                  </tr>
                )))}
                <tr className={totalRow}>
                  <td className={td} colSpan={3}>Total · {lineCount} invoice{lineCount === 1 ? '' : 's'}</td>
                  <td className={clsx(td, num)}>{rupees(v.invoiced)}</td>
                  <td className={clsx(td, num, 'text-emerald-300')}>{rupees(v.paid)}</td>
                  <td className={td} colSpan={2}>{v.notPaidInvoices ? <span className="text-amber-300">{v.notPaidInvoices} not yet paid: {rupees(v.notPaidValue)}</span> : <span className="text-emerald-300">All paid</span>}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function Bar({ label, value, color, text }: { label: string; value: number | null; color: string; text: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between gap-2 whitespace-nowrap text-base font-semibold text-slate-100"><span>{label}</span><span className={clsx('font-mono', text)}>{pct(value)}</span></div>
      <Progress value={Math.min(100, value ?? 0)} color={color} height={10} />
    </div>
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

/** Work vs payment S-curve of one contractor, with today's figures beside it. */
function WorkPayBlock({ v, n }: { v: VendorSummary; n: number }) {
  const { cal } = useApp();
  const today = todayIso();
  const c = useMemo(() => contractorCurve(v, cal, today), [v, cal, today]);
  const fig = (label: string, value: number | null, tone: string, sub?: string) => (
    <div className="rounded-lg border border-dark-600 bg-dark-900/60 px-3 py-2">
      <div className="text-sm font-bold uppercase tracking-wide text-slate-200">{label}</div>
      <div className={clsx('font-mono text-xl font-bold', tone)}>{pct(value)}</div>
      {sub && <div className="text-xs text-slate-300">{sub}</div>}
    </div>
  );
  return (
    <div className="rounded-xl border border-dark-600 bg-dark-900/30 p-3 sm:p-4">
      <h4 className="mb-1 text-base font-bold uppercase tracking-wide text-slate-100">S-curve — work progress vs invoiced vs paid vs pending</h4>
      <p className="mb-3 text-sm text-slate-300">All lines are cumulative % of the PO value. Work from the linked Master Schedule activities; invoiced by invoice date; paid by payment date.</p>
      <div className="grid gap-4 lg:grid-cols-[1fr_13rem]">
        <div className="min-w-0">
          <WorkPayCurve data={c.points} today={today} id={`wp${n}`} />
          {!c.hasWork && <p className="mt-1 text-sm text-amber-300">No work progress yet: link the PO to Master Schedule S.No (double-click “Work progress from”) to draw the work curve.</p>}
        </div>
        <div className="grid grid-cols-2 content-start gap-2 lg:grid-cols-1">
          {fig('Planned work', c.plannedToday, 'text-cyan-300', 'as on today')}
          {fig('Work progress', c.workToday, 'text-sky-300', 'as on today')}
          {fig('Invoiced', c.invoicedToday, 'text-amber-300')}
          {fig('Paid', c.paidToday, 'text-emerald-300')}
          {fig('Pending payment', c.pendingToday, 'text-rose-300', v.payable != null && v.payable > 0 ? rupees(v.payable) : undefined)}
          {c.gap != null && (
            <div className={clsx('col-span-2 rounded-lg border px-3 py-2 text-sm font-semibold lg:col-span-1', c.gap >= 0 ? 'border-solar-amber/40 bg-solar-amber/10 text-solar-gold' : 'border-rose-500/40 bg-rose-500/10 text-rose-300')}>
              {c.gap >= 0 ? `Work is ${c.gap.toFixed(1)} points ahead of payment` : `Payment is ${(-c.gap).toFixed(1)} points ahead of work`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
