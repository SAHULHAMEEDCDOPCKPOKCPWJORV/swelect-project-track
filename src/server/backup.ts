// Backups of the app's data, kept inside the app (the Supabase Free plan has no automatic backups).
// A backup holds every project (details, activities, manpower entries / settings / site incharges) plus the
// holiday calendars. It never holds account passwords or project-password hashes.
// - Automatic: every morning with the daily job (newest 30 backups are kept).
// - Manual: "Backup now" on the Backup & Restore page; any backup can be downloaded as a .json file.
// - Restore: one project at a time; a "Before restore" backup is made first, so a restore can be undone.
import { randomUUID } from 'node:crypto';
import { getStore, HttpError } from './store';
import { manpowerStore } from './manpowerStore';
import { remove, select, upsert } from './db';
import type { Activity, Holiday, Project } from '@/lib/types';
import type { CompanyHoliday, MPActivitySetting, MPDaily, SiteIncharge } from '@/lib/manpower';

const TABLE = 'swelect_backups';
export const KEEP = 30;
export type BackupKind = 'auto' | 'manual' | 'uploaded' | 'pre-restore';

export interface BackupProject {
  project: Project;
  activities: Activity[];
  manpower: { daily: MPDaily[]; settings: MPActivitySetting[]; incharges: SiteIncharge[] };
}
export interface BackupData {
  app: 'SWELECT Project Control';
  version: 1;
  createdAt: string;
  projects: BackupProject[];
  holidays: Holiday[];
  companyHolidays: CompanyHoliday[];
}
export interface BackupMeta {
  id: string;
  createdAt: string;
  kind: BackupKind;
  createdBy: string;
  sizeBytes: number;
  summary: { projects: { id: string; name: string; projectCode?: string; activities: number }[]; activities: number; holidays: number };
}

async function collect(): Promise<BackupData> {
  const store = getStore(), mp = manpowerStore();
  const projects = await store.listProjects();
  const out: BackupProject[] = [];
  for (const p of projects) {
    const [activities, daily, settings, incharges] = await Promise.all([store.listActivities(p.id), mp.listDaily(p.id), mp.listSettings(p.id), mp.listIncharges(p.id)]);
    out.push({ project: p, activities, manpower: { daily, settings, incharges } });
  }
  const [holidays, companyHolidays] = await Promise.all([store.listHolidays(), mp.listHolidays()]);
  return { app: 'SWELECT Project Control', version: 1, createdAt: new Date().toISOString(), projects: out, holidays, companyHolidays };
}

const metaOf = (r: Record<string, unknown>): BackupMeta => ({
  id: String(r.id), createdAt: String(r.created_at), kind: r.kind as BackupKind, createdBy: String(r.created_by ?? ''),
  sizeBytes: Number(r.size_bytes ?? 0), summary: (r.summary ?? { projects: [], activities: 0, holidays: 0 }) as BackupMeta['summary'],
});

async function save(data: BackupData, kind: BackupKind, by: string): Promise<BackupMeta> {
  const json = JSON.stringify(data);
  const meta: BackupMeta = {
    id: `BK-${data.createdAt.slice(0, 19).replace(/\D/g, '')}-${randomUUID().slice(0, 6)}`,
    createdAt: data.createdAt, kind, createdBy: by, sizeBytes: Buffer.byteLength(json),
    summary: {
      projects: data.projects.map((p) => ({ id: p.project.id, name: p.project.name, projectCode: p.project.projectCode, activities: p.activities.length })),
      activities: data.projects.reduce((n, p) => n + p.activities.length, 0),
      holidays: data.holidays.length,
    },
  };
  await upsert(TABLE, [{ id: meta.id, created_at: meta.createdAt, kind, created_by: by, size_bytes: meta.sizeBytes, summary: meta.summary, data }]);
  await prune();
  return meta;
}

/** Keep the newest KEEP backups. */
async function prune() {
  // only the project backups; complete backups ("full-…") have their own retention (fullBackup.ts)
  const all = (await select(TABLE, { columns: 'id,created_at,kind', order: ['created_at', 'desc'], limit: 1000 })).filter((r) => !String(r.kind).startsWith('full-'));
  for (const r of all.slice(KEEP)) await remove(TABLE, { id: r.id });
}

export async function makeBackup(kind: BackupKind, by: string): Promise<BackupMeta> {
  return save(await collect(), kind, by);
}

export async function listBackups(): Promise<BackupMeta[]> {
  const rows = await select(TABLE, { columns: 'id,created_at,kind,created_by,size_bytes,summary', order: ['created_at', 'desc'], limit: 300 });
  return rows.filter((r) => !String(r.kind).startsWith('full-')).slice(0, 100).map(metaOf);
}

export async function getBackup(id: string): Promise<{ meta: BackupMeta; data: BackupData }> {
  const [r] = await select(TABLE, { eq: { id }, limit: 1 });
  if (!r || String(r.kind).startsWith('full-')) throw new HttpError(404, 'Backup not found');
  return { meta: metaOf(r), data: r.data as BackupData };
}

/** Checks an uploaded backup file and stores it as a backup, ready to restore from. */
export async function importBackup(raw: unknown, by: string): Promise<BackupMeta> {
  const d = raw as Partial<BackupData>;
  if (!d || d.app !== 'SWELECT Project Control' || d.version !== 1 || !Array.isArray(d.projects)) throw new HttpError(400, 'This is not a SWELECT Project Control backup file');
  for (const p of d.projects) {
    if (!p?.project?.id || !p.project.name || !Array.isArray(p.activities)) throw new HttpError(400, 'The backup file is damaged (a project is incomplete)');
    if (p.activities.some((a) => a.projectId !== p.project.id)) throw new HttpError(400, 'The backup file is damaged (activities do not match their project)');
  }
  const data: BackupData = {
    app: 'SWELECT Project Control', version: 1, createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
    projects: d.projects.map((p) => ({ project: p.project, activities: p.activities, manpower: { daily: p.manpower?.daily ?? [], settings: p.manpower?.settings ?? [], incharges: p.manpower?.incharges ?? [] } })),
    holidays: Array.isArray(d.holidays) ? d.holidays : [], companyHolidays: Array.isArray(d.companyHolidays) ? d.companyHolidays : [],
  };
  // keep the original date visible, but a unique id / time for this upload
  return save({ ...data, createdAt: new Date().toISOString() }, 'uploaded', by).then((m) => ({ ...m, summary: { ...m.summary } }));
}

/**
 * Restores one project exactly as it was in the backup: project details and its activities are replaced
 * (activities added since are removed), and the backup's manpower entries, settings and site incharges are put back.
 * A "Before restore" backup is made first.
 */
export async function restoreProject(backupId: string, projectId: string, by: string): Promise<{ project: Project; activities: number; safety: BackupMeta }> {
  const { data } = await getBackup(backupId);
  const bp = data.projects.find((p) => p.project.id === projectId);
  if (!bp) throw new HttpError(404, 'That project is not in this backup');
  const safety = await makeBackup('pre-restore', by);
  const store = getStore(), mp = manpowerStore();
  const current = await store.listActivities(projectId);
  const keep = new Set(bp.activities.map((a) => a.id));
  const extra = current.filter((a) => !keep.has(a.id)).map((a) => a.id);
  await store.saveProject({ ...bp.project, updatedAt: new Date().toISOString() });
  if (extra.length) await store.deleteActivities(extra);
  if (bp.activities.length) await store.upsertActivities(bp.activities);
  if (bp.manpower.daily.length) await mp.upsertDaily(projectId, bp.manpower.daily);
  for (const s of bp.manpower.settings) await mp.upsertSetting(projectId, s, by);
  for (const i of bp.manpower.incharges) await mp.upsertIncharge(projectId, i, by);
  return { project: bp.project, activities: bp.activities.length, safety };
}
