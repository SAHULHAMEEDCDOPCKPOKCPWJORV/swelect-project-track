// Completed / ongoing / not-started activities per section (Project Dashboard panel and the PDF report).
import { weightsFor } from './schedule';
import type { Activity } from './types';

export const STATUS_HEX = { done: '#10b981', ongoing: '#f59e0b', notStarted: '#64748b' } as const;
export interface SectionStatusRow { key: string; total: number; done: Activity[]; ongoing: Activity[]; notStarted: Activity[]; progress: number }

export const sharePct = (n: number, t: number) => (t ? Math.round((n / t) * 1000) / 10 : 0);

/** 100% = completed, 1–99% = ongoing, 0% = not started; progress = the section's weighted progress. */
export function sectionStatus(key: string, all: Activity[]): SectionStatusRow {
  const list = all.filter((a) => !a.notApplicable); // NA activities are not counted
  const w = weightsFor(list);
  const progress = list.length ? list.reduce((x, a, i) => x + (w[i] * Math.min(100, Math.max(0, Number(a.progressPercent) || 0))) / 100, 0) : 0;
  return {
    key, total: list.length, progress: Math.round(progress * 100) / 100,
    done: list.filter((a) => Number(a.progressPercent) >= 100),
    ongoing: list.filter((a) => Number(a.progressPercent) > 0 && Number(a.progressPercent) < 100).sort((a, b) => Number(b.progressPercent) - Number(a.progressPercent)),
    notStarted: list.filter((a) => !(Number(a.progressPercent) > 0)),
  };
}

export const sectionStatusRows = (activities: Activity[], sections: string[]) =>
  sections.map((s) => sectionStatus(s, activities.filter((a) => a.section === s))).filter((r) => r.total > 0);
