import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { assertCanCreate, getProjectType, listProjectTypes, saveProjectTypes } from '@/server/projectTypes';
import { getStore } from '@/server/store';

/** GET → the project types; ?id= → one of them with all its activities. Planning only. */
export const GET = handler(async (req: Request) => {
  assertCanCreate(await requireUser({ edit: true, module: 'projects' }));
  const id = new URL(req.url).searchParams.get('id');
  return ok(id ? { type: await getProjectType(id) } : { types: await listProjectTypes() });
});

/** { templates: [...] } → keep the templates of the file. Planning only. */
export const POST = handler(async (req: Request) => {
  const u = await requireUser({ edit: true, module: 'projects' });
  assertCanCreate(u);
  const { templates } = await body<{ templates?: unknown }>(req);
  const types = await saveProjectTypes(templates);
  await getStore().addAudit([audit(u, { action: 'TEMPLATES_LOADED', projectId: 'GLOBAL', newValue: `${types.length} project templates: ${types.map((t) => t.name).join(', ')}`.slice(0, 900) })]);
  return ok({ types });
});
