// Critical activities: delayed / on-hold work graded by how much it threatens the finish (same grading as the
// risk register): Critical = on the critical path and more than 10 days late (or on hold), High = on the critical
// path and late, or more than 15 days late / holding up more than 10 successors, Medium = more than 5 days late.
import { buildRisks, type RiskItem } from './report';
import { isPlanned, type ProjectAnalysis } from './schedule';
import type { Activity } from './types';

export const SEVERITY_HEX = { Critical: '#e11d48', High: '#f97316', Medium: '#fbbf24' } as const;
export type Sev = keyof typeof SEVERITY_HEX;

export interface CriticalView {
  /** Critical and High items, most severe first */
  items: (RiskItem & { forecastEnd: string; plannedEnd: string; progress: number; plannedPct: number; reason: string })[];
  bySection: { key: string; Critical: number; High: number; Medium: number; maxDelay: number }[];
  totals: { Critical: number; High: number; Medium: number; onPath: number; maxDelay: number; finishImpact: number };
}

/** Planned % of an activity at a date: the share of its planned working days already past. */
function plannedPctAt(a: Activity, today: string, cal?: { countWorking: (a: string, b: string) => number }) {
  if (!isPlanned(a)) return 0;
  if (today >= a.plannedEndDate) return 100;
  if (today < a.plannedStartDate) return 0;
  const tot = cal ? cal.countWorking(a.plannedStartDate, a.plannedEndDate) : 0;
  const done = cal ? cal.countWorking(a.plannedStartDate, today) : 0;
  return tot > 0 ? Math.min(100, Math.round((done / tot) * 1000) / 10) : 0;
}

export function criticalView(acts: Activity[], an: ProjectAnalysis, sectionKeys: string[], cal?: { countWorking: (a: string, b: string) => number }): CriticalView {
  const risks = buildRisks(acts, an).filter((r) => r.severity !== 'Low');
  const byAct = new Map(acts.map((a) => [a.activityId, a]));
  const bySection = sectionKeys.map((key) => {
    const rs = risks.filter((r) => r.section === key);
    return { key, Critical: rs.filter((r) => r.severity === 'Critical').length, High: rs.filter((r) => r.severity === 'High').length, Medium: rs.filter((r) => r.severity === 'Medium').length, maxDelay: Math.max(0, ...rs.map((r) => r.delayDays)) };
  });
  const items = risks
    .filter((r) => r.severity === 'Critical' || r.severity === 'High')
    .map((r) => { const a = byAct.get(r.activityId)!; return { ...r, forecastEnd: an.byId.get(r.activityId)?.forecastEnd ?? a.plannedEndDate, plannedEnd: a.plannedEndDate, progress: Number(a.progressPercent), plannedPct: plannedPctAt(a, an.today, cal), reason: (a.delayReason ?? '').trim() }; });
  const open = acts.filter((a) => Number(a.progressPercent) < 100);
  return {
    items, bySection,
    totals: {
      Critical: risks.filter((r) => r.severity === 'Critical').length,
      High: risks.filter((r) => r.severity === 'High').length,
      Medium: risks.filter((r) => r.severity === 'Medium').length,
      onPath: open.filter((a) => an.byId.get(a.activityId)?.critical).length,
      maxDelay: Math.max(0, ...risks.map((r) => r.delayDays)),
      finishImpact: Math.max(0, ...risks.map((r) => r.finishImpact)),
    },
  };
}
