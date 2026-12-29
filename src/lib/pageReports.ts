'use client';
// Excel sheets and PDF pages for the pages that had no download of their own:
//   Master Schedule register (PDF), Gantt chart (PDF), Activity History and the project list.
// All of them draw into a shared workbook / PDF document, so the Master Schedule's combined download can hold them.
import type { Activity, AuditLog, Project } from './types';
import type { ExportCtx } from './exportExcel';
import { fmt } from './calendar';
import { isPlanned } from './schedule';
import { activityPct, isQtyNA, sectionOf, totalQty } from './qtyProgress';
import { sectionColorMap } from './sectionColors';
import { nextPage, type PdfSession } from './pdfKit';

const clean = (v: unknown) => String(v ?? '').replace(/₹/g, 'Rs ').replace(/[–—]/g, '-').replace(/→/g, '->').replace(/[^\x00-\xFF]/g, '');
const NAVY: [number, number, number] = [15, 27, 51];
type RGB = [number, number, number];
const rgb = (hex: string): RGB => { const h = hex.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB; };
const tintRgb = (hex: string, a: number): RGB => rgb(hex).map((v) => Math.round(v + (255 - v) * a)) as RGB;

function banner(s: PdfSession, title: string, right: string, sub?: string) {
  const doc = s.doc;
  const W = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, 18, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text(clean(`SWELECT Project Control - ${title}`), 10, 11.5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(clean(right), W - 10, 11.5, { align: 'right' });
  doc.setTextColor(30, 41, 59);
  if (sub) { doc.setFontSize(8.5); doc.setTextColor(100, 116, 139); doc.text(clean(sub), 10, 24); doc.setTextColor(30, 41, 59); }
}
const pctText = (a: Activity) => (a.notApplicable ? 'NA' : `${Math.round(Number(a.progressPercent) * 10) / 10}%`);

// ── Master Schedule register ──────────────────────────────────────────────
export async function drawSchedulePdf(s: PdfSession, x: ExportCtx) {
  const { autoTable } = await import('jspdf-autotable');
  const doc = s.doc;
  nextPage(s);
  banner(s, 'Master Schedule', `${x.project.name}  |  ${fmt(x.today)}`, `${x.activities.length} activities  |  Overall progress ${x.kpis.overallProgress}%  |  Planned ${x.kpis.plannedProgress}%  |  NA = not applicable (not counted)`);
  const colors = sectionColorMap(x.sections.map((q) => q.key));
  // Columns in the order of the Master Schedule page: progress, status, actual dates, then the planned dates
  // (with Total Qty / UOM / Completed Qty in projects that work by quantity).
  const pm = x.project.progressModel ?? null;
  const modeOf = (section: string) => (pm ? sectionOf(pm, section)?.mode ?? null : null);
  const showQty = !!pm || x.activities.some((a) => totalQty(a) != null);
  const num = (v: unknown) => Number(v ?? 0).toLocaleString('en-IN');
  const days = (n: number | null | undefined) => (n == null ? '-' : `${n} d`);
  const actualDays = (a: Activity) => a.actualDuration ?? (a.actualStartDate && a.actualEndDate && a.actualEndDate >= a.actualStartDate ? x.cal.countWorking(a.actualStartDate, a.actualEndDate) : null);
  type PdfCol = { h: string; w: number; align?: 'left' | 'right' | 'center'; head: RGB; v: (a: Activity) => string | number };
  const ID: RGB = NAVY, QTY: RGB = [3, 105, 161], PCT: RGB = [21, 128, 61], STA: RGB = [67, 56, 202], ACT: RGB = [14, 116, 144], PLAN: RGB = [180, 83, 9];
  const statusOf = (a: Activity) => { const m = x.an.byId.get(a.activityId); return a.notApplicable ? 'NA' : clean(`${m?.status ?? a.status}${m && m.delayDays > 0 ? ` +${m.delayDays}d` : ''}`); };
  const pctOf = (a: Activity) => { const m = modeOf(a.section); return a.notApplicable || !m ? pctText(a) : `${Math.round((activityPct(a, m) ?? 0) * 10) / 10}%`; };
  const doneOf = (a: Activity) => { const m = modeOf(a.section); return m === 'milestone' ? (a.approvedOn ? 'Approved' : 'Not approved') : m === 'quantity' && isQtyNA(a) ? 'NA' : m === 'quantity' || (!pm && totalQty(a) != null) ? num(a.completedQty) : '-'; };
  const pDur: PdfCol = { h: 'Planned Duration', w: 16, align: 'center', head: PLAN, v: (a) => (a.isMilestone ? 'MS' : !a.plannedStartDate || !a.plannedEndDate ? '-' : days(a.plannedDuration)) };
  const pStart: PdfCol = { h: 'Planned Start', w: 18, align: 'center', head: PLAN, v: (a) => clean(fmt(a.plannedStartDate)) || '-' };
  const pEnd: PdfCol = { h: 'Planned End', w: 18, align: 'center', head: PLAN, v: (a) => clean(fmt(a.plannedEndDate)) || '-' };
  const cols: PdfCol[] = [
    { h: 'S.No', w: 10, align: 'center', head: ID, v: (a) => a.sNo },
    { h: 'Activity Name', w: showQty ? 74 : 121, head: ID, v: (a) => clean(a.activityName) + (a.isMilestone ? ' (milestone)' : '') },
    ...(showQty ? [
      { h: 'Total Qty', w: 16, align: 'right', head: QTY, v: (a) => (totalQty(a) != null ? num(a.quantity) : modeOf(a.section) === 'quantity' ? 'NA' : '-') },
      { h: 'UOM', w: 13, align: 'center', head: QTY, v: (a) => clean(a.uom ?? '') || '-' },
      { h: 'Completed', w: 18, align: 'right', head: QTY, v: doneOf },
    ] as PdfCol[] : []),
    { h: 'Progress %', w: 15, align: 'center', head: PCT, v: pctOf },
    { h: 'Status', w: 27, align: 'center', head: STA, v: statusOf },
    { h: 'Actual Duration', w: 16, align: 'center', head: ACT, v: (a) => days(actualDays(a)) },
    { h: 'Actual Start', w: 18, align: 'center', head: ACT, v: (a) => clean(fmt(a.actualStartDate)) || '-' },
    { h: 'Actual End', w: 18, align: 'center', head: ACT, v: (a) => clean(fmt(a.actualEndDate)) || '-' },
    // (the page shows the planned duration last in projects with quantities)
    ...(showQty ? [pStart, pEnd, pDur] : [pDur, pStart, pEnd]),
  ];
  const statusCol = cols.findIndex((c) => c.h === 'Status');
  const body: (string | number)[][] = [];
  const secRows = new Map<number, string>();
  for (const sec of x.sections) {
    const acts = x.activities.filter((a) => a.section === sec.key);
    if (!acts.length) continue;
    secRows.set(body.length, sec.key);
    body.push([clean(`${sec.key}  (${acts.length} activities, actual ${sec.actual}% vs planned ${sec.planned}%)`), ...cols.slice(1).map(() => '')]);
    for (const a of acts) body.push(cols.map((c) => c.v(a)));
  }
  const W = doc.internal.pageSize.getWidth(), tableW = cols.reduce((n, c) => n + c.w, 0);
  autoTable(doc, {
    startY: 28, theme: 'grid', margin: { left: (W - tableW) / 2, right: (W - tableW) / 2, bottom: 10 }, tableWidth: tableW, rowPageBreak: 'avoid',
    styles: { fontSize: 7, cellPadding: 1.2, valign: 'middle' }, headStyles: { halign: 'center', textColor: [255, 255, 255] },
    head: [cols.map((c) => c.h)],
    body,
    columnStyles: Object.fromEntries(cols.map((c, i) => [i, { cellWidth: c.w, halign: c.align ?? 'left' }])),
    didParseCell: (c) => {
      if (c.section === 'head') { c.cell.styles.fillColor = cols[c.column.index].head; return; }
      if (c.section !== 'body') return;
      const key = secRows.get(c.row.index);
      if (key != null) {
        if (c.column.index === 0) { c.cell.colSpan = cols.length; c.cell.styles.halign = 'left'; }
        c.cell.styles.fillColor = tintRgb(colors.get(key) ?? '#64748b', 0.8); c.cell.styles.fontStyle = 'bold';
      } else if (c.column.index === statusCol) {
        const t = String(c.cell.raw ?? '');
        c.cell.styles.textColor = t.startsWith('Delayed') ? [190, 18, 60] : t.startsWith('Completed') ? [4, 120, 87] : t.startsWith('In Progress') ? [29, 78, 216] : t === 'NA' ? [100, 116, 139] : [30, 41, 59];
      }
    },
  });
}

// ── Gantt chart ───────────────────────────────────────────────────────────
export function drawGanttPdf(s: PdfSession, x: ExportCtx) {
  const doc = s.doc;
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const acts = x.activities.filter((a) => isPlanned(a) || a.actualStartDate);
  const dates = acts.flatMap((a) => [a.plannedStartDate, a.plannedEndDate, a.actualStartDate, a.actualEndDate, x.an.byId.get(a.activityId)?.forecastEnd].filter((d): d is string => !!d));
  if (!dates.length) { nextPage(s); banner(s, 'Gantt Chart', x.project.name, 'No planned activities.'); return; }
  const lo = dates.reduce((m, d) => (d < m ? d : m)).slice(0, 7) + '-01';
  const hiD = dates.reduce((m, d) => (d > m ? d : m));
  const hi = new Date(Date.UTC(Number(hiD.slice(0, 4)), Number(hiD.slice(5, 7)), 1)).toISOString().slice(0, 10); // first day of the month after
  const t0 = Date.parse(lo), t1 = Date.parse(hi);
  const L = 10, NAMEW = 78, X0 = L + NAMEW, X1 = W - 10, TOP = 34, ROWH = 4.6, BOTTOM = H - 12;
  const xOf = (d: string) => X0 + ((Date.parse(d) - t0) / (t1 - t0)) * (X1 - X0);
  const colors = sectionColorMap(x.sections.map((q) => q.key));
  type Line = { kind: 'sec'; key: string } | { kind: 'act'; a: Activity };
  const lines: Line[] = [];
  for (const sec of x.sections) {
    const list = acts.filter((a) => a.section === sec.key);
    if (!list.length) continue;
    lines.push({ kind: 'sec', key: sec.key });
    for (const a of list) lines.push({ kind: 'act', a });
  }
  const perPage = Math.floor((BOTTOM - TOP) / ROWH);
  const months: string[] = [];
  for (let d = new Date(t0); d.getTime() < t1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) months.push(d.toISOString().slice(0, 10));
  const todayX = x.today >= lo && x.today <= hi ? xOf(x.today) : null;
  for (let i0 = 0; i0 < lines.length; i0 += perPage) {
    nextPage(s);
    banner(s, 'Gantt Chart', `${x.project.name}  |  ${fmt(x.today)}`, 'Grey bar = planned  |  coloured bar = actual (filled to the progress %)  |  red line = today  |  NA activities are not shown');
    // month header + grid
    doc.setFontSize(6.5); doc.setFont('helvetica', 'bold');
    months.forEach((m) => {
      const mx = xOf(m);
      doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(mx, TOP - 4, mx, BOTTOM);
      const label = new Date(`${m}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
      doc.setTextColor(71, 85, 105); doc.text(label, mx + 1, TOP - 1.2);
    });
    doc.setTextColor(30, 41, 59); doc.text('Activity', L, TOP - 1.2);
    let y = TOP;
    for (const ln of lines.slice(i0, i0 + perPage)) {
      if (ln.kind === 'sec') {
        const c = colors.get(ln.key) ?? '#64748b';
        doc.setFillColor(...tintRgb(c, 0.82)); doc.rect(L, y, X1 - L, ROWH, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(...rgb(c));
        doc.text(clean(ln.key).slice(0, 90), L + 1, y + 3.3);
      } else {
        const a = ln.a, c = colors.get(a.section) ?? '#64748b';
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(30, 41, 59);
        const nm = clean(`${a.sNo}. ${a.activityName}`);
        doc.text(nm.length > 58 ? `${nm.slice(0, 57)}...` : nm, L + 1, y + 3.2);
        if (isPlanned(a)) {
          const px = xOf(a.plannedStartDate), pw = Math.max(0.8, xOf(a.plannedEndDate) - px + 0.4);
          doc.setFillColor(203, 213, 225); doc.rect(px, y + 0.7, pw, 1.4, 'F');
        }
        if (a.actualStartDate) {
          const end = a.actualEndDate ?? x.an.byId.get(a.activityId)?.forecastEnd ?? x.today;
          const ax = xOf(a.actualStartDate), aw = Math.max(0.8, xOf(end < a.actualStartDate ? a.actualStartDate : end) - ax + 0.4);
          doc.setFillColor(...tintRgb(c, 0.6)); doc.rect(ax, y + 2.4, aw, 1.6, 'F');
          const p = Math.min(100, Math.max(0, Number(a.progressPercent) || 0));
          if (p > 0) { doc.setFillColor(...rgb(c)); doc.rect(ax, y + 2.4, (aw * p) / 100, 1.6, 'F'); }
          doc.setFontSize(5.5); doc.setTextColor(71, 85, 105); doc.text(`${Math.round(p)}%`, Math.min(X1 - 6, ax + aw + 0.8), y + 3.9);
        }
      }
      doc.setDrawColor(241, 245, 249); doc.setLineWidth(0.1); doc.line(L, y + ROWH, X1, y + ROWH);
      y += ROWH;
    }
    if (todayX != null) { doc.setDrawColor(225, 29, 72); doc.setLineWidth(0.4); doc.line(todayX, TOP - 4, todayX, y); }
  }
}

// ── Activity history ──────────────────────────────────────────────────────
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addAuditSheet(wb: any, logs: AuditLog[], label: (a: string) => string) {
  const ws = wb.addWorksheet('Activity History');
  ws.columns = [{ header: 'Date & time', width: 20 }, { header: 'Email', width: 28 }, { header: 'What happened', width: 24 }, { header: 'Project', width: 30 }, { header: 'Section', width: 26 },
    { header: 'Activity', width: 36 }, { header: 'Field', width: 16 }, { header: 'Old value', width: 26 }, { header: 'New value', width: 30 }];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1B33' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const l of logs) ws.addRow([when(l.timestamp), l.userEmail ?? 'system', label(l.action), l.projectName ?? '', l.section ?? '', [l.activityId, l.activityName].filter(Boolean).join(' '), l.fieldName ?? '',
    l.valuesHidden ? '(locked)' : l.oldValue ?? '', l.valuesHidden ? '(locked)' : l.newValue ?? '']);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 9 } };
}
export async function drawAuditPdf(s: PdfSession, logs: AuditLog[], label: (a: string) => string, today: string, scope: string) {
  const { autoTable } = await import('jspdf-autotable');
  nextPage(s);
  banner(s, 'Activity History', `${scope}  |  ${fmt(today)}`, `${logs.length} entries (newest first)`);
  autoTable(s.doc, {
    startY: 28, theme: 'grid', styles: { fontSize: 6.8, cellPadding: 1.1, overflow: 'linebreak' }, headStyles: { fillColor: NAVY },
    head: [['Date & time', 'Email', 'What happened', 'Project', 'Section', 'Activity', 'Field', 'Old value', 'New value']],
    body: logs.map((l) => [when(l.timestamp), clean(l.userEmail ?? 'system'), clean(label(l.action)), clean(l.projectName ?? ''), clean(l.section ?? ''), clean([l.activityId, l.activityName].filter(Boolean).join(' ')), clean(l.fieldName ?? ''),
      l.valuesHidden ? '(locked)' : clean(l.oldValue ?? '').slice(0, 120), l.valuesHidden ? '(locked)' : clean(l.newValue ?? '').slice(0, 160)]),
    columnStyles: { 0: { cellWidth: 24 }, 1: { cellWidth: 30 }, 2: { cellWidth: 24 }, 3: { cellWidth: 30 }, 4: { cellWidth: 26 }, 5: { cellWidth: 40 }, 6: { cellWidth: 18 } },
  });
}

// ── Project list ──────────────────────────────────────────────────────────
export interface ProjectRow { project: Project; activities?: number; completed?: number; delayed?: number; onHold?: number; progress?: number }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addProjectsSheet(wb: any, rows: ProjectRow[]) {
  const ws = wb.addWorksheet('Projects');
  ws.columns = [{ header: 'Project', width: 40 }, { header: 'Project ID', width: 14 }, { header: 'Capacity (MW)', width: 13 }, { header: 'Type', width: 12 }, { header: 'Location', width: 30 },
    { header: 'Planned start', width: 13 }, { header: 'Planned end', width: 13 }, { header: 'Status', width: 13 }, { header: 'Activities', width: 10 }, { header: 'Completed', width: 10 },
    { header: 'Delayed', width: 9 }, { header: 'On hold', width: 9 }, { header: 'Progress %', width: 11 }];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1B33' } };
  for (const r of rows) {
    const p = r.project;
    ws.addRow([p.name, p.projectCode ?? '', p.capacityMw, p.projectType, [p.village, p.district, p.state].filter(Boolean).join(', '), fmt(p.plannedStartDate), fmt(p.plannedEndDate), p.status,
      r.activities ?? '', r.completed ?? '', r.delayed ?? '', r.onHold ?? '', r.progress == null ? '' : Math.round(r.progress * 100) / 100]);
  }
}
export async function drawProjectsPdf(s: PdfSession, rows: ProjectRow[], today: string) {
  const { autoTable } = await import('jspdf-autotable');
  nextPage(s);
  banner(s, 'Project Storage', fmt(today), `${rows.length} projects`);
  autoTable(s.doc, {
    startY: 28, theme: 'grid', styles: { fontSize: 8 }, headStyles: { fillColor: NAVY },
    head: [['Project', 'Project ID', 'MW', 'Type', 'Location', 'Planned start', 'Planned end', 'Status', 'Activities', 'Completed', 'Delayed', 'Progress %']],
    body: rows.map((r) => { const p = r.project; return [clean(p.name), clean(p.projectCode ?? ''), p.capacityMw, clean(p.projectType), clean([p.village, p.district, p.state].filter(Boolean).join(', ')), fmt(p.plannedStartDate), fmt(p.plannedEndDate), clean(p.status), r.activities ?? '', r.completed ?? '', r.delayed ?? '', r.progress == null ? '' : `${r.progress.toFixed(2)}%`]; }),
  });
}

// ── Live Activity Monitor report ──────────────────────────────────────────
export interface MonitorReportMeta { from: string; to: string; generated: string; filters: string; roleOf: (l: AuditLog) => string; typeOf: (l: AuditLog) => string; label: (a: string) => string; dateOf: (iso: string) => string; timeOf: (iso: string) => string; fieldOf: (f: string) => string; valueOf: (v: string | null) => string }
const monitorRow = (l: AuditLog, m: MonitorReportMeta) => [l.id, m.dateOf(l.timestamp), m.timeOf(l.timestamp), l.userEmail ?? 'system', m.roleOf(l), l.projectId === 'GLOBAL' ? '' : l.projectId, l.projectName ?? '', l.section ?? '',
  l.activityId ?? '', l.activityName ?? '', `${m.label(l.action)} (${m.typeOf(l)})`, l.fieldName ? m.fieldOf(l.fieldName) : '',
  l.valuesHidden ? '(locked)' : l.oldValue == null ? '' : m.valueOf(l.oldValue), l.valuesHidden ? '(locked)' : l.newValue == null ? '' : m.valueOf(l.newValue)];
const MONITOR_HEAD = ['Event ID', 'Date', 'Time', 'Actor email', 'Actor role', 'Project ID', 'Project name', 'WBS section', 'Activity ID', 'Activity name', 'Event type', 'Changed field', 'Old value', 'New value'];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addMonitorSheet(wb: any, logs: AuditLog[], m: MonitorReportMeta) {
  const ws = wb.addWorksheet('Activity Monitor');
  ws.addRow(['SWELECT Project Control - Live Activity Monitor report']).font = { bold: true, size: 13 };
  ws.addRow([`Date range: ${m.from} to ${m.to}`, '', '', `Generated: ${m.generated}`]);
  ws.addRow([`Filters: ${m.filters || 'none'}`, '', '', `${logs.length} events`]);
  ws.addRow([]);
  const head = ws.addRow(MONITOR_HEAD);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((c: { fill: unknown }) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1B33' } }; });
  [38, 12, 10, 28, 22, 14, 32, 26, 12, 36, 30, 20, 26, 30].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  for (const l of logs) ws.addRow(monitorRow(l, m));
  ws.views = [{ state: 'frozen', ySplit: 5 }];
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: MONITOR_HEAD.length } };
}
export async function drawMonitorPdf(s: PdfSession, logs: AuditLog[], m: MonitorReportMeta) {
  const { autoTable } = await import('jspdf-autotable');
  nextPage(s);
  banner(s, 'Live Activity Monitor', `Generated ${m.generated}`, `Date range: ${m.from} to ${m.to}   |   ${logs.length} events${m.filters ? `   |   Filters: ${m.filters}` : ''}`);
  // project details and user activity summary
  const byProject = new Map<string, { id: string; name: string; n: number; users: Set<string> }>();
  const byUser = new Map<string, { email: string; role: string; n: number; logins: number; changes: number; last: string }>();
  for (const l of logs) {
    if (l.projectId !== 'GLOBAL') {
      const p = byProject.get(l.projectId) ?? { id: l.projectId, name: l.projectName ?? '', n: 0, users: new Set<string>() };
      p.n++; if (l.userEmail) p.users.add(l.userEmail); byProject.set(l.projectId, p);
    }
    const e = l.userEmail ?? 'system';
    const u = byUser.get(e) ?? { email: e, role: m.roleOf(l), n: 0, logins: 0, changes: 0, last: l.timestamp };
    u.n++; if (l.action === 'LOGIN') u.logins++; if (l.fieldName && !['signIn', 'opened', 'closed', 'projectPassword'].includes(l.fieldName)) u.changes++;
    if (l.timestamp > u.last) u.last = l.timestamp;
    byUser.set(e, u);
  }
  autoTable(s.doc, {
    startY: 29, theme: 'grid', styles: { fontSize: 8, cellPadding: 1.4 }, headStyles: { fillColor: NAVY }, tableWidth: 135, margin: { left: 10 },
    head: [['User', 'Role', 'Events', 'Logins', 'Field changes', 'Last activity']],
    body: [...byUser.values()].sort((a, b) => b.n - a.n).map((u) => [clean(u.email), clean(u.role), u.n, u.logins, u.changes, `${m.dateOf(u.last)} ${m.timeOf(u.last)}`]),
  });
  const y1 = (s.doc as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60;
  autoTable(s.doc, {
    startY: 29, theme: 'grid', styles: { fontSize: 8, cellPadding: 1.4 }, headStyles: { fillColor: NAVY }, margin: { left: 152 },
    head: [['Project ID', 'Project', 'Events', 'Users']],
    body: [...byProject.values()].sort((a, b) => b.n - a.n).map((p) => [clean(p.id), clean(p.name), p.n, clean([...p.users].join(', '))]),
  });
  const y2 = (s.doc as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60;
  autoTable(s.doc, {
    startY: Math.max(y1, y2) + 6, theme: 'grid', styles: { fontSize: 6.3, cellPadding: 1, overflow: 'linebreak' }, headStyles: { fillColor: NAVY, fontSize: 6.5 },
    head: [MONITOR_HEAD.slice(1)],
    body: logs.map((l) => monitorRow(l, m).slice(1).map((v) => clean(v).slice(0, 140))),
    columnStyles: { 0: { cellWidth: 15 }, 1: { cellWidth: 13 }, 2: { cellWidth: 28 }, 3: { cellWidth: 20 }, 4: { cellWidth: 17 }, 5: { cellWidth: 26 }, 6: { cellWidth: 20 }, 7: { cellWidth: 15 }, 8: { cellWidth: 28 }, 9: { cellWidth: 26 }, 10: { cellWidth: 18 } },
  });
}
