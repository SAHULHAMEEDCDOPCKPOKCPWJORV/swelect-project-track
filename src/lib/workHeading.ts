// Work headings (package of work) for contracts: DC works, AC works, Switchyard works, …
// Worked out from an activity's name and Master Schedule section (or from a PO's scope when it has no
// linked activities). A heading typed on a PO always wins.
import type { PoGroup, PoLinks } from './poReport';

export const WORK_HEADINGS = [
  'Transmission line (OHTL) works', 'Switchyard works', 'DC works', 'Civil works', 'AC works', 'BESS works',
  'Safety systems works', 'Survey & land works', 'Statutory approvals & CEIG', 'Testing & commissioning', 'Engineering & design', 'Supply of materials',
] as const;

const RULES: [string, RegExp][] = [
  ['Transmission line (OHTL) works', /\b(OHTL?|transmission line|TL|pole|poles|tower|conductor|stringing of conductor|route clear|row|right of way|dog line|feeder line|line route)\b|conductor stringing|pole (erection|marking|shifting|coping)/i],
  ['Switchyard works', /switch ?yard|metering yard|\byard\b|substation|\bPSS\b|\bbay\b|\bCT\b|\bPT\b|breaker|isolator|\bPTR\b|NIFP?S|power transformer|110 ?kv|132 ?kv/i],
  ['BESS works', /\bBESS\b|battery|\bPCS\b|\bBMS\b|\bEMS\b/i],
  ['DC works', /\bDC\b|module|\bMMS\b|mounting|piling|\bpile\b|peg marking|DTH|string|\bSCB\b|combiner|\bMC4\b|column post|purlin|rafter|interloop|panel cleaning|\bICP\b|\bPV\b|solar panel/i],
  ['AC works', /wiring|streets? ?lights?|lighting/i],
  ['Civil works', /civil|foundation|fencing|fence|\bgate\b|road|drain|\bMCR\b|control room|security room|rest room|toilet|building|excavation|trench|back ?fill|refill|borewell|bore well|oil choke|pit\b|canopy|site office|levell?ing|land development|grading|concret|\bRCC\b|\bPCC\b|compound wall|porta ?cabin/i],
  ['AC works', /\bAC\b|inverter|\bIDT\b|transformer|\bHT\b|\bLT\b|\bBBT\b|bus ?duct|bus ?bar|switchgear|panel|\bACDB\b|\bLDB\b|aux|\bUPS\b|SCADA|communication|lightning|\bLAs?\b|earthing|earth pit|street light|lighting|cctv|meter|termination|cable laying|\bcable\b/i],
  ['Safety systems works', /lifeline|\bHLL\b|handrail|catwalk|fall protection|fire/i],
  ['Survey & land works', /survey|\bland\b|soil|\bERT\b|geotech|topograph|contour|pull out/i],
  ['Statutory approvals & CEIG', /\bCEIG?\b|approval|\bNOC\b|inspection|statutory|licen[cs]e|permit|agreement|application/i],
  ['Testing & commissioning', /commission|test|charging|trial run|synchroni|\bCOD\b|energi[sz]/i],
  ['Engineering & design', /drawing|design|layout|\bSLD\b|engineering|calculation|schedule|\bGA\b/i],
  ['Supply of materials', /ordering|manufactur|delivery|supply|procure|\bFAT\b|unloading/i],
];

const title = (s: string) => s.toLowerCase().replace(/(^|[\s(/–-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());

/** Work heading of one activity (name first, then its section). */
export function workHeadingOf(a: { activityName?: string; section?: string }): string {
  for (const text of [a.activityName ?? '', a.section ?? '']) {
    if (!text) continue;
    const hit = RULES.find(([, re]) => re.test(text));
    if (hit) return hit[0];
  }
  return a.section ? title(a.section) : 'Other works';
}

/** Work heading of a PO with no linked activities: its typed heading, else its scope text. */
export function poScopeHeading(p: Pick<PoGroup, 'scope' | 'poNo'>, links?: PoLinks): string {
  const typed = links?.[p.poNo]?.workHeading?.trim();
  if (typed) return typed;
  const hit = p.scope ? RULES.find(([, re]) => re.test(p.scope)) : null;
  return hit ? hit[0] : p.scope ? title(p.scope) : 'Other works';
}

/** Heading of one linked activity inside a PO: the PO's typed heading wins. */
export const headingFor = (links: PoLinks | undefined, p: Pick<PoGroup, 'poNo'>, a: { activityName?: string; section?: string }) =>
  links?.[p.poNo]?.workHeading?.trim() || workHeadingOf(a);

/** The packages of work of one contractor, biggest value first: [{ heading, value }]. */
export function contractorWork(pos: PoGroup[], links: PoLinks | undefined, acts: Map<string, { activityName?: string; section?: string }>): { heading: string; value: number }[] {
  const m = new Map<string, number>();
  for (const p of pos) {
    const linked = p.activities.map((a) => ({ ...a, ...(acts.get(a.activityId) ?? {}) }));
    if (!linked.length) { const h = poScopeHeading(p, links); m.set(h, (m.get(h) ?? 0) + p.poValue); continue; }
    for (const a of linked) { const h = headingFor(links, p, a); m.set(h, (m.get(h) ?? 0) + p.poValue / linked.length); }
  }
  return [...m].map(([heading, value]) => ({ heading, value })).sort((a, b) => b.value - a.value || a.heading.localeCompare(b.heading));
}

/** "Civil works · DC works" (the biggest first). */
export const contractWorkLabel = (w: { heading: string }[]) => w.map((x) => x.heading).join(' · ') || '—';
