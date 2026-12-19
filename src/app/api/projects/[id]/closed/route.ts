// Records in Activity History that an account closed (left) a project: switching to another
// project, "Close project", or closing the app (sent with navigator.sendBeacon).
import { audit, handler, ok, requireUser } from '@/server/auth';
import { getStore, HttpError } from '@/server/store';

type Ctx = { params: Promise<{ id: string }> };

export const POST = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser();
  const { id } = await ctx.params;
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  await store.addAudit([audit(u, { action: 'PROJECT_CLOSED', projectId: id, projectName: project.name, fieldName: 'closed', newValue: 'Project closed' })]);
  return ok({ ok: true });
});
