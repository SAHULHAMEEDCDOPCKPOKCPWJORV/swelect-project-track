// Which Master Schedule sections of this project get Manpower Management.
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { getManpowerSections, setManpowerSections } from '@/server/manpowerSections';
import { scheduleSections, sectionKey } from '@/lib/manpower';

type Ctx = { params: Promise<{ id: string }> };

/** PUT { sections: ["CIVIL & STRUCTURAL WORKS", ...] } — [] or null goes back to the Civil, Site Execution & Construction sections. */
export const PUT = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ edit: true, module: 'manpower' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  const { sections } = await body<{ sections?: unknown }>(req);
  if (sections != null && (!Array.isArray(sections) || sections.length > 100 || sections.some((s) => typeof s !== 'string'))) throw new HttpError(400, 'sections must be a list of section names');
  const own = scheduleSections(await store.listActivities(id));
  const byKey = new Map(own.map((s) => [sectionKey(s), s]));
  const want = [...new Set(((sections as string[] | null) ?? []).map(sectionKey).filter(Boolean))];
  const missing = want.filter((k) => !byKey.has(k));
  if (missing.length) throw new HttpError(400, `Not a section of this project's Master Schedule: ${missing.join(', ')}`);
  // stored in Master Schedule order, spelled as in the schedule
  const chosen = own.filter((s) => want.includes(sectionKey(s)));
  const before = await getManpowerSections(id);
  await setManpowerSections(id, chosen);
  await store.addAudit([audit(u, { action: 'MANPOWER_SECTIONS_SET', projectId: id, projectName: project.name, fieldName: 'manpowerSections', oldValue: before ? before.join(' | ') : 'Civil, Site Execution & Construction (default)', newValue: chosen.length ? chosen.join(' | ') : 'Civil, Site Execution & Construction (default)' })]);
  return ok({ sections: chosen.length ? chosen : null });
});
