import { handler, ok, requireUser } from '@/server/auth';
import { assertCanCreate, getProjectType, listProjectTypes } from '@/server/projectTypes';

/** GET → the project types; ?id= → one of them with all its activities. Planning only. */
export const GET = handler(async (req: Request) => {
  assertCanCreate(await requireUser({ edit: true, module: 'projects' }));
  const id = new URL(req.url).searchParams.get('id');
  return ok(id ? { type: await getProjectType(id) } : { types: await listProjectTypes() });
});
