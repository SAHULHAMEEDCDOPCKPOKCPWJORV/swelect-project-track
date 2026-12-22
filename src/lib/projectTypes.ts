/**
 * Project types: schedules of earlier projects used as the starting point of a new project.
 *
 * The links between activities (and the dates that move because of them) exist ONLY while a project is being
 * created. The created project gets plain planned dates and no links, so nothing moves by itself afterwards.
 */
import { addDays, diffDays, type WorkCalendar } from './calendar';

export type LinkType = 'FS' | 'SS' | 'FF' | 'SF';
/** FS+n: starts n working days after the finish date of `to` (0 = the same day, as in the uploaded schedules). */
export interface TypeLink { to: number; type: LinkType; lag: number }
/** Where the links come from: the schedule's own Predecessors column, the same activity of the 4.4 MW schedule, or the dates. */
export type LinkSource = 'pdf' | 'match' | 'dates' | 'start';

export interface TypeRow {
  key: number;
  name: string;
  section: string;
  department: string;
  /** Days from start to finish, both included, holidays left out (0 = milestone). */
  days: number;
  /** Days after the project start, for an activity without links. */
  offset: number;
  links: TypeLink[];
  source: LinkSource;
  quantity: number | null;
  uom: string;
  /** Duration written in the uploaded schedule (its own working calendar). */
  scheduleDays?: number | null;
  /** Quantity of the same activity in the 4.4 MW schedule, to fill an empty one by capacity. */
  refQuantity?: number | null;
  refUom?: string;
  on: boolean;
}

export interface ProjectTypeInfo {
  id: string; name: string; capacityMw: number; projectType: string; start: string; finish: string;
  activities: number; sections: string[]; withQuantity: number; hasLinks: boolean; refCapacity: number;
}
export interface ProjectTypeDetail extends ProjectTypeInfo { rows: TypeRow[] }

type PackedLink = [number, LinkType, number];
/** Stored form of one activity (short, because there are about 1,500 of them). */
export type PackedRow = [string, string, string, number, number | null, PackedLink[], number, number | null, string, number | null, [number, string]?];
export interface PackedType { id: string; name: string; capacityMw: number; projectType: string; start: string; finish: string; hasLinks: boolean; refCapacity: number; acts: PackedRow[] }

const SOURCES: LinkSource[] = ['pdf', 'match', 'dates', 'start'];
export function unpackRows(acts: PackedRow[]): TypeRow[] {
  return acts.map((a, key) => ({
    key, name: a[0], section: a[1], department: a[2], days: a[3], offset: a[4] ?? 0, links: a[5].map(([to, type, lag]) => ({ to, type, lag })),
    source: SOURCES[a[6]] ?? 'dates', quantity: a[7], uom: a[8] ?? '', scheduleDays: a[9], refQuantity: a[10]?.[0] ?? null, refUom: a[10]?.[1] ?? '', on: true,
  }));
}
export const typeInfo = (t: PackedType): ProjectTypeInfo => ({
  id: t.id, name: t.name, capacityMw: t.capacityMw, projectType: t.projectType, start: t.start, finish: t.finish, activities: t.acts.length,
  sections: [...new Set(t.acts.map((a) => a[1]))], withQuantity: t.acts.filter((a) => a[7] != null).length, hasLinks: t.hasLinks, refCapacity: t.refCapacity,
});

/** The first circular chain of links (keys, first = last), or null. */
export function findLoop(rows: Pick<TypeRow, 'key' | 'links'>[]): number[] | null {
  const by = new Map(rows.map((r) => [r.key, r]));
  const state = new Map<number, 1 | 2>();
  for (const r0 of rows) {
    if (state.has(r0.key)) continue;
    const path: number[] = [r0.key];
    const at: number[] = [0];
    state.set(r0.key, 1);
    while (path.length) {
      const k = path[path.length - 1];
      const l = by.get(k)!.links[at[at.length - 1]++];
      if (!l) { state.set(k, 2); path.pop(); at.pop(); continue; }
      if (!by.has(l.to)) continue;
      const s = state.get(l.to);
      if (s === 1) return [...path.slice(path.indexOf(l.to)), l.to].reverse();
      if (s === 2) continue;
      state.set(l.to, 1); path.push(l.to); at.push(0);
    }
  }
  return null;
}

export interface TypeDates { start: string; end: string }
export interface TypePlan { dates: Map<number, TypeDates>; start: string; finish: string; loop: number[] | null; calendarDays: number; workingDays: number }

/** Dates of every activity from the project start, the durations and the links. A switched-off activity takes no time but still passes its links on. */
export function planDates(rows: TypeRow[], projectStart: string, cal: WorkCalendar): TypePlan {
  const loop = findLoop(rows);
  const dates = new Map<number, TypeDates>();
  if (loop) return { dates, start: projectStart, finish: projectStart, loop, calendarDays: 0, workingDays: 0 };
  const by = new Map(rows.map((r) => [r.key, r]));
  const place = (r: TypeRow): TypeDates => {
    const d = r.on ? Math.max(0, Math.round(r.days)) : 0;
    const back = (end: string) => (d <= 1 ? cal.prevWorking(end) : cal.addWorking(cal.prevWorking(end), -(d - 1)));
    let s = '';
    for (const l of r.links) {
      const p = dates.get(l.to);
      if (!p) continue;
      const c = l.type === 'FS' ? cal.addWorking(p.end, l.lag) : l.type === 'SS' ? cal.addWorking(p.start, l.lag) : back(cal.addWorking(l.type === 'FF' ? p.end : p.start, l.lag));
      if (c > s) s = c;
    }
    if (!s) s = addDays(projectStart, r.offset);
    if (s < projectStart) s = projectStart;
    s = cal.nextWorking(s);
    return { start: s, end: d <= 1 ? s : cal.finishFrom(s, d) };
  };
  // depth first, without recursion (long chains)
  for (const r0 of rows) {
    const stack = [r0.key];
    while (stack.length) {
      const k = stack[stack.length - 1];
      if (dates.has(k)) { stack.pop(); continue; }
      const r = by.get(k)!;
      const wait = r.links.filter((l) => by.has(l.to) && !dates.has(l.to));
      if (wait.length) { for (const l of wait) stack.push(l.to); continue; }
      dates.set(k, place(r)); stack.pop();
    }
  }
  const used = rows.filter((r) => r.on).map((r) => dates.get(r.key)!);
  const finish = used.reduce((m, d) => (d.end > m ? d.end : m), projectStart);
  return { dates, start: projectStart, finish, loop: null, calendarDays: used.length ? diffDays(projectStart, finish) + 1 : 0, workingDays: used.length ? cal.countWorking(projectStart, finish) : 0 };
}

/** Stretch or shorten every duration, gap and start offset by one factor so the whole project takes `target` calendar days (as close as whole days allow). */
export function scaleToDuration(rows: TypeRow[], projectStart: string, cal: WorkCalendar, target: number): TypeRow[] {
  const at = (f: number) => rows.map((r) => ({
    ...r, days: r.days <= 0 ? 0 : Math.max(1, Math.round(r.days * f)), offset: Math.round(r.offset * f), links: r.links.map((l) => ({ ...l, lag: Math.round(l.lag * f) })),
  }));
  let lo = 0, hi = 60, best = rows, gap = Infinity;
  for (let i = 0; i < 26 && gap > 0; i++) {
    const f = (lo + hi) / 2;
    const r = at(f);
    const n = planDates(r, projectStart, cal).calendarDays;
    if (Math.abs(n - target) < gap) { gap = Math.abs(n - target); best = r; }
    if (n < target) lo = f; else hi = f;
  }
  // Rounding many durations can leave a few days over: take them from (or add them to) the longest activities that decide the finish.
  const order = best.map((r, i) => ({ i, d: r.days })).filter((x) => x.d > 1).sort((a, b) => b.d - a.d).map((x) => x.i);
  for (let pass = 0; pass < 3 && gap > 0; pass++) {
    for (const i of order) {
      if (!gap) break;
      const over = planDates(best, projectStart, cal).calendarDays - target;
      const step = over > 0 ? -Math.min(over, Math.max(1, Math.round(best[i].days * 0.1))) : Math.min(-over, Math.max(1, Math.round(best[i].days * 0.1)));
      const next = best.map((r, j) => (j === i ? { ...r, days: Math.max(1, r.days + step) } : r));
      const g = Math.abs(planDates(next, projectStart, cal).calendarDays - target);
      if (g < gap) { gap = g; best = next; }
    }
  }
  return best;
}

/** "5", "5+3", "8SS+2, 12" with the row numbers shown on the page. */
export const linksText = (links: TypeLink[], noOf: (key: number) => number) =>
  links.map((l) => `${noOf(l.to)}${l.type === 'FS' ? '' : l.type}${l.lag ? (l.lag > 0 ? `+${l.lag}` : l.lag) : ''}`).join(', ');

export function parseLinks(text: string, keyOf: (no: number) => number | undefined): { links: TypeLink[] } | { error: string } {
  const links: TypeLink[] = [];
  for (const t of text.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d+)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+)\s*(?:d|days?)?)?$/i.exec(t);
    if (!m) return { error: `"${t}" is not clear. Write an activity number, e.g. 5 or 5+3 or 8SS+2` };
    const to = keyOf(Number(m[1]));
    if (to === undefined) return { error: `There is no activity number ${m[1]}` };
    if (!links.some((l) => l.to === to)) links.push({ to, type: (m[2]?.toUpperCase() ?? 'FS') as LinkType, lag: Number(`${m[3] ?? ''}${m[4] ?? 0}`) });
  }
  return { links };
}

/** Quantity for another capacity: lengths, areas, pairs and large counts grow with the MW; single items (1 set, 3 Nos) stay. */
export function scaleQuantity(q: number, uom: string, ratio: number): number {
  const u = uom.trim().toLowerCase();
  const measured = /^(m|mtr|mtrs|meter|meters|metre|metres|acre|acres|kg|km|cum|cu\.?m|sqm|pairs?)$/.test(u);
  if (measured) return Math.round(q * ratio * 100) / 100;
  if (/^(nos?|sets?)$/.test(u) && q >= 10) return Math.max(1, Math.round(q * ratio));
  return q;
}
export function quantityFor(r: Pick<TypeRow, 'quantity' | 'uom' | 'refQuantity' | 'refUom'>, capacityMw: number, typeMw: number, refMw: number): { quantity: number | null; uom: string } {
  if (r.quantity != null) return { quantity: scaleQuantity(r.quantity, r.uom, capacityMw / typeMw), uom: r.uom };
  if (r.refQuantity != null) return { quantity: scaleQuantity(r.refQuantity, r.refUom ?? '', capacityMw / refMw), uom: r.refUom ?? '' };
  return { quantity: null, uom: r.uom };
}
