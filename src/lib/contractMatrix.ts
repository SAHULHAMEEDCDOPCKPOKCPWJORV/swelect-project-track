// Contractor × work heading view of the contracts (management overview of Contractor & Payments).
// Every PO is split into its work headings (DC works, AC works, …) by its linked Master Schedule activities;
// the PO value, invoices and payments are shared by number of activities, the same rule as the S-curves.
//   work done          = value × actual progress % (average of the heading's activities in that PO; a PO with no
//                        linked activities takes the average of all Master Schedule activities of its work heading)
//   balance to invoice = value − invoiced
//   balance to pay     = value − paid               (what is still to be paid on the contract)
//   payable as per work= work done − paid           (due now for the work done; negative = paid ahead)
//   invoiced not paid  = invoiced − paid
import type { PoGroup, PoLinks, VendorSummary } from './poReport';
import { headingFor, poScopeHeading } from './workHeading';

export interface Money {
  value: number; workDone: number | null; invoiced: number; paid: number;
  progress: number | null; balanceToInvoice: number; balanceToPay: number; payable: number | null; invoicedNotPaid: number;
  /** PO value of contracts with no Master Schedule progress (none linked, none under its heading); left out of progress and payable */
  noProgressValue: number; noProgressCount: number;
}
export interface MatrixPart extends Money { po: PoGroup; heading: string; share: number; activities: number; invoices: number }
export interface MatrixHeading extends Money { heading: string; parts: MatrixPart[] }
/** One contract (PO) of a contractor, split into its work headings. */
export interface MatrixContract extends Money { vendor: string; po: PoGroup; headings: MatrixHeading[]; invoices: number }
export interface MatrixContractor extends Money { vendor: string; headings: MatrixHeading[]; contracts: MatrixContract[]; pos: number }
export interface Matrix extends Money { contractors: MatrixContractor[]; contracts: MatrixContract[]; headings: MatrixHeading[]; pos: number }

const r2 = (n: number) => Math.round(n * 100) / 100;

function money(value: number, workDone: number | null, invoiced: number, paid: number): Money {
  return {
    value: r2(value), workDone: workDone == null ? null : r2(workDone), invoiced: r2(invoiced), paid: r2(paid),
    progress: workDone == null || value <= 0 ? null : Math.round((workDone / value) * 10000) / 100,
    balanceToInvoice: r2(value - invoiced), balanceToPay: r2(value - paid),
    payable: workDone == null ? null : r2(workDone - paid), invoicedNotPaid: r2(invoiced - paid),
    noProgressValue: workDone == null ? r2(value) : 0, noProgressCount: workDone == null ? 1 : 0,
  };
}

/** Adds up parts. Progress and payable count only the parts that have a progress; the rest is reported apart. */
function sum(parts: Money[]): Money {
  const known = parts.filter((p) => p.workDone != null);
  const kv = known.reduce((s, p) => s + p.value, 0);
  const kwd = known.reduce((s, p) => s + (p.workDone ?? 0), 0);
  const m = money(parts.reduce((s, p) => s + p.value, 0), known.length ? kwd : null, parts.reduce((s, p) => s + p.invoiced, 0), parts.reduce((s, p) => s + p.paid, 0));
  m.progress = known.length && kv > 0 ? Math.round((kwd / kv) * 10000) / 100 : null;
  m.payable = known.length ? r2(known.reduce((s, p) => s + (p.payable ?? 0), 0)) : null;
  m.noProgressValue = r2(parts.reduce((s, p) => s + p.noProgressValue, 0));
  m.noProgressCount = parts.reduce((s, p) => s + p.noProgressCount, 0);
  return m;
}

export function splitPo(p: PoGroup, links: PoLinks): MatrixPart[] {
  const invoices = p.lines.filter((l) => (l.invoiceValue ?? 0) > 0 || l.invoiceNo).length;
  if (!p.activities.length) {
    const wd = p.progress == null ? null : (p.poValue * p.progress) / 100;
    return [{ ...money(p.poValue, wd, p.invoiced, p.paidBasic), po: p, heading: poScopeHeading(p, links), share: 1, activities: 0, invoices }];
  }
  const groups = new Map<string, typeof p.activities>();
  for (const a of p.activities) { const h = headingFor(links, p, a); groups.set(h, [...(groups.get(h) ?? []), a]); }
  return [...groups].map(([heading, acts]) => {
    const share = acts.length / p.activities.length;
    const value = p.poValue * share;
    const prog = acts.reduce((s, a) => s + Math.max(0, Math.min(100, Number(a.progressPercent) || 0)), 0) / acts.length;
    return { ...money(value, (value * prog) / 100, p.invoiced * share, p.paidBasic * share), progress: Math.round(prog * 100) / 100, po: p, heading, share, activities: acts.length, invoices };
  });
}

export function contractMatrix(vendors: VendorSummary[], links: PoLinks): Matrix {
  const contractors: MatrixContractor[] = vendors.map((v) => {
    const contracts: MatrixContract[] = v.pos.map((po) => {
      const ps = splitPo(po, links);
      const hs = ps.map((x) => ({ ...sum([x]), heading: x.heading, parts: [x] })).sort((a, b) => b.value - a.value || a.heading.localeCompare(b.heading));
      return { ...sum(ps), vendor: v.vendor, po, headings: hs, invoices: ps[0]?.invoices ?? 0 };
    });
    const parts = contracts.flatMap((c) => c.headings.flatMap((h) => h.parts));
    const byHeading = new Map<string, MatrixPart[]>();
    for (const x of parts) byHeading.set(x.heading, [...(byHeading.get(x.heading) ?? []), x]);
    const headings = [...byHeading].map(([heading, ps]) => ({ ...sum(ps), heading, parts: ps })).sort((a, b) => b.value - a.value || a.heading.localeCompare(b.heading));
    return { ...sum(parts), vendor: v.vendor, headings, contracts, pos: v.pos.length };
  });
  const all = contractors.flatMap((c) => c.headings.flatMap((h) => h.parts));
  const byHeading = new Map<string, MatrixPart[]>();
  for (const x of all) byHeading.set(x.heading, [...(byHeading.get(x.heading) ?? []), x]);
  const headings = [...byHeading].map(([heading, ps]) => ({ ...sum(ps), heading, parts: ps })).sort((a, b) => b.value - a.value || a.heading.localeCompare(b.heading));
  return { ...sum(all), contractors, contracts: contractors.flatMap((c) => c.contracts), headings, pos: vendors.reduce((s, v) => s + v.pos.length, 0) };
}

/** PO value split into what was paid, invoiced but unpaid, done but not invoiced, and not yet done (for the bar). */
export function valueSplit(m: Money) {
  const v = Math.max(m.value, m.invoiced, m.workDone ?? 0, 1);
  const paid = Math.min(m.paid, m.invoiced);
  const invNotPaid = Math.max(0, m.invoiced - paid);
  const doneNotInv = Math.max(0, (m.workDone ?? 0) - m.invoiced);
  const rest = Math.max(0, m.value - paid - invNotPaid - doneNotInv);
  return {
    total: v,
    parts: [
      { key: 'paid', label: 'Paid', amount: paid },
      { key: 'invNotPaid', label: 'Invoiced, not paid', amount: invNotPaid },
      { key: 'doneNotInv', label: 'Work done, not invoiced', amount: doneNotInv },
      { key: 'rest', label: 'Work not yet done', amount: rest },
    ],
    invoicedAhead: m.workDone != null && m.noProgressValue === 0 && m.invoiced > m.workDone + 1 ? m.invoiced - m.workDone : 0,
  };
}
