import bcrypt from 'bcryptjs';
import { NextResponse } from 'next/server';
import { audit, body, handler, setSessionCookie, toSessionUser } from '@/server/auth';
import { getStore, HttpError, ownerOnly } from '@/server/store';
import { canSignIn } from '@/lib/types';
import { clientIp, enforce, LIMITS } from '@/server/rateLimit';

const attempts = new Map<string, { n: number; until: number }>();

export const POST = handler(async (req: Request) => {
  const { email, password } = await body<{ email?: string; password?: string }>(req);
  const key = String(email ?? '').toLowerCase().trim();
  if (!key || !password) throw new HttpError(400, 'Email and password are required');
  await enforce([LIMITS.loginIp, clientIp(req)], [LIMITS.loginEmail, key]); // shared by every server copy
  const a = attempts.get(key);
  if (a && a.until > Date.now()) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  const store = getStore();
  // A failed sign-in is recorded with the email that was typed (never the password itself).
  const failed = async (why: string) => {
    await store.addAudit([{ ...audit(null, { action: 'LOGIN_FAILED', projectId: 'GLOBAL', fieldName: 'signIn', newValue: why }), userEmail: key.slice(0, 200) }]).catch(() => {});
    throw new HttpError(401, 'Invalid email or password');
  };
  if (ownerOnly() && !canSignIn({ email: key })) return failed('Account not allowed to sign in'); // only the three allowed accounts can open the app
  const user = await store.getUserByEmail(key);
  const valid = !!user && user.isActive && !!user.passwordHash && (await bcrypt.compare(String(password), user.passwordHash));
  if (!valid) {
    const n = (a?.n ?? 0) + 1;
    attempts.set(key, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
    return failed(!user ? 'No account with this email' : !user.isActive ? 'Account is disabled' : 'Wrong account password');
  }
  attempts.delete(key);
  const su = toSessionUser(user!);
  await store.addAudit([audit(su, { action: 'LOGIN', projectId: 'GLOBAL', fieldName: 'signIn', newValue: 'Email + account password' })]);
  const res = NextResponse.json({ user: su });
  setSessionCookie(res, user!.id);
  return res;
});
