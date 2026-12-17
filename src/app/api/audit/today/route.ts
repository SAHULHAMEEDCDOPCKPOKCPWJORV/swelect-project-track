import { handler, ok, requireUser } from '@/server/auth';
import { auditForHistory, lockState } from '@/server/projectLock';
import { getStore } from '@/server/store';
import { isHistoryOwner, TODAY_WATCH_EMAILS } from '@/lib/types';
import { isValidIso, todayIso } from '@/lib/calendar';
import { earnedPct, round2 } from '@/lib/schedule';

/**
 * Activity History, "Today": what the watched accounts (admin@, user@) did on one day (today by default, India time): sign-ins,
 * projects opened, every change with old and new value, and each project's overall progress before
 * their changes today and now.
 */
export const GET = handler(async (req: Request) => {
  const u = await requireUser({ module: 'audit' });
  const asked = new URL(req.url).searchParams.get('date');
  const date = asked && isValidIso(asked) && asked <= todayIso() ? asked : todayIso();
  const since = new Date(`${date}T00:00:00+05:30`).toISOString();
  const until = new Date(Date.parse(since) + 86400000).toISOString();
  const store = getStore();
  const excludeEmail = isHistoryOwner(u) ? u.email.trim().toLowerCase() : undefined;
  const raw = await store.listAudit({ since, until, emails: TODAY_WATCH_EMAILS, limit: 5000, excludeEmail });
  const logs = (await auditForHistory(u, raw)).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const s = await lockState(u);

  // Overall progress per project and account: now, and with that account's Progress % changes of today undone.
  const pairs = new Map<string, { userEmail: string; projectId: string; projectName: string; changes: number; first: Map<string, string | null> }>();
  for (const l of logs) {
    if (!l.projectId || l.projectId === 'GLOBAL' || !l.userEmail) continue;
    const k = `${l.userEmail}|${l.projectId}`;
    const p = pairs.get(k) ?? { userEmail: l.userEmail, projectId: l.projectId, projectName: l.projectName ?? l.projectId, changes: 0, first: new Map() };
    if (!ACCESS.has(l.action)) p.changes++;
    if (l.fieldName === 'progressPercent' && l.activityId && !p.first.has(l.activityId)) p.first.set(l.activityId, l.oldValue);
    pairs.set(k, p);
  }
  const acts = new Map<string, Awaited<ReturnType<typeof store.listActivities>>>();
  // Progress before → now is only worked out for today (past days show the changes, not the progress).
  const progress: { userEmail: string; projectId: string; projectName: string; changes: number; before: number | null; now: number | null; hidden?: boolean }[] = [];
  for (const p of date === todayIso() ? pairs.values() : []) {
    if (!s.open(p.projectId)) { progress.push({ userEmail: p.userEmail, projectId: p.projectId, projectName: p.projectName, changes: p.changes, before: null, now: null, hidden: true }); continue; }
    if (!acts.has(p.projectId)) acts.set(p.projectId, await store.listActivities(p.projectId));
    const list = acts.get(p.projectId)!;
    if (!list.length) { progress.push({ userEmail: p.userEmail, projectId: p.projectId, projectName: p.projectName, changes: p.changes, before: null, now: null }); continue; }
    const now = earnedPct(list);
    const before = earnedPct(list.map((a) => (p.first.has(a.activityId) ? { ...a, progressPercent: Number(p.first.get(a.activityId)) || 0 } : a)));
    progress.push({ userEmail: p.userEmail, projectId: p.projectId, projectName: p.projectName, changes: p.changes, before: round2(before), now: round2(now) });
  }
  return ok({ date, emails: TODAY_WATCH_EMAILS, logs, progress });
});
const ACCESS = new Set(['LOGIN', 'LOGIN_FAILED', 'PROJECT_OPENED', 'PROJECT_UNLOCKED', 'PROJECT_UNLOCK_FAILED']);
