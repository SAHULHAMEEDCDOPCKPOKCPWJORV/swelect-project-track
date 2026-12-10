// CONTRACTOR & PAYMENTS — one contractor package = a group of Master Schedule activities given to one contractor.
// Physical progress comes live from the Master Schedule; only the money side (contract value, retention,
// payments) is entered on the page. All figures follow the usual running-account (RA) bill method:
//
//   Work done %            = weighted average of the package activities' progress %
//                            (weight = the activity's value share; by default its planned duration in days)
//   Value of work done     = contract value × work done %
//   Retention held         = value of work done × retention %   (released at completion / after DLP)
//   Payable to date        = value of work done − retention
//   Paid to date           = sum of the payments entered
//   Due now                = payable to date − paid to date      (negative = paid ahead of work: advance)
//   Balance contract value = contract value − paid to date       (what is still to be paid in total)
//   Paid %                 = paid to date ÷ contract value
//   Balance to pay %       = 100 − paid %
import type { Activity } from './types';

export interface ContractPackage {
  id: string;
  projectId: string;
  sort: number;
  name: string; // scope, e.g. "Civil works"
  contractor: string; // contractor / agency name ('' = not entered yet)
  activityIds: string[]; // Master Schedule activity IDs in this package
  sections: string[]; // whole sections in this package (new activities in them are included automatically)
  contractValue: number | null; // ₹, as per work order (null = not entered yet)
  retentionPct: number; // % kept back from each bill
  weights: Record<string, number>; // activityId -> value share (any unit; normalised); missing = planned duration
  note: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ContractPayment {
  id: string;
  packageId: string;
  projectId: string;
  paidOn: string; // yyyy-mm-dd
  ref: string; // RA bill no. / cheque / UTR
  amount: number; // ₹
  note: string;
  createdAt?: string;
  createdBy?: string;
}

export interface ActivityLine {
  activity: Activity;
  weight: number; // raw weight used
  weightPct: number; // share of the package, %
  progress: number; // %
  valueShare: number | null; // ₹ (contract value × weight %)
  valueDone: number | null; // ₹ (value share × progress %)
  custom: boolean; // weight set by hand (not the planned duration)
}

export interface PackageSummary {
  pkg: ContractPackage;
  lines: ActivityLine[];
  workDonePct: number; // 0..100
  contractValue: number | null;
  valueDone: number | null;
  retention: number | null;
  payable: number | null;
  paid: number;
  dueNow: number | null;
  balance: number | null;
  paidPct: number | null;
  balancePct: number | null;
  payments: ContractPayment[];
  lastPaidOn: string | null;
}

const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The package's activities in Master Schedule order (listed IDs plus every activity of its whole sections). */
export function packageActivities(pkg: Pick<ContractPackage, 'activityIds' | 'sections'>, acts: Activity[]): Activity[] {
  const ids = new Set(pkg.activityIds);
  const secs = new Set(pkg.sections.map(norm));
  return acts.filter((a) => ids.has(a.activityId) || secs.has(norm(a.section))).sort((a, b) => (a.sNo ?? 0) - (b.sNo ?? 0));
}

export function defaultWeight(a: Activity): number {
  const d = Number(a.plannedDuration);
  return Number.isFinite(d) && d > 0 ? d : 1;
}

export function summarize(pkg: ContractPackage, acts: Activity[], payments: ContractPayment[]): PackageSummary {
  const list = packageActivities(pkg, acts);
  const raw = list.map((a) => {
    const w = pkg.weights?.[a.activityId];
    const custom = typeof w === 'number' && Number.isFinite(w) && w >= 0;
    return { a, w: custom ? (w as number) : defaultWeight(a), custom };
  });
  const total = raw.reduce((s, x) => s + x.w, 0);
  const cv = pkg.contractValue != null && Number.isFinite(pkg.contractValue) ? pkg.contractValue : null;
  const lines: ActivityLine[] = raw.map(({ a, w, custom }) => {
    const weightPct = total > 0 ? (w / total) * 100 : 0;
    const progress = Math.max(0, Math.min(100, Number(a.progressPercent) || 0));
    const valueShare = cv == null ? null : (cv * weightPct) / 100;
    return { activity: a, weight: w, weightPct, progress, valueShare, valueDone: valueShare == null ? null : (valueShare * progress) / 100, custom };
  });
  const workDonePct = total > 0 ? lines.reduce((s, l) => s + (l.weightPct * l.progress) / 100, 0) : 0;
  const mine = payments.filter((p) => p.packageId === pkg.id).sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id.localeCompare(b.id));
  const paid = r2(mine.reduce((s, p) => s + (Number(p.amount) || 0), 0));
  const valueDone = cv == null ? null : r2((cv * workDonePct) / 100);
  const retention = valueDone == null ? null : r2((valueDone * (pkg.retentionPct || 0)) / 100);
  const payable = valueDone == null || retention == null ? null : r2(valueDone - retention);
  return {
    pkg,
    lines,
    workDonePct: r2(workDonePct),
    contractValue: cv,
    valueDone,
    retention,
    payable,
    paid,
    dueNow: payable == null ? null : r2(payable - paid),
    balance: cv == null ? null : r2(cv - paid),
    paidPct: cv ? r2((paid / cv) * 100) : null,
    balancePct: cv ? r2(100 - (paid / cv) * 100) : null,
    payments: mine,
    lastPaidOn: mine.length ? mine[mine.length - 1].paidOn : null,
  };
}

export interface Totals {
  contractValue: number; valueDone: number; retention: number; payable: number; paid: number; dueNow: number; balance: number;
  workDonePct: number | null; paidPct: number | null; balancePct: number | null; complete: boolean; // complete: every package has a contract value
}

/** Project totals; the work done % is weighted by contract value (only packages that have one). */
export function totals(rows: PackageSummary[]): Totals {
  const withCv = rows.filter((r) => r.contractValue != null);
  const sum = (f: (r: PackageSummary) => number | null) => r2(withCv.reduce((s, r) => s + (f(r) ?? 0), 0));
  const cv = sum((r) => r.contractValue);
  const paidAll = r2(rows.reduce((s, r) => s + r.paid, 0));
  return {
    contractValue: cv,
    valueDone: sum((r) => r.valueDone),
    retention: sum((r) => r.retention),
    payable: sum((r) => r.payable),
    paid: paidAll,
    dueNow: sum((r) => r.dueNow),
    balance: r2(cv - sum((r) => r.paid)),
    workDonePct: cv > 0 ? r2((sum((r) => r.valueDone) / cv) * 100) : null,
    paidPct: cv > 0 ? r2((sum((r) => r.paid) / cv) * 100) : null,
    balancePct: cv > 0 ? r2(100 - (sum((r) => r.paid) / cv) * 100) : null,
    complete: rows.length > 0 && withCv.length === rows.length,
  };
}

/** "88-97, 101, 104 to 106" -> [88..97, 101, 104, 105, 106]. Returns null when the text is not a valid list. */
export function parseSnoList(text: string): number[] | null {
  const out = new Set<number>();
  for (const part of text.replace(/\s*(?:–|-|to)\s*/gi, '-').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 500) return null;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/** [88,89,90,91,95,96,101] -> "88–91, 95–96, 101" */
export function snoListText(nums: number[]): string {
  const s = [...new Set(nums)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `${s[i]}–${s[j]}` : String(s[i]));
    i = j;
  }
  return out.join(', ');
}

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** ₹ 12,34,567 (Indian grouping); '—' when not entered. */
export const rupees = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : `${n < 0 ? '−' : ''}₹\u00a0${inr.format(Math.abs(Math.round(n)))}`);
/** Indian digit grouping without the ₹ sign (for input boxes). */
export const grouped = (n: number) => inr.format(n);
export const pct = (n: number | null | undefined, d = 1) => (n == null || !Number.isFinite(n) ? '—' : `${n.toFixed(d)}%`);
/** 12,34,567 -> "₹ 12.35 L"; 2,34,56,789 -> "₹ 2.35 Cr" */
export function lakhs(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  return `${sign}₹\u00a0${a >= 1e7 ? `${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${(a / 1e5).toFixed(2)} L` : inr.format(Math.round(a))}`;
}
