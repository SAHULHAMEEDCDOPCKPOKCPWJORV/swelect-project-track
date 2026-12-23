/**
 * Project types: schedules of earlier projects used as the starting point of a new project.
 *
 * The links between activities (and the dates that move because of them) exist ONLY while a project is being
 * created. The created project gets plain planned dates and no links, so nothing moves by itself afterwards.
 */
import { addDays, diffDays, WorkCalendar } from './calendar';

/** Every day counts, as in the printed dates of the PDF schedules. */
export const PLAIN_DAYS = new WorkCalendar([]);
/** Between the levels of a section: "SITE EXECUTION › SOLAR PV INSTALLATION". */
export const LEVEL = ' › ';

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
  /** Directly under the project, in no section (its own name is then used as section in the stored project). */
  top?: boolean;
  /** Activity ID of the standard schedule (kept, so reports recognise the activity). */
  activityId?: string;
}

export interface ProjectTypeInfo {
  id: string; name: string; capacityMw: number; projectType: string; start: string; finish: string;
  note?: string; activities: number; sections: string[]; withQuantity: number; hasLinks: boolean; refCapacity: number;
}
export interface ProjectTypeDetail extends ProjectTypeInfo { rows: TypeRow[] }

type PackedLink = [number, LinkType, number];
/** Stored form of one activity (short, because there are about 1,500 of them). */
export type PackedRow = [string, string, string, number, number | null, PackedLink[], number, number | null, string, number | null, [number, string]?];
export interface PackedType { note?: string; id: string; name: string; capacityMw: number; projectType: string; start: string; finish: string; hasLinks: boolean; refCapacity: number; acts: PackedRow[] }

const SOURCES: LinkSource[] = ['pdf', 'match', 'dates', 'start'];
export function unpackRows(acts: PackedRow[]): TypeRow[] {
  const n = new Map<string, number>();
  for (const a of acts) n.set(a[1], (n.get(a[1]) ?? 0) + 1);
  return acts.map((a, key) => ({
    ...(a[0] === a[1] && n.get(a[1]) === 1 ? { top: true } : {}), key, name: a[0], section: a[1], department: a[2], days: a[3], offset: a[4] ?? 0, links: a[5].map(([to, type, lag]) => ({ to, type, lag })),
    source: SOURCES[a[6]] ?? 'dates', quantity: a[7], uom: a[8] ?? '', scheduleDays: a[9], refQuantity: a[10]?.[0] ?? null, refUom: a[10]?.[1] ?? '', on: true,
  }));
}
export const typeInfo = (t: PackedType): ProjectTypeInfo => ({
  id: t.id, note: t.note, name: t.name, capacityMw: t.capacityMw, projectType: t.projectType, start: t.start, finish: t.finish, activities: t.acts.length,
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

const daysOf = (r: TypeRow) => (r.on ? Math.max(0, Math.round(r.days)) : 0);
/** The start date that one link asks for, for an activity of `d` days. */
export function linkStart(l: TypeLink, p: TypeDates, d: number, cal: WorkCalendar): string {
  if (l.type === 'FS') return cal.addWorking(p.end, l.lag);
  if (l.type === 'SS') return cal.addWorking(p.start, l.lag);
  const end = cal.prevWorking(cal.addWorking(l.type === 'FF' ? p.end : p.start, l.lag));
  return d <= 1 ? end : cal.addWorking(end, -(d - 1));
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
    const d = daysOf(r);
    let s = '';
    for (const l of r.links) {
      const p = dates.get(l.to);
      if (!p) continue;
      const c = linkStart(l, p, d, cal);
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

// ── Editing (only while the project is being created) ──

/** Working days an activity can slip before the project finishes later; 0 or less = critical. Links that decide the start are "driving". */
export function floatOf(rows: TypeRow[], plan: TypePlan, cal: WorkCalendar): Map<number, number> {
  const out = new Map<number, number>();
  if (plan.loop) return out;
  const succ = new Map<number, { r: TypeRow; slack: number }[]>();
  for (const r of rows) for (const l of r.links) {
    const p = plan.dates.get(l.to), d = plan.dates.get(r.key);
    if (p && d) succ.set(l.to, [...(succ.get(l.to) ?? []), { r, slack: Math.max(0, cal.workingDiff(linkStart(l, p, daysOf(r), cal), d.start)) }]);
  }
  const on = new Map(rows.map((r) => [r.key, r.on]));
  for (const r0 of rows) {
    const stack = [r0.key];
    while (stack.length) {
      const k = stack[stack.length - 1];
      if (out.has(k)) { stack.pop(); continue; }
      const ss = succ.get(k) ?? [];
      const wait = ss.filter((x) => !out.has(x.r.key));
      if (wait.length) { for (const x of wait) stack.push(x.r.key); continue; }
      const own = on.get(k) ? cal.workingDiff(plan.dates.get(k)!.end, plan.finish) : Infinity;
      out.set(k, Math.min(own, ...ss.map((x) => x.slack + out.get(x.r.key)!)));
      stack.pop();
    }
  }
  return out;
}

/** Give an activity another start date: the gap of its links (or its fixed day) is changed so that it starts exactly then. */
export function moveStart(rows: TypeRow[], key: number, target: string, projectStart: string, cal: WorkCalendar): TypeRow[] | { error: string } {
  if (target < projectStart) return { error: 'An activity cannot start before the project start date' };
  const to = cal.nextWorking(target);
  const r = rows.find((x) => x.key === key);
  const plan = planDates(rows, projectStart, cal);
  if (!r || plan.loop) return rows;
  const live = r.links.filter((l) => plan.dates.has(l.to));
  if (!live.length) return rows.map((x) => (x.key === key ? { ...x, offset: diffDays(projectStart, to) } : x));
  const at = (l: TypeLink) => linkStart(l, plan.dates.get(l.to)!, daysOf(r), cal);
  const fit = (l: TypeLink): TypeLink => { let c = l; for (let i = 0; i < 6 && at(c) !== to; i++) c = { ...c, lag: c.lag + (cal.workingDiff(at(c), to) || (at(c) < to ? 1 : -1)) }; return c; };
  const lead = live.reduce((a, b) => (at(b) > at(a) ? b : a));
  const links = r.links.map((l) => (!plan.dates.has(l.to) ? l : l === lead || at(l) > to ? fit(l) : l));
  return rows.map((x) => (x.key === key ? { ...x, links } : x));
}

/** Remove activities. What came after one of them now follows what came before it; without that it keeps its present start. */
export function removeRows(rows: TypeRow[], keys: Set<number>, projectStart: string, cal: WorkCalendar): TypeRow[] {
  const plan = planDates(rows, projectStart, cal);
  const by = new Map(rows.map((r) => [r.key, r]));
  const lead = (l: TypeLink, seen: Set<number>): TypeLink[] => {
    if (!keys.has(l.to)) return [l];
    if (seen.has(l.to)) return [];
    return (by.get(l.to)?.links ?? []).flatMap((x) => lead(x, new Set([...seen, l.to])));
  };
  return rows.filter((r) => !keys.has(r.key)).map((r) => {
    if (!r.links.some((l) => keys.has(l.to))) return r;
    const links: TypeLink[] = [];
    for (const l of r.links.flatMap((x) => lead(x, new Set()))) if (!links.some((x) => x.to === l.to)) links.push({ ...l });
    const d = plan.dates.get(r.key);
    return { ...r, links, offset: !links.length && d ? Math.max(0, diffDays(projectStart, d.start)) : r.offset };
  });
}

/** Rows kept together by section, sections in the order of their first activity. */
export const groupRows = (rows: TypeRow[]): { name: string; rows: TypeRow[] }[] => {
  const m = new Map<string, TypeRow[]>();
  for (const r of rows) { const l = m.get(r.section); if (l) l.push(r); else m.set(r.section, [r]); }
  return [...m].map(([name, list]) => ({ name, rows: list }));
};

export interface ScheduleCheck { level: 'ok' | 'error' | 'warn'; title: string; detail: string; keys: number[] }
/** Everything that is looked at before a schedule can be approved. An error blocks the approval; a warning only has to be read. */
export function checkSchedule(rows: TypeRow[], plan: TypePlan): ScheduleCheck[] {
  const on = rows.filter((r) => r.on), keys = new Set(rows.map((r) => r.key));
  const has = new Set(on.flatMap((r) => r.links.map((l) => l.to)));
  const out: ScheduleCheck[] = [];
  const add = (bad: TypeRow[], level: 'error' | 'warn', good: string, title: string, detail: string) =>
    out.push(bad.length ? { level, title: `${title}: ${bad.length}`, detail, keys: bad.map((r) => r.key) } : { level: 'ok', title: good, detail: '', keys: [] });
  out.push(plan.loop ? { level: 'error', title: 'Links go round in a circle', detail: 'Correct the links of these activities.', keys: [...new Set(plan.loop)] } : { level: 'ok', title: 'No circular links', detail: '', keys: [] });
  if (!on.length) out.push({ level: 'error', title: 'No activity is selected', detail: 'Tick at least one activity.', keys: [] });
  add(on.filter((r) => !r.name.trim() || !r.section.trim()), 'error', 'Every activity has a name', 'Activities without a name', 'Type a name for each of them.');
  add(on.filter((r) => r.links.some((l) => !keys.has(l.to))), 'error', 'All predecessors exist', 'Predecessor is missing', 'The activity it depends on was removed.');
  add(on.filter((r) => { const d = plan.dates.get(r.key); return !plan.loop && (!d || d.start < plan.start || d.end < d.start); }), 'error', 'Start and finish dates are in order', 'Dates are not in order', 'Correct the duration or the links.');
  const names = new Map<string, number>();
  for (const r of on) { const k = `${r.section}|${r.name.trim().toLowerCase()}`; names.set(k, (names.get(k) ?? 0) + 1); }
  add(on.filter((r) => names.get(`${r.section}|${r.name.trim().toLowerCase()}`)! > 1), 'warn', 'No activity is there twice', 'Same name twice in a section', 'Check that these are not the same activity.');
  add(on.filter((r) => !r.links.length && r.offset > 0), 'warn', 'Every activity follows another one', 'No predecessor (fixed day)', 'These do not move when another activity changes.');
  add(on.filter((r) => !has.has(r.key) && plan.dates.get(r.key)?.end !== plan.finish), 'warn', 'Every activity leads to another one', 'No successor', 'Nothing waits for these activities.');
  add(on.filter((r) => r.quantity == null), 'warn', 'Every activity has a total quantity', 'No total quantity', 'They can also be typed later in the Master Schedule.');
  add(on.filter((r) => r.quantity != null && !r.uom.trim()), 'warn', 'Every quantity has a UOM', 'Quantity without UOM', 'Type the unit.');
  return out;
}

/** The approved schedule as it was when the project was added (kept with its links, never recalculated). */
export interface ApprovedSchedule { plain?: boolean; at: string; by: string; type: string; start: string; finish: string; rows: TypeRow[]; dates: [number, string, string][] }
export const APPROVED_KEY = (projectId: string) => `schedule.approved.${projectId}`;

/** One line of the outline, numbered like MS Project: the ID counts every line, summary lines too, so it equals the ID in the PDF. */
export interface OutlineLine { id: number; wbs: string; level: number; name: string; path: string; row?: TypeRow }
export function outline(rows: TypeRow[], title = ''): OutlineLine[] {
  const out: OutlineLine[] = [{ id: 1, wbs: '1', level: 0, name: title, path: '' }];
  let cur: string[] = [];
  const count = [0];
  const next = (level: number) => { count.length = level; count[level - 1] = (count[level - 1] ?? 0) + 1; for (let i = 0; i < level; i++) count[i] ??= 1; return `1.${count.join('.')}`; };
  for (const r of rows) {
    const path = r.top ? [] : r.section.split(LEVEL);
    let same = 0;
    while (same < path.length && same < cur.length && path[same] === cur[same]) same++;
    for (let i = same; i < path.length; i++) out.push({ id: out.length + 1, wbs: next(i + 1), level: i + 1, name: path[i], path: path.slice(0, i + 1).join(LEVEL) });
    cur = path;
    out.push({ id: out.length + 1, wbs: next(path.length + 1), level: path.length + 1, name: r.name, path: path.join(LEVEL), row: r });
  }
  return out;
}
export const numbersOf = (rows: TypeRow[]) => new Map(outline(rows).filter((l) => l.row).map((l) => [l.row!.key, l.id]));

export interface PdfDiff { title: string; names: string[] }
/** What was changed by hand compared with the template (empty = exactly the PDF). */
export function changesFrom(base: TypeRow[], rows: TypeRow[]): PdfDiff[] {
  const was = new Map(base.map((r) => [r.key, r])), now = new Map(rows.map((r) => [r.key, r]));
  const both = rows.filter((r) => was.has(r.key));
  const order = base.filter((r) => now.has(r.key)).map((r) => r.key);
  const name = (r: TypeRow) => r.name;
  const key = (r: TypeRow) => r.links.map((l) => `${l.to}${l.type}${l.lag}`).sort().join();
  return [
    { title: 'Added', names: rows.filter((r) => !was.has(r.key)).map(name) },
    { title: 'Removed or left out', names: base.filter((r) => !now.get(r.key)?.on).map(name) },
    { title: 'Renamed', names: both.filter((r) => was.get(r.key)!.name !== r.name).map((r) => `${was.get(r.key)!.name} → ${r.name}`) },
    { title: 'Moved', names: both.filter((r, i) => order[i] !== r.key || was.get(r.key)!.section !== r.section).map(name) },
    { title: 'Duration changed', names: both.filter((r) => was.get(r.key)!.days !== r.days).map((r) => `${r.name}: ${was.get(r.key)!.days} → ${r.days} days`) },
    { title: 'Predecessors or gap changed', names: both.filter((r) => key(was.get(r.key)!) !== key(r) || (!r.links.length && was.get(r.key)!.offset !== r.offset)).map(name) },
    { title: 'Quantity or UOM changed', names: both.filter((r) => was.get(r.key)!.quantity !== r.quantity || was.get(r.key)!.uom !== r.uom).map(name) },
  ].filter((d) => d.names.length);
}

// ── Outline editing (WBS) ──
const isTop = (r: TypeRow) => !!r.top;
const inside = (section: string, path: string) => section === path || section.startsWith(path + LEVEL);

/** The links of the activities that follow `key`, written from its side ("to" = the successor). */
export const successorsOf = (rows: TypeRow[], key: number): TypeLink[] => rows.flatMap((r) => r.links.filter((l) => l.to === key).map((l) => ({ ...l, to: r.key })));

/** Typing the Successors of an activity changes the Predecessors of those activities. */
export function setSuccessors(rows: TypeRow[], key: number, succ: TypeLink[], projectStart: string, cal: WorkCalendar): TypeRow[] {
  const want = new Map(succ.map((l) => [l.to, l]));
  const plan = planDates(rows, projectStart, cal);
  return rows.map((r) => {
    const w = want.get(r.key), has = r.links.find((l) => l.to === key);
    if (!w && !has) return r;
    if (w && has && has.type === w.type && has.lag === w.lag) return r;
    const link = w && { to: key, type: w.type, lag: w.lag };
    const links = has ? r.links.flatMap((l) => (l.to === key ? (link ? [link] : []) : [l])) : [...r.links, link!];
    const d = plan.dates.get(r.key);
    return { ...r, links, offset: !links.length && d ? Math.max(0, diffDays(projectStart, d.start)) : r.offset };
  });
}

export function renameSection(rows: TypeRow[], path: string, name: string): TypeRow[] {
  const parts = path.split(LEVEL), to = [...parts.slice(0, -1), name].join(LEVEL);
  return rows.map((r) => (!isTop(r) && inside(r.section, path) ? { ...r, section: to + r.section.slice(path.length) } : r));
}

/** Up or down by one place; over the edge of its section it goes into the neighbouring one. */
export function moveRow(rows: TypeRow[], key: number, by: -1 | 1): TypeRow[] {
  const i = rows.findIndex((r) => r.key === key), o = rows[i + by];
  if (!o) return rows;
  const next = [...rows];
  if (o.section === rows[i].section) { [next[i], next[i + by]] = [o, rows[i]]; return next; }
  if (isTop(o) || isTop(rows[i])) return rows;
  next[i] = { ...rows[i], section: o.section };
  return next;
}

/** A whole section with everything in it, up or down past its neighbour on the same level. */
export function moveSection(rows: TypeRow[], path: string, by: -1 | 1): TypeRow[] {
  const depth = path.split(LEVEL).length, up = path.split(LEVEL).slice(0, -1).join(LEVEL);
  const first = rows.findIndex((r) => inside(r.section, up) || !up), all = up ? rows.filter((r) => inside(r.section, up)) : rows;
  const blocks: { id: string; rows: TypeRow[] }[] = [];
  for (const r of all) {
    const id = isTop(r) ? `#${r.key}` : r.section.split(LEVEL).slice(0, depth).join(LEVEL);
    const last = blocks[blocks.length - 1];
    if (last?.id === id) last.rows.push(r); else blocks.push({ id, rows: [r] });
  }
  const i = blocks.findIndex((b) => b.id === path), j = i + by;
  if (i < 0 || !blocks[j]) return rows;
  [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
  return [...rows.slice(0, first), ...blocks.flatMap((b) => b.rows), ...rows.slice(first + all.length)];
}

/** One level up: the activity is placed right after the section it was in. */
export function outdentRow(rows: TypeRow[], key: number): TypeRow[] {
  const r = rows.find((x) => x.key === key);
  if (!r || isTop(r)) return rows;
  const parts = r.section.split(LEVEL), last = rows.reduce((m, x, i) => (inside(x.section, r.section) ? i : m), -1);
  const moved = { ...r, ...(parts.length > 1 ? { section: parts.slice(0, -1).join(LEVEL) } : { section: r.name, top: true }) };
  const next = [...rows];
  next.splice(last + 1, 0, moved);
  return next.filter((x) => x !== r);
}
/** One level down: into the sub-section next to it, or into a new one with this name. Null = a name is needed. */
export function indentRow(rows: TypeRow[], key: number, name = ''): TypeRow[] | null {
  const i = rows.findIndex((x) => x.key === key), r = rows[i];
  const own = isTop(r) ? '' : r.section, depth = own ? own.split(LEVEL).length : 0;
  const deeper = [rows[i - 1], rows[i + 1]].find((x) => x && !isTop(x) && (own ? x.section.startsWith(own + LEVEL) : true));
  const to = deeper ? deeper.section.split(LEVEL).slice(0, depth + 1).join(LEVEL) : name ? (own ? own + LEVEL : '') + name : '';
  if (!to) return null;
  return rows.map((x) => (x === r ? { ...r, section: to, top: false } : x));
}

/**
 * The baseline of a template by activity. The dates of a template are the baseline dates of its PDF; its note names the
 * activities (or says that it is the whole PDF) for which none is printed: those are null.
 */
export function baselineOf(t: Pick<ProjectTypeDetail, 'rows' | 'start' | 'note'>, cal: WorkCalendar): Map<number, TypeDates | null> {
  const note = t.note ?? '', none = note.startsWith('This PDF has no Baseline columns');
  // the note names them in the order of the schedule: "a; b; c. …"
  let list = /baseline of \d+ activit(?:y|ies) (?:is|are) NA: (.*)$/s.exec(note)?.[1] ?? '';
  const { dates } = planDates(t.rows, t.start, cal);
  return new Map(t.rows.map((r) => {
    const na = !!list && list.startsWith(r.name) && /^(; |\. )/.test(list.slice(r.name.length));
    if (na) list = list[r.name.length] === ';' ? list.slice(r.name.length + 2) : '';
    return [r.key, none || na ? null : dates.get(r.key) ?? null];
  }));
}
