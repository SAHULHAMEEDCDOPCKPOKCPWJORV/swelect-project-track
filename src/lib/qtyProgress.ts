// Automatic, quantity-based progress for a project that has a progress model (Rajasthan - BIKANER).
// Every section is either
//   quantity  : activity progress = completed qty / total qty × 100   (balance = total − completed)
//               a row whose Total Qty or Completed Qty is NA is not quantity based: its Progress % is entered directly
//               Progress % may also be typed on any quantity row: the completed quantity is then set to match it
//   milestone : activity progress = 100 only once the official approval date is entered, else 0
// Section progress = weighted average of its activities (quantity sections by planned duration, milestone
// sections by milestone weight, 1 each unless set). Overall progress = Σ section progress × section weight.
// The activity weightage of such a project is derived from these weights, so the dashboard, S-curves and
// reports (which all use activity weightage) show exactly the same numbers. Manual Progress % only on NA rows.
import { isPlanned } from './schedule';
import type { Activity } from './types';

export type SectionMode = 'quantity' | 'milestone';
export interface ProgressSection { name: string; mode: SectionMode; weight: number }
export interface ProgressModel { sections: ProgressSection[]; milestoneWeights?: Record<string, number> }

export const PROGRESS_MODEL_KEY = (projectId: string) => `progress.model.${projectId}`;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const norm = (s: string) => s.trim().toLowerCase();

export const sectionOf = (m: ProgressModel, section: string) => m.sections.find((s) => norm(s.name) === norm(section)) ?? null;

/** Total quantity of an activity (null = not applicable yet). */
export const totalQty = (a: Pick<Activity, 'quantity'>) => (a.quantity != null && Number(a.quantity) > 0 ? Number(a.quantity) : null);

/** "NA" typed in a quantity cell. */
export const isNA = (v: unknown) => typeof v === 'string' && /^\s*n\s*\/?\s*a\s*$/i.test(v);

type QtyRow = Pick<Activity, 'quantity'> & Partial<Pick<Activity, 'completedQty' | 'qtyNa' | 'pctManual'>>;
/** Total Qty or Completed Qty NA: the row has no usable quantities. */
export const isQtyNA = (a: QtyRow) => totalQty(a) == null || !!a.qtyNa || isNA(a.completedQty);
/** Quantity-section row whose Progress % is the typed one: quantities NA, or % typed directly (until a completed qty is entered). */
export const isManualPct = (a: QtyRow, mode: SectionMode | null | undefined) => mode === 'quantity' && (isQtyNA(a) || !!a.pctManual);

/** Completed ÷ total quantity as Progress % (one decimal, 0–100). */
export const pctFromQty = (total: number, done: unknown) => r1(Math.min(100, Math.max(0, (Number(done) || 0) / total) * 100));

/** Completed quantity for a typed Progress %: the shortest number that gives this % again (50 % of 3,903 → 1952, 44.3 % of 14.11 → 6.25). */
export function qtyFromPct(total: number, pct: number): number {
  const p = Math.min(100, Math.max(0, Number(pct) || 0));
  if (p === 0) return 0;
  if (p >= 100) return total;
  const exact = (total * p) / 100;
  for (let d = 0; d <= 6; d++) {
    const n = Number(exact.toFixed(d));
    if (n > 0 && n <= total && pctFromQty(total, n) === r1(p)) return n;
  }
  return Number(exact.toFixed(6));
}

/**
 * Completed Qty and Progress % of one activity always go together (every project, wherever there is a total quantity):
 * a new completed or total quantity sets the %, a new % sets the completed quantity. `next` is the activity after the
 * edit; the result is what else has to change. Without a total quantity, or with the quantity NA, the % stands alone.
 */
export function linkQtyPct(next: Activity, edited: 'completedQty' | 'quantity' | 'progressPercent'): { completedQty?: number; progressPercent?: number } {
  const t = totalQty(next);
  if (t == null || isQtyNA(next)) return {};
  if (edited === 'progressPercent') return next.notApplicable ? {} : { completedQty: qtyFromPct(t, Number(next.progressPercent)) };
  const done = next.completedQty as unknown;
  const blank = done == null || String(done).trim() === '';
  if (edited === 'quantity' && blank) return {}; // nothing entered as completed yet: the % stays
  if (!blank && !Number.isFinite(Number(done))) return {}; // still typing
  return { progressPercent: pctFromQty(t, done) };
}

/** Progress % of one activity under the model (NA rows of quantity sections: the entered Progress %). */
export function activityPct(a: Activity, mode: SectionMode): number | null {
  if (a.notApplicable) return null; // NA activity: not counted
  if (mode === 'milestone') return a.approvedOn ? 100 : 0;
  const t = totalQty(a);
  if (t == null || isManualPct(a, mode)) return r1(Math.min(100, Math.max(0, Number(a.progressPercent) || 0)));
  return r1(Math.min(100, Math.max(0, (Number(a.completedQty) || 0) / t) * 100));
}

/** Within-section weights: planned duration (quantity) or milestone weight (default 1). Undated activities carry none. */
function innerWeights(list: Activity[], mode: SectionMode, m: ProgressModel): number[] {
  return list.map((a) => {
    if (!isPlanned(a)) return 0;
    if (mode === 'milestone') return Math.max(0, Number(m.milestoneWeights?.[a.activityId] ?? 1));
    return a.isMilestone ? 0 : Math.max(0, Number(a.plannedDuration) || 0);
  });
}

/** Activities with progress % and weightage set by the model. Activities of sections outside the model keep weight 0. */
export function applyProgressModel(acts: Activity[], m: ProgressModel): Activity[] {
  const wSum = m.sections.reduce((s, x) => s + Math.max(0, x.weight), 0) || 1;
  const weight = new Map<string, number>();
  for (const sec of m.sections) {
    const list = acts.filter((a) => norm(a.section) === norm(sec.name));
    const inner = innerWeights(list, sec.mode, m);
    const t = inner.reduce((s, x) => s + x, 0);
    list.forEach((a, i) => weight.set(a.activityId, t > 0 ? r4(((Math.max(0, sec.weight) / wSum) * 100 * inner[i]) / t) : 0));
  }
  return acts.map((a) => {
    const sec = sectionOf(m, a.section);
    if (!sec) return { ...a, weightage: 0 };
    return { ...a, progressPercent: activityPct(a, sec.mode) ?? 0, weightage: weight.get(a.activityId) ?? 0 };
  });
}

export interface UomTotals { uom: string; total: number; completed: number; balance: number }
export interface SectionProgress {
  name: string; mode: SectionMode; weight: number; weightShare: number; progress: number | null;
  activities: number; applicable: number; complete: number; notApplicable: number; manual: number; undated: number;
  quantities: UomTotals[]; approved: number; pending: number;
}

/** Section figures for the dashboard: progress, completion and balance (per unit for quantity sections). */
export function sectionProgress(acts: Activity[], m: ProgressModel): { sections: SectionProgress[]; overall: number } {
  const wSum = m.sections.reduce((s, x) => s + Math.max(0, x.weight), 0) || 1;
  const sections = m.sections.map((sec) => {
    const list = acts.filter((a) => norm(a.section) === norm(sec.name));
    const inner = innerWeights(list, sec.mode, m);
    const t = inner.reduce((s, x) => s + x, 0);
    const pcts = list.map((a) => activityPct(a, sec.mode));
    const progress = t > 0 ? r1(list.reduce((s, _a, i) => s + (inner[i] * (pcts[i] ?? 0)) / t, 0)) : null;
    const byUom = new Map<string, UomTotals>();
    if (sec.mode === 'quantity') for (const a of list) {
      const tot = totalQty(a);
      if (tot == null || isQtyNA(a)) continue; // NA rows have no quantities
      const u = (a.uom || '—').trim();
      const x = byUom.get(u) ?? { uom: u, total: 0, completed: 0, balance: 0 };
      x.total += tot; x.completed += Math.min(tot, Number(a.completedQty) || 0); x.balance = x.total - x.completed;
      byUom.set(u, x);
    }
    const approved = sec.mode === 'milestone' ? list.filter((a) => a.approvedOn).length : 0;
    return {
      name: sec.name, mode: sec.mode, weight: sec.weight, weightShare: (Math.max(0, sec.weight) / wSum) * 100, progress,
      activities: list.length, applicable: pcts.filter((p) => p != null).length, complete: pcts.filter((p) => p === 100).length,
      notApplicable: pcts.filter((p) => p == null).length, manual: list.filter((a) => isManualPct(a, sec.mode)).length, undated: list.filter((a) => !isPlanned(a)).length,
      quantities: [...byUom.values()].map((x) => ({ ...x, total: r4(x.total), completed: r4(x.completed), balance: r4(x.balance) })),
      approved, pending: sec.mode === 'milestone' ? list.length - approved : 0,
    };
  });
  const overall = r1(sections.reduce((s, x) => s + ((x.progress ?? 0) * x.weightShare) / 100, 0));
  return { sections, overall };
}

/** What typing `v` into a Progress % box does, given whether the activity is NA now.
 *  - On an NA activity, any change to the "NA" text clears NA: digits typed give that %, deleting leaves 0 %.
 *  - Otherwise "NA" (or an N anywhere, e.g. "0N" while typing over 0) makes it NA; a number sets the %.
 *  Returns null while the text is not a number yet. */
export function progressInput(wasNA: boolean, v: unknown): { progressPercent?: number; notApplicable: boolean } | null {
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  const s = v == null ? '' : String(v).trim();
  if (wasNA) {
    if (/^n\/?a[/a]*$/i.test(s)) return { notApplicable: true }; // unchanged (the box shows NA after the N: the A typed next makes it NAA)
    const digits = s.replace(/[^0-9.]/g, '');
    return { progressPercent: clamp(Number(digits) || 0), notApplicable: false };
  }
  if (isNA(v) || /n/i.test(s)) return { notApplicable: true };
  if (s === '') return { progressPercent: 0, notApplicable: false };
  if (!Number.isFinite(Number(s))) return null;
  return { progressPercent: clamp(Number(s) || 0), notApplicable: false };
}
