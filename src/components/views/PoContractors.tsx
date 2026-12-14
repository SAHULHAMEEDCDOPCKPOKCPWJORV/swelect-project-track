'use client';
// PURCHASE ORDERS BY CONTRACTOR — rows of the company "Project-wise PO report" for this project (matched by Project ID),
// shown as the management overview (graphs, contractor × heading cards, one detail table per contractor).
// Progress comes from the Master Schedule (linked S.No, else the PO's work heading); import and "Add contract" are here.
//   work done value         = PO value × progress %
//   payable as per progress = work done value − paid (invoice basic value of paid invoices)
import { useMemo, useRef, useState } from 'react';
import { FileUp, Info, Plus, ReceiptText } from 'lucide-react';
import { Button, Empty, Field, Input, Modal } from '../ui';
import type { Activity, Project } from '@/lib/types';
import { NO_PO_PREFIX, poByVendor, readPoReport, type PoImportInfo, type PoLine, type PoLineInput, type PoLinks } from '@/lib/poReport';
import { parseSnoList } from '@/lib/contracts';
import ContractOverview from './ContractOverview';

const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : s || '—');

export type PoField = 'vendor' | 'poNo' | 'poDate' | 'scope' | 'poValue';
export type LineField = 'invoiceNo' | 'invoiceDate' | 'invoiceValue' | 'paymentValue' | 'paymentDate' | 'status';

/** "PO 4500018382", or "PO not issued" for a contract entered without a PO number. */
export const poLabel = (poNo: string) => (poNo.startsWith(NO_PO_PREFIX) ? 'PO not issued' : `PO ${poNo}`);

export interface ContractInput { vendor: string; poNo?: string; poDate?: string; scope: string; poValue?: number | null; sNos?: number[]; sections?: string[] }

export default function PoContractors({ project, activities, lines, links, info, canEdit, onImport, toast, onAddContract }: {
  onAddContract: (c: ContractInput) => Promise<boolean>;
  project: Project; activities: Activity[]; lines: PoLine[]; links: PoLinks; info: PoImportInfo | null; canEdit: boolean;
  onImport: (p: { fileName: string; projectCode: string; lines: PoLineInput[] }) => Promise<boolean>;
  toast: (m: string, kind?: 'ok' | 'err') => void;
}) {
  const vendors = useMemo(() => poByVendor(lines, links, activities), [lines, links, activities]);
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
          <div className="mt-0.5 text-sm text-slate-300">Work done value = PO value × work progress %. Payable as per work progress = work done value − paid (invoice basic value). Work progress comes live from the Master Schedule: the activities linked to each PO, or, when none are linked, all activities of the PO's work heading.</div>
        </div>
        <div className="flex flex-wrap gap-2">{importBtn}{addBtn}</div>
      </div>

      {!code && <Empty icon={<ReceiptText className="h-8 w-8" />} title="No company Project ID" text="Enter the company Project ID (e.g. S001PR0195) in the project details; the PO report rows are matched by it." />}
      {code && !lines.length && <Empty icon={<ReceiptText className="h-8 w-8" />} title="No purchase orders yet" text={`Import the Project-wise PO report (Excel). Only the rows with Project ID ${code} are taken. A contract without a PO in the report can be added with “Add contract”.`} action={importBtn ?? undefined} />}

      {lines.length > 0 && (
        <ContractOverview vendors={vendors} links={links} />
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
