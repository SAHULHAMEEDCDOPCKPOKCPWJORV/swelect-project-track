// Storage for Contractor & Payments: tables swelect_contract_packages and swelect_contract_payments
// (one row per package, one row per payment, so two people entering payments at once never overwrite each other).
import { randomUUID } from 'node:crypto';
import type { ContractPackage, ContractPayment } from '@/lib/contracts';
import { remove, select, upsert, type Row } from './db';

const PKG = 'swelect_contract_packages';
const PAY = 'swelect_contract_payments';

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? safeJson(v, []) : []);
const obj = (v: unknown): Record<string, number> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, number>) : typeof v === 'string' ? safeJson(v, {}) : {});
function safeJson<T>(s: string, d: T): T { try { return JSON.parse(s) as T; } catch { return d; } }
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

const toPkg = (r: Row): ContractPackage => ({
  id: String(r.id), projectId: String(r.project_id), sort: Number(r.sort) || 0, name: String(r.name ?? ''), contractor: String(r.contractor ?? ''),
  activityIds: arr(r.activity_ids), sections: arr(r.sections), contractValue: num(r.contract_value), retentionPct: num(r.retention_pct) ?? 0,
  weights: obj(r.weights), note: String(r.note ?? ''), updatedAt: r.updated_at ?? undefined, updatedBy: r.updated_by ?? undefined,
});
const fromPkg = (p: ContractPackage, by: string): Row => ({
  id: p.id, project_id: p.projectId, sort: p.sort, name: p.name, contractor: p.contractor, activity_ids: p.activityIds, sections: p.sections,
  contract_value: p.contractValue, retention_pct: p.retentionPct, weights: p.weights, note: p.note, updated_at: new Date().toISOString(), updated_by: by,
});
const toPay = (r: Row): ContractPayment => ({
  id: String(r.id), packageId: String(r.package_id), projectId: String(r.project_id), paidOn: String(r.paid_on ?? ''), ref: String(r.ref ?? ''),
  amount: Number(r.amount) || 0, note: String(r.note ?? ''), createdAt: r.created_at ?? undefined, createdBy: r.created_by ?? undefined,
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
  const row = { id: randomUUID(), package_id: p.packageId, project_id: p.projectId, paid_on: p.paidOn, ref: p.ref, amount: p.amount, note: p.note, created_at: new Date().toISOString(), created_by: by };
  await upsert(PAY, [row]);
  return toPay(row);
}
export async function updatePayment(p: ContractPayment) {
  await upsert(PAY, [{ id: p.id, package_id: p.packageId, project_id: p.projectId, paid_on: p.paidOn, ref: p.ref, amount: p.amount, note: p.note, created_at: p.createdAt ?? new Date().toISOString(), created_by: p.createdBy ?? null }]);
}
export async function deletePayment(id: string) {
  if (!id) return;
  await remove(PAY, { id });
}
export const newPackageId = () => `CP-${randomUUID().slice(0, 8).toUpperCase()}`;
