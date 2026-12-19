import { cookies } from 'next/headers';
import { audit, COOKIE, currentUser, expiredSessionUid, handler, ok } from '@/server/auth';
import { getStore } from '@/server/store';
import { touchPresence } from '@/server/notifications';

/** Phone/computer and browser, from the browser's user-agent text (for "currently active users"). */
function deviceOf(ua: string, installed: boolean): string {
  const os = /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows PC' : /Macintosh|Mac OS X/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Unknown device';
  const br = installed ? 'installed app' : /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${br}`;
}

export const GET = handler(async (req: Request) => {
  const user = await currentUser();
  const q = new URL(req.url).searchParams;
  const res = ok({ user, store: getStore().kind });
  if (user) {
    if (q.get('open') === '1') await touchPresence(user, deviceOf(req.headers.get('user-agent') ?? '', q.get('pwa') === '1'));
    return res;
  }
  // A correctly signed session that has run out: recorded once as "Session expired", then the cookie is cleared.
  const jar = await cookies();
  const uid = expiredSessionUid(jar.get(COOKIE)?.value);
  if (uid) {
    const store = getStore();
    const u = await store.getUser(uid).catch(() => null);
    if (u) await store.addAudit([{ ...audit(null, { action: 'SESSION_EXPIRED', projectId: 'GLOBAL', fieldName: 'session', newValue: 'Signed out automatically: the session ran out' }), userId: u.id, userEmail: u.email, department: u.department, actorName: u.name }]).catch(() => undefined);
    res.cookies.set(COOKIE, '', { path: '/', maxAge: 0 });
  }
  return res;
});
