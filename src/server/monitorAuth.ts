// The central monitoring feed belongs to ONE account: plan@swelectes.com, checked on the server for
// every request (the browser never says who the recipient is).
import { MONITOR_EMAIL, isMonitorAccount } from '@/lib/monitor';
import type { SessionUser } from '@/lib/types';
import { requireUser } from './auth';
import { monitorRecipientId } from './notifications';
import { HttpError } from './store';

export async function requireMonitor(): Promise<{ u: SessionUser; rid: string }> {
  const u = await requireUser();
  if (!isMonitorAccount(u)) throw new HttpError(403, `The central monitoring notifications can only be opened by ${MONITOR_EMAIL}.`);
  const rid = await monitorRecipientId(true);
  if (!rid) throw new HttpError(409, `${MONITOR_EMAIL} is not set up as an active account. Ask the administrator to create or enable it.`);
  if (rid !== u.id) throw new HttpError(403, 'This session does not belong to the monitoring account.');
  return { u, rid };
}
