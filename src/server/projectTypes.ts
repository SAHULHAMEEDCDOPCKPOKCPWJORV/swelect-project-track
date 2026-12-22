/**
 * The project types come from the company's own schedules. This repository is public, so they are stored encrypted
 * (AES-256-GCM); the key is only in the database (setting `projectTypes.key`).
 */
import { createDecipheriv } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { getSetting } from './db';
import { HttpError } from './store';
import { DATA } from './projectTypesData';
import { DEPARTMENTS, type SessionUser } from '@/lib/types';
import { isActualsOnly } from '@/lib/types';
import { checkSchedule, planDates, typeInfo, unpackRows, type PackedType, type ProjectTypeDetail, type ProjectTypeInfo, type TypeRow } from '@/lib/projectTypes';
import type { Activity } from '@/lib/types';
import type { WorkCalendar } from '@/lib/calendar';
import { activityKey, computeWeights } from '@/lib/schedule';
import { hasCatalogLogic } from '@/lib/master';

let cache: PackedType[] | null = null;
async function load(): Promise<PackedType[]> {
  if (cache) return cache;
  // Tests and local checks only: a plain file.
  if (process.env.SWELECT_STORE === 'memory' && process.env.PROJECT_TYPES_FILE) return (cache = JSON.parse(readFileSync(process.env.PROJECT_TYPES_FILE, 'utf8')) as PackedType[]);
  const saved = await getSetting<{ key?: string } | null>('projectTypes.key', null);
  if (!saved?.key) return [];
  const raw = Buffer.from(DATA, 'base64');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(saved.key, 'base64'), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return (cache = JSON.parse(gunzipSync(Buffer.concat([d.update(raw.subarray(28)), d.final()])).toString('utf8')) as PackedType[]);
}

/** Only an account that can create projects (plan@) sees the project types. */
export function assertCanCreate(u: SessionUser) {
  if (!u.canEdit || isActualsOnly(u)) throw new HttpError(403, 'Only Planning can create projects');
}
export async function listProjectTypes(): Promise<ProjectTypeInfo[]> { return (await load()).map(typeInfo); }
export async function getProjectType(id: string): Promise<ProjectTypeDetail> {
  const t = (await load()).find((x) => x.id === id);
  if (!t) throw new HttpError(404, 'Project type not found');
  return { ...typeInfo(t), rows: unpackRows(t.acts) };
}

const text = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const int = (v: unknown, lo: number, hi: number) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < lo || n > hi) throw new HttpError(400, `A duration or gap is out of range (${lo} to ${hi} days)`); return n; };

/** Check the rows sent by the Create page (nothing from the browser is trusted). */
export function cleanRows(input: unknown): TypeRow[] {
  if (!Array.isArray(input) || !input.length) throw new HttpError(400, 'The schedule has no activities');
  if (input.length > 1000) throw new HttpError(400, 'A project can have at most 1,000 activities');
  const keys = new Set<number>(), ids = new Set<string>();
  const rows = input.map((x: Record<string, unknown>) => {
    const key = int(x.key, 0, 1e6);
    if (keys.has(key)) throw new HttpError(400, 'Two activities have the same number');
    keys.add(key);
    const on = x.on !== false;
    const name = text(x.name, 300), section = text(x.section, 120);
    if (on && (!name || !section)) throw new HttpError(400, 'Every activity needs a name and a section');
    const q = x.quantity == null || x.quantity === '' ? null : Number(x.quantity);
    if (q != null && (!Number.isFinite(q) || q < 0)) throw new HttpError(400, `Total quantity of "${name}" must be a positive number`);
    const links = (Array.isArray(x.links) ? x.links : []).slice(0, 50).map((l: Record<string, unknown>) => {
      if (!['FS', 'SS', 'FF', 'SF'].includes(String(l.type))) throw new HttpError(400, 'Unknown link type');
      return { to: int(l.to, 0, 1e6), type: String(l.type) as TypeRow['links'][number]['type'], lag: int(l.lag, -3000, 3000) };
    });
    const aid = text(x.activityId, 40).toUpperCase();
    const activityId = aid && hasCatalogLogic(aid) && !ids.has(aid) ? aid : undefined; // only IDs of the standard schedule
    if (activityId) ids.add(activityId);
    return {
      key, on, name, section, ...(activityId ? { activityId } : {}), department: (DEPARTMENTS as readonly string[]).includes(String(x.department)) ? String(x.department) : 'SITE',
      days: int(x.days, 0, 3000), offset: int(x.offset ?? 0, 0, 10000), links, source: 'dates' as const, quantity: q, uom: text(x.uom, 20),
    };
  });
  if (!rows.some((r) => r.on)) throw new HttpError(400, 'Select at least one activity');
  return rows;
}

/**
 * The approval of the Create page. Without it no project enters Project Storage, and the schedule that is stored must
 * be the one the user saw: every start and finish worked out here has to equal the approved ones.
 */
export function assertApproved(input: Record<string, unknown>, rows: TypeRow[] | null, start: string, cal: WorkCalendar) {
  if (input.approved !== true) throw new HttpError(400, 'Check and approve the Master Schedule before the project is added to Project Storage');
  if (!rows) return;
  const plan = planDates(rows, start, cal);
  const bad = checkSchedule(rows, plan).find((c) => c.level === 'error');
  if (bad) throw new HttpError(400, `The schedule cannot be approved. ${bad.title}`);
  const seen = new Map((Array.isArray(input.approvedDates) ? input.approvedDates : []).filter(Array.isArray).map((d) => [Number(d[0]), `${d[1]}|${d[2]}`]));
  if (rows.some((r) => { const d = plan.dates.get(r.key)!; return r.on && seen.get(r.key) !== `${d.start}|${d.end}`; }) || seen.size !== rows.filter((r) => r.on).length)
    throw new HttpError(409, 'The dates changed after they were approved (for example a new holiday). Open the Master Schedule check again and approve it once more.');
}

/** Plain activities with fixed planned dates. The links are not stored: nothing moves by itself in the created project. */
export function activitiesFromRows(projectId: string, rows: TypeRow[], start: string, cal: WorkCalendar, user: string): Activity[] {
  const plan = planDates(rows, start, cal);
  if (plan.loop) {
    const no = new Map(rows.map((r, i) => [r.key, i + 1]));
    throw new HttpError(400, `The links go round in a circle: ${plan.loop.map((k) => no.get(k)).join(' → ')}`);
  }
  const base: Activity[] = rows.filter((r) => r.on).map((r, i) => {
    const d = plan.dates.get(r.key)!;
    const activityId = r.activityId ?? `CUS-${String(i + 1).padStart(3, '0')}`;
    return {
      id: activityKey(projectId, activityId), projectId, sNo: i + 1, activityId, activityName: r.name, section: r.section, department: r.department,
      plannedDuration: r.days, plannedStartDate: d.start, plannedEndDate: d.end, baselineStartDate: d.start, baselineEndDate: d.end,
      actualDuration: null, actualStartDate: null, actualEndDate: null, progressPercent: 0, weightage: 0, isMilestone: r.days === 0,
      delayDays: 0, delayLabel: '0', status: 'Not Started', remarks: '', incharge: '', delayReason: '', quantity: r.quantity, uom: r.uom, updatedBy: user,
    };
  });
  const w = computeWeights(base);
  return base.map((a, i) => ({ ...a, weightage: w[i] }));
}
