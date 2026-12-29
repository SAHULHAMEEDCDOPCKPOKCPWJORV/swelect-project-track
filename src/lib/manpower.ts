// Manpower Management (Civil, Site Execution & Construction by default): shared rules used by the page, the reports and the server.
//
// Activities are never copied: they come live from the Master Schedule. Only manpower numbers are stored,
// keyed by project + activity + date. Everything below is a pure function of that data.
import { addDays, toDate } from './calendar';
import type { Activity } from './types';

export interface MPDaily {
  activityId: string;
  date: string; // YYYY-MM-DD
  planned: number | null;
  actual: number | null;
  siteIncharge: string | null;
  remarks: string | null;
  /** Authorised work on a Sunday or an approved holiday. */
  offDayWork: boolean;
  activityName?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface MPActivitySetting {
  activityId: string;
  siteIncharge: string | null;
  /** Planned daily manpower (people per working day). A day's own planned value overrides it. */
  plannedManpower?: number | null;
  activityName?: string | null;
  sNo?: number | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export type HolidayStatus = 'pending' | 'approved' | 'rejected';
export interface CompanyHoliday {
  date: string;
  name: string;
  source: string; // 'Tamil Nadu public holiday' | 'Company'
  reference: string | null;
  status: HolidayStatus;
  createdBy?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface SiteIncharge {
  name: string;
  phone: string | null;
  active: boolean;
}

export const MAX_MANPOWER = 10000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Default manpower sections, by name: Civil ("CIVIL AND SITE EXECUTION", "Civil & Infrastructure Works"), Site Execution and Construction ("CONSTRUCTION"). */
export function isManpowerSection(section: string | null | undefined): boolean {
  const s = String(section ?? '');
  return /civil/i.test(s) || /site\s*(and\s*|&\s*)?execution/i.test(s) || /construction/i.test(s);
}

/** How the default manpower sections are named on the page and in the exports. */
export const DEFAULT_MANPOWER_LABEL = 'Civil, Site Execution and Construction';

/** Section names compared without regard to case or extra spaces. */
export const sectionKey = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Manpower activities of the Master Schedule, in Master Schedule order. A project can choose its own manpower
 * sections (e.g. "CIVIL & STRUCTURAL WORKS" and "BESS INSTALLATION"); without a choice, the Civil & Site
 * Execution sections are used.
 */
export function manpowerActivities(acts: Activity[], sections?: string[] | null): Activity[] {
  const pick = sections?.length ? new Set(sections.map(sectionKey)) : null;
  return acts.filter((a) => (pick ? pick.has(sectionKey(a.section)) : isManpowerSection(a.section))).sort((a, b) => a.sNo - b.sNo);
}

/** The project's sections in Master Schedule order (first appearance). */
export function scheduleSections(acts: Activity[]): string[] {
  const seen = new Map<string, string>();
  for (const a of [...acts].sort((x, y) => x.sNo - y.sNo)) if (a.section && !seen.has(sectionKey(a.section))) seen.set(sectionKey(a.section), a.section);
  return [...seen.values()];
}

export const weekdayOf = (date: string) => WEEKDAYS[toDate(date).getUTCDay()];
/** dd-mm-yyyy */
export const dmy = (date: string) => `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}`;

/**
 * The days an activity runs (Master Schedule), based on the work actually going on:
 *  - NA activity, or not started (no actual start): no days.
 *  - Partly done (1–99%): from its actual start up to today, or up to its actual end date when that is later
 *    (planned manpower for coming days). An actual end date that has already passed does not stop it: the work is
 *    still in progress. Marked open.
 *  - 0% (started, no progress recorded yet): between its actual dates; with no actual end yet, up to today (open).
 *  - Complete (100%): between its actual start and end (only the start day when no end is given).
 */
export type RangeActivity = Pick<Activity, 'actualStartDate' | 'actualEndDate'> & Partial<Pick<Activity, 'progressPercent' | 'notApplicable'>>;
export function activityRange(a: RangeActivity, today: string): { start: string; end: string; open: boolean } | null {
  if (a.notApplicable) return null;
  const s = a.actualStartDate;
  // progress not given at all: an activity with an actual end date counts as complete (as before)
  const pct = a.progressPercent == null ? (a.actualEndDate ? 100 : 0) : Number(a.progressPercent) || 0;
  if (!s) return null;
  const e = a.actualEndDate;
  const upTo = today >= s ? today : s;
  if (pct > 0 && pct < 100) return { start: s, end: e && e > upTo ? e : upTo, open: true };
  if (pct <= 0) return e ? { start: s, end: e >= s ? e : s, open: false } : { start: s, end: upTo, open: true };
  return e && e >= s ? { start: s, end: e, open: false } : { start: s, end: s, open: false };
}

/** Sundays are ordinary working days; only APPROVED company holidays close a day. */
export type DayKind = 'work' | 'holiday';
export interface DayRow {
  date: string;
  weekday: string;
  kind: DayKind;
  holidayName: string | null;
  record: MPDaily | null;
  /** Open for entry: a working day (Sundays included), or a holiday marked as a work day. */
  open: boolean;
  /** The date is no longer inside the activity's actual dates (the schedule changed): kept for review. */
  outOfRange: boolean;
  isFuture: boolean;
}

/** Approved holidays only, by date. */
export function approvedHolidayMap(h: CompanyHoliday[]): Map<string, string> {
  return new Map(h.filter((x) => x.status === 'approved').map((x) => [x.date, x.name]));
}

export function dayKind(date: string, holidays: Map<string, string>): { kind: DayKind; holidayName: string | null } {
  const name = holidays.get(date) ?? null;
  return name ? { kind: 'holiday', holidayName: name } : { kind: 'work', holidayName: null };
}

/**
 * One row per calendar day of the activity, from its actual start to its actual end (Sundays included,
 * never skipped), plus any saved records that now fall outside those dates (flagged, never deleted).
 */
export function buildDays(a: RangeActivity, records: MPDaily[], holidays: Map<string, string>, today: string): DayRow[] {
  const byDate = new Map(records.map((r) => [r.date, r]));
  const out: DayRow[] = [];
  const range = activityRange(a, today);
  const seen = new Set<string>();
  if (range) {
    let guard = 0;
    for (let d = range.start; d <= range.end && guard < 1000; d = addDays(d, 1), guard++) {
      const k = dayKind(d, holidays);
      const rec = byDate.get(d) ?? null;
      out.push({ date: d, weekday: weekdayOf(d), ...k, record: rec, open: k.kind === 'work' || !!rec?.offDayWork, outOfRange: false, isFuture: d > today });
      seen.add(d);
    }
  }
  for (const r of records) {
    if (seen.has(r.date)) continue;
    const k = dayKind(r.date, holidays);
    out.push({ date: r.date, weekday: weekdayOf(r.date), ...k, record: r, open: k.kind === 'work' || r.offDayWork, outOfRange: true, isFuture: r.date > today });
  }
  return out.sort((x, y) => x.date.localeCompare(y.date));
}

export type Band = 'green' | 'orange' | 'red';
/** Green: 100% or above. Orange: 75% to below 100%. Red: below 75%. */
export function bandOf(p: number | null): Band | null {
  if (p == null) return null;
  return p >= 100 ? 'green' : p >= 75 ? 'orange' : 'red';
}
export const BAND_HEX: Record<Band, string> = { green: '#10b981', orange: '#f59e0b', red: '#ef4444' };
/** Deeper shades for badges with white text (readable in both themes). */
export const BAND_BADGE: Record<Band, string> = { green: '#047857', orange: '#b45309', red: '#b91c1c' };
export const fmtPct = (p: number | null) => (p == null ? '—' : `${p.toFixed(1)}%`);
/** Whole numbers as they are, others to one decimal: 5 → "5", 4.5 → "4.5", null → "—". */
export const fmtCount = (n: number | null | undefined) => (n == null ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * Manpower deployment, the one rule used everywhere (activity, day, week, month, project):
 *  - Working days so far = the activity's days from actual start to actual end that are open (Sundays included,
 *    approved holidays only if opened as work days), up to today.
 *  - Days worked = those days with manpower deployed (actual > 0).
 *  - Manpower % = days worked ÷ working days so far × 100.
 *  - Actual manpower = total man-days entered; Actual Manpower / Day = average over the days entered.
 */
export interface Totals {
  /** Total man-days entered. */
  actual: number;
  /** Working days so far (open days up to today). */
  daysTotal: number;
  /** Working days so far with manpower deployed. */
  daysWorked: number;
  /** Days with an actual number entered (0 included). */
  daysReported: number;
  avgActual: number | null;
  pct: number | null;
}
export function deploymentOf(days: DayRow[], today: string): Totals {
  let actual = 0, daysTotal = 0, daysWorked = 0, daysReported = 0;
  for (const d of days) {
    const a = d.record?.actual;
    if (a != null && !d.outOfRange) { actual += a; daysReported++; }
    if (d.outOfRange || !d.open || d.date > today) continue;
    daysTotal++;
    if (a != null && a > 0) daysWorked++;
  }
  return { actual, daysTotal, daysWorked, daysReported, avgActual: daysReported ? actual / daysReported : null, pct: daysTotal ? (daysWorked / daysTotal) * 100 : null };
}

export interface ActivityView {
  activity: Activity;
  days: DayRow[];
  totals: Totals;
  siteIncharge: string | null;
  range: { start: string; end: string; open: boolean } | null;
  /** Saved records outside the current actual dates (schedule changed). */
  flagged: number;
  active: boolean;
}

export function activityViews(acts: Activity[], daily: MPDaily[], settings: MPActivitySetting[], holidays: CompanyHoliday[], today: string, sections?: string[] | null): ActivityView[] {
  const hmap = approvedHolidayMap(holidays);
  const recs = new Map<string, MPDaily[]>();
  for (const r of daily) (recs.get(r.activityId) ?? recs.set(r.activityId, []).get(r.activityId)!).push(r);
  const set = new Map(settings.map((s) => [s.activityId, s]));
  return manpowerActivities(acts, sections).map((a) => {
    const days = buildDays(a, recs.get(a.activityId) ?? [], hmap, today);
    const range = activityRange(a, today);
    return {
      activity: a,
      days,
      totals: deploymentOf(days, today),
      siteIncharge: set.get(a.activityId)?.siteIncharge ?? null,
      range,
      flagged: days.filter((d) => d.outOfRange).length,
      active: !!range && range.start <= today && today <= range.end && Number(a.progressPercent) < 100,
    };
  });
}

/** Actual Manpower / Day as shown: average of the daily actual entries, to one decimal. */
export function actualPerDay(v: Pick<ActivityView, 'totals'>): number | null {
  return v.totals.avgActual == null ? null : Math.round(v.totals.avgActual * 10) / 10;
}

/** Saved manpower whose activity is no longer in the manpower sections of the schedule (kept, shown for review). */
export function orphanRecords(acts: Activity[], daily: MPDaily[], sections?: string[] | null): MPDaily[] {
  const ids = new Set(manpowerActivities(acts, sections).map((a) => a.activityId));
  return daily.filter((r) => !ids.has(r.activityId));
}

export interface Dashboard extends Totals {
  activeActivities: number;
  /** Activities whose manpower % is below 100 (days without manpower). */
  belowFull: number;
  siteIncharges: number;
}
export function dashboardOf(views: ActivityView[], incharges: SiteIncharge[], today: string): Dashboard {
  const t = deploymentOf(views.flatMap((v) => v.days), today);
  const names = new Set<string>();
  for (const v of views) {
    if (v.siteIncharge?.trim()) names.add(v.siteIncharge.trim().toLowerCase());
    for (const d of v.days) if (d.record?.siteIncharge?.trim()) names.add(d.record.siteIncharge.trim().toLowerCase());
  }
  for (const i of incharges) if (i.active && i.name.trim()) names.add(i.name.trim().toLowerCase());
  return {
    ...t,
    activeActivities: views.filter((v) => v.active).length,
    belowFull: views.filter((v) => v.totals.pct != null && v.totals.pct < 100).length,
    siteIncharges: names.size,
  };
}

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const dow = toDate(date).getUTCDay();
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

export interface PeriodRow extends Totals { key: string; label: string; from: string; to: string }
/** All activities' days grouped by day, week (Monday–Sunday) or month. */
export function periodReport(views: ActivityView[], by: 'day' | 'week' | 'month', today: string): PeriodRow[] {
  const groups = new Map<string, DayRow[]>();
  for (const v of views) for (const d of v.days) {
    if (d.outOfRange) continue;
    if (d.date > today && d.record?.actual == null) continue;
    const k = by === 'day' ? d.date : by === 'week' ? weekStart(d.date) : d.date.slice(0, 7);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(d);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, ds]) => {
    const from = by === 'month' ? `${k}-01` : k;
    const to = by === 'day' ? k : by === 'week' ? addDays(k, 6) : (() => { const d = toDate(`${k}-01`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10); })();
    const label = by === 'day' ? `${dmy(k)} ${weekdayOf(k).slice(0, 3)}` : by === 'week' ? `${dmy(from)} – ${dmy(to)}` : toDate(from).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    return { key: k, label, from, to, ...deploymentOf(ds, today) };
  });
}

/** Clean, bounded manpower count from user input: null (blank) or a whole number 0..MAX_MANPOWER. */
export function cleanCount(v: unknown): number | null | 'invalid' {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || n < 0 || n > MAX_MANPOWER || Math.floor(n) !== n) return 'invalid';
  return n;
}

// ───────── one manpower count per day for the whole site ─────────

/** Manpower activities running on a date (see activityRange: in-progress work up to today; completed work inside its actual dates), in S.No order. */
export function runningOn<A extends Pick<Activity, 'activityId' | 'sNo'> & RangeActivity>(acts: A[], date: string, today: string): A[] {
  return acts.filter((a) => { const r = activityRange(a, today); return !!r && date >= r.start && date <= r.end; }).sort((a, b) => a.sNo - b.sNo);
}

/**
 * Splits a day's total over the running activities in whole people: by each activity's planned manpower when
 * every running activity has one, otherwise equally. Largest remainders get the extra people (S.No order on ties),
 * so the parts always add up to the total.
 */
export function splitTotal(total: number, acts: { activityId: string; plannedManpower?: number | null }[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!acts.length) return out;
  const byPlan = acts.every((a) => (a.plannedManpower ?? 0) > 0);
  const w = acts.map((a) => (byPlan ? Number(a.plannedManpower) : 1));
  const sum = w.reduce((s, x) => s + x, 0);
  const raw = w.map((x) => (total * x) / sum);
  const base = raw.map(Math.floor);
  let left = total - base.reduce((s, x) => s + x, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (const o of order) { if (left <= 0) break; base[o.i]++; left--; }
  acts.forEach((a, i) => out.set(a.activityId, base[i]));
  return out;
}

export interface DayTotal {
  date: string;
  /** People on site that day = the sum of the activities' manpower that day. */
  total: number;
  parts: { activityId: string; actual: number }[];
}
/** One row per date that has manpower, newest first. */
export function dailyTotals(daily: MPDaily[], activityIds?: Set<string>): DayTotal[] {
  const m = new Map<string, DayTotal>();
  for (const r of daily) {
    if (r.actual == null || (activityIds && !activityIds.has(r.activityId))) continue;
    const d = m.get(r.date) ?? { date: r.date, total: 0, parts: [] };
    d.total += r.actual;
    d.parts.push({ activityId: r.activityId, actual: r.actual });
    m.set(r.date, d);
  }
  return [...m.values()].sort((a, b) => b.date.localeCompare(a.date));
}



// ───────── project dashboard: manpower graph ─────────

export type GraphMode = 'day' | 'week' | 'month';
export interface GraphBar {
  key: string;
  /** Short name under the bar. */
  label: string;
  /** Full period, for the tooltip. */
  full: string;
  /** Day: people on site. Week / month: man-days. null = nothing entered (not the same as 0). */
  people: number | null;
  daysEntered: number;
  avg: number | null;
}
export interface ManpowerGraph {
  latest: DayTotal | null;
  manDays: number;
  daysEntered: number;
  avgPerDay: number | null;
  peak: DayTotal | null;
  bars: Record<GraphMode, GraphBar[]>;
  /** Date of the first entry. */
  first: string | null;
  /** Each day with an entry: its total and the people of each activity, most first. */
  byDay: Map<string, { total: number; activities: DayActivity[] }>;
}
export interface DayActivity { activityId: string; sNo: number; name: string; people: number }

const DAYS_SHOWN = 30, WEEKS_SHOWN = 12, MONTHS_SHOWN = 12;

/** The figures of the dashboard's manpower graph, from the same daily totals as the Manpower Management page. */
export function manpowerGraph(acts: Activity[], daily: MPDaily[], today: string, sections?: string[] | null): ManpowerGraph {
  const civil = manpowerActivities(acts, sections);
  const totals = dailyTotals(daily, new Set(civil.map((a) => a.activityId))).filter((d) => d.date <= today); // newest first
  const byDate = new Map(totals.map((d) => [d.date, d]));
  const manDays = totals.reduce((s, d) => s + d.total, 0);
  const first = totals[totals.length - 1]?.date;

  const bar = (key: string, label: string, full: string, ds: DayTotal[]): GraphBar => {
    const sum = ds.reduce((s, d) => s + d.total, 0);
    return { key, label, full, people: ds.length ? sum : null, daysEntered: ds.length, avg: ds.length ? sum / ds.length : null };
  };
  const bars: ManpowerGraph['bars'] = { day: [], week: [], month: [] };
  if (first) {
    const from = [first, addDays(today, 1 - DAYS_SHOWN)].sort()[1];
    for (let d = from; d <= today; d = addDays(d, 1)) bars.day.push(bar(d, dmy(d).slice(0, 5), `${dmy(d)} ${weekdayOf(d)}`, byDate.has(d) ? [byDate.get(d)!] : []));
    const wFrom = [weekStart(first), addDays(weekStart(today), -7 * (WEEKS_SHOWN - 1))].sort()[1];
    for (let w = wFrom; w <= today; w = addDays(w, 7)) { const end = addDays(w, 6); bars.week.push(bar(w, dmy(w).slice(0, 5), `${dmy(w)} – ${dmy(end)}`, totals.filter((d) => d.date >= w && d.date <= end))); }
    let [y, m] = first.split('-').map(Number);
    for (let k = first.slice(0, 7); k <= today.slice(0, 7); k = `${y}-${String(m).padStart(2, '0')}`) {
      const label = toDate(`${k}-01`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
      bars.month.push(bar(k, label, label, totals.filter((d) => d.date.startsWith(k))));
      if (++m > 12) { m = 1; y++; }
    }
    bars.month = bars.month.slice(-MONTHS_SHOWN);
  }

  const names = new Map(civil.map((x) => [x.activityId, x]));
  const byDay: ManpowerGraph['byDay'] = new Map(totals.map((d) => [d.date, {
    total: d.total,
    activities: d.parts.filter((p) => p.actual > 0).map((p) => ({ activityId: p.activityId, sNo: names.get(p.activityId)!.sNo, name: names.get(p.activityId)!.activityName, people: p.actual })).sort((x, y) => y.people - x.people || x.sNo - y.sNo),
  }]));
  return {
    latest: totals[0] ?? null,
    manDays,
    daysEntered: totals.length,
    avgPerDay: totals.length ? manDays / totals.length : null,
    peak: totals.reduce<DayTotal | null>((a, d) => (!a || d.total > a.total ? d : a), null),
    bars,
    first: first ?? null,
    byDay,
  };
}

export interface WorkWeek { key: string; label: string; full: string; count: number }
export interface WorkPlan {
  weeks: WorkWeek[];
  /** Not finished yet: in progress today first, then the next ones to start. */
  list: { activityId: string; sNo: number; name: string; start: string; end: string; running: boolean }[];
  running: number;
  upcoming: number;
  total: number;
}
/**
 * The manpower activities by their actual dates (Master Schedule): how many are on each week from this week on, and
 * which run now or start next. Shown on the dashboard while no manpower has been entered yet. Counts activities, not people.
 */
export function workPlan(acts: Activity[], today: string, sections?: string[] | null): WorkPlan {
  const civil = manpowerActivities(acts, sections).filter((a) => !a.notApplicable);
  const on = civil.flatMap((a) => {
    const r = activityRange(a, today);
    return r && r.end >= today && Number(a.progressPercent) < 100 ? [{ activityId: a.activityId, sNo: a.sNo, name: a.activityName, start: r.start, end: r.end, running: r.start <= today }] : [];
  }).sort((a, b) => Number(b.running) - Number(a.running) || (a.running ? a.sNo - b.sNo : a.start.localeCompare(b.start) || a.sNo - b.sNo));
  const weeks: WorkWeek[] = [];
  const last = on.reduce((m, a) => (a.end > m ? a.end : m), '');
  for (let w = weekStart(today); w <= last && weeks.length < 16; w = addDays(w, 7)) {
    const end = addDays(w, 6), from = w < today ? today : w;
    weeks.push({ key: w, label: dmy(w).slice(0, 5), full: `${dmy(w)} – ${dmy(end)}`, count: on.filter((a) => a.start <= end && a.end >= from).length });
  }
  const running = on.filter((a) => a.running).length;
  return { weeks, list: on, running, upcoming: on.length - running, total: civil.length };
}
