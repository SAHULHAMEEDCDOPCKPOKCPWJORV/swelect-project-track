import { currentUser, handler, ok } from '@/server/auth';
import { getStore } from '@/server/store';
import { deviceOf, queueAppOpened } from '@/server/whatsapp';

export const GET = handler(async (req: Request) => {
  const user = await currentUser();
  // ?open=1 is sent once when the app starts: a WhatsApp alert for watched accounts
  const q = new URL(req.url).searchParams;
  if (user?.email && q.get('open') === '1') queueAppOpened(user.email, deviceOf(req.headers.get('user-agent') ?? '', q.get('pwa') === '1'));
  return ok({ user, store: getStore().kind });
});
