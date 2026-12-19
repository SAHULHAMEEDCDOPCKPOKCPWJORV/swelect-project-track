// Central monitoring notifications.
// Every history entry (audit log) recorded by the server is turned into a notification for ONE fixed
// account: plan@swelectes.com (MONITOR_EMAIL). The recipient is never taken from the request, the actor
// or any setting, and the database refuses any other recipient (CHECK constraint). If that account does
// not exist or is switched off, nothing is created and the problem is reported, never redirected.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@/lib/types';
import { DEFAULT_PREFS, MONITOR_EMAIL, alertBody, draftNotifications, type MonitorNotification, type NotificationPrefs, NOTIFY_TYPES, type NotifyType } from '@/lib/monitor';
import { getSetting, remove, select, setSetting, update, upsert, type Row } from './db';
import { broadcast } from './live';
import { getStore } from './store';

const T = 'swelect_notifications';
const PREFS = 'swelect_notification_prefs';
const PUSH = 'swelect_push_subscriptions';
const PRESENCE = 'swelect_presence';
export const MONITOR_TOPIC = 'swelect-monitor';

// ───────── recipient ─────────
const g = globalThis as unknown as { __swMon?: { rid?: { id: string | null; at: number }; prefs?: { v: NotificationPrefs; at: number } } };
const cache = (g.__swMon ??= {});

/** The monitoring account's user id, or null when plan@swelectes.com is missing or switched off. */
export async function monitorRecipientId(fresh = false): Promise<string | null> {
  if (!fresh && cache.rid && Date.now() - cache.rid.at < 60_000) return cache.rid.id;
  const u = await getStore().getUserByEmail(MONITOR_EMAIL);
  const id = u && u.isActive && u.email.trim().toLowerCase() === MONITOR_EMAIL ? u.id : null;
  cache.rid = { id, at: Date.now() };
  return id;
}

// ───────── preferences ─────────
const PREF_COLS: Record<keyof NotificationPrefs, string> = {
  loginNotifications: 'login_notifications', logoutNotifications: 'logout_notifications', projectOpenNotifications: 'project_open_notifications',
  projectNotifications: 'project_notifications', wbsNotifications: 'wbs_notifications', activityCreateNotifications: 'activity_create_notifications',
  activityEditNotifications: 'activity_edit_notifications', activityDeleteNotifications: 'activity_delete_notifications', scheduleNotifications: 'schedule_notifications',
  progressNotifications: 'progress_notifications', completionNotifications: 'completion_notifications', administrativeNotifications: 'administrative_notifications',
  browserNotificationsEnabled: 'browser_notifications_enabled',
};

export async function getPrefs(userId: string, fresh = false): Promise<NotificationPrefs> {
  if (!fresh && cache.prefs && Date.now() - cache.prefs.at < 30_000) return cache.prefs.v;
  const [r] = await select(PREFS, { eq: { user_id: userId }, limit: 1 });
  const v = { ...DEFAULT_PREFS };
  if (r) for (const [k, col] of Object.entries(PREF_COLS)) if (typeof r[col] === 'boolean') (v as Record<string, boolean>)[k] = r[col];
  cache.prefs = { v, at: Date.now() };
  return v;
}

export async function savePrefs(userId: string, patch: Partial<NotificationPrefs>): Promise<NotificationPrefs> {
  const cur = await getPrefs(userId, true);
  const next = { ...cur };
  for (const k of Object.keys(PREF_COLS) as (keyof NotificationPrefs)[]) if (typeof patch[k] === 'boolean') next[k] = patch[k]!;
  await upsert(PREFS, [{ user_id: userId, ...Object.fromEntries(Object.entries(PREF_COLS).map(([k, col]) => [col, next[k as keyof NotificationPrefs]])), updated_at: new Date().toISOString() }]);
  cache.prefs = { v: next, at: Date.now() };
  return next;
}

const wanted = (p: NotificationPrefs, type: NotifyType) => p[NOTIFY_TYPES.find((t) => t.key === type)!.pref];

// ───────── creating notifications ─────────
const toRow = (n: MonitorNotification & { recipientUserId: string; auditLogId: string; actorUserId: string | null }): Row => ({
  id: n.id, recipient_user_id: n.recipientUserId, recipient_email: MONITOR_EMAIL, actor_user_id: n.actorUserId, actor_email: n.actorEmail, actor_role: n.actorRole,
  audit_log_id: n.auditLogId, project_id: n.projectId, notification_type: n.type, title: n.title, message: n.message, metadata: n.metadata,
  is_read: n.isRead, read_at: n.readAt, created_at: n.createdAt,
});
const fromRow = (r: Row): MonitorNotification => ({
  id: r.id, type: r.notification_type, title: r.title, message: r.message, isRead: !!r.is_read, readAt: r.read_at ?? null,
  createdAt: typeof r.created_at === 'string' ? r.created_at : new Date(r.created_at).toISOString(), actorEmail: r.actor_email ?? null,
  actorRole: r.actor_role ?? null, projectId: r.project_id ?? null, metadata: r.metadata ?? { action: '', actionLabel: '', changes: [], auditIds: [], at: r.created_at },
});

/**
 * Called by the store right after history entries are saved. Never throws: a failed notification must not
 * undo or block the change itself (the history entry is already saved and stays the record of truth).
 */
export async function recordNotifications(logs: AuditLog[]): Promise<void> {
  try {
    const now = Date.now();
    // Only fresh events: history rows written by a restore keep their old times and are never announced.
    const fresh = logs.filter((l) => Math.abs(now - Date.parse(l.timestamp)) < 5 * 60_000);
    signalMonitor(); // the Live Activity Monitor refreshes for every new history entry
    if (!fresh.length) return;
    const rid = await monitorRecipientId();
    if (!rid) {
      console.error(`[monitor] ${MONITOR_EMAIL} is not an active account: monitoring notifications are NOT created (no other recipient is used).`);
      await setSetting('monitor.recipientMissing', { at: new Date().toISOString() }).catch(() => undefined);
      return;
    }
    const prefs = await getPrefs(rid);
    // The actor is never the recipient: plan@'s own actions are recorded in history but not notified to plan@.
    const mine = (l: AuditLog) => (l.userEmail ?? '').trim().toLowerCase() === MONITOR_EMAIL || l.userId === rid;
    const drafts = draftNotifications(fresh.filter((l) => !mine(l))).filter((d) => wanted(prefs, d.type));
    if (!drafts.length) return;
    const at = new Date().toISOString();
    const rows = drafts.map((d) => ({ ...d, id: randomUUID(), isRead: false, readAt: null, createdAt: at, recipientUserId: rid }));
    // one notification per event: a repeated call for the same history entry is ignored
    const known = new Set((await select(T, { columns: 'audit_log_id', eq: { recipient_user_id: rid }, inList: ['audit_log_id', rows.map((r) => r.auditLogId)] })).map((r) => r.audit_log_id));
    const add = rows.filter((r) => !known.has(r.auditLogId));
    if (!add.length) return;
    await upsert(T, add.map(toRow), { onConflict: 'recipient_user_id,audit_log_id', ignoreDuplicates: true });
    signalMonitor('notify');
    if (prefs.browserNotificationsEnabled) schedulePush(rid, add);
  } catch (e) {
    console.error('[monitor] notification not created:', (e as Error).message);
  }
}

/** A data-free "something new" signal on the Realtime channel; the apps then fetch through the signed-in API. */
function signalMonitor(kind: 'activity' | 'notify' = 'activity') {
  const job = () => broadcast({ kind, at: Date.now() }, MONITOR_TOPIC).catch(() => undefined);
  import('next/server').then(({ after }) => { try { after(job); } catch { void job(); } }).catch(() => void job());
}

// ───────── reading / changing the feed (plan@ only; checked by the routes) ─────────
export async function listNotifications(rid: string, o: { limit?: number; unread?: boolean; type?: string; q?: string; before?: string } = {}) {
  const rows = await select(T, { eq: { recipient_user_id: rid, ...(o.unread ? { is_read: false } : {}), ...(o.type ? { notification_type: o.type } : {}) }, ...(o.before ? { lte: ['created_at', new Date(Date.parse(o.before) - 1).toISOString()] as [string, string] } : {}), order: ['created_at', 'desc'], limit: o.q ? 2000 : Math.min(o.limit ?? 50, 500) + 1 });
  let list = rows.map(fromRow);
  if (o.q) {
    const q = o.q.toLowerCase();
    list = list.filter((n) => [n.title, n.message, n.actorEmail, n.metadata.projectName, n.metadata.activityId, n.metadata.activityName].some((x) => String(x ?? '').toLowerCase().includes(q)));
  }
  const lim = Math.min(o.limit ?? 50, 500);
  return { items: list.slice(0, lim), more: list.length > lim, unread: await unreadCount(rid) };
}
export async function unreadCount(rid: string): Promise<number> {
  return (await select(T, { columns: 'id', eq: { recipient_user_id: rid, is_read: false }, limit: 5000 })).length;
}
export async function markRead(rid: string, ids: string[] | 'all', read: boolean) {
  const patch = { is_read: read, read_at: read ? new Date().toISOString() : null };
  if (ids === 'all') await update(T, { recipient_user_id: rid, is_read: !read }, patch);
  else await update(T, { recipient_user_id: rid }, patch, ['id', ids.slice(0, 500)]);
}
export async function deleteNotifications(rid: string, ids: string[] | 'read') {
  if (ids === 'read') await remove(T, { recipient_user_id: rid, is_read: true });
  else await remove(T, { recipient_user_id: rid }, ['id', ids.slice(0, 500)]);
}

// ───────── presence ("currently active users") ─────────
const seen = new Map<string, number>();
/** Marks an account as having the app open. Written at most every 2 minutes per account. */
export async function touchPresence(u: { id: string; email: string }, device?: string) {
  const last = seen.get(u.id) ?? 0;
  if (Date.now() - last < 120_000) return;
  seen.set(u.id, Date.now());
  await upsert(PRESENCE, [{ user_id: u.id, email: u.email, last_seen_at: new Date().toISOString(), ...(device ? { device } : {}) }]).catch(() => undefined);
}
export async function activeUsers(withinMin = 10): Promise<{ email: string; lastSeenAt: string; device: string | null }[]> {
  const since = new Date(Date.now() - withinMin * 60_000).toISOString();
  return (await select(PRESENCE, { gte: ['last_seen_at', since], order: ['last_seen_at', 'desc'], limit: 100 })).map((r) => ({ email: r.email, lastSeenAt: r.last_seen_at, device: r.device ?? null }));
}

// ───────── Web Push (phone / desktop alerts when the app is closed; standard, free) ─────────
type Vapid = { publicKey: string; privateKey: string };
let vapidCache: Vapid | null = null;
/** VAPID keys are made once on the server and kept in the settings table; they never reach the browser except the public key. */
export async function vapidKeys(): Promise<Vapid> {
  if (vapidCache) return vapidCache;
  let v = await getSetting<Vapid | null>('push.vapid', null);
  if (!v?.publicKey || !v?.privateKey) {
    const wp = (await import('web-push')).default;
    const made = wp.generateVAPIDKeys();
    await upsert('swelect_settings', [{ key: 'push.vapid', value: made, updated_at: new Date().toISOString() }], { ignoreDuplicates: true });
    v = (await getSetting<Vapid | null>('push.vapid', null)) ?? made; // another server may have made them first: use the stored pair
  }
  vapidCache = v;
  return v;
}
export async function savePushSubscription(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, device: string) {
  if (!/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error('Not a valid push subscription');
  await upsert(PUSH, [{ user_id: userId, endpoint: sub.endpoint.slice(0, 1000), p256dh: sub.keys.p256dh.slice(0, 200), auth: sub.keys.auth.slice(0, 100), device: device.slice(0, 80), last_ok_at: new Date().toISOString() }]);
}
export async function removePushSubscription(userId: string, endpoint: string) {
  await remove(PUSH, { user_id: userId, endpoint });
}
export async function pushDevices(userId: string) {
  return (await select(PUSH, { columns: 'endpoint,device,created_at,last_ok_at', eq: { user_id: userId }, limit: 20 })).map((r) => ({ endpoint: r.endpoint as string, device: r.device as string | null, since: r.created_at as string }));
}

function schedulePush(rid: string, items: MonitorNotification[]) {
  const job = () => sendPush(rid, items).catch((e) => console.error('[monitor] push failed:', (e as Error).message));
  import('next/server').then(({ after }) => { try { after(job); } catch { void job(); } }).catch(() => void job());
}
async function sendPush(rid: string, items: MonitorNotification[]) {
  if (process.env.SWELECT_STORE === 'memory') return;
  const subs = await select(PUSH, { eq: { user_id: rid }, limit: 20 });
  if (!subs.length) return;
  const wp = (await import('web-push')).default;
  const v = await vapidKeys();
  wp.setVapidDetails(`mailto:${MONITOR_EMAIL}`, v.publicKey, v.privateKey);
  const list = items.slice(0, 5);
  for (const s of subs) {
    for (const n of list) {
      const payload = JSON.stringify({ id: n.id, title: `SWELECT · ${n.title}`, body: alertBody(n), url: `/?notification=${n.id}` });
      try {
        await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: 'high', topic: n.id.replace(/-/g, '').slice(0, 32) });
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { await remove(PUSH, { endpoint: s.endpoint }).catch(() => undefined); break; } // device unsubscribed
        throw e;
      }
    }
    if (items.length > list.length) {
      await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ id: 'more', title: 'SWELECT', body: `${items.length - list.length} more changes. Open Notifications to see them.`, url: '/?view=notifications' }), { TTL: 3600 }).catch(() => undefined);
    }
    await update(PUSH, { endpoint: s.endpoint }, { last_ok_at: new Date().toISOString() }).catch(() => undefined);
  }
}
