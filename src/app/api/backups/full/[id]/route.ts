import { audit, handler, requireUser } from '@/server/auth';
import { getStore, HttpError } from '@/server/store';
import { getFullBackupFile } from '@/server/fullBackup';

export const dynamic = 'force-dynamic';

/** Download one complete backup (encrypted ZIP). Admin only; every download is written to the history log. */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser({ admin: true, edit: true });
  const { id } = await ctx.params;
  let got;
  try { got = await getFullBackupFile(id); } catch (e) { throw new HttpError(404, (e as Error).message); }
  const { meta, file } = got;
  const ist = new Date(Date.parse(meta.createdAt) + 330 * 60_000).toISOString().slice(0, 16).replace('T', '_').replace(':', '');
  const scope = meta.summary.scope === 'full' ? 'COMPLETE_APPLICATION' : meta.summary.scope.toUpperCase();
  const name = `SWELECT_${scope}_BACKUP_${ist}_IST.zip.enc`;
  await getStore().addAudit([audit(u, { action: 'BACKUP_FULL_DOWNLOADED', projectId: 'GLOBAL', newValue: `${meta.id} (${(file.length / 1048576).toFixed(2)} MB)` })]);
  // streamed in chunks, so large backups are not limited by the single-response size limit
  let off = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (off >= file.length) { c.close(); return; }
      c.enqueue(new Uint8Array(file.subarray(off, Math.min(off + 256 * 1024, file.length))));
      off += 256 * 1024;
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(file.length),
      'Content-Disposition': `attachment; filename="${name}"`,
      'X-Backup-SHA256': meta.summary.sha256,
      'Cache-Control': 'no-store',
    },
  });
});
