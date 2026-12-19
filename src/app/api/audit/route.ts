import { audit, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess, auditForHistory } from '@/server/projectLock';
import { getStore } from '@/server/store';
import { isHistoryOwner } from '@/lib/types';

export const GET = handler(async (req: Request) => {
  const sp = new URL(req.url).searchParams;
  const projectId = sp.get('projectId');
  // view=history: the Activity History page (plan@ and, read-only, admin@ among the live accounts)
  const history = sp.get('view') === 'history';
  const u = await requireUser({ module: projectId && !history ? 'projects' : 'audit' });
  if (projectId) await assertProjectAccess(u, projectId);
  // Opening Activity History by anyone other than its owner is itself recorded.
  if (history && sp.get('initial') === '1' && !isHistoryOwner(u)) await getStore().addAudit([audit(u, { action: 'AUDIT_VIEWED', projectId: 'GLOBAL', fieldName: 'history', newValue: 'Opened Activity History' })]);
  // The history owner's own sign-ins and project opens are left out; every change it makes is listed
  // (and a failed sign-in on that email is kept: it may be someone else).
  const excludeEmail = history && isHistoryOwner(u) ? u.email.trim().toLowerCase() : undefined;
  const logs = await getStore().listAudit({ projectId: projectId || undefined, limit: Number(sp.get('limit') ?? 1000) || 1000, field: sp.get('field') || undefined, excludeEmail });
  // The all-projects history lists locked projects without their old / new values.
  return ok({ logs: projectId ? logs : await auditForHistory(u, logs) });
});
