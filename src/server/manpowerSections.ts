// The sections of a project whose activities get Manpower Management. Settings key "manpower.sections":
//   { [projectId]: ["CIVIL & STRUCTURAL WORKS", "BESS INSTALLATION (1 MW / 5 MWh LFP)"] }
// A project without an entry uses the Civil, Site Execution & Construction sections (isManpowerSection).
import { getSetting, setSetting } from './db';
import { TtlCache } from './resilience';

const KEY = 'manpower.sections';
type All = Record<string, string[]>;
const cache = new TtlCache<All>(5_000, 1);

async function all(): Promise<All> {
  const hit = cache.get('all');
  if (hit) return hit;
  const v = await getSetting<All>(KEY, {});
  cache.set('all', v && typeof v === 'object' ? v : {});
  return cache.get('all')!;
}

/** The chosen sections, or null when the project uses the default (Civil, Site Execution & Construction). */
export async function getManpowerSections(projectId: string): Promise<string[] | null> {
  const v = (await all())[projectId];
  return Array.isArray(v) && v.length ? v.map(String) : null;
}

/** Save the chosen sections ([] = back to the default). */
export async function setManpowerSections(projectId: string, sections: string[]) {
  const next = { ...(await all()) };
  if (sections.length) next[projectId] = sections;
  else delete next[projectId];
  await setSetting(KEY, next);
  cache.clear();
}
