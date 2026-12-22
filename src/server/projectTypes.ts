/**
 * The project types are the company's own schedules, taken from their PDFs as printed. They are not in this (public)
 * repository: Planning loads them once from a file on the Create page, and they are kept in the database.
 */
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { getSetting, setSetting } from './db';
import { HttpError } from './store';
import { DEPARTMENTS, type SessionUser } from '@/lib/types';
import { isActualsOnly } from '@/lib/types';
import { PLAIN_DAYS, checkSchedule, numbersOf, planDates, typeInfo, unpackRows, type PackedType, type ProjectTypeDetail, type ProjectTypeInfo, type TypeRow } from '@/lib/projectTypes';
import type { Activity } from '@/lib/types';
import { isValidIso, type WorkCalendar } from '@/lib/calendar';
import { activityKey, computeWeights } from '@/lib/schedule';
import { hasCatalogLogic } from '@/lib/master';

const DATA_KEY = 'projectTypes.data';
async function load(): Promise<PackedType[]> {
  // plain, or packed (brotli, base64) when it was put in the database directly
  const saved = await getSetting<PackedType[] | { br: string } | null>(DATA_KEY, null);
  if (saved) return Array.isArray(saved) ? saved : (JSON.parse(brotliDecompressSync(Buffer.from(saved.br, 'base64')).toString('utf8')) as PackedType[]);
  // Tests and local checks only: a plain file.
  if (process.env.SWELECT_STORE === 'memory' && process.env.PROJECT_TYPES_FILE) return JSON.parse(readFileSync(process.env.PROJECT_TYPES_FILE, 'utf8')) as PackedType[];
  return [];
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
      key, on, name, section, ...(x.top === true ? { top: true } : {}), ...(activityId ? { activityId } : {}), department: (DEPARTMENTS as readonly string[]).includes(String(x.department)) ? String(x.department) : 'SITE',
      days: int(x.days, 0, 3000), offset: int(x.offset ?? 0, 0, 10000), links, scheduleDays: x.scheduleDays == null || !Number.isFinite(Number(x.scheduleDays)) ? null : Number(x.scheduleDays), source: 'dates' as const, quantity: q, uom: text(x.uom, 20),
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

/** Load the templates file (it replaces the templates that are there; projects are not touched). */
export async function saveProjectTypes(input: unknown): Promise<ProjectTypeInfo[]> {
  if (!Array.isArray(input) || !input.length || input.length > 60) throw new HttpError(400, 'This is not a templates file');
  const ids = new Set<string>();
  const list = input.map((t: PackedType) => {
    const id = text(t?.id, 40), name = text(t?.name, 120), cap = Number(t?.capacityMw);
    if (!/^[a-z0-9-]+$/.test(id) || ids.has(id) || !name || !(cap > 0) || !isValidIso(t.start) || !isValidIso(t.finish) || !Array.isArray(t.acts) || !t.acts.length || t.acts.some((a) => !Array.isArray(a) || !Array.isArray(a[5]))) throw new HttpError(400, 'This is not a templates file');
    ids.add(id);
    const rows = cleanRows(unpackRows(t.acts));
    if (checkSchedule(rows, planDates(rows, t.start, PLAIN_DAYS)).some((c) => c.level === 'error')) throw new HttpError(400, `The schedule of "${name}" has an error`);
    return { id, name, capacityMw: cap, projectType: text(t.projectType, 40), start: t.start, finish: t.finish, hasLinks: t.hasLinks === true, refCapacity: Number(t.refCapacity) || cap, ...(t.note ? { note: text(t.note, 600) } : {}), acts: t.acts };
  });
  await setSetting(DATA_KEY, list);
  return list.map(typeInfo);
}

/** Plain activities with fixed planned dates. The links are not stored: nothing moves by itself in the created project. */
export function activitiesFromRows(projectId: string, rows: TypeRow[], start: string, cal: WorkCalendar, user: string, appCal: WorkCalendar = cal): Activity[] {
  const plan = planDates(rows, start, cal);
  if (plan.loop) {
    const no = numbersOf(rows);
    throw new HttpError(400, `The links go round in a circle: ${plan.loop.map((k) => no.get(k)).join(' → ')}`);
  }
  const base: Activity[] = rows.filter((r) => r.on).map((r, i) => {
    const d = plan.dates.get(r.key)!;
    const activityId = r.activityId ?? `CUS-${String(i + 1).padStart(3, '0')}`;
    return {
      id: activityKey(projectId, activityId), projectId, sNo: i + 1, activityId, activityName: r.name, section: r.section, department: r.department,
      // counted like in every other project: start to finish without the holidays
      plannedDuration: r.days === 0 ? 0 : Math.max(1, appCal.countWorking(d.start, d.end)), plannedStartDate: d.start, plannedEndDate: d.end, baselineStartDate: d.start, baselineEndDate: d.end,
      actualDuration: null, actualStartDate: null, actualEndDate: null, progressPercent: 0, weightage: 0, isMilestone: r.days === 0,
      delayDays: 0, delayLabel: '0', status: 'Not Started', remarks: '', incharge: '', delayReason: '', quantity: r.quantity, uom: r.uom, updatedBy: user,
    };
  });
  const w = computeWeights(base);
  return base.map((a, i) => ({ ...a, weightage: w[i] }));
}
