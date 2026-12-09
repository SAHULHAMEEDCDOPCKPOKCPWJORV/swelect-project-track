// Records in Activity History that an account opened a project (and how it got in).
import { audit, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess, getLocks } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { bypassesProjectLock } from '@/lib/types';

type Ctx = { params: Promise<{ id: string }> };

export const POST = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser();
  const { id } = await ctx.params;
  await assertProjectAccess(u, id); // hidden or still locked: nothing is recorded
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  const how = bypassesProjectLock(u) ? 'Management access (no project password needed)' : (await getLocks())[id] ? 'Project password' : 'No project password set';
  await store.addAudit([audit(u, { action: 'PROJECT_OPENED', projectId: id, projectName: project.name, fieldName: 'opened', newValue: how })]);
  return ok({ ok: true });
});
