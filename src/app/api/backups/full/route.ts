import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { getStore, HttpError } from '@/server/store';
import { backupDb } from '@/server/backupDb';
import { backupKeyConfigured } from '@/server/backupCrypto';
import { createFullBackup, dashboard, getJob, jobProgress, setJob, setSchedule, startJob } from '@/server/fullBackup';
import { DEFAULT_SCHEDULE, SCOPES, type BackupScope, type BackupSchedule } from '@/lib/fullBackupTypes';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/** Backup & Restore Management is for the full-rights account (Admin with edit rights). */
const admin = () => requireUser({ admin: true, edit: true });
const asHttp = (e: unknown) => (e instanceof HttpError ? e : new HttpError(400, (e as Error).message));
const mb = (b: number) => `${(b / 1048576).toFixed(2)} MB`;
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export const GET = handler(async (req: Request) => {
  await admin();
  if (!backupDb()) {
    return ok({ available: false, keyConfigured: backupKeyConfigured(), backups: [], job: null, schedule: DEFAULT_SCHEDULE, totalBackupBytes: 0, lastSuccess: null, projects: [], live: { tables: 0, records: 0, projects: 0, files: 0, fileBytes: 0, databaseBytes: 0, at: new Date().toISOString() } });
  }
  if (new URL(req.url).searchParams.get('job')) return ok({ job: await getJob() });
  try { return ok(await dashboard()); } catch (e) { throw asHttp(e); }
});

export const POST = handler(async (req: Request) => {
  const u = await admin();
  const b = await body<{ action?: string; scope?: BackupScope; projectId?: string; from?: string; to?: string } & Partial<BackupSchedule>>(req);
  const store = getStore();

  if (b.action === 'schedule') {
    const s = await setSchedule(b).catch((e) => { throw asHttp(e); });
    await store.addAudit([audit(u, { action: 'BACKUP_SCHEDULE_CHANGED', projectId: 'GLOBAL', newValue: `daily ${s.daily ? 'on' : 'off'} (keep ${s.keepDaily}), weekly ${s.weekly ? 'on' : 'off'} (keep ${s.keepWeekly}), monthly ${s.monthly ? 'on' : 'off'} (keep ${s.keepMonthly}), manual keep ${s.keepManual}` })]);
    return ok({ schedule: s });
  }

  if (b.action !== 'create') throw new HttpError(400, 'Unknown action');
  const scope = SCOPES.find((s) => s.id === b.scope)?.id;
  if (!scope) throw new HttpError(400, 'Choose a backup type');
  const from = SCOPES.find((s) => s.id === scope)!.dateRange && isDate(b.from) ? b.from : undefined;
  const to = SCOPES.find((s) => s.id === scope)!.dateRange && isDate(b.to) ? b.to : undefined;
  if (from && to && from > to) throw new HttpError(400, 'The "from" date is after the "to" date');
  let job;
  try { job = await startJob('backup', u.email); } catch (e) { throw new HttpError(409, (e as Error).message); }
  try {
    const meta = await createFullBackup({ scope, projectId: scope === 'project' ? b.projectId : undefined, from, to, trigger: 'manual', by: u.email }, jobProgress(job));
    await setJob({ ...job, status: meta.summary.status === 'verified' ? 'done' : 'failed', pct: 100, stage: meta.summary.status === 'verified' ? 'Backup complete and verified' : 'Backup finished with problems', backupId: meta.id, error: meta.summary.status === 'verified' ? undefined : meta.summary.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('; ') });
    await store.addAudit([audit(u, { action: meta.summary.status === 'verified' ? 'BACKUP_FULL_CREATED' : 'BACKUP_FULL_FAILED', projectId: 'GLOBAL',
      newValue: `${meta.id} · ${scope}${meta.summary.options.projectName ? ` (${meta.summary.options.projectName})` : ''}${from || to ? ` ${from ?? '…'} to ${to ?? '…'}` : ''} · ${meta.summary.status} · ${meta.summary.tables} tables, ${meta.summary.records} records · ${mb(meta.sizeBytes)}` })]);
    return ok({ backup: meta }, 201);
  } catch (e) {
    await setJob({ ...job, status: 'failed', stage: 'Failed', error: (e as Error).message }).catch(() => undefined);
    await store.addAudit([audit(u, { action: 'BACKUP_FULL_FAILED', projectId: 'GLOBAL', newValue: `${scope}: ${(e as Error).message}`.slice(0, 500) })]).catch(() => undefined);
    throw asHttp(e);
  }
});
