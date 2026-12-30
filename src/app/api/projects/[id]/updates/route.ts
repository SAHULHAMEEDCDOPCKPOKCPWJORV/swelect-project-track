import { handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore } from '@/server/store';
import { ACTUALS_ONLY_EMAILS } from '@/lib/types';
import { todayIso } from '@/lib/calendar';
import { summariseUpdates } from '@/lib/userUpdates';

/** Master Schedule → "Today's updates": the activities user@ changed today (India time) in this project, old → new. */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser({ module: 'projects' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id); // hidden: 404, locked: 423
  const date = todayIso();
  const store = getStore();
  const logs = await store.listAudit({ projectId: id, since: new Date(`${date}T00:00:00+05:30`).toISOString(), emails: ACTUALS_ONLY_EMAILS, limit: 5000 });
  const sum = logs.length ? summariseUpdates(logs, await store.listActivities(id)) : { updates: [], overall: null };
  return ok({ date, email: ACTUALS_ONLY_EMAILS[0], ...sum });
});
