// Contract & vendor board (top of Contractor & Payments).
//   PO value, Invoiced, Paid — entered per contract on the page (double-click); nothing is filled in automatically.
//   Balance = PO value − Paid (shown only when the PO value is entered).
//   Progress % — from the Master Schedule: the contract's activities, weighted by their weightage
//   (the same weights as the project progress); a plain average if the activities carry no weightage.
import type { Activity } from './types';
import { packageActivities, type ContractPackage } from './contracts';

export interface BoardRow {
  pkg: ContractPackage;
  vendor: string;
  sNos: number[];
  progressPct: number | null;
  po: number | null;
  invoiced: number | null;
  paid: number | null;
  balance: number | null;
}
export interface VendorRow {
  vendor: string;
  rows: BoardRow[];
  progressPct: number | null;
  po: number | null;
  invoiced: number | null;
  paid: number | null;
  balance: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Weighted progress of a set of activities (weightage; plain average when no weights). null when there are none. */
export function weightedProgress(acts: Activity[]): number | null {
  if (!acts.length) return null;
  const w = acts.reduce((s, a) => s + (a.weightage > 0 ? a.weightage : 0), 0);
  const p = (a: Activity) => Math.min(100, Math.max(0, Number(a.progressPercent) || 0));
  const v = w > 0 ? acts.reduce((s, a) => s + p(a) * (a.weightage > 0 ? a.weightage : 0), 0) / w : acts.reduce((s, a) => s + p(a), 0) / acts.length;
  return round2(v);
}

/** Sum of the entered amounts; null when none is entered. */
const sumOrNull = (xs: (number | null | undefined)[]) => {
  const got = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return got.length ? round2(got.reduce((s, x) => s + x, 0)) : null;
};
const balanceOf = (po: number | null, paid: number | null) => (po == null ? null : round2(po - (paid ?? 0)));

export function boardRow(pkg: ContractPackage, acts: Activity[]): BoardRow {
  const list = packageActivities(pkg, acts);
  const po = pkg.contractValue ?? null, paid = pkg.paid ?? null;
  return {
    pkg, vendor: pkg.contractor.trim() || 'Not entered', sNos: list.map((a) => Number(a.sNo)),
    progressPct: weightedProgress(list), po, invoiced: pkg.invoiced ?? null, paid, balance: balanceOf(po, paid),
  };
}

const vendorKey = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(llp|pvt|ltd|private|limited)\b/g, '').trim();

/** Contracts grouped by vendor, in the order the vendors first appear. */
export function byVendor(rows: BoardRow[], acts: Activity[]): VendorRow[] {
  const groups = new Map<string, BoardRow[]>();
  for (const r of rows) {
    const k = vendorKey(r.vendor) || r.vendor;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((rs) => {
    const ids = new Set(rs.flatMap((r) => packageActivities(r.pkg, acts).map((a) => a.activityId)));
    const po = sumOrNull(rs.map((r) => r.po)), paid = sumOrNull(rs.map((r) => r.paid));
    return {
      vendor: rs[0].vendor, rows: rs, progressPct: weightedProgress(acts.filter((a) => ids.has(a.activityId))),
      po, invoiced: sumOrNull(rs.map((r) => r.invoiced)), paid, balance: balanceOf(po, paid),
    };
  });
}

export function boardTotals(rows: BoardRow[], acts: Activity[]) {
  const ids = new Set(rows.flatMap((r) => packageActivities(r.pkg, acts).map((a) => a.activityId)));
  const po = sumOrNull(rows.map((r) => r.po)), paid = sumOrNull(rows.map((r) => r.paid));
  return {
    progressPct: weightedProgress(acts.filter((a) => ids.has(a.activityId))),
    po, invoiced: sumOrNull(rows.map((r) => r.invoiced)), paid, balance: balanceOf(po, paid),
    withPo: rows.filter((r) => r.po != null).length,
  };
}
