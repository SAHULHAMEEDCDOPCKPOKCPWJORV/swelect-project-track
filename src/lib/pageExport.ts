'use client';
// Page-wise downloads. The header's Excel / PDF buttons download the page that is open:
//   Project Dashboard / Overall Dashboard → dashboard sheets / pages      Gantt Chart → the Gantt chart
//   Delays & Hold Impact → delays and critical activities                 Manpower → manpower records
//   Contractor & Payments → vendor-wise contracts, PO / invoice / payments
//   Project Storage → the project list (the holiday calendars are not in any download)
//   Master Schedule → everything above in one workbook / one PDF (all pages combined).
import type { Activity, Holiday, Project } from './types';
import type { ExportCtx } from './exportExcel';
import type { ProjectRow } from './pageReports';
import type { ManpowerExportCtx } from './manpowerExport';
import type { ContractsCtx } from './contractsReport';
import type { ManpowerData } from './api';
import { activityViews, dashboardOf, DEFAULT_MANPOWER_LABEL, manpowerActivities } from './manpower';
import { fileSafe } from './pdfKit';

export type ExportPage = 'schedule' | 'dashboard' | 'overall' | 'gantt' | 'delays' | 'manpower' | 'contracts' | 'projects';
export const EXPORT_PAGES: ExportPage[] = ['schedule', 'dashboard', 'overall', 'gantt', 'delays', 'manpower', 'contracts', 'projects'];
export const PAGE_NAME: Record<ExportPage, string> = {
  schedule: 'All_pages', dashboard: 'Dashboard', overall: 'Overall_Dashboard', gantt: 'Gantt_Chart', delays: 'Delays_and_Hold', manpower: 'Manpower', contracts: 'Contractor_Payments', projects: 'Projects',
};

export interface PageExportDeps {
  report?: ExportCtx; // the open project's report data (null on Project Storage with no project open)
  project?: Project | null;
  activities?: Activity[];
  holidays: Holiday[];
  projects: ProjectRow[];
  user: string;
  today: string;
  /** may this account see these pages (Contractor & Payments is hidden from some accounts) */
  canContracts: boolean;
  canManpower: boolean;
  loadManpower: (projectId: string) => Promise<ManpowerData>;
  loadContracts: (projectId: string) => Promise<Pick<ContractsCtx, 'packages' | 'payments'> & { activities?: ContractsCtx['activities'] }>;
}

/** Manpower export data, as the Manpower page builds it (every activity and date). */
export function manpowerCtx(d: ManpowerData, activities: Activity[]): ManpowerExportCtx {
  const sections = d.sections ?? null;
  const acts = manpowerActivities(activities.length ? activities : d.activities, sections);
  const views = activityViews(acts, d.daily, d.settings, d.holidays, d.today, sections);
  const label = sections?.length ? sections.join(' · ') : DEFAULT_MANPOWER_LABEL;
  return { project: d.project, today: d.today, dashboard: dashboardOf(views, d.incharges, d.today), views, holidays: d.holidays, sections: label, scope: `All ${label} activities, all dates` };
}

const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Open a project first (${what})`); return v; };

/** The Excel workbook of a page (not downloaded): the same sheets as the Excel download. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fillWorkbook(page: ExportPage, d: PageExportDeps, mp: ManpowerExportCtx | null, ct: ContractsCtx | null, parts: string[]): Promise<any> {
  const all = page === 'schedule';
  const want = (p: ExportPage) => all || page === p || (p === 'dashboard' && page === 'overall');
  const { newWorkbook, addReportSheets } = await import('./exportExcel');
  const wb = await newWorkbook();
  const rp = { dashboard: want('dashboard'), gantt: want('gantt'), schedule: all, delays: want('delays') };
  if (rp.dashboard || rp.gantt || rp.schedule || rp.delays) { await addReportSheets(wb, need(d.report, 'report'), rp); parts.push('schedule report'); }
  if (mp) { (await import('./manpowerExport')).addManpowerSheets(wb, mp, all ? 'Manpower ' : ''); parts.push('manpower'); }
  if (ct) { (await import('./contractsReport')).addContractSheets(wb, ct); parts.push('contracts'); }
  if (page === 'projects') { (await import('./pageReports')).addProjectsSheet(wb, d.projects); parts.push('projects'); }
  return wb;
}

/** The combined Excel workbook of the open project (all pages, as the Master Schedule Excel download), not downloaded. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function projectWorkbook(d: PageExportDeps): Promise<any> {
  const mp = d.canManpower && d.project ? await d.loadManpower(d.project.id).then((m) => manpowerCtx(m, d.activities ?? [])).catch(() => null) : null;
  const ct = d.canContracts && d.project && d.report
    ? await d.loadContracts(d.project.id).then((c): ContractsCtx => ({ project: d.project!, activities: c.activities ?? d.activities ?? [], packages: c.packages, payments: c.payments, today: d.today, user: d.user })).catch(() => null)
    : null;
  return fillWorkbook('schedule', d, mp, ct, []);
}

/** Download the given page as Excel or PDF. Returns a short description of what was downloaded. */
export async function exportPage(page: ExportPage, kind: 'xlsx' | 'pdf', d: PageExportDeps): Promise<string> {
  const name = d.project?.name ?? 'Projects';
  const file = `SWELECT_${fileSafe(name)}_${PAGE_NAME[page]}_${d.today}.${kind}`;
  const all = page === 'schedule';
  const want = (p: ExportPage) => all || page === p || (p === 'dashboard' && page === 'overall');
  const r = () => need(d.report, 'report');

  // Data that other pages load on their own (only when that page is part of the download)
  // (the PDF's dashboard pages have the manpower graph too)
  const graphPage = kind === 'pdf' && want('dashboard') && page !== 'overall';
  const md = (want('manpower') || graphPage) && d.canManpower && d.project ? await d.loadManpower(d.project.id).catch((e) => { if (page === 'manpower') throw e; return null; }) : null;
  const mp = want('manpower') && md ? manpowerCtx(md, d.activities ?? []) : null;
  const ct = want('contracts') && d.canContracts && d.project && d.report
    ? await d.loadContracts(d.project.id).then((c): ContractsCtx => ({ project: d.project!, activities: c.activities ?? d.activities ?? [], packages: c.packages, payments: c.payments, today: d.today, user: d.user })).catch((e) => { if (!all) throw e; return null; })
    : null;
  if (page === 'contracts' && !d.canContracts) throw new Error('Contractor & Payments is not available for this account');

  const parts: string[] = [];
  if (kind === 'xlsx') {
    const { finishWorkbook } = await import('./exportExcel');
    const wb = await fillWorkbook(page, d, mp, ct, parts);
    await finishWorkbook(wb, file);
  } else {
    const { newPdf, finishPdf } = await import('./pdfKit');
    const s = await newPdf();
    const pr = await import('./pageReports');
    if (want('dashboard')) { await (await import('./exportPdf')).drawReportPdf(s, r(), { dashboard: true, manpower: graphPage && d.canManpower ? md : undefined }); parts.push('dashboard'); }
    if (all) { await pr.drawSchedulePdf(s, r()); parts.push('master schedule'); }
    if (want('gantt')) { pr.drawGanttPdf(s, r()); parts.push('gantt'); }
    if (want('delays')) { await (await import('./exportPdf')).drawReportPdf(s, r(), { delays: true }); parts.push('delays'); }
    if (mp) { await (await import('./manpowerExport')).drawManpowerPdf(s, mp); parts.push('manpower'); }
    if (ct) { await (await import('./contractsReport')).drawContractsPdf(s, ct); parts.push('contracts'); }
    if (page === 'projects') { await pr.drawProjectsPdf(s, d.projects, d.today); parts.push('projects'); }
    finishPdf(s, file);
  }
  return parts.join(', ');
}
