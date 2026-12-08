// Manpower Management for one project: Civil & Site Execution activities (live from the Master Schedule)
// with their daily planned / actual manpower.
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { manpowerStore } from '@/server/manpowerStore';
import { activityRange, approvedHolidayMap, cleanCount, dayKind, dmy, manpowerActivities, scheduleSections, type MPDaily } from '@/lib/manpower';
import { getManpowerSections } from '@/server/manpowerSections';
import { isValidIso, todayIso } from '@/lib/calendar';
import { canEditModule } from '@/lib/access';

type Ctx = { params: Promise<{ id: string }> };
const str = (v: unknown, max: number) => (v == null ? null : String(v).trim().slice(0, max) || null);

export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser({ module: 'manpower' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id); // password-protected projects stay closed until their password is entered
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  const mp = manpowerStore();
  const [acts, daily, settings, incharges, holidays, sections] = await Promise.all([store.listActivities(id), mp.listDaily(id), mp.listSettings(id), mp.listIncharges(id), mp.listHolidays(), getManpowerSections(id)]);
  return ok({
    project: { id: project.id, name: project.name, location: [project.district, project.state].filter(Boolean).join(', '), capacityMw: project.capacityMw },
    activities: manpowerActivities(acts, sections),
    // the chosen manpower sections (null = Civil & Site Execution) and all sections of the schedule
    sections, allSections: scheduleSections(acts),
    daily, settings, incharges, holidays,
    today: todayIso(),
    canEdit: canEditModule(u, 'manpower'),
    isAdmin: u.role === 'Admin',
  });
});

/**
 * PUT { entries: [{ activityId, date, planned?, actual?, siteIncharge?, remarks?, offDayWork? }] }
 * Saves daily manpower. One record per project + activity + date (updates, never duplicates).
 */
export const PUT = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ edit: true, module: 'manpower' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  const { entries } = await body<{ entries?: Record<string, unknown>[] }>(req);
  if (!Array.isArray(entries) || !entries.length) throw new HttpError(400, 'Nothing to save');
  if (entries.length > 500) throw new HttpError(400, 'At most 500 entries per save');

  const mp = manpowerStore();
  const [acts, existing, holidays, sections] = await Promise.all([store.listActivities(id), mp.listDaily(id), mp.listHolidays(), getManpowerSections(id)]);
  const civil = new Map(manpowerActivities(acts, sections).map((a) => [a.activityId, a]));
  const have = new Map(existing.map((r) => [`${r.activityId}|${r.date}`, r]));
  const hmap = approvedHolidayMap(holidays);
  const today = todayIso();
  const out = new Map<string, MPDaily>();
  const notes: string[] = [];

  for (const e of entries) {
    const activityId = String(e.activityId ?? '').trim().toUpperCase();
    const date = String(e.date ?? '');
    const a = civil.get(activityId);
    const key = `${activityId}|${date}`;
    const prev = out.get(key) ?? have.get(key);
    if (!a && !prev) throw new HttpError(400, `${activityId || 'Activity'} is not a Civil & Site Execution activity of this project`);
    if (!isValidIso(date)) throw new HttpError(400, 'Date must be YYYY-MM-DD');
    if (!prev && a) {
      // New records only inside the activity's actual dates from the Master Schedule.
      const range = activityRange(a, today);
      if (!range || date < range.start || date > range.end) throw new HttpError(400, `${dmy(date)} is outside the actual dates of ${a.activityName}`);
    }
    const next: MPDaily = prev ? { ...prev } : { activityId, date, planned: null, actual: null, siteIncharge: null, remarks: null, offDayWork: false, activityName: a?.activityName ?? null, createdBy: u.email };
    if ('offDayWork' in e) next.offDayWork = !!e.offDayWork;
    for (const f of ['planned', 'actual'] as const) {
      if (!(f in e)) continue;
      const n = cleanCount(e[f]);
      if (n === 'invalid') throw new HttpError(400, `${f === 'planned' ? 'Planned' : 'Actual'} manpower must be a whole number from 0 to 10000`);
      next[f] = n;
    }
    if ('siteIncharge' in e) next.siteIncharge = str(e.siteIncharge, 80);
    if ('remarks' in e) next.remarks = str(e.remarks, 500);
    if (next.actual != null && date > today && (prev?.actual ?? null) !== next.actual) throw new HttpError(400, `Actual manpower cannot be entered for a future date (${dmy(date)})`);
    // Sundays are working days. Approved holidays: numbers only when work there was authorised.
    const k = dayKind(date, hmap);
    const hasNumbers = next.planned != null || next.actual != null;
    if (k.kind !== 'work' && hasNumbers && !next.offDayWork && ((prev?.planned ?? null) !== next.planned || (prev?.actual ?? null) !== next.actual))
      throw new HttpError(400, `${dmy(date)} is a holiday (${k.holidayName}). Mark it as a work day first.`);
    if (a) next.activityName = a.activityName;
    next.updatedBy = u.email;
    out.set(key, next);
    notes.push(`${activityId} ${dmy(date)}: manpower ${next.actual ?? '-'}${next.offDayWork && k.kind !== 'work' ? ' (off-day work)' : ''}`);
  }
  const rows = [...out.values()];
  await mp.upsertDaily(id, rows);
  await store.addAudit([audit(u, { action: 'MANPOWER_UPDATED', projectId: id, projectName: project.name, fieldName: 'manpower', newValue: `${rows.length} daily entr${rows.length === 1 ? 'y' : 'ies'}: ${notes.slice(0, 8).join('; ')}${notes.length > 8 ? ' …' : ''}` })]);
  return ok({ saved: rows });
});
