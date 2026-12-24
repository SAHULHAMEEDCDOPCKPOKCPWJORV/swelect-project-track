// The points an S-curve chart draws: shared by the website chart and the PDF report, so both show the same curve.
import { toDate } from './calendar';
import type { SPoint } from './schedule';
import { endLinesAtFinish } from './sectionColors';

export type ChartPoint = Omit<SPoint, 'planned'> & { planned: number | null; end?: boolean };

const dayLabel = (d: string) => toDate(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' });
const monthLabel = (d: string) => toDate(d).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const isMonthEnd = (d: string) => toDate(d).getUTCDate() === new Date(Date.UTC(toDate(d).getUTCFullYear(), toDate(d).getUTCMonth() + 1, 0)).getUTCDate();

/**
 * Weekly: Sundays, the reporting date, the Planned / Expected COD dates and the exact dates where a line finishes.
 * Monthly: month ends, the reporting date and the finish dates.
 * Each line stops on its own finish; the planned line never runs past the planned end (COD) date.
 * Every curve starts from 0% at "Start".
 */
export function chartPoints(curve: SPoint[], o: { mode: 'week' | 'month'; today: string; baseline: string; expectedCod?: string | null; plannedCod?: string }): ChartPoint[] {
  const { mode, today, baseline } = o;
  const cods = [o.expectedCod, o.plannedCod].filter(Boolean);
  const pts = endLinesAtFinish(curve).map((p) => (baseline && p.date > baseline ? { ...p, planned: null } : p)) as ChartPoint[];
  // A COD fixed by hand can be after the last finish: the axis goes on to it, without lines.
  const lastCod = cods.reduce<string>((a, d) => (d! > a ? d! : a), ''), end = pts[pts.length - 1]?.date ?? '';
  for (const p of curve) if (p.date > end && p.date <= lastCod) pts.push({ ...p, planned: null, actual: null, forecast: null });
  const kept =
    mode === 'week'
      ? pts.filter((p) => toDate(p.date).getUTCDay() === 0 || p.date === today || p.date === baseline || cods.includes(p.date) || p.end).map((p) => ({ ...p, label: dayLabel(p.date) }))
      : pts
          .filter((p) => isMonthEnd(p.date) || p.date === today || p.date === baseline || cods.includes(p.date) || p.end)
          .map((p) => ({ ...p, label: isMonthEnd(p.date) && !p.end && p.date !== today && p.date !== baseline && !cods.includes(p.date) ? monthLabel(p.date) : dayLabel(p.date) }));
  if (!kept.length || (kept[0].planned ?? 0) <= 0) return kept;
  return [{ ...kept[0], date: '', label: 'Start', planned: 0, actual: kept[0].actual != null ? 0 : null, forecast: null }, ...kept];
}
