import { audit, handler, ok, requireUser } from '@/server/auth';
import { getStore, HttpError } from '@/server/store';
import { importBackupFile } from '@/server/fullRestore';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/** Upload a downloaded complete backup (.zip.enc). It is decrypted, every checksum is verified, then it is added to the history. */
export const POST = handler(async (req: Request) => {
  const u = await requireUser({ admin: true, edit: true });
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) throw new HttpError(400, 'No file received');
  let meta;
  try { meta = await importBackupFile(buf, u.email); } catch (e) { throw new HttpError(400, (e as Error).message); }
  await getStore().addAudit([audit(u, { action: 'BACKUP_FULL_UPLOADED', projectId: 'GLOBAL', newValue: `${meta.id} · ${meta.summary.scope} · ${meta.summary.status} · ${meta.summary.records} records · ${(buf.length / 1048576).toFixed(2)} MB` })]);
  return ok({ backup: meta }, 201);
});
