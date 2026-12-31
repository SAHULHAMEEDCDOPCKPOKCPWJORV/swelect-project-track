// Contracts of a combined project (Rajasthan = Station 1 + 2 + 3) belong to the whole site: they are stored once and
// shown in every station. A project outside a combined group, or a station with contracts of its own, is not affected.
import type { Activity } from '@/lib/types';
import { listPackages, listPoLines } from './contracts';
import { getGroups, getGroupTotals } from './projectGroups';
import { getStore } from './store';

export interface ContractsHome { id: string; shared: { group: string; stations: number } | null; activities: () => Promise<Activity[]> }

/** Progress of each activity over all stations, weighted by their MW (NA stations are not counted); the rest as in the first list. */
export function combineProgress(home: Activity[], stations: { mw: number; activities: Activity[] }[]): Activity[] {
  const maps = stations.map((s) => ({ mw: s.mw > 0 ? s.mw : 1, by: new Map(s.activities.map((a) => [a.activityId, a])) }));
  return home.map((h) => {
    let w = 0, sum = 0, found = 0;
    for (const m of maps) {
      const a = m.by.get(h.activityId);
      if (!a) continue;
      found++;
      if (a.notApplicable) continue;
      w += m.mw; sum += m.mw * Math.min(100, Math.max(0, Number(a.progressPercent) || 0));
    }
    return found ? { ...h, notApplicable: !w, progressPercent: w ? Math.round((sum / w) * 100) / 100 : 0 } : h;
  });
}

/** Where the contracts of an open project are kept: the project itself, or the station that holds the group's contracts. */
export async function contractsHome(projectId: string): Promise<ContractsHome> {
  const alone: ContractsHome = { id: projectId, shared: null, activities: () => getStore().listActivities(projectId) };
  const g = await getGroups();
  const group = g.byProject[projectId];
  if (!group || !(await getGroupTotals(g))[group]) return alone;
  const members = (await getStore().listProjects()).filter((p) => g.byProject[p.id] === group).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }) || a.id.localeCompare(b.id));
  if (members.length < 2 || !members.some((p) => p.id === projectId)) return alone;
  const has = await Promise.all(members.map(async (p) => (await listPackages(p.id)).length > 0 || (await listPoLines(p.id)).length > 0));
  const holders = members.filter((_, i) => has[i]);
  // Two stations with contracts of their own: each keeps its own list, so that nothing is ever hidden.
  if (holders.length > 1 && holders.some((p) => p.id === projectId)) return alone;
  const home = holders[0] ?? members[0];
  return {
    id: home.id, shared: { group, stations: members.length },
    activities: async () => {
      const lists = await Promise.all(members.map(async (p) => ({ id: p.id, mw: Number(p.capacityMw) || 0, activities: await getStore().listActivities(p.id) })));
      return combineProgress(lists.find((l) => l.id === home.id)!.activities, lists);
    },
  };
}
