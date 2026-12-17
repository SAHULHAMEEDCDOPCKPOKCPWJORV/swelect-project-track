'use client';
// Manpower Management exports: Excel (every daily record + summaries) and PDF (project details + summaries).
import { downloadBlob } from './excelImport';
import { finishPdf, newPdf, nextPage, type PdfSession } from './pdfKit';
import { manpowerPng, pdfPicture, sheetPicture } from './pageCharts';

/** "Manpower on site" chart of the Manpower page (bars: man-days, line: manpower %) for one period kind. */
function manpowerChart(x: ManpowerExportCtx, by: 'day' | 'week' | 'month'): string {
  const rows = periodReport(x.views, by, x.today).filter((r) => r.daysTotal || r.actual).map((r) => ({ name: r.label, mandays: r.actual, pct: r.pct == null ? null : Math.round(r.pct * 10) / 10 }));
  const t = { day: 'Daily', week: 'Weekly', month: 'Monthly' }[by];
  return manpowerPng(by === 'day' ? rows.slice(-60) : rows, `Manpower on site — ${t}`, `${x.project.name} · bars: man-days · line: manpower % = days with manpower ÷ working days${by === 'day' && rows.length > 60 ? ' · last 60 days' : ''}`);
}
import { actualPerDay, deploymentOf, dmy, fmtCount, fmtPct, periodReport, type ActivityView, type CompanyHoliday, type Dashboard, type DayRow } from './manpower';

export interface ManpowerExportCtx {
  project: { name: string; location: string; capacityMw: number };
  today: string;
  dashboard: Dashboard;
  views: ActivityView[];
  holidays: CompanyHoliday[];
  /** Filter description shown on the report, e.g. "01-12-2026 to 31-12-2026". */
  scope: string;
  /** The manpower sections, e.g. "Civil, Site Execution and Construction" or "CIVIL & STRUCTURAL WORKS · BESS INSTALLATION". */
  sections?: string;
}

const fileBase = (x: ManpowerExportCtx) => `SWELECT_Manpower_${x.project.name.replace(/[^\w-]+/g, '_')}_${x.today}`;
const dayType = (d: DayRow) => (d.kind === 'holiday' ? `HOLIDAY: ${d.holidayName}${d.open ? ' (worked)' : ''}` : d.weekday === 'Sunday' ? 'Working day (Sunday)' : 'Working day');
const pctOf2 = (p: number | null) => (p == null ? '—' : Math.round(p * 10) / 10);

export async function exportManpowerExcel(x: ManpowerExportCtx) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SWELECT Project Control';
  addManpowerSheets(wb, x);
  downloadBlob(await wb.xlsx.writeBuffer(), `${fileBase(x)}.xlsx`);
}

/** Add the manpower sheets to a workbook (prefix: e.g. "Manpower " when combined with other pages). */
export function addManpowerSheets(wb: import('exceljs').Workbook, x: ManpowerExportCtx, prefix = '') {
  const sheet = (n: string) => wb.addWorksheet(`${prefix}${n}`.slice(0, 31));
  // Charts first: the same "Manpower on site" graph as the page, daily, weekly and monthly
  const cs = sheet('Charts');
  cs.getCell(1, 1).value = `${x.project.name} — Manpower on site`;
  cs.getCell(1, 1).font = { bold: true, size: 13 };
  let crow = 2;
  for (const by of ['day', 'week', 'month'] as const) { const h = sheetPicture(wb, cs, manpowerChart(x, by), 0, crow, 1050); crow += Math.ceil(h / 20) + 2; }
  const navy = 'FF0F1B33', pink = 'FFFDE2E7', white = 'FFFFFFFF';
  const head = (ws: import('exceljs').Worksheet, cols: { h: string; w: number }[]) => {
    ws.columns = cols.map((c) => ({ header: c.h, width: c.w }));
    const r = ws.getRow(1);
    r.font = { bold: true, color: { argb: white } };
    r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
    r.alignment = { vertical: 'middle', wrapText: true };
    r.height = 30;
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };

  // 1. Summary
  const s = sheet('Summary');
  s.columns = [{ width: 34 }, { width: 46 }];
  const rows: [string, string | number][] = [
    ['Project', x.project.name], ['Location', x.project.location || '—'], ['Capacity (MW)', x.project.capacityMw],
    ['Report date', dmy(x.today)], ['Scope', x.scope], ['', ''],
    ['Total actual manpower (man-days)', x.dashboard.actual], ['Days with manpower', `${x.dashboard.daysWorked} of ${x.dashboard.daysTotal} working days so far`],
    ['Overall manpower %', fmtPct(x.dashboard.pct)], ['Active activities', x.dashboard.activeActivities],
    ['Activities below 100% manpower', x.dashboard.belowFull], ['Site incharges', x.dashboard.siteIncharges], ['', ''],
    ['Manpower % rule', 'Days with manpower on site ÷ working days so far × 100 (actual start to actual end, Sundays included, future days not counted)'],
    ['Colours', 'Green 100% · Orange 75% to below 100% · Red below 75% (manpower deployment, not staff performance)'],
  ];
  s.addRow(['SWELECT Project Control – Manpower Management']).font = { bold: true, size: 14 };
  s.addRow([`Daily Manpower Planning & Actual Deployment – ${x.sections || 'Civil, Site Execution and Construction'}`]).font = { italic: true };
  s.addRow([]);
  for (const r of rows) { const row = s.addRow(r); row.getCell(1).font = { bold: true }; }

  // 2. Activities
  const a = sheet('Activity-wise');
  head(a, [{ h: 'S.No', w: 7 }, { h: 'Activity', w: 48 }, { h: 'Actual Start Date', w: 14 }, { h: 'Actual End Date', w: 14 }, { h: 'Actual Manpower / Day', w: 13 }, { h: 'Days Worked', w: 12 }, { h: 'Working Days So Far', w: 12 }, { h: 'Manpower %', w: 12 }, { h: 'Site Incharge', w: 22 }, { h: 'Total Manpower (man-days)', w: 14 }, { h: 'Notes', w: 30 }]);
  for (const v of x.views) {
    const r = a.addRow([v.activity.sNo, v.activity.activityName, v.range ? dmy(v.range.start) : '—', v.range ? (v.range.open ? `${dmy(v.range.end)} (open)` : dmy(v.range.end)) : '—', actualPerDay(v) ?? '—', v.totals.daysWorked, v.totals.daysTotal, pctOf2(v.totals.pct), v.siteIncharge ?? '', v.totals.actual, v.flagged ? `${v.flagged} record(s) outside current dates – review` : !v.range ? 'Not started (no actual start date)' : '']);
    const ap = v.totals.pct;
    if (ap != null) r.getCell(8).font = { bold: true, color: { argb: ap >= 100 ? 'FF059669' : ap >= 75 ? 'FFD97706' : 'FFDC2626' } };
  }

  // 3. Every daily record (all days of every activity, Sundays and holidays included)
  const d = sheet('Daily Records');
  head(d, [{ h: 'Date', w: 12 }, { h: 'Day', w: 11 }, { h: 'Day Type', w: 30 }, { h: 'S.No', w: 7 }, { h: 'Activity', w: 44 }, { h: 'Actual Daily Manpower', w: 12 }, { h: 'Site Incharge', w: 20 }, { h: 'Remarks', w: 30 }, { h: 'Holiday worked', w: 10 }, { h: 'Last updated by', w: 24 }, { h: 'Flag', w: 26 }]);
  for (const v of x.views) for (const day of v.days) {
    const rec = day.record;
    const r = d.addRow([dmy(day.date), day.weekday, dayType(day), v.activity.sNo, v.activity.activityName, rec?.actual ?? '', rec?.siteIncharge ?? '', rec?.remarks ?? '', rec?.offDayWork ? 'Yes' : '', rec?.updatedBy ?? '', day.outOfRange ? 'Outside current actual dates' : '']);
    if (day.kind !== 'work') r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pink } };
  }

  // 4–6. Daily / weekly / monthly reports
  for (const [name, by] of [['Daily Report', 'day'], ['Weekly Report', 'week'], ['Monthly Report', 'month']] as const) {
    const w = sheet(name);
    head(w, [{ h: by === 'day' ? 'Date' : by === 'week' ? 'Week (Mon–Sun)' : 'Month', w: 26 }, { h: 'Manpower (man-days)', w: 14 }, { h: 'Days with manpower', w: 14 }, { h: 'Working days', w: 12 }, { h: 'Manpower %', w: 12 }]);
    for (const p of periodReport(x.views, by, x.today)) w.addRow([p.label, p.actual, p.daysWorked, p.daysTotal, pctOf2(p.pct)]);
    const t = deploymentOf(x.views.flatMap((v) => v.days), x.today);
    const tr = w.addRow(['Total', t.actual, t.daysWorked, t.daysTotal, pctOf2(t.pct)]);
    tr.font = { bold: true };
  }

  // 7. Holiday calendar used
  const h = sheet('Holiday Calendar');
  head(h, [{ h: 'Date', w: 12 }, { h: 'Day', w: 11 }, { h: 'Holiday', w: 46 }, { h: 'Source', w: 24 }, { h: 'Reference', w: 46 }, { h: 'Status', w: 11 }, { h: 'Approved by', w: 24 }]);
  for (const x2 of x.holidays) h.addRow([dmy(x2.date), new Date(`${x2.date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }), x2.name, x2.source, x2.reference ?? '', x2.status, x2.approvedBy ?? '']);
}

const clean = (v: unknown) => String(v ?? '').replace(/[–—]/g, '-').replace(/[÷]/g, '/').replace(/[≥]/g, '>=').replace(/[^\x00-\xFF]/g, '');

export async function exportManpowerPdf(x: ManpowerExportCtx) {
  const s = await newPdf();
  await drawManpowerPdf(s, x);
  finishPdf(s, `${fileBase(x)}.pdf`);
}

/** Draw the manpower pages into a shared document. */
export async function drawManpowerPdf(s: PdfSession, x: ManpowerExportCtx) {
  const { autoTable } = await import('jspdf-autotable');
  const doc = s.doc;
  const first = s.doc.getNumberOfPages() + (s.started ? 1 : 0);
  const W = doc.internal.pageSize.getWidth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lastY = () => ((doc as any).lastAutoTable?.finalY ?? 40) as number;
  const navy: [number, number, number] = [15, 27, 51];
  const banner = () => {
    doc.setFillColor(...navy);
    doc.rect(0, 0, W, 18, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('SWELECT Project Control - Manpower Management', 10, 11.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(clean(`${x.project.name}  |  ${dmy(x.today)}`), W - 10, 11.5, { align: 'right' });
    doc.setTextColor(30, 41, 59);
  };
  const heading = (t: string, y: number) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(clean(t), 10, y); return y + 3; };
  const colourPct = (cell: { text: string[] }, pct: number | null) => { void cell; return pct == null ? undefined : pct >= 100 ? [5, 150, 105] : pct >= 75 ? [217, 119, 6] : [220, 38, 38]; };

  nextPage(s);
  banner();
  pdfPicture(doc, manpowerChart(x, 'day'), 10, 22, W - 20, 88);
  pdfPicture(doc, manpowerChart(x, 'week'), 10, 112, W - 20, 88);
  nextPage(s);
  banner();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(clean(`Daily Manpower Planning & Actual Deployment - ${x.sections || 'Civil, Site Execution and Construction'}`), 10, 26);
  autoTable(doc, {
    startY: 30, theme: 'grid', styles: { fontSize: 9 }, headStyles: { fillColor: navy },
    head: [['Project', 'Location', 'Capacity', 'Scope']],
    body: [[clean(x.project.name), clean(x.project.location || '-'), `${x.project.capacityMw} MW`, clean(x.scope)]],
  });
  autoTable(doc, {
    startY: lastY() + 4, theme: 'grid', styles: { fontSize: 9, halign: 'center' }, headStyles: { fillColor: navy },
    head: [['Manpower (man-days)', 'Days with manpower', 'Overall manpower %', 'Active activities', 'Below 100%', 'Site incharges']],
    body: [[x.dashboard.actual, `${x.dashboard.daysWorked} / ${x.dashboard.daysTotal}`, fmtPct(x.dashboard.pct), x.dashboard.activeActivities, x.dashboard.belowFull, x.dashboard.siteIncharges]],
  });
  doc.setFontSize(8);
  doc.text('Manpower % = days with manpower on site / working days so far x 100 (Sundays included). Green 100%, orange 75-99%, red < 75%. Measures manpower deployment, not staff performance.', 10, lastY() + 5);

  let y = heading('Activity-wise manpower', lastY() + 12);
  autoTable(doc, {
    startY: y, theme: 'striped', styles: { fontSize: 8 }, headStyles: { fillColor: navy },
    head: [['S.No', 'Activity', 'Actual Start', 'Actual End', 'Actual Manpower / Day', 'Days Worked', 'Manpower %', 'Site Incharge']],
    body: x.views.map((v) => [v.activity.sNo, clean(v.activity.activityName), v.range ? dmy(v.range.start) : '-', v.range ? dmy(v.range.end) + (v.range.open ? ' (open)' : '') : '-', fmtCount(actualPerDay(v)), v.totals.daysTotal ? `${v.totals.daysWorked} / ${v.totals.daysTotal}` : '-', fmtPct(v.totals.pct), clean(v.siteIncharge ?? '')]),
    didParseCell: (c) => { if (c.section === 'body' && c.column.index === 6) { const col = colourPct(c.cell, x.views[c.row.index].totals.pct); if (col) { c.cell.styles.textColor = col as [number, number, number]; c.cell.styles.fontStyle = 'bold'; } } },
  });
  for (const [title, by] of [['Weekly manpower', 'week'], ['Monthly manpower', 'month']] as const) {
    const rows = periodReport(x.views, by, x.today);
    doc.addPage(); banner();
    y = heading(title, 28);
    autoTable(doc, {
      startY: y, theme: 'striped', styles: { fontSize: 9 }, headStyles: { fillColor: navy },
      head: [[by === 'week' ? 'Week (Mon-Sun)' : 'Month', 'Manpower (man-days)', 'Days with manpower', 'Working days', 'Manpower %']],
      body: rows.length ? rows.map((p) => [clean(p.label), p.actual, p.daysWorked, p.daysTotal, fmtPct(p.pct)]) : [['No manpower recorded yet', '', '', '', '']],
    });
  }
  // Daily records that have a number, with holiday labels.
  doc.addPage(); banner();
  y = heading('Daily manpower records', 28);
  const daily = x.views.flatMap((v) => v.days.filter((d) => d.record?.actual != null).map((d) => ({ v, d })));
  autoTable(doc, {
    startY: y, theme: 'grid', styles: { fontSize: 7.5 }, headStyles: { fillColor: navy },
    head: [['Date', 'Day', 'Type', 'S.No', 'Activity', 'Manpower', 'Site Incharge', 'Remarks']],
    body: daily.length ? daily.map(({ v, d }) => [dmy(d.date), d.weekday, clean(dayType(d)), v.activity.sNo, clean(v.activity.activityName), d.record!.actual ?? '', clean(d.record!.siteIncharge ?? ''), clean(d.record!.remarks ?? '')]) : [['No daily manpower recorded yet', '', '', '', '', '', '', '']],
    didParseCell: (c) => { if (c.section === 'body' && daily[c.row.index] && daily[c.row.index].d.kind !== 'work') c.cell.styles.fillColor = [253, 226, 231]; },
  });
  const pages = doc.getNumberOfPages();
  for (let i = first; i <= pages; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120); doc.text('SWELECT Energy Systems Limited  |  Confidential', W / 2, doc.internal.pageSize.getHeight() - 5, { align: 'center' }); }
  doc.setPage(pages);
}
