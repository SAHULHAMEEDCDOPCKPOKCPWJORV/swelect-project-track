// Timeline S-curves for contracts: per project, per contractor and per contractor heading (activity bundle).
// All values are cumulative ₹ at each date:
//   planned  – PO value spread over the linked activities' planned start → finish (Master Schedule)
//   actual   – work done = activity value × progress %, spread over actual start → actual finish (or today)
//   po       – PO value, counted from the PO date
//   invoiced – invoice basic value by invoice date
//   paid     – invoice basic value of paid invoices by payment date
//   pending  – actual work done − paid (payment due as per work progress; never below 0)
// A PO's value is shared equally by its linked activities (the same rule as work progress = plain average).
import { isPaid, type PoGroup, type VendorSummary } from './poReport';

export interface CurveAct { activityId: string; activityName?: string; plannedStartDate?: string | null; plannedEndDate?: string | null; actualStartDate?: string | null; actualEndDate?: string | null; progressPercent: number | string; section?: string }
export interface CurvePoint { t: number; date: string; label: string; planned: number | null; po: number; actual: number | null; invoiced: number | null; paid: number | null; pending: number | null }
export interface CurveNow { po: number; planned: number; actual: number; invoiced: number; paid: number; pending: number; plannedPct: number | null; actualPct: number | null; invoicedPct: number | null; paidPct: number | null; pendingPct: number | null }
export interface Curve { key: string; title: string; sub: string; value: number; points: CurvePoint[]; now: CurveNow; hasPlan: boolean; hasActual: boolean; todayLabel: string | null }

interface Part { po: PoGroup; share: number; acts: CurveAct[] }

const DAY = 86_400_000;
const ms = (d?: string | null) => { if (!d || !/^\d{4}-\d{2}-\d{2}/.test(d)) return null; const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)); return Number.isFinite(t) ? t : null; };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const share = (t: number, s: number | null, e: number | null) => (s == null ? 0 : e == null || e <= s ? (t >= s ? 1 : 0) : Math.max(0, Math.min(1, (t - s) / (e - s))));
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const r0 = (n: number) => Math.round(n);

export function buildCurve(key: string, title: string, sub: string, parts: Part[], todayIso: string): Curve {
  const today = ms(todayIso)!;
  type Piece = { value: number; ps: number | null; pe: number | null; as: number | null; ae: number | null; prog: number };
  const pieces: Piece[] = [];
  const poEv: { t: number | null; v: number }[] = [], invEv: { t: number | null; v: number }[] = [], paidEv: { t: number | null; v: number }[] = [];
  for (const { po, share: sh, acts } of parts) {
    const value = po.poValue * sh;
    poEv.push({ t: ms(po.poDate), v: value });
    if (acts.length) {
      for (const a of acts) {
        const prog = Math.max(0, Math.min(100, Number(a.progressPercent) || 0));
        const ps = ms(a.plannedStartDate), pe = ms(a.plannedEndDate);
        let as = ms(a.actualStartDate), ae = ms(a.actualEndDate);
        if (prog > 0 && as == null) as = ps ?? ms(po.poDate) ?? today;
        if (ae != null && prog < 100) ae = null; // finish date without 100 %: still running
        pieces.push({ value: value / acts.length, ps, pe, as, ae, prog });
      }
    } else if (po.progress != null) {
      const s = ms(po.poDate) ?? today;
      pieces.push({ value, ps: null, pe: null, as: s, ae: null, prog: po.progress });
    }
    for (const l of po.lines) {
      const inv = (l.invoiceValue ?? 0) * sh;
      if (inv > 0) invEv.push({ t: ms(l.invoiceDate) ?? ms(po.poDate), v: inv });
      if (inv > 0 && isPaid(l.status)) paidEv.push({ t: ms(l.paymentDate) ?? ms(l.invoiceDate) ?? ms(po.poDate), v: inv });
    }
  }
  const value = poEv.reduce((s, e) => s + e.v, 0);
  // time axis: first date of anything → last planned finish (at least today), weekly when short, else monthly
  const all = [...pieces.flatMap((p) => [p.ps, p.pe, p.as, p.ae]), ...poEv.map((e) => e.t), ...invEv.map((e) => e.t), ...paidEv.map((e) => e.t)].filter((t): t is number => t != null);
  const start = all.length ? Math.min(...all, today) : today - 30 * DAY;
  const end = Math.max(today, ...all) + 0;
  const span = end - start;
  const ticks: number[] = [];
  if (span <= 150 * DAY) { for (let t = start; t < end; t += 7 * DAY) ticks.push(t); }
  else { const d = new Date(start); let y = d.getUTCFullYear(), m = d.getUTCMonth(); ticks.push(start); for (;;) { m++; if (m > 11) { m = 0; y++; } const t = Date.UTC(y, m, 1); if (t >= end) break; ticks.push(t); } }
  ticks.push(end);
  if (!ticks.includes(today)) ticks.push(today);
  ticks.sort((a, b) => a - b);
  const weekly = span <= 150 * DAY;
  const label = (t: number) => { const d = new Date(t); return weekly ? `${String(d.getUTCDate()).padStart(2, '0')} ${MON[d.getUTCMonth()]}` : `${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`; };
  const hasPlan = pieces.some((p) => p.ps != null && p.pe != null);
  const hasActual = pieces.length > 0;
  const sumTo = (ev: { t: number | null; v: number }[], t: number) => ev.reduce((s, e) => s + ((e.t ?? start) <= t ? e.v : 0), 0);
  const actualAt = (t: number) => pieces.reduce((s, p) => s + (p.value * p.prog) / 100 * share(t, p.as, p.ae ?? today), 0);
  const points: CurvePoint[] = ticks.map((t) => {
    const past = t <= today;
    const actual = hasActual && past ? actualAt(t) : null;
    const paid = past ? sumTo(paidEv, t) : null;
    return {
      t, date: iso(t), label: t === today ? 'Today' : label(t),
      planned: hasPlan ? r0(pieces.reduce((s, p) => s + (p.ps != null && p.pe != null ? p.value * share(t, p.ps, p.pe) : 0), 0)) : null,
      po: r0(sumTo(poEv, t)),
      actual: actual == null ? null : r0(actual),
      invoiced: past ? r0(sumTo(invEv, t)) : null,
      paid: paid == null ? null : r0(paid),
      pending: actual == null || paid == null ? null : r0(Math.max(0, actual - paid)),
    };
  });
  const n = points.find((p) => p.t === today)!;
  const now: CurveNow = {
    po: n.po, planned: n.planned ?? 0, actual: n.actual ?? 0, invoiced: n.invoiced ?? 0, paid: n.paid ?? 0, pending: n.pending ?? 0,
    plannedPct: hasPlan ? pct(n.planned ?? 0, value) : null, actualPct: hasActual ? pct(n.actual ?? 0, value) : null,
    invoicedPct: pct(n.invoiced ?? 0, value), paidPct: pct(n.paid ?? 0, value), pendingPct: hasActual ? pct(n.pending ?? 0, value) : null,
  };
  return { key, title, sub, value: r0(value), points, now, hasPlan, hasActual, todayLabel: 'Today' };
}

/** Curves for the whole project and for each contractor. */
export function contractorCurves(vendors: VendorSummary[], acts: CurveAct[], todayIso: string) {
  const byId = new Map(acts.map((a) => [a.activityId, a]));
  const full = (p: PoGroup): Part => ({ po: p, share: 1, acts: p.activities.map((a) => byId.get(a.activityId)).filter((a): a is CurveAct => !!a) });
  const project = buildCurve('__all', 'All contractors', `${vendors.length} contractors · ${vendors.reduce((s, v) => s + v.pos.length, 0)} contracts`, vendors.flatMap((v) => v.pos.map(full)), todayIso);
  const each = vendors.map((v) => buildCurve(v.vendor, v.vendor, `${v.pos.length} contract${v.pos.length === 1 ? '' : 's'} · ${v.pos.map((p) => p.poNo.startsWith('NOPO-') ? 'PO not issued' : p.poNo).join(', ')}`, v.pos.map(full), todayIso));
  return { project, each };
}

/** Curves for each work heading of one contractor (DC works, AC works, Switchyard works, …). */
export function headingCurves(v: VendorSummary, acts: CurveAct[], headingOf: (a: CurveAct & { activityName?: string }, p: PoGroup) => string, todayIso: string, unlinkedHeading: (p: PoGroup) => string = () => 'Not linked to the Master Schedule'): Curve[] {
  const byId = new Map(acts.map((a) => [a.activityId, a]));
  const groups = new Map<string, Part[]>();
  const order: string[] = [];
  for (const p of v.pos) {
    const linked = p.activities.map((a) => byId.get(a.activityId)).filter((a): a is CurveAct => !!a);
    if (!linked.length) {
      const h = unlinkedHeading(p);
      if (!groups.has(h)) { groups.set(h, []); order.push(h); }
      groups.get(h)!.push({ po: p, share: 1, acts: [] });
      continue;
    }
    const m = new Map<string, CurveAct[]>();
    for (const a of linked) { const h = headingOf(a, p); m.set(h, [...(m.get(h) ?? []), a]); }
    for (const [h, list] of m) {
      if (!groups.has(h)) { groups.set(h, []); order.push(h); }
      groups.get(h)!.push({ po: p, share: list.length / linked.length, acts: list });
    }
  }
  return order.map((h) => {
    const parts = groups.get(h)!;
    const nActs = parts.reduce((s, x) => s + x.acts.length, 0);
    return buildCurve(`${v.vendor}|${h}`, h, `${parts.map((x) => (x.po.poNo.startsWith('NOPO-') ? 'PO not issued' : x.po.poNo)).join(', ')}${nActs ? ` · ${nActs} activit${nActs === 1 ? 'y' : 'ies'}` : ''}`, parts, todayIso);
  });
}
