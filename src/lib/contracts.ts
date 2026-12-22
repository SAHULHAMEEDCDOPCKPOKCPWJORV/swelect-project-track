// CONTRACTOR & PAYMENTS — one contractor package = a group of Master Schedule activities given to one contractor.
// Progress % comes live from the Master Schedule. The money is entered on the page, per activity:
//
//   Value share       = the activity's amount in the work order (₹, entered)
//   Work done value   = the amount for the work done / billed so far (₹, entered)
//   Pending payment   = value share − work done value
//
// Package and project totals add these up. Contract value is the work-order amount entered for the package
// (or, if it is not entered, the sum of the value shares). Paid to date is the sum of the payments entered.
import type { Activity } from './types';

/** Amounts entered for one activity (₹). */
export interface ActivityValue { share?: number | null; done?: number | null }

export interface ContractPackage {
  id: string;
  projectId: string;
  sort: number;
  name: string; // scope, e.g. "Civil works"
  contractor: string; // contractor / agency name ('' = not entered yet)
  activityIds: string[]; // Master Schedule activity IDs in this package
  sections: string[]; // whole sections in this package (new activities in them are included automatically)
  contractValue: number | null; // ₹, as per work order / PO value (null = not entered yet)
  invoiced?: number | null; // ₹ invoiced so far (entered on the page)
  eligible?: number | null; // ₹ payable now as per the payment terms (entered on the page)
  paid?: number | null; // ₹ paid so far (entered on the page); balance = PO value − paid
  values: Record<string, ActivityValue>; // activityId -> amounts entered
  note: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ContractPayment {
  id: string;
  packageId: string;
  projectId: string;
  paidOn: string; // yyyy-mm-dd; '' = date not given (a PO without its date)
  ref: string; // bill no. / cheque / UTR
  amount: number; // ₹
  note: string;
  /** entry type below the vendor table: PO, invoice or payment (older rows: payment) */
  kind?: 'po' | 'invoice' | 'payment';
  createdAt?: string;
  createdBy?: string;
}

export interface ActivityLine {
  activity: Activity;
  progress: number; // %
  valueShare: number | null; // ₹ entered
  valueDone: number | null; // ₹ entered
  pending: number | null; // ₹ = share − done (null when no share entered)
}

export interface PackageSummary {
  pkg: ContractPackage;
  lines: ActivityLine[];
  progressPct: number; // simple average of the activities' progress %
  shareTotal: number | null; // Σ value share (null when none entered)
  contractValue: number | null; // entered, else Σ value share
  valueDone: number; // Σ work done value
  pending: number | null; // Σ pending payment
  workDonePct: number | null; // work done value ÷ contract value
  paid: number;
  paidPct: number | null; // paid ÷ contract value
  payments: ContractPayment[];
  lastPaidOn: string | null;
}

const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
const r2 = (n: number) => Math.round(n * 100) / 100;
const amt = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The package's activities in Master Schedule order (listed IDs plus every activity of its whole sections). */
export function packageActivities(pkg: Pick<ContractPackage, 'activityIds' | 'sections'>, acts: Activity[]): Activity[] {
  const ids = new Set(pkg.activityIds);
  const secs = new Set(pkg.sections.map(norm));
  return acts.filter((a) => ids.has(a.activityId) || secs.has(norm(a.section))).sort((a, b) => (a.sNo ?? 0) - (b.sNo ?? 0));
}

export function summarize(pkg: ContractPackage, acts: Activity[], payments: ContractPayment[]): PackageSummary {
  const list = packageActivities(pkg, acts);
  const lines: ActivityLine[] = list.map((a) => {
    const v = pkg.values?.[a.activityId] ?? {};
    const share = amt(v.share), done = amt(v.done);
    return { activity: a, progress: Math.max(0, Math.min(100, Number(a.progressPercent) || 0)), valueShare: share, valueDone: done, pending: share == null ? null : r2(share - (done ?? 0)) };
  });
  const shares = lines.filter((l) => l.valueShare != null);
  const shareTotal = shares.length ? r2(shares.reduce((s, l) => s + (l.valueShare ?? 0), 0)) : null;
  const valueDone = r2(lines.reduce((s, l) => s + (l.valueDone ?? 0), 0));
  const pend = lines.filter((l) => l.pending != null);
  const cv = amt(pkg.contractValue) ?? shareTotal;
  const mine = payments.filter((p) => p.packageId === pkg.id).sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id.localeCompare(b.id));
  const paid = r2(mine.reduce((s, p) => s + (Number(p.amount) || 0), 0));
  return {
    pkg,
    lines,
    progressPct: ((ls) => (ls.length ? r2(ls.reduce((s, l) => s + l.progress, 0) / ls.length) : 0))(lines.filter((l) => !l.activity.notApplicable)), // NA activities not counted
    shareTotal,
    contractValue: cv,
    valueDone,
    pending: pend.length ? r2(pend.reduce((s, l) => s + (l.pending ?? 0), 0)) : null,
    workDonePct: cv ? r2((valueDone / cv) * 100) : null,
    paid,
    paidPct: cv ? r2((paid / cv) * 100) : null,
    payments: mine,
    lastPaidOn: mine.length ? mine[mine.length - 1].paidOn : null,
  };
}

export interface Totals {
  contractValue: number; valueDone: number; pending: number; paid: number;
  progressPct: number | null; workDonePct: number | null; paidPct: number | null; withValue: number;
}

/** Project totals over all packages; percentages against the packages that have a contract value. */
export function totals(rows: PackageSummary[]): Totals {
  const withCv = rows.filter((r) => r.contractValue != null);
  const cv = r2(withCv.reduce((s, r) => s + (r.contractValue ?? 0), 0));
  const done = r2(rows.reduce((s, r) => s + r.valueDone, 0));
  const acts = rows.reduce((s, r) => s + r.lines.length, 0);
  return {
    contractValue: cv,
    valueDone: done,
    pending: r2(rows.reduce((s, r) => s + (r.pending ?? 0), 0)),
    paid: r2(rows.reduce((s, r) => s + r.paid, 0)),
    progressPct: acts ? r2(rows.reduce((s, r) => s + r.progressPct * r.lines.length, 0) / acts) : null,
    workDonePct: cv > 0 ? r2((r2(withCv.reduce((s, r) => s + r.valueDone, 0)) / cv) * 100) : null,
    paidPct: cv > 0 ? r2((r2(withCv.reduce((s, r) => s + r.paid, 0)) / cv) * 100) : null,
    withValue: withCv.length,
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

/** A payment that is an advance (against a PI / before the work is billed): marked "Advance" in its remarks or number. */
export const isAdvance = (e: Pick<ContractPayment, 'kind' | 'note' | 'ref'>) => (e.kind ?? 'payment') === 'payment' && /\badvance\b/i.test(`${e.note ?? ''} ${e.ref ?? ''}`);
