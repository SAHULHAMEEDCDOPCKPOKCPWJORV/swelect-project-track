// Master Schedule → "Today's updates": what the site account (user@) changed today in one project.
// One row per activity that is in the Master Schedule, each field once: the value before today's first change → the
// value after the last one. A field put back to what it was is left out.
import type { Activity, AuditLog } from './types';
import { earnedPct, round2 } from './schedule';

/** The fields shown, in this order (the ones the site account may enter). */
export const UPDATE_FIELDS = ['progressPercent', 'completedQty', 'status', 'actualStartDate', 'actualEndDate', 'actualDuration', 'approvedOn', 'notApplicable', 'incharge', 'delayReason'];

export interface UpdateField { field: string; before: string | null; after: string | null }
export interface UserUpdate { activityId: string; sNo: number; activityName: string; section: string; at: string; fields: UpdateField[] }
export interface UserUpdates { date: string; email: string; updates: UserUpdate[]; overall: { before: number; now: number } | null }

const same = (a: string | null, b: string | null) => (a ?? '') === (b ?? '') || (!!a && !!b && !isNaN(Number(a)) && Number(a) === Number(b));

export function summariseUpdates(logs: AuditLog[], activities: Activity[]): Pick<UserUpdates, 'updates' | 'overall'> {
  const acts = new Map(activities.map((a) => [a.activityId, a]));
  const per = new Map<string, { at: string; fields: Map<string, UpdateField> }>();
  for (const l of [...logs].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
    if (!l.activityId || !l.fieldName || !UPDATE_FIELDS.includes(l.fieldName) || !acts.has(l.activityId)) continue;
    const p = per.get(l.activityId) ?? { at: l.timestamp, fields: new Map<string, UpdateField>() };
    const f = p.fields.get(l.fieldName);
    if (f) f.after = l.newValue;
    else p.fields.set(l.fieldName, { field: l.fieldName, before: l.oldValue, after: l.newValue });
    p.at = l.timestamp;
    per.set(l.activityId, p);
  }
  const updates: UserUpdate[] = [];
  const undo = new Map<string, number>();
  for (const [id, p] of per) {
    const fields = UPDATE_FIELDS.flatMap((k) => { const f = p.fields.get(k); return f && !same(f.before, f.after) ? [f] : []; });
    if (!fields.length) continue;
    const a = acts.get(id)!;
    if (fields[0].field === 'progressPercent') undo.set(id, Number(fields[0].before) || 0);
    updates.push({ activityId: id, sNo: a.sNo, activityName: a.activityName, section: a.section, at: p.at, fields });
  }
  updates.sort((a, b) => b.at.localeCompare(a.at) || a.sNo - b.sNo); // newest first
  const overall = undo.size
    ? { before: round2(earnedPct(activities.map((a) => (undo.has(a.activityId) ? { ...a, progressPercent: undo.get(a.activityId)! } : a)))), now: round2(earnedPct(activities)) }
    : null;
  return { updates, overall };
}
