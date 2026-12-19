// Live Activity Monitor: who did what, when. Same access as Activity History (plan@, and read-only admin@).
// Viewing or exporting by anyone other than the history owner is itself recorded.
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { auditForHistory } from '@/server/projectLock';
import { getStore } from '@/server/store';
import { activeUsers, monitorRecipientId, unreadCount } from '@/server/notifications';
import { categoryOf, isMonitorAccount, MONITOR_EMAIL } from '@/lib/monitor';
import { isHistoryOwner } from '@/lib/types';

/** Start of today in India time, as an ISO time. */
const todayStart = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 5.5 * 3600_000).toISOString();
};
const iso = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

export const GET = handler(async (req: Request) => {
  const u = await requireUser({ module: 'audit' });
  const sp = new URL(req.url).searchParams;
  const store = getStore();
  const from = iso(sp.get('from')) ?? todayStart();
  const to = iso(sp.get('to')) ?? undefined;
  if (sp.get('initial') === '1' && !isHistoryOwner(u)) await store.addAudit([audit(u, { action: 'AUDIT_VIEWED', projectId: 'GLOBAL', fieldName: 'monitor', newValue: 'Opened the Live Activity Monitor' })]);
  const [logs, users, projects, active, todayLogs, rid] = await Promise.all([
    store.listAudit({ since: from, until: to, limit: 5000 }), store.listUsers(), store.listProjects(), activeUsers(10),
    store.listAudit({ since: todayStart(), limit: 5000 }), monitorRecipientId(true),
  ]);
  const visible = await auditForHistory(u, logs);
  const today = await auditForHistory(u, todayLogs);
  const cat = (l: (typeof today)[number]) => categoryOf(l);
  return ok({
    logs: visible, truncated: logs.length >= 5000, from, to: to ?? null,
    stats: {
      totalUsers: users.filter((x) => x.isActive).length,
      activeUsers: active.length,
      active,
      totalProjects: projects.length,
      todayLogins: today.filter((l) => l.action === 'LOGIN').length,
      todayProjectChanges: today.filter((l) => cat(l) === 'project' || cat(l) === 'wbs').length,
      todayActivityChanges: today.filter((l) => ['activity_create', 'activity_edit', 'activity_delete', 'schedule', 'progress', 'completion'].includes(cat(l))).length,
      todayCompleted: today.filter((l) => cat(l) === 'completion').length,
      unread: isMonitorAccount(u) && rid === u.id ? await unreadCount(rid) : null,
    },
    recipient: { email: MONITOR_EMAIL, configured: !!rid },
  });
});

/** Records an export of the monitor / Activity History (Excel or PDF). */
export const POST = handler(async (req: Request) => {
  const u = await requireUser({ module: 'audit' });
  const b = await body<{ kind?: string; rows?: number; page?: string }>(req);
  if (!isHistoryOwner(u)) {
    const kind = b.kind === 'pdf' ? 'PDF' : b.kind === 'csv' ? 'CSV' : 'Excel';
    await getStore().addAudit([audit(u, { action: 'AUDIT_EXPORTED', projectId: 'GLOBAL', fieldName: 'export', newValue: `${b.page === 'history' ? 'Activity History' : 'Live Activity Monitor'} exported as ${kind} (${Number(b.rows) || 0} entries)` })]);
  }
  return ok({ ok: true });
});
