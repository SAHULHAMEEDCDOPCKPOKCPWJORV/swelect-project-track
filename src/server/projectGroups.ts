// Site groups for the Project Storage page: projects at the same site (e.g. Sirungattur, Naranapuram, MMD)
// are shown together in one column. Stored in the settings table, key "project.groups":
//   { order: ["Sirungattur", "Naranapuram", "MMD"], byProject: { [projectId]: "Sirungattur" } }
// `order` is the left-to-right order of the columns; a new group is added at the end.
import type { Project } from '@/lib/types';
import { getSetting, setSetting } from './db';
import { TtlCache } from './resilience';
import { HttpError } from './store';

/** seq: optional top-to-bottom order of the projects inside a column; projects not listed follow, newest first. */
export interface ProjectGroups { order: string[]; byProject: Record<string, string>; seq: Record<string, string[]> }
const KEY = 'project.groups';
const cache = new TtlCache<ProjectGroups>(5_000, 1);
export const MAX_GROUP = 60;

export async function getGroups(): Promise<ProjectGroups> {
  const hit = cache.get('all');
  if (hit) return hit;
  const v = await getSetting<Partial<ProjectGroups>>(KEY, {});
  const seq: Record<string, string[]> = {};
  if (v.seq && typeof v.seq === 'object') for (const [k, ids] of Object.entries(v.seq)) if (Array.isArray(ids)) seq[k] = ids.map(String);
  const g = { order: Array.isArray(v.order) ? v.order.map(String) : [], byProject: v.byProject && typeof v.byProject === 'object' ? v.byProject : {}, seq };
  cache.set('all', g);
  return g;
}

export function cleanGroup(v: unknown): string {
  if (v != null && typeof v !== 'string') throw new HttpError(400, 'Site group must be text');
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (s.length > MAX_GROUP) throw new HttpError(400, `Site group must be at most ${MAX_GROUP} characters`);
  return s;
}

/** Put a project in a site group ('' = no group). An existing group is matched without regard to case. */
export async function setProjectGroup(projectId: string, name: string): Promise<{ before: string; after: string }> {
  const g = await getGroups();
  const before = g.byProject[projectId] ?? '';
  const existing = name ? g.order.find((x) => x.toLowerCase() === name.toLowerCase()) : '';
  const after = existing || name;
  if (before === after) return { before, after };
  const byProject = { ...g.byProject };
  if (after) byProject[projectId] = after;
  else delete byProject[projectId];
  // keep only groups that still have a project, in their order; a new group goes last
  const used = new Set(Object.values(byProject));
  // (a column renamed through its only project keeps its place)
  const isNew = !!after && !g.order.includes(after);
  const renamed = isNew && !!before && !used.has(before) && g.order.includes(before);
  const order = [...g.order.map((x) => (renamed && x === before ? after : x)).filter((x) => used.has(x)), ...(isNew && !renamed ? [after] : [])];
  await setSetting(KEY, { ...g, order, byProject }); // keeps the order inside each column (seq)
  cache.clear();
  return { before, after };
}

/** Groups shown as one combined project (e.g. Rajasthan = Station 1 + 2 + 3): key "project.groupTotals",
 *  { [group]: { totalMw } }. Each gets a total on the project cards and an Overall Dashboard. */
export interface GroupTotal { totalMw: number; stations: number }
export async function getGroupTotals(g: ProjectGroups): Promise<Record<string, GroupTotal>> {
  // SWELECT_GROUP_TOTALS (JSON) only fills in when the setting does not exist (local test server).
  let fallback: Record<string, { totalMw?: number }> = {};
  try { fallback = process.env.SWELECT_GROUP_TOTALS ? JSON.parse(process.env.SWELECT_GROUP_TOTALS) : {}; } catch { fallback = {}; }
  const v = await getSetting<Record<string, { totalMw?: number }>>('project.groupTotals', fallback);
  const out: Record<string, GroupTotal> = {};
  for (const [name, x] of Object.entries(v && typeof v === 'object' ? v : {})) {
    const stations = Object.values(g.byProject).filter((n) => n === name).length;
    if (stations) out[name] = { totalMw: Number(x?.totalMw) || 0, stations };
  }
  return out;
}

/** The group of each project on its way to the browser. */
export const withGroup = (p: Project, g: ProjectGroups): Project => ({ ...p, siteGroup: g.byProject[p.id] ?? '' });
