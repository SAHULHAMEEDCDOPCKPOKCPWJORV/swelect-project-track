// Excel download of Contractor & Payments: a summary sheet, one sheet per contractor package and a payments
// register. Same figures as the page (src/lib/contracts.ts).
import type { Activity, Project } from './types';
import { downloadBlob } from './excelImport';
import { summarize, totals, type ContractPackage, type ContractPayment } from './contracts';

const dmy = (iso?: string | null) => (iso ? iso.split('-').reverse().join('-') : '');
const INR = '"₹" #,##,##0';
const PCT = '0.0"%"';

export async function exportContracts(project: Project, acts: Activity[], packages: ContractPackage[], payments: ContractPayment[]) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SWELECT Project Control';
  const rows = packages.map((p) => summarize(p, acts, payments));
  const t = totals(rows);
  const today = new Date().toISOString().slice(0, 10);
  const head = (ws: import('exceljs').Worksheet, title: string, cols: number) => {
    ws.mergeCells(1, 1, 1, cols);
    ws.getCell(1, 1).value = `${project.name} — ${title}`;
    ws.getCell(1, 1).font = { bold: true, size: 13 };
    ws.mergeCells(2, 1, 2, cols);
    ws.getCell(2, 1).value = `As on ${dmy(today)} · Progress % from the Master Schedule · Amounts in ₹ · Pending payment = value share − work done value`;
    ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF555555' } };
  };
  const style = (row: import('exceljs').Row, bold = false, fill?: string) => {
    row.eachCell({ includeEmpty: true }, (c) => {
      c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      if (bold) c.font = { bold: true };
      if (fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      c.alignment = { vertical: 'middle', wrapText: true };
    });
  };

  // ── Summary ──
  const s = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 4 }] });
  const sCols = ['#', 'Package / scope', 'Contractor', 'Progress %', 'Contract value', 'Work done value', 'Work done %', 'Pending payment', 'Paid to date', 'Paid %', 'Last payment'];
  head(s, 'Contractor & Payments summary', sCols.length);
  s.addRow([]);
  style(s.addRow(sCols), true, 'FFDCE6F1');
  rows.forEach((r, i) => style(s.addRow([i + 1, r.pkg.name, r.pkg.contractor || 'Not entered', r.progressPct, r.contractValue, r.valueDone, r.workDonePct, r.pending, r.paid, r.paidPct, dmy(r.lastPaidOn)])));
  style(s.addRow(['', 'TOTAL', '', t.progressPct, t.contractValue, t.valueDone, t.workDonePct, t.pending, t.paid, t.paidPct, '']), true, 'FFF2F2F2');
  [4, 7, 10].forEach((c) => (s.getColumn(c).numFmt = PCT));
  [5, 6, 8, 9].forEach((c) => (s.getColumn(c).numFmt = INR));
  s.columns.forEach((c, i) => (c.width = [5, 34, 26, 11, 16, 16, 11, 16, 16, 9, 12][i]));

  // ── One sheet per package ──
  rows.forEach((r, i) => {
    const ws = wb.addWorksheet(`${i + 1} ${r.pkg.name}`.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    const cols = ['S.No', 'Activity', 'Contractor', 'Progress %', 'Value share', 'Work done value', 'Pending payment'];
    head(ws, r.pkg.name, cols.length);
    ws.addRow([]);
    style(ws.addRow(cols), true, 'FFDCE6F1');
    const first = ws.rowCount + 1;
    for (const l of r.lines) style(ws.addRow([l.activity.sNo, l.activity.activityName, r.pkg.contractor || 'Not entered', l.progress, l.valueShare, l.valueDone, l.pending]));
    if (r.lines.length > 1) ws.mergeCells(first, 3, ws.rowCount, 3); // contractor shown once for the package
    const cc = ws.getCell(first, 3);
    cc.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cc.font = { bold: true };
    style(ws.addRow(['', 'Package total', '', r.progressPct, r.shareTotal, r.valueDone, r.pending]), true, 'FFF2F2F2');
    ws.getColumn(4).numFmt = PCT;
    [5, 6, 7].forEach((c) => (ws.getColumn(c).numFmt = INR));
    ws.columns.forEach((c, k) => (c.width = [7, 48, 26, 12, 16, 16, 16][k]));
  });

  // ── Payments register ──
  const pr = wb.addWorksheet('Payments');
  head(pr, 'Payments register', 7);
  pr.addRow([]);
  style(pr.addRow(['Date', 'Package', 'Contractor', 'Bill / reference', 'Amount', 'Remarks', 'Entered by']), true, 'FFDCE6F1');
  const byId = new Map(packages.map((p) => [p.id, p]));
  for (const p of [...payments].sort((a, b) => a.paidOn.localeCompare(b.paidOn))) {
    const row = pr.addRow([dmy(p.paidOn), byId.get(p.packageId)?.name ?? '', byId.get(p.packageId)?.contractor ?? '', p.ref, p.amount, p.note, p.createdBy ?? '']);
    row.getCell(5).numFmt = INR;
    style(row);
  }
  pr.columns.forEach((c, k) => (c.width = [12, 30, 24, 20, 16, 36, 24][k]));

  downloadBlob(await wb.xlsx.writeBuffer(), `SWELECT_${project.name.replace(/[^\w-]+/g, '_')}_contractor_payments_${today}.xlsx`);
}
