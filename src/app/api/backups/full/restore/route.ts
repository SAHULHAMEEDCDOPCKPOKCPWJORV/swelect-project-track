import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { getStore, HttpError } from '@/server/store';
import { jobProgress, setJob, startJob } from '@/server/fullBackup';
import { applyRestore, previewRestore } from '@/server/fullRestore';
import type { RestoreMode } from '@/lib/fullBackupTypes';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

const MODES: RestoreMode[] = ['complete', 'project', 'tables', 'configuration', 'documents'];

/**
 * preview: checks the backup and shows exactly what would change (nothing is written).
 * apply:   needs confirm = "RESTORE"; takes a verified safety backup first, then restores in one transaction.
 */
export const POST = handler(async (req: Request) => {
  const u = await requireUser({ admin: true, edit: true });
  const b = await body<{ action?: string; id?: string; mode?: RestoreMode; projectId?: string; tables?: string[]; confirm?: string }>(req);
  if (!b.id || !b.mode || !MODES.includes(b.mode)) throw new HttpError(400, 'Choose a backup and what to restore');
  const sel = { projectId: b.projectId, tables: Array.isArray(b.tables) ? b.tables.map(String) : undefined };

  if (b.action === 'preview') {
    try { return ok({ preview: await previewRestore(b.id, b.mode, sel) }); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  if (b.action !== 'apply') throw new HttpError(400, 'Unknown action');
  if (b.confirm !== 'RESTORE') throw new HttpError(400, 'Type RESTORE to confirm');

  let job;
  try { job = await startJob('restore', u.email); } catch (e) { throw new HttpError(409, (e as Error).message); }
  const store = getStore();
  const what = `${b.mode}${sel.projectId ? ` ${sel.projectId}` : ''}${sel.tables?.length ? ` [${sel.tables.join(', ')}]` : ''} from ${b.id}`;
  try {
    const r = await applyRestore(b.id, b.mode, sel, u.email, jobProgress(job));
    const written = r.tables.reduce((s, t) => s + Number(t.written), 0), removed = r.tables.reduce((s, t) => s + Number(t.deleted), 0);
    await setJob({ ...job, status: 'done', pct: 100, stage: 'Restore complete', backupId: r.safety.id });
    await store.addAudit([audit(u, { action: 'BACKUP_RESTORED', projectId: sel.projectId ?? 'GLOBAL', newValue: `${what} · ${r.tables.length} tables, ${written} rows written, ${removed} removed, ${r.documents.uploaded} files · safety backup ${r.safety.id}` })]);
    return ok({ result: r });
  } catch (e) {
    await setJob({ ...job, status: 'failed', stage: 'Restore failed', error: (e as Error).message }).catch(() => undefined);
    await store.addAudit([audit(u, { action: 'BACKUP_RESTORE_FAILED', projectId: sel.projectId ?? 'GLOBAL', newValue: `${what}: ${(e as Error).message}`.slice(0, 500) })]).catch(() => undefined);
    throw new HttpError(400, (e as Error).message);
  }
});
