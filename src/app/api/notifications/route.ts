// Central monitoring notifications (plan@swelectes.com only): list, mark read/unread, delete.
import { body, handler, ok } from '@/server/auth';
import { deleteNotifications, listNotifications, markRead, unreadCount } from '@/server/notifications';
import { requireMonitor } from '@/server/monitorAuth';
import { HttpError } from '@/server/store';

const ids = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 500) : []);

export const GET = handler(async (req: Request) => {
  const { rid } = await requireMonitor();
  const sp = new URL(req.url).searchParams;
  if (sp.get('count') === '1') return ok({ unread: await unreadCount(rid) });
  return ok(await listNotifications(rid, {
    limit: Number(sp.get('limit')) || 50, unread: sp.get('unread') === '1', type: sp.get('type') || undefined,
    q: (sp.get('q') || '').slice(0, 100) || undefined, before: sp.get('before') && !Number.isNaN(Date.parse(sp.get('before')!)) ? sp.get('before')! : undefined,
  }));
});

/** { ids, read } or { all: true, read: true } */
export const PATCH = handler(async (req: Request) => {
  const { rid } = await requireMonitor();
  const b = await body<{ ids?: unknown; all?: boolean; read?: boolean }>(req);
  const read = b.read !== false;
  if (b.all) await markRead(rid, 'all', read);
  else if (ids(b.ids).length) await markRead(rid, ids(b.ids), read);
  else throw new HttpError(400, 'Nothing to change');
  return ok({ unread: await unreadCount(rid) });
});

/** { ids } or { clearRead: true } */
export const DELETE = handler(async (req: Request) => {
  const { rid } = await requireMonitor();
  const b = await body<{ ids?: unknown; clearRead?: boolean }>(req);
  if (b.clearRead) await deleteNotifications(rid, 'read');
  else if (ids(b.ids).length) await deleteNotifications(rid, ids(b.ids));
  else throw new HttpError(400, 'Nothing to delete');
  return ok({ unread: await unreadCount(rid) });
});
