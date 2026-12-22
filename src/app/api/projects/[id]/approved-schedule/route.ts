// The schedule as it was approved when the project was added (read only; null for older projects).
import { handler, ok, requireUser } from '@/server/auth';
import { getSetting } from '@/server/db';
import { assertProjectAccess } from '@/server/projectLock';
import { APPROVED_KEY, type ApprovedSchedule } from '@/lib/projectTypes';

export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser({ module: 'projects' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  return ok({ approved: await getSetting<ApprovedSchedule | null>(APPROVED_KEY(id), null) });
});
