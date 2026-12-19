// Which events the monitoring account is told about. The recipient itself is fixed and is not a preference.
import { body, handler, ok } from '@/server/auth';
import { getPrefs, savePrefs } from '@/server/notifications';
import { requireMonitor } from '@/server/monitorAuth';
import type { NotificationPrefs } from '@/lib/monitor';

export const GET = handler(async () => {
  const { rid } = await requireMonitor();
  return ok({ prefs: await getPrefs(rid, true) });
});

export const PUT = handler(async (req: Request) => {
  const { rid } = await requireMonitor();
  const b = await body<{ prefs?: Partial<NotificationPrefs> }>(req);
  return ok({ prefs: await savePrefs(rid, b.prefs ?? {}) });
});
