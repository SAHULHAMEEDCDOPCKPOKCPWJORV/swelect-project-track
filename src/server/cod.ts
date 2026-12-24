// Planned and Expected COD typed on the dashboard (settings `cod.planned.<id>` and `cod.expected.<id>`, one date each).
// They are only dates shown on the dashboard and in the reports: the Master Schedule is never changed by them.
import { isValidIso, toDate } from '@/lib/calendar';
import { getSetting, remove, setSetting } from './db';
import { HttpError } from './store';

const KEY = { planned: (id: string) => `cod.planned.${id}`, expected: (id: string) => `cod.expected.${id}` };
export type CodKind = keyof typeof KEY;
export const COD_LABEL: Record<CodKind, string> = { planned: 'Planned COD', expected: 'Expected COD' };

export async function getCod(id: string): Promise<{ plannedCod?: string; expectedCod?: string }> {
  const [p, e] = await Promise.all([getSetting<unknown>(KEY.planned(id), null), getSetting<unknown>(KEY.expected(id), null)]);
  const ok = (v: unknown): v is string => typeof v === 'string' && isValidIso(v);
  return { ...(ok(p) ? { plannedCod: p } : {}), ...(ok(e) ? { expectedCod: e } : {}) };
}

/** A date fixes it; null goes back to the date of the schedule. Returns what changed. */
export async function setCod(id: string, input: unknown): Promise<{ kind: CodKind; before: string; after: string }[]> {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'Choose a date');
  const now = await getCod(id), out: { kind: CodKind; before: string; after: string }[] = [];
  const next = (['planned', 'expected'] as const).filter((k) => k in input).map((kind) => {
    const v = (input as Record<string, unknown>)[kind];
    if (v !== null && !(typeof v === 'string' && isValidIso(v) && toDate(v).toISOString().slice(0, 10) === v && v >= '2000-01-01' && v < '2100-01-01')) throw new HttpError(400, `${COD_LABEL[kind]}: choose a valid date`);
    return { kind, before: now[`${kind}Cod`] ?? '', after: v ?? '' };
  });
  for (const c of next) {
    if (c.before === c.after) continue;
    if (c.after) await setSetting(KEY[c.kind](id), c.after);
    else await remove('swelect_settings', { key: KEY[c.kind](id) });
    out.push(c);
  }
  return out;
}
export async function forgetCod(id: string) { for (const k of Object.values(KEY)) await remove('swelect_settings', { key: k(id) }); }
