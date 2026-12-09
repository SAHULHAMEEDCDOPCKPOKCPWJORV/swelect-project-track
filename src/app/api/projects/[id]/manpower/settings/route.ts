// Per-activity manpower settings of a Civil & Site Execution activity: site incharge and planned daily manpower.
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { manpowerStore } from '@/server/manpowerStore';
import { cleanCount, manpowerActivities, MAX_MANPOWER } from '@/lib/manpower';
import { getManpowerSections } from '@/server/manpowerSections';

type Ctx = { params: Promise<{ id: string }> };

export const PUT = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ edit: true, module: 'manpower' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  const b = await body<{ activityId?: string; siteIncharge?: string | null; plannedManpower?: number | string | null }>(req);
  const a = manpowerActivities(await store.listActivities(id), await getManpowerSections(id)).find((x) => x.activityId === String(b.activityId ?? '').toUpperCase());
  if (!a) throw new HttpError(400, 'Not a manpower activity of this project');
  const mp = manpowerStore();
  const cur = (await mp.listSettings(id)).find((x) => x.activityId === a.activityId);
  const next = { activityId: a.activityId, siteIncharge: cur?.siteIncharge ?? null, plannedManpower: cur?.plannedManpower ?? null, activityName: a.activityName, sNo: a.sNo };
  const changes: { fieldName: string; oldValue: unknown; newValue: unknown }[] = [];
  if ('siteIncharge' in b) {
    const v = b.siteIncharge == null ? null : String(b.siteIncharge).trim().slice(0, 80) || null;
    changes.push({ fieldName: 'siteIncharge', oldValue: next.siteIncharge, newValue: v });
    next.siteIncharge = v;
  }
  if ('plannedManpower' in b) {
    const v = cleanCount(b.plannedManpower);
    if (v === 'invalid') throw new HttpError(400, `Planned manpower must be a whole number from 0 to ${MAX_MANPOWER}`);
    changes.push({ fieldName: 'plannedManpower', oldValue: next.plannedManpower, newValue: v });
    next.plannedManpower = v;
  }
  if (!changes.length) throw new HttpError(400, 'Nothing to change');
  await mp.upsertSetting(id, next, u.email);
  await store.addAudit(changes.map((c) => audit(u, { action: c.fieldName === 'siteIncharge' ? 'MANPOWER_INCHARGE_SET' : 'MANPOWER_PLANNED_SET', projectId: id, projectName: project.name, activityId: a.activityId, activityName: a.activityName, section: a.section, fieldName: c.fieldName, oldValue: c.oldValue == null ? null : String(c.oldValue), newValue: c.newValue == null ? null : String(c.newValue) })));
  return ok({ ok: true, setting: next });
});
