// Purchase orders & invoices from the company "Project-wise PO report" Excel, shown per contractor on the
// Contractor & Payments page. Rows are matched to a project by its company Project ID (e.g. S001PR0195).
// One line = one invoice row of the report; a PO's base value repeats on every invoice row, so it is counted once.
import { poScopeHeading, workHeadingOf } from './workHeading';

export interface PoLine {
  id: string;
  projectId: string;
  lineNo: number;
  vendor: string;
  poNo: string;
  poDate: string; // YYYY-MM-DD, or the text as written in the report
  scope: string;
  poValue: number | null;
  invoiceNo: string;
  invoiceDate: string;
  invoiceValue: number | null;
  paymentValue: number | null;
  paymentDate: string;
  status: string;
  /** 'report' = from the imported PO report (replaced by the next import); 'manual' = entered in the app (kept);
   *  'package' = a Contractor package not covered by any contract yet (shown, not stored; saved on its first edit) */
  source?: 'report' | 'manual' | 'package';
}
export interface PoImportInfo { fileName: string; importedAt: string; importedBy: string }
export type PoLineInput = Omit<PoLine, 'id' | 'projectId' | 'lineNo' | 'source'>;
/** A PO number for a contract that has no PO yet (shown as "PO not issued"). */
export const NO_PO_PREFIX = 'NOPO-';
export const hasInvoice = (l: Pick<PoLine, 'invoiceNo' | 'invoiceValue' | 'invoiceDate'>) => !!(l.invoiceNo || l.invoiceDate || (l.invoiceValue ?? 0) > 0);

export const normCode = (s: unknown) => String(s ?? '').replace(/[\s ]+/g, '').toUpperCase();
const clean = (s: unknown) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
export const isPaid = (status: string) => /payment\s*done|^paid$/i.test(status.trim());

const pad = (n: number) => String(n).padStart(2, '0');
/** A date cell as YYYY-MM-DD; text such as 31.08.2026 is converted, anything else is kept as written. */
export function toIsoDate(v: unknown): string {
  if (v == null || v === '') return '';
  if (v instanceof Date && Number.isNaN(v.getTime())) return '';
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial date
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = clean(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (m) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  return s.slice(0, 40);
}
function toNum(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}
function toText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return clean(v);
}

const COLS = {
  vendor: /^vendor/, projectCode: /^project\s*id/, poNo: /^po\s*no/, poDate: /^po\s*date/, scope: /^scope/, poValue: /^po\s*(base\s*)?value/,
  invoiceNo: /^invoice\s*no/, invoiceDate: /^invoice\s*date/, invoiceValue: /^invoice\s*(basic\s*)?value/, paymentValue: /^payment\s*value/,
  paymentDate: /^payment\s*date/, status: /^payment\s*status|^status/,
} as const;
type Col = keyof typeof COLS;

/** Finds the header row (Vendor, project ID, PO No …) and the column of each field. */
export function findHeader(rows: unknown[][]): { row: number; col: Record<Col, number> } | null {
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const heads = (rows[r] ?? []).map((c) => clean(c).toLowerCase());
    const col = {} as Record<Col, number>;
    for (const k of Object.keys(COLS) as Col[]) col[k] = heads.findIndex((h) => COLS[k].test(h));
    if (col.vendor >= 0 && col.projectCode >= 0 && col.poNo >= 0 && col.poValue >= 0) return { row: r, col };
  }
  return null;
}

/** The report rows of one project (by company Project ID). Rows without a vendor or PO number are skipped. */
export function parsePoRows(rows: unknown[][], projectCode: string): { lines: PoLineInput[]; totalRows: number } {
  const h = findHeader(rows);
  if (!h) throw new Error('This is not the Project-wise PO report: no header row with Vendor Name, project ID, PO No and PO Base value was found.');
  const code = normCode(projectCode);
  const at = (r: unknown[], k: Col) => (h.col[k] >= 0 ? r[h.col[k]] : null);
  const lines: PoLineInput[] = [];
  let totalRows = 0;
  for (const r of rows.slice(h.row + 1)) {
    if (!r || !clean(at(r, 'vendor')) || !toText(at(r, 'poNo'))) continue;
    totalRows++;
    if (!code || normCode(at(r, 'projectCode')) !== code) continue;
    // Status as written; when the cell is empty or unreadable (a formula whose text was not saved), the report's
    // own rule: PAYMENT DONE when a payment value and a payment date are entered, otherwise WIP.
    const rawStatus = at(r, 'status') instanceof Date ? '' : clean(at(r, 'status'));
    const paidRule = toNum(at(r, 'paymentValue')) != null && !!toIsoDate(at(r, 'paymentDate')) ? 'PAYMENT DONE' : 'WIP';
    lines.push({
      vendor: clean(at(r, 'vendor')).toUpperCase(), poNo: toText(at(r, 'poNo')), poDate: toIsoDate(at(r, 'poDate')), scope: clean(at(r, 'scope')),
      poValue: toNum(at(r, 'poValue')), invoiceNo: toText(at(r, 'invoiceNo')), invoiceDate: toIsoDate(at(r, 'invoiceDate')),
      invoiceValue: toNum(at(r, 'invoiceValue')), paymentValue: toNum(at(r, 'paymentValue')), paymentDate: toIsoDate(at(r, 'paymentDate')),
      status: (rawStatus && !/invalid date/i.test(rawStatus) ? rawStatus : paidRule).toUpperCase(),
    });
  }
  return { lines, totalRows };
}

/** Reads the report file in the browser and returns the rows of this project. */
export async function readPoReport(file: File, projectCode: string) {
  const ExcelJS = (await import('exceljs')).default;
  const { loadXlsx } = await import('./xlsxLoad');
  const wb = await loadXlsx(ExcelJS, await file.arrayBuffer());
  const plain = (v: unknown): unknown => {
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const o = v as { result?: unknown; richText?: { text: string }[]; text?: string };
      if ('result' in o) return plain(o.result);
      if (o.richText) return o.richText.map((t) => t.text).join('');
      if (o.text != null) return o.text;
      return null;
    }
    return v;
  };
  const sheets = [...wb.worksheets].sort((a, b) => (/source/i.test(b.name) ? 1 : 0) - (/source/i.test(a.name) ? 1 : 0));
  let lastErr: Error | null = null;
  for (const ws of sheets) {
    const rows: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = (row.values as unknown[]).slice(1).map(plain);
      rows[n - 1] = vals;
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    try {
      if (findHeader(rows) && rows.some((r) => r.length > 8)) return { sheet: ws.name, ...parsePoRows(rows, projectCode) };
    } catch (e) { lastErr = e as Error; }
  }
  throw lastErr ?? new Error('This is not the Project-wise PO report: no sheet with Vendor Name, project ID, PO No and PO Base value columns was found.');
}

/** Which Master Schedule activities a PO's work is (by activity ID), or a progress % entered by hand. Kept by PO number. */
export interface PoLink { activityIds: string[]; manualPct?: number | null; /** package of work typed by the user, e.g. "DC works" */ workHeading?: string | null }
export type PoLinks = Record<string, PoLink>;
interface ActLike { activityId: string; sNo: number | string; activityName: string; progressPercent: number | string; section?: string }

export interface PoGroup {
  poNo: string; poDate: string; scope: string; poValue: number; lines: PoLine[];
  activities: ActLike[]; // linked activities, by S.No
  progressFrom: 'activities' | 'entered' | 'heading' | null;
  /** when the PO has no linked activities: the work heading whose Master Schedule activities give its progress, and how many */
  progressHeading?: string; headingActs?: number;
  progress: number | null; // % (average of the linked activities, or entered)
  workDone: number | null; // PO value × progress %
  invoiced: number; // invoice basic value
  paidBasic: number; // invoice basic value of paid invoices
  paidAmount: number; // payment value of paid invoices (with tax, after deductions)
  payable: number | null; // work done − paid (basic): payment due as per progress (negative = paid ahead of progress)
  toBill: number | null; // work done − invoiced
  balance: number; // PO value − invoiced
  invoicedPct: number | null; // % of PO value
  paidPct: number | null; // paid (basic), % of PO value
  pendingPct: number | null; // payable as per work progress (not below 0), % of PO value
}
export interface VendorSummary {
  vendor: string;
  pos: PoGroup[];
  poValue: number;
  progress: number | null; // work done value ÷ PO value of the POs with progress
  workDone: number | null;
  invoiced: number;
  balanceToInvoice: number;
  invoicedPct: number | null;
  paidBasic: number;
  paidPct: number | null; // paid (basic) ÷ PO value
  paid: number; // payment value of paid invoices
  paidInvoices: number;
  payable: number | null;
  notPaidValue: number; // invoice basic value not yet paid
  notPaidInvoices: number;
  invoices: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const pctOf = (a: number, b: number) => (b > 0 ? r2((a / b) * 100) : null);
const avgPct = (as: ActLike[]) => r2(as.reduce((s, a) => s + Math.max(0, Math.min(100, Number(a.progressPercent) || 0)), 0) / as.length);

/** Lines grouped by contractor, then by PO (PO value counted once), biggest PO value first. */
export function poByVendor(lines: PoLine[], links: PoLinks = {}, acts: ActLike[] = []): VendorSummary[] {
  const actById = new Map(acts.map((a) => [a.activityId, a]));
  let byHeading: Map<string, ActLike[]> | null = null;
  const actsByHeading = () => {
    if (!byHeading) { byHeading = new Map(); for (const a of acts) { const h = workHeadingOf(a); byHeading.set(h, [...(byHeading.get(h) ?? []), a]); } }
    return byHeading;
  };
  const byV = new Map<string, PoLine[]>();
  for (const l of lines) byV.set(l.vendor, [...(byV.get(l.vendor) ?? []), l]);
  const out: VendorSummary[] = [];
  for (const [vendor, ls] of byV) {
    const byPo = new Map<string, PoLine[]>();
    for (const l of [...ls].sort((a, b) => a.poDate.localeCompare(b.poDate) || a.lineNo - b.lineNo)) byPo.set(l.poNo, [...(byPo.get(l.poNo) ?? []), l]);
    const pos: PoGroup[] = [...byPo].map(([poNo, pl]) => {
      const poValue = Math.max(0, ...pl.map((x) => x.poValue ?? 0));
      const link = links[poNo];
      const activities = (link?.activityIds ?? []).map((id) => actById.get(id)).filter((a): a is ActLike => !!a).sort((a, b) => Number(a.sNo) - Number(b.sNo));
      const manual = link?.manualPct != null && Number.isFinite(Number(link.manualPct)) ? Math.max(0, Math.min(100, Number(link.manualPct))) : null;
      const scope = pl.find((x) => x.scope)?.scope ?? '';
      // No linked activities: take the Master Schedule progress of the PO's work heading (all its activities in the project).
      const progressHeading = manual == null && !activities.length ? poScopeHeading({ scope, poNo }, links) : undefined;
      const hActs = progressHeading ? (actsByHeading().get(progressHeading) ?? []) : [];
      const progressFrom = manual != null ? 'entered' : activities.length ? 'activities' : hActs.length ? 'heading' : null;
      const progress = manual ?? (activities.length ? avgPct(activities) : hActs.length ? avgPct(hActs) : null);
      const invoiced = r2(pl.reduce((s, x) => s + (x.invoiceValue ?? 0), 0));
      const paid = pl.filter((x) => isPaid(x.status));
      const paidBasic = r2(paid.reduce((s, x) => s + (x.invoiceValue ?? 0), 0));
      const workDone = progress == null ? null : r2((poValue * progress) / 100);
      return {
        poNo, poDate: pl[0].poDate, scope, poValue, ...(progressFrom === 'heading' ? { progressHeading, headingActs: hActs.length } : {}), lines: pl.sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.lineNo - b.lineNo),
        activities, progressFrom, progress, workDone, invoiced, paidBasic, paidAmount: r2(paid.reduce((s, x) => s + (x.paymentValue ?? 0), 0)),
        payable: workDone == null ? null : r2(workDone - paidBasic), toBill: workDone == null ? null : r2(workDone - invoiced), balance: r2(poValue - invoiced),
        invoicedPct: pctOf(invoiced, poValue), paidPct: pctOf(paidBasic, poValue), pendingPct: workDone == null ? null : pctOf(Math.max(0, workDone - paidBasic), poValue),
      };
    });
    const sum = (f: (p: PoGroup) => number) => r2(pos.reduce((s, p) => s + f(p), 0));
    const withProg = pos.filter((p) => p.progress != null);
    const poValue = sum((p) => p.poValue);
    const invoiced = sum((p) => p.invoiced);
    const paidBasic = sum((p) => p.paidBasic);
    const workDone = withProg.length ? r2(withProg.reduce((s, p) => s + (p.workDone ?? 0), 0)) : null;
    const progPoValue = withProg.reduce((s, p) => s + p.poValue, 0);
    const unpaid = ls.filter((l) => !isPaid(l.status) && (l.invoiceValue ?? 0) > 0);
    out.push({
      vendor, pos, poValue,
      progress: workDone == null ? null : progPoValue > 0 ? r2((workDone / progPoValue) * 100) : r2(withProg.reduce((s, p) => s + (p.progress ?? 0), 0) / withProg.length),
      workDone, invoiced, balanceToInvoice: r2(poValue - invoiced), invoicedPct: pctOf(invoiced, poValue), paidBasic, paidPct: pctOf(paidBasic, poValue),
      paid: sum((p) => p.paidAmount), paidInvoices: ls.filter((l) => isPaid(l.status)).length,
      payable: workDone == null ? null : r2(withProg.reduce((s, p) => s + (p.payable ?? 0), 0)),
      notPaidValue: r2(unpaid.reduce((s, l) => s + (l.invoiceValue ?? 0), 0)), notPaidInvoices: unpaid.length, invoices: ls.filter(hasInvoice).length,
    });
  }
  return out.sort((a, b) => b.poValue - a.poValue || a.vendor.localeCompare(b.vendor));
}

export function poTotals(v: VendorSummary[]) {
  const s = (f: (x: VendorSummary) => number) => r2(v.reduce((a, x) => a + f(x), 0));
  const poValue = s((x) => x.poValue);
  const invoiced = s((x) => x.invoiced);
  const withProg = v.filter((x) => x.workDone != null);
  const workDone = withProg.length ? s((x) => x.workDone ?? 0) : null;
  const progPoValue = withProg.flatMap((x) => x.pos).filter((p) => p.progress != null).reduce((a, p) => a + p.poValue, 0);
  const paidBasic = s((x) => x.paidBasic);
  return {
    contractors: v.length, pos: v.reduce((a, x) => a + x.pos.length, 0), invoices: v.reduce((a, x) => a + x.invoices, 0), poValue, invoiced,
    balanceToInvoice: r2(poValue - invoiced), invoicedPct: pctOf(invoiced, poValue), paidBasic, paidPct: pctOf(paidBasic, poValue), paid: s((x) => x.paid),
    workDone, progress: workDone == null || !progPoValue ? null : r2((workDone / progPoValue) * 100), payable: withProg.length ? s((x) => x.payable ?? 0) : null,
    notPaidValue: s((x) => x.notPaidValue), notPaidInvoices: v.reduce((a, x) => a + x.notPaidInvoices, 0), unlinkedPos: v.flatMap((x) => x.pos).filter((p) => p.progress == null).length,
  };
}

export interface Bundle { heading: string; activities: ActLike[]; progress: number }
/**
 * A contract's activities grouped into bundles: the contractor package each activity belongs to (Contractor packages
 * tab), else its Master Schedule section. Work progress of a bundle = plain average of its activities.
 */
export function bundlesOf(p: PoGroup, headingOf: (a: ActLike) => string): Bundle[] {
  const m = new Map<string, ActLike[]>();
  for (const a of p.activities) { const h = headingOf(a); m.set(h, [...(m.get(h) ?? []), a]); }
  return [...m].map(([heading, acts]) => ({
    heading, activities: acts,
    progress: r2(acts.reduce((s, a) => s + Math.max(0, Math.min(100, Number(a.progressPercent) || 0)), 0) / acts.length),
  })).sort((a, b) => Number(a.activities[0].sNo) - Number(b.activities[0].sNo));
}

/** PO number of a Contractor package shown as a contract (no PO yet). */
export const PKG_PO_PREFIX = `${NO_PO_PREFIX}PKG-`;
interface PkgLike { id: string; name: string; contractor: string; contractValue: number | null }
/**
 * Contractor packages that no contract covers yet, as contracts with "PO not issued": a package counts as
 * uncovered when more than half of its activities are not linked to any PO / contract. The contract gets the
 * package's uncovered activities, contractor, name and contract value.
 */
export function packageContracts(projectId: string, pkgs: { pkg: PkgLike; activityIds: string[] }[], lines: PoLine[], links: PoLinks): { lines: PoLine[]; links: PoLinks } {
  const covered = new Set(Object.entries(links).filter(([po]) => lines.some((l) => l.poNo === po)).flatMap(([, l]) => l.activityIds));
  const out: PoLine[] = [];
  const outLinks: PoLinks = {};
  for (const { pkg, activityIds } of pkgs) {
    const free = activityIds.filter((a) => !covered.has(a));
    const poNo = `${PKG_PO_PREFIX}${pkg.id}`;
    if (!activityIds.length || free.length * 2 <= activityIds.length || lines.some((l) => l.poNo === poNo)) continue;
    out.push({
      id: `pkg:${pkg.id}`, projectId, lineNo: 5000 + out.length, vendor: (pkg.contractor || 'Contractor not entered').trim().toUpperCase(), poNo, poDate: '', scope: pkg.name,
      poValue: pkg.contractValue, invoiceNo: '', invoiceDate: '', invoiceValue: null, paymentValue: null, paymentDate: '', status: 'WIP', source: 'package',
    });
    outLinks[poNo] = { activityIds: free, manualPct: null };
  }
  return { lines: out, links: outLinks };
}
