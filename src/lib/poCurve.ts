// Work vs payment S-curve of one contractor (Contractor & Payments → Purchase orders by contractor).
// All series are cumulative % of the contractor's PO value, on the same dates:
//   planned work  — planned dates of the activities linked to each PO (Master Schedule)
//   work progress — actual progress of those activities up to today, forecast after today
//   invoiced      — invoice basic value by invoice date
//   paid          — invoice basic value of paid invoices by payment date
// Each PO counts by its PO value. Inside a PO every linked activity counts equally (the same plain average as
// the "Work progress %" column), so the curve's work progress today equals the table.
// A PO with an entered progress % (no activities) is taken as done evenly from its PO date to today.
import { addDays, toDate, toIso, type WorkCalendar } from './calendar';
import { buildTimePhasedSCurve } from './scurve';
import type { Activity } from './types';
import { isPaid, type VendorSummary } from './poReport';
import type { SPoint } from './schedule';

export interface PoCurvePoint {
  date: string;
  label: string;
  planned: number | null;
  work: number | null;
  forecast: number | null;
  invoiced: number | null;
  paid: number | null;
  /** work progress − paid (not below 0): payment pending as per work progress */
  pending: number | null;
}
export interface PoCurve {
  points: PoCurvePoint[];
  hasWork: boolean;
  hasPlan: boolean;
  plannedToday: number | null;
  workToday: number | null;
  invoicedToday: number;
  paidToday: number;
  /** work progress − paid, percentage points (positive = work ahead of payment) */
  gap: number | null;
  /** payment pending as per work progress, % of PO value (not below 0) */
  pendingToday: number | null;
}

const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const r1 = (x: number) => Math.round(x * 10) / 10;
const dayLabel = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(2, 4)}`;
const days = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);

/** Value of a curve at date t, straight line between its checkpoints. */
function at(points: SPoint[], key: 'planned' | 'actual' | 'forecast', t: string): number | null {
  const pts = points.filter((p) => p[key] != null);
  if (!pts.length) return null;
  if (t <= pts[0].date) return t === pts[0].date ? (pts[0][key] as number) : key === 'forecast' ? null : 0;
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i].date) {
      const a = pts[i - 1], b = pts[i];
      const f = days(a.date, t) / Math.max(1, days(a.date, b.date));
      return (a[key] as number) + ((b[key] as number) - (a[key] as number)) * f;
    }
  }
  return pts[pts.length - 1][key] as number;
}

export function contractorCurve(v: VendorSummary, cal: Pick<WorkCalendar, 'isWorking'>, today: string): PoCurve {
  const total = v.poValue > 0 ? v.poValue : 0;

  // per PO work curves
  const work = v.pos.filter((p) => p.progress != null).map((p) => {
    if (p.progressFrom === 'activities') {
      const acts = p.activities.map((a) => ({ ...(a as unknown as Activity), weightage: 1 }));
      return { p, kind: 'acts' as const, curve: buildTimePhasedSCurve(acts, { cal, today }) };
    }
    return { p, kind: 'entered' as const, curve: null };
  });

  // dates: from the first PO / planned start / invoice to the last planned or forecast finish (at least today)
  const all: string[] = [today];
  for (const p of v.pos) {
    if (isIso(p.poDate)) all.push(p.poDate);
    for (const l of p.lines) for (const d of [l.invoiceDate, l.paymentDate]) if (isIso(d)) all.push(d);
  }
  for (const w of work) if (w.curve?.points.length) all.push(w.curve.points[0].date, w.curve.points[w.curve.points.length - 1].date);
  const start = all.reduce((a, b) => (a < b ? a : b));
  const end = all.reduce((a, b) => (a > b ? a : b));
  const set = new Set<string>([start, end, today]);
  const span = days(start, end);
  const step = span > 540 ? 'month' : 'week';
  if (step === 'week') {
    for (let d = addDays(start, (7 - toDate(start).getUTCDay()) % 7); d <= end; d = addDays(d, 7)) set.add(d);
  } else {
    const s = toDate(start);
    for (let m = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, 0)); toIso(m) <= end; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 2, 0))) set.add(toIso(m));
  }
  const dates = [...set].sort();

  const hasWork = work.length > 0;
  const planned = work.filter((w) => w.kind === 'acts');
  const hasPlan = planned.length > 0;
  const planTotal = planned.reduce((s, w) => s + w.p.poValue, 0);
  const workTotal = work.reduce((s, w) => s + w.p.poValue, 0);

  const workAt = (t: string, key: 'actual' | 'forecast') => {
    let s = 0;
    for (const w of work) {
      const wt = workTotal > 0 ? w.p.poValue / workTotal : 1 / work.length;
      if (w.kind === 'acts') s += wt * (at(w.curve!.points, key, t) ?? (key === 'forecast' ? (at(w.curve!.points, 'actual', t) ?? 0) : 0));
      else {
        const from = isIso(w.p.poDate) && w.p.poDate < today ? w.p.poDate : addDays(today, -1);
        const f = t >= today ? 1 : t <= from ? 0 : days(from, t) / Math.max(1, days(from, today));
        s += wt * (w.p.progress ?? 0) * f;
      }
    }
    return s;
  };
  const planAt = (t: string) => planned.reduce((s, w) => s + (planTotal > 0 ? w.p.poValue / planTotal : 1 / planned.length) * (at(w.curve!.points, 'planned', t) ?? 0), 0);
  const money = (pick: 'inv' | 'paid', t: string) => {
    let s = 0;
    for (const p of v.pos) for (const l of p.lines) {
      if (pick === 'paid' && !isPaid(l.status)) continue;
      const d = pick === 'inv' ? l.invoiceDate : l.paymentDate || l.invoiceDate;
      const when = isIso(d) ? d : today;
      if (when <= t) s += l.invoiceValue ?? 0;
    }
    return total > 0 ? Math.min(100, (s / total) * 100) : 0;
  };

  const points: PoCurvePoint[] = dates.map((t) => ({
    date: t,
    label: dayLabel(t),
    planned: hasPlan ? r1(planAt(t)) : null,
    work: hasWork && t <= today ? r1(workAt(t, 'actual')) : null,
    forecast: hasWork && t >= today && hasPlan ? r1(t === today ? workAt(t, 'actual') : Math.max(workAt(today, 'actual'), workAt(t, 'forecast'))) : null,
    invoiced: t <= today ? r1(money('inv', t)) : null,
    paid: t <= today ? r1(money('paid', t)) : null,
    pending: null,
  }));
  // work progress today = the table's figure (PO-value weighted average of the POs with progress)
  const workToday = v.progress;
  const todayPt = points.find((p) => p.date === today);
  if (todayPt && workToday != null) { todayPt.work = r1(workToday); if (todayPt.forecast != null) todayPt.forecast = r1(workToday); }
  for (const p of points) if (p.work != null && p.paid != null) p.pending = r1(Math.max(0, p.work - p.paid));
  const paidToday = r1(money('paid', today));
  return {
    points, hasWork, hasPlan,
    plannedToday: hasPlan ? r1(planAt(today)) : null,
    workToday: workToday == null ? null : r1(workToday),
    invoicedToday: r1(money('inv', today)),
    paidToday,
    gap: workToday == null ? null : r1(workToday - paidToday),
    pendingToday: v.payable == null ? null : v.poValue > 0 ? r1(Math.max(0, v.payable) / v.poValue * 100) : null,
  };
}
