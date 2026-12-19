import { NextResponse } from 'next/server';
import { audit, COOKIE, currentUser } from '@/server/auth';
import { getStore } from '@/server/store';

export async function POST() {
  // Recorded before the session is ended, so the history shows who signed out.
  const u = await currentUser().catch(() => null);
  if (u) await getStore().addAudit([audit(u, { action: 'LOGOUT', projectId: 'GLOBAL', fieldName: 'signIn', newValue: 'Signed out' })]).catch(() => undefined);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}
