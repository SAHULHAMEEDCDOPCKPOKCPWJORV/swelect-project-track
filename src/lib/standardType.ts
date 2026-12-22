// The standard SWELECT schedule in the form of a project type, so it goes through the same steps as the uploaded ones.
import { addDays, todayIso } from './calendar';
import { templateActivities } from './master';
import type { ProjectTypeDetail, TypeRow } from './projectTypes';

export const isStandardType = (id: string) => id === 'standard' || id === 'standard-po';
export function standardType(id: string): ProjectTypeDetail {
  const po = id === 'standard-po';
  const acts = templateActivities(po);
  const at = new Map(acts.map((a, i) => [a.activityId, i]));
  const rows: TypeRow[] = acts.map((a, key) => ({
    key, name: a.name, section: a.section, department: a.department, activityId: a.activityId,
    days: a.isMilestone ? 0 : a.finishDay - a.startDay + 1, offset: a.startDay,
    links: a.predecessors.filter((p) => at.has(p)).map((p) => ({ to: at.get(p)!, type: 'FS' as const, lag: a.startDay - acts[at.get(p)!].finishDay })),
    source: a.predecessors.some((p) => at.has(p)) ? 'pdf' : 'start', quantity: null, uom: '', on: true,
  }));
  const start = todayIso();
  return {
    id, name: `SWELECT standard schedule${po ? ' with PO section' : ''}`, capacityMw: 5, projectType: 'Solar EPC', start, finish: addDays(start, Math.max(...acts.map((a) => a.finishDay))),
    activities: rows.length, sections: [...new Set(rows.map((r) => r.section))], withQuantity: 0, hasLinks: true, refCapacity: 5, rows,
  };
}
