// Contract & vendor board (top of Contractor & Payments).
//   PO value, Invoiced, Paid — entered per contract on the page (double-click); nothing is filled in automatically.
//   Balance = PO value − Paid (shown only when the PO value is entered).
//   Work done value = PO value × progress % (graph only): what the work actually done is worth.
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
  /** value of the work actually done = PO value × progress % (null until the PO value is entered) */
  workDone: number | null;
  /** payable now as per the payment terms (entered) */
  eligible: number | null;
  invoiced: number | null;
  paid: number | null;
  balance: number | null;
}
export interface VendorRow {
  vendor: string;
  rows: BoardRow[];
  progressPct: number | null;
  po: number | null;
  workDone: number | null;
  /** payable now as per the payment terms (entered) */
  eligible: number | null;
  invoiced: number | null;
  paid: number | null;
  balance: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Weighted progress of a set of activities (weightage; plain average when no weights). null when there are none. */
export function weightedProgress(all: Activity[]): number | null {
  const acts = all.filter((a) => !a.notApplicable); // NA activities are not counted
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
const workDoneOf = (po: number | null, progress: number | null) => (po == null ? null : round2((po * (progress ?? 0)) / 100));
const balanceOf = (po: number | null, paid: number | null) => (po == null ? null : round2(po - (paid ?? 0)));

export function boardRow(pkg: ContractPackage, acts: Activity[]): BoardRow {
  const list = packageActivities(pkg, acts);
  const po = pkg.contractValue ?? null, paid = pkg.paid ?? null;
  return {
    pkg, vendor: pkg.contractor.trim() || 'Not entered', sNos: list.map((a) => Number(a.sNo)),
    progressPct: weightedProgress(list), po, workDone: workDoneOf(po, weightedProgress(list)), eligible: pkg.eligible ?? null, invoiced: pkg.invoiced ?? null, paid, balance: balanceOf(po, paid),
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
      po, workDone: sumOrNull(rs.map((r) => r.workDone)), eligible: sumOrNull(rs.map((r) => r.eligible)), invoiced: sumOrNull(rs.map((r) => r.invoiced)), paid, balance: balanceOf(po, paid),
    };
  });
}

export function boardTotals(rows: BoardRow[], acts: Activity[]) {
  const ids = new Set(rows.flatMap((r) => packageActivities(r.pkg, acts).map((a) => a.activityId)));
  const po = sumOrNull(rows.map((r) => r.po)), paid = sumOrNull(rows.map((r) => r.paid));
  return {
    progressPct: weightedProgress(acts.filter((a) => ids.has(a.activityId))),
    po, workDone: sumOrNull(rows.map((r) => r.workDone)), eligible: sumOrNull(rows.map((r) => r.eligible)), invoiced: sumOrNull(rows.map((r) => r.invoiced)), paid, balance: balanceOf(po, paid),
    withPo: rows.filter((r) => r.po != null).length,
  };
}

/**
 * Short ₹ amount for graphs and tiles: below ₹1,000 as is (₹950), below ₹1 lakh in thousands (₹1k … ₹99k),
 * from ₹1 lakh in lakhs (₹1L, ₹1.25L … ₹99.5L), from ₹1 crore in crores (₹1Cr, ₹2.4Cr).
 */
export function shortRupees(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−' : '';
  const a = Math.abs(v);
  const fmt = (n: number, d: number) => n.toLocaleString('en-IN', { maximumFractionDigits: d });
  if (a < 1000) return `${sign}₹${fmt(Math.round(a), 0)}`;
  const k = Math.round((a / 1e3) * 10) / 10;
  if (k < 100) return `${sign}₹${fmt(k, 1)}k`;
  const l = Math.round((a / 1e5) * 100) / 100;
  if (l < 100) return `${sign}₹${fmt(l, 2)}L`;
  return `${sign}₹${fmt(Math.round((a / 1e7) * 100) / 100, 2)}Cr`;
}

/** Round steps for the ₹ scale of the graph (0, ₹25k, ₹50k, ₹75k, ₹1L …): about 4 steps up to the largest amount. */
export function moneyTicks(max: number): number[] {
  if (!(max > 0)) return [0, 25000, 50000, 75000, 100000];
  const steps = [1e3, 2e3, 2.5e3, 5e3, 1e4, 2e4, 2.5e4, 5e4, 1e5, 2e5, 2.5e5, 5e5, 1e6, 2e6, 2.5e6, 5e6, 1e7, 2e7, 2.5e7, 5e7, 1e8, 2e8, 2.5e8, 5e8, 1e9];
  const step = steps.find((s) => max / s <= 4) ?? steps[steps.length - 1];
  const n = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: n + 1 }, (_, i) => i * step);
}

/**
 * Is the payment supported by the actual progress in the Master Schedule?
 *  - eligible amount entered: progress % must have reached (eligible amount ÷ PO value);
 *  - not entered: there must be work done that is not paid yet.
 * null when it cannot be judged (no PO value or no activities linked).
 */
export function eligibility(r: Pick<BoardRow, 'po' | 'progressPct' | 'workDone' | 'eligible' | 'paid'>): { ok: boolean; needPct: number | null; why: string } | null {
  if (!r.po || r.progressPct == null) return null;
  const now = `${r.progressPct.toFixed(1)}%`;
  if (r.eligible != null) {
    const need = round2((r.eligible / r.po) * 100);
    return { ok: r.progressPct > 0 && r.progressPct >= need, needPct: need, why: `Needs ${need.toFixed(1)}% progress, now ${now}` };
  }
  const due = round2((r.workDone ?? 0) - (r.paid ?? 0));
  return { ok: due > 0, needPct: null, why: r.progressPct <= 0 ? 'No progress yet' : due > 0 ? `Work done but not paid: ${shortRupees(due)}` : 'Work done is already paid' };
}
/** The entered eligible amounts split by whether the actual progress supports them. */
export function eligibleSplit(rows: BoardRow[]) {
  const pick = (ok: boolean) => rows.filter((r) => r.eligible != null && eligibility(r)?.ok === ok);
  const sum = (xs: BoardRow[]) => round2(xs.reduce((s, r) => s + (r.eligible ?? 0), 0));
  const y = pick(true), n = pick(false);
  return { yes: sum(y), no: sum(n), yesCount: y.length, noCount: n.length };
}
