// Phone / desktop push alerts for the monitoring account (standard Web Push; no paid service).
import { body, handler, ok } from '@/server/auth';
import { pushDevices, removePushSubscription, savePushSubscription, vapidKeys } from '@/server/notifications';
import { requireMonitor } from '@/server/monitorAuth';
import { HttpError } from '@/server/store';

export const GET = handler(async () => {
  const { rid } = await requireMonitor();
  return ok({ publicKey: (await vapidKeys()).publicKey, devices: (await pushDevices(rid)).map((d) => ({ endpoint: d.endpoint, device: d.device, since: d.since })) });
});

export const POST = handler(async (req: Request) => {
  const { rid } = await requireMonitor();
  const b = await body<{ subscription?: { endpoint: string; keys: { p256dh: string; auth: string } }; device?: string }>(req);
  if (!b.subscription?.endpoint) throw new HttpError(400, 'No subscription');
  try { await savePushSubscription(rid, b.subscription, String(b.device ?? 'This device')); } catch (e) { throw new HttpError(400, (e as Error).message); }
  return ok({ ok: true });
});

export const DELETE = handler(async (req: Request) => {
  const { rid } = await requireMonitor();
  const b = await body<{ endpoint?: string }>(req);
  if (b.endpoint) await removePushSubscription(rid, String(b.endpoint));
  return ok({ ok: true });
});
