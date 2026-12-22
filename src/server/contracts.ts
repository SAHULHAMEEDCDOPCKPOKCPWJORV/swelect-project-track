// Storage for Contractor & Payments: tables swelect_contract_packages and swelect_contract_payments
// (one row per package, one row per payment, so two people entering payments at once never overwrite each other).
import { randomUUID } from 'node:crypto';
import type { ActivityValue, ContractPackage, ContractPayment } from '@/lib/contracts';
import type { PoImportInfo, PoLine, PoLineInput, PoLinks } from '@/lib/poReport';
import { getSetting, remove, select, setSetting, upsert, type Row } from './db';

const PKG = 'swelect_contract_packages';
const PAY = 'swelect_contract_payments';

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? safeJson(v, []) : []);
const obj = (v: unknown): Record<string, ActivityValue> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, ActivityValue>) : typeof v === 'string' ? safeJson(v, {}) : {});
function safeJson<T>(s: string, d: T): T { try { return JSON.parse(s) as T; } catch { return d; } }
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

const toPkg = (r: Row): ContractPackage => ({
  id: String(r.id), projectId: String(r.project_id), sort: Number(r.sort) || 0, name: String(r.name ?? ''), contractor: String(r.contractor ?? ''),
  activityIds: arr(r.activity_ids), sections: arr(r.sections), contractValue: num(r.contract_value), invoiced: num(r.invoiced), eligible: num(r.eligible), paid: num(r.paid),
  values: obj(r.activity_values), note: String(r.note ?? ''), updatedAt: r.updated_at ?? undefined, updatedBy: r.updated_by ?? undefined,
});
const fromPkg = (p: ContractPackage, by: string): Row => ({
  id: p.id, project_id: p.projectId, sort: p.sort, name: p.name, contractor: p.contractor, activity_ids: p.activityIds, sections: p.sections,
  contract_value: p.contractValue, invoiced: p.invoiced ?? null, eligible: p.eligible ?? null, paid: p.paid ?? null, activity_values: p.values ?? {}, note: p.note, updated_at: new Date().toISOString(), updated_by: by,
});
const toPay = (r: Row): ContractPayment => ({
  id: String(r.id), packageId: String(r.package_id), projectId: String(r.project_id), paidOn: String(r.paid_on ?? ''), ref: String(r.ref ?? ''),
  amount: Number(r.amount) || 0, note: String(r.note ?? ''), kind: r.kind === 'po' || r.kind === 'invoice' ? r.kind : 'payment', createdAt: r.created_at ?? undefined, createdBy: r.created_by ?? undefined,
});

export async function listPackages(projectId: string): Promise<ContractPackage[]> {
  return (await select(PKG, { eq: { project_id: projectId }, limit: 500 })).map(toPkg).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}
export async function getPackage(id: string): Promise<ContractPackage | null> {
  const r = (await select(PKG, { eq: { id }, limit: 1 }))[0];
  return r ? toPkg(r) : null;
}
export async function savePackage(p: ContractPackage, by: string) {
  await upsert(PKG, [fromPkg(p, by)]);
}
export async function deletePackage(id: string) {
  if (!id) return; // never a delete without a key
  await remove(PAY, { package_id: id });
  await remove(PKG, { id });
}

export async function listPayments(projectId: string): Promise<ContractPayment[]> {
  return (await select(PAY, { eq: { project_id: projectId }, limit: 5000 })).map(toPay).sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id.localeCompare(b.id));
}
export async function getPayment(id: string): Promise<ContractPayment | null> {
  const r = (await select(PAY, { eq: { id }, limit: 1 }))[0];
  return r ? toPay(r) : null;
}
export async function addPayment(p: Omit<ContractPayment, 'id' | 'createdAt' | 'createdBy'>, by: string): Promise<ContractPayment> {
  const row = { id: randomUUID(), package_id: p.packageId, project_id: p.projectId, paid_on: p.paidOn || null, ref: p.ref, amount: p.amount, note: p.note, kind: p.kind ?? 'payment', created_at: new Date().toISOString(), created_by: by };
  await upsert(PAY, [row]);
  return toPay(row);
}
export async function updatePayment(p: ContractPayment) {
  await upsert(PAY, [{ id: p.id, package_id: p.packageId, project_id: p.projectId, paid_on: p.paidOn || null, ref: p.ref, amount: p.amount, note: p.note, kind: p.kind ?? 'payment', created_at: p.createdAt ?? new Date().toISOString(), created_by: p.createdBy ?? null }]);
}
export async function deletePayment(id: string) {
  if (!id) return;
  await remove(PAY, { id });
}
export const newPackageId = () => `CP-${randomUUID().slice(0, 8).toUpperCase()}`;

// ───────── purchase orders & invoices from the PO report (table swelect_contract_po_lines) ─────────

const PO = 'swelect_contract_po_lines';
const toPo = (r: Row): PoLine => ({
  id: String(r.id), projectId: String(r.project_id), lineNo: Number(r.line_no) || 0, vendor: String(r.vendor ?? ''), poNo: String(r.po_no ?? ''),
  poDate: String(r.po_date ?? ''), scope: String(r.scope ?? ''), poValue: num(r.po_value), invoiceNo: String(r.invoice_no ?? ''),
  invoiceDate: String(r.invoice_date ?? ''), invoiceValue: num(r.invoice_value), paymentValue: num(r.payment_value),
  paymentDate: String(r.payment_date ?? ''), status: String(r.status ?? ''), source: r.source === 'manual' ? 'manual' : 'report',
});
export async function listPoLines(projectId: string): Promise<PoLine[]> {
  return (await select(PO, { eq: { project_id: projectId }, limit: 5000 })).map(toPo).sort((a, b) => a.lineNo - b.lineNo);
}
const infoKey = (projectId: string) => `contracts.poImport.${projectId}`;
export async function getPoImportInfo(projectId: string): Promise<PoImportInfo | null> {
  return (await getSetting<PoImportInfo | null>(infoKey(projectId), null)) ?? null;
}
/** Replaces this project's PO report rows with the rows of a newly imported report (contracts entered in the app are kept). */
export async function replacePoLines(projectId: string, lines: PoLineInput[], info: PoImportInfo) {
  if (!projectId) return;
  await remove(PO, { project_id: projectId, source: 'report' });
  await upsert(PO, lines.map((l, i) => ({
    id: randomUUID(), project_id: projectId, line_no: i + 1, source: 'report', vendor: l.vendor, po_no: l.poNo, po_date: l.poDate, scope: l.scope, po_value: l.poValue,
    invoice_no: l.invoiceNo, invoice_date: l.invoiceDate, invoice_value: l.invoiceValue, payment_value: l.paymentValue, payment_date: l.paymentDate,
    status: l.status, imported_at: info.importedAt, imported_by: info.importedBy,
  })));
  await setSetting(infoKey(projectId), info);
}
const linksKey = (projectId: string) => `contracts.poLinks.${projectId}`;
export async function getPoLinks(projectId: string): Promise<PoLinks> {
  return (await getSetting<PoLinks>(linksKey(projectId), {})) ?? {};
}
export async function setPoLinks(projectId: string, links: PoLinks) {
  await setSetting(linksKey(projectId), links);
}
/** Changes fields of some PO lines of this project (the other fields are kept as they are). */
export async function patchPoLines(projectId: string, ids: string[], patch: Row) {
  if (!projectId || !ids.length) return;
  const rows = (await select(PO, { eq: { project_id: projectId }, limit: 5000 })).filter((r) => ids.includes(String(r.id)));
  await upsert(PO, rows.map((r) => ({ ...r, ...patch })));
}
/** Adds a row entered in the app (a contract without a PO in the report, or another invoice row of a PO). */
export async function addManualPoLine(projectId: string, l: PoLineInput, by: string): Promise<string> {
  const id = randomUUID();
  const lineNo = 1000 + (await select(PO, { eq: { project_id: projectId }, limit: 5000 })).length;
  await upsert(PO, [{
    id, project_id: projectId, line_no: lineNo, source: 'manual', vendor: l.vendor, po_no: l.poNo, po_date: l.poDate, scope: l.scope, po_value: l.poValue,
    invoice_no: l.invoiceNo, invoice_date: l.invoiceDate, invoice_value: l.invoiceValue, payment_value: l.paymentValue, payment_date: l.paymentDate,
    status: l.status, imported_at: new Date().toISOString(), imported_by: by,
  }]);
  return id;
}
export async function deletePoLine(projectId: string, id: string) {
  if (!projectId || !id) return;
  await remove(PO, { project_id: projectId, id, source: 'manual' });
}
