// Main activity delays (dashboards): of the whole Master Schedule only the main works of a solar / BESS project
// (modules, piling, structure, inverter, transformer, HT panel, control room, cables, line, approvals, commissioning…)
// are looked at. At most one activity per kind of work first, so the list shows different works, then the next
// longest delays, up to 10. Delay days, forecast and status are the Master Schedule's own (analyzeProject).
import type { ActivityMetrics } from './schedule';
import type { Activity } from './types';

/** Papers, small supplies and side works: never a main activity, whatever else the name contains. */
const MINOR = /drawing|\bsld\b|layout|\brf[pq]\b|design|calculation|sizing|survey|cleaning|specification|detail|light|conduit|elbow|lug|gland|tray|ferrule|\btag\b|cctv|\baux|computer|modem|safety|signage|handrail|spare|softener|portable|rest room|security room|\bgate\b|transformer yard|metering yard|release of|order|agreement for|contractor|vendor|identification|diligence|\bri(se)?r\b|oil|marking|label|communication|earthing|interloop|schedule|\bdrg\b|street|terminat|fabrication|submission|payment|receipt|issue of|combiner|protection panel|readiness|check|factory settings|request|back filling|inspection visit/i;

/** The kinds of main work, most important first. */
const MAIN: { key: string; re: RegExp; any?: true }[] = [
  { key: 'Module mounting', re: /module (mounting|installation|erection|fixing)(?! struct)|installation of (pv |solar )?modules?|(pv|solar) (panel|module)s? (mounting|installation)/i },
  { key: 'PV modules', re: /pv modules?|solar modules?|module supply|modules? \(manufactur/i },
  { key: 'Piling', re: /\bdth\b|\bpil(e|es|ing)\b|column post|ramming/i },
  { key: 'Mounting structure', re: /\bmms\b|mounting structure|purlin/i },
  { key: 'Battery system', re: /batter(y|ies)|bess system|bess foundation/i },
  { key: 'Inverter / PCS', re: /inverter(?! duty)|power conversion|\bpcs\b/i },
  { key: 'Transformer', re: /transformer|\bidt\b/i },
  { key: 'HT panel / switchgear', re: /ht panel|switch ?gear|\bbbt\b|bus ?duct|\bvcb\b|breakers/i },
  { key: 'Control room', re: /control room/i },
  { key: 'Switchyard', re: /switch ?yard|sub ?station|\bpss\b/i },
  { key: 'DC cable', re: /\bdc\b.{0,24}cabl|\bdc\b.*trench|dc string/i },
  { key: 'AC / HT cable', re: /\b(ac|ht|lt)\b.{0,12}cabl|cable trench/i },
  { key: 'Transmission line', re: /transmission line|\bohtl\b|line stringing|stringing|tower (erection|foundation)|pole erection|bay (side )?(work|extension)/i },
  { key: 'Electrical inspectorate approval', re: /\bcei\b|ceig|electrical inspector/i },
  { key: 'Grid connection', re: /connectivity|connection agreement|net metering|load flow/i, any: true },
  { key: 'Commissioning', re: /commissioning|synchroni[sz]ation|\bcod\b|commercial operation|charging/i },
  { key: 'Fencing', re: /\bph?eri\w*ral fenc|boundary (wall|fenc)/i },
  { key: 'Land', re: /land (acquisition|registration)|acquisition of land/i, any: true },
];

/** The kind of main work of an activity (0 = most important), or -1 when it is not a main activity. */
export function mainWorkOf(name: string): number {
  const minor = MINOR.test(name);
  return MAIN.findIndex((m) => m.re.test(name) && (!minor || m.any) && !/drawing|\bsld\b|\brf[pq]\b|request|submission/i.test(name));
}

export interface MainDelay { key: string; name: string; section: string; work: string; station?: string; progress: number; plannedEnd: string; forecastEnd: string; delayDays: number; critical: boolean; started: boolean }
export interface MainDelays { items: MainDelay[]; delayed: number; total: number }

export function mainDelays(rows: { a: Activity; m?: ActivityMetrics; station?: string }[], limit = 10): MainDelays {
  let total = 0;
  const late: (MainDelay & { rank: number; weight: number })[] = [];
  for (const { a, m, station } of rows) {
    const rank = a.notApplicable ? -1 : mainWorkOf(a.activityName);
    if (rank < 0) continue;
    total++;
    if (!m || m.status !== 'Delayed' || m.delayDays <= 0) continue;
    late.push({ key: `${station ?? ''}${a.activityId}`, name: a.activityName, section: a.section, work: MAIN[rank].key, station, progress: Number(a.progressPercent) || 0, plannedEnd: a.plannedEndDate, forecastEnd: m.forecastEnd, delayDays: m.delayDays, critical: m.critical, started: !!a.actualStartDate || Number(a.progressPercent) > 0, rank, weight: Number(a.weightage) || 0 });
  }
  const byDelay = (x: (typeof late)[number], y: (typeof late)[number]) => y.delayDays - x.delayDays || y.weight - x.weight || x.rank - y.rank;
  late.sort(byDelay);
  const seen = new Set<number>();
  const first = late.filter((x) => !seen.has(x.rank) && !!seen.add(x.rank)).sort((x, y) => x.rank - y.rank);
  const picked = first.slice(0, limit);
  // at most two of the same kind of work
  for (const x of late) if (picked.length < limit && !picked.includes(x) && picked.filter((y) => y.rank === x.rank).length < 2) picked.push(x);
  return { items: picked.sort(byDelay).map(({ rank: _r, weight: _w, ...x }) => { void _r; void _w; return x; }), delayed: late.length, total };
}
