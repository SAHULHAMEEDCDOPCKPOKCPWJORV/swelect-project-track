'use client';
// CONTRACTOR & PAYMENTS — the contracts of the project (vendor + Master Schedule activities): graphs and the
// vendor-wise table (ContractBoard). Progress % comes live from the Master Schedule; PO value, invoiced and paid
// are entered by double-clicking. Balance = PO value − paid.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { HandCoins, Plus, Trash2, UserPlus, Wallet } from 'lucide-react';
import { useApp } from '../AppShell';
import { PageHeader } from '../Brand';
import { Button, Empty, Field, Input, Modal, Spinner } from '../ui';
import { api, type ContractsData, type PackageInput } from '@/lib/api';
import { parseSnoList, snoListText, type ContractPackage } from '@/lib/contracts';
import ContractBoard from './ContractBoard';
import ContractEntries from './ContractEntries';

export default function ContractsView() {
  const { project, activities: own, toast } = useApp();
  const [data, setData] = useState<ContractsData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // editing: an existing contract, or a new one ('vendor' = adding a new vendor, 'contract' = a contract, optionally for a given vendor)
  const [editing, setEditing] = useState<ContractPackage | { add: 'contract' | 'vendor'; vendor?: string } | null>(null);
  const [deleting, setDeleting] = useState<ContractPackage | null>(null);
  const [busy, setBusy] = useState(false);
  const pid = project?.id;
  const activities = data?.activities ?? own; // shared contracts: progress of all stations together

  const load = useCallback(async () => {
    if (!pid) return;
    try { setData(await api.contracts(pid)); setErr(null); } catch (e) { setErr((e as Error).message); }
  }, [pid]);
  useEffect(() => { setData(null); load(); }, [load]);
  // Shared contracts: their joint progress comes from the server, so read it again when the schedule changes
  const isShared = !!data?.shared;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (isShared) load(); }, [own]);

  const canEdit = !!data?.canEdit;
  const sections = useMemo(() => [...new Set(activities.map((a) => a.section))], [activities]);
  const run = async (f: () => Promise<ContractsData>, msg: string) => {
    setBusy(true);
    try { setData({ ...(await f()), canEdit: data?.canEdit }); toast(msg); return true; } catch (e) { toast((e as Error).message, 'err'); return false; } finally { setBusy(false); }
  };
  // Quick edits (amounts, contractor, contract value): shown at once, saved in the background, no pop-up.
  // If the save fails the old figures come back and the error is shown.
  const quick = async (change: (d: ContractsData) => ContractsData, f: () => Promise<ContractsData>) => {
    const before = data;
    if (before) setData(change(before));
    try { const fresh = await f(); setData((cur) => (cur ? { ...fresh, canEdit: cur.canEdit } : cur)); return true; }
    catch (e) { setData(before); toast((e as Error).message, 'err'); return false; }
  };
  const savePkg = (pkg: ContractPackage, patch: Partial<ContractPackage>) =>
    quick((d) => ({ ...d, packages: d.packages.map((x) => (x.id === pkg.id ? { ...x, ...patch } : x)) }), () => api.saveContractPackage(pid!, { ...pkg, ...patch }));

  if (!project) return <Empty icon={<Wallet className="h-8 w-8" />} title="Open a project first" text="Contractor & Payments shows the contracts of the open project." />;
  if (err) return <Empty icon={<Wallet className="h-8 w-8" />} title="Could not load Contractor & Payments" text={err} action={<Button variant="outline" onClick={load}>Try again</Button>} />;
  if (!data) return <Spinner label="Loading contracts…" />;
  const vendorCount = new Set(data.packages.map((p) => p.contractor.trim().toLowerCase()).filter(Boolean)).size;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Contractor & Payments"
        badge={`${data.packages.length} contract${data.packages.length === 1 ? '' : 's'} · ${vendorCount} vendor${vendorCount === 1 ? '' : 's'}`}
        subtitle={`${data.shared ? `${project.name} – contracts of this station and of the whole ${data.shared.group} site` : project.name} · progress % comes live from the Master Schedule · amounts in ₹`}
        right={canEdit ? <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setEditing({ add: 'vendor' })}><UserPlus className="h-4 w-4" />Add vendor</Button><Button onClick={() => setEditing({ add: 'contract' })}><Plus className="h-4 w-4" />Add contract</Button></div> : undefined}
      />

      {data.packages.length ? (
        <ContractBoard packages={data.packages} activities={activities} entries={data.payments} canEdit={canEdit}
          onPo={(eid, patch) => run(() => api.updateContractPayment(pid!, eid, patch), patch.paidOn !== undefined ? 'PO date saved' : 'PO no. saved')}
          onAmount={(pkg, field, v) => quick((d) => ({ ...d, packages: d.packages.map((x) => (x.id === pkg.id ? { ...x, [field]: v } : x)) }), () => api.setContractAmount(pid!, pkg.id, field, v))}
          onVendor={async (pkgs, vendor) => { for (const p of pkgs) if (!(await savePkg(p, { contractor: vendor.trim() }))) break; }}
          onEdit={(pkg) => setEditing(pkg)} onDelete={(pkg) => setDeleting(pkg)}
          onAdd={(add, vendor) => setEditing({ add, vendor })} />
      ) : null}
      {data.packages.length ? (
        <ContractEntries packages={data.packages} canEdit={canEdit} busy={busy}
          onAdd={(e) => run(() => api.addContractEntry(pid!, e), `${e.kind === 'po' ? 'PO' : e.kind === 'invoice' ? 'Invoice' : 'Payment'} added`)} />
      ) : (
        <Empty icon={<HandCoins className="h-8 w-8" />} title="No contracts yet" text="A contract is a vendor and the Master Schedule activities of its work. Its progress % comes from those activities; PO value, invoiced and paid are entered in the table." action={canEdit ? <div className="flex flex-wrap justify-center gap-2"><Button variant="outline" onClick={() => setEditing({ add: 'vendor' })}><UserPlus className="h-4 w-4" />Add vendor</Button><Button onClick={() => setEditing({ add: 'contract' })}><Plus className="h-4 w-4" />Add contract</Button></div> : undefined} />
      )}

      {editing && (
        <PackageEditor
          pkg={'add' in editing ? null : editing}
          mode={'add' in editing ? editing.add : 'contract'}
          presetVendor={'add' in editing ? editing.vendor : undefined}
          vendors={[...new Set(data.packages.map((p) => p.contractor.trim()).filter((v) => v && !/^n\/?a$/i.test(v)))]}
          sortNext={(data.packages.reduce((m, p) => Math.max(m, p.sort), 0) || 0) + 1}
          sections={sections}
          snoOf={(ids) => activities.filter((a) => ids.includes(a.activityId)).map((a) => Number(a.sNo))}
          onClose={() => setEditing(null)}
          onSave={async (input) => { if (await run(() => api.saveContractPackage(pid!, input), 'add' in editing && editing.add === 'vendor' ? `Vendor ${input.contractor} added` : 'Contract saved')) setEditing(null); }}
          busy={busy}
        />
      )}
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title="Delete contract?">
        {deleting && (
          <div className="space-y-4 text-sm text-slate-300">
            <p>
              <b className="text-white">{deleting.name}</b> ({deleting.contractor || 'vendor not entered'}) and its PO value, invoiced and paid amounts will be removed.
              The activities and their progress stay in the Master Schedule. This is recorded in Activity History.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
              <Button variant="danger" loading={busy} onClick={async () => { if (await run(() => api.deleteContractPackage(pid!, deleting.id), 'Contract deleted')) setDeleting(null); }}><Trash2 className="h-4 w-4" />Delete contract</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}


function PackageEditor({ pkg, mode = 'contract', presetVendor, vendors = [], sortNext, sections, snoOf, onClose, onSave, busy }: {
  pkg: ContractPackage | null; mode?: 'contract' | 'vendor'; presetVendor?: string; vendors?: string[];
  sortNext: number; sections: string[]; snoOf: (ids: string[]) => number[];
  onClose: () => void; onSave: (p: PackageInput) => void; busy: boolean;
}) {
  const newVendor = !pkg && mode === 'vendor';
  const [name, setName] = useState(pkg?.name ?? '');
  const [contractor, setContractor] = useState(pkg?.contractor ?? presetVendor ?? '');
  const [snos, setSnos] = useState(pkg ? snoListText(snoOf(pkg.activityIds)) : '');
  const [secs, setSecs] = useState<string[]>(pkg?.sections ?? []);
  const [value, setValue] = useState(pkg?.contractValue == null ? '' : String(pkg.contractValue));
  const [note, setNote] = useState(pkg?.note ?? '');
  const parsed = snos.trim() ? parseSnoList(snos) : [];
  const ok = !!name.trim() && parsed !== null && (!newVendor || !!contractor.trim()); // no activities is allowed (e.g. Bay work: N/A)
  const vendorField = (
    <Field label={newVendor ? 'Vendor name' : 'Vendor'} hint={newVendor ? 'The new vendor; then its first contract below' : 'Pick an existing vendor or type a new one'}>
      <Input value={contractor} onChange={(e) => setContractor(e.target.value)} placeholder="Contractor / agency name" list="contract-vendors" autoFocus={newVendor} aria-label="Vendor" />
      <datalist id="contract-vendors">{vendors.map((v) => <option key={v} value={v} />)}</datalist>
    </Field>
  );
  return (
    <Modal open onClose={onClose} title={pkg ? `Edit contract — ${pkg.name}` : newVendor ? 'Add vendor' : presetVendor ? `Add contract — ${presetVendor}` : 'Add contract'}>
      <div className="space-y-3">
        {newVendor && vendorField}
        <Field label={newVendor ? 'Contract (work of this vendor)' : 'Contract'}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Civil works" autoFocus={!newVendor} aria-label="Contract" /></Field>
        {!newVendor && vendorField}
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
        <Field label="PO value (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="As per work order" /></Field>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Work order no., terms…" /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={!ok} onClick={() => onSave({
            id: pkg?.id, sort: pkg?.sort ?? sortNext, name: name.trim(), contractor: contractor.trim(), sNos: parsed ?? [], sections: secs,
            contractValue: value.trim() === '' ? null : Number(value.replace(/[,₹\s]/g, '')), note: note.trim(),
          })}>{newVendor ? 'Save vendor' : 'Save contract'}</Button>
        </div>
      </div>
    </Modal>
  );
}
