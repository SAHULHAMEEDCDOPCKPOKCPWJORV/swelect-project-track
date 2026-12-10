// Excel download of Contractor & Payments: a summary sheet, one sheet per contractor package (activities and
// RA-bill statement) and a payments register. Same figures as the page (src/lib/contracts.ts).
import type { Activity, Project } from './types';
import { downloadBlob } from './excelImport';
import { snoListText, summarize, totals, type ContractPackage, type ContractPayment } from './contracts';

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
    ws.getCell(2, 1).value = `As on ${dmy(today)} · Work done % from Master Schedule progress (weighted) · Amounts in ₹`;
    ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF555555' } };
  };
  const style = (row: import('exceljs').Row, bold = false, fill?: string) => {
    row.eachCell((c) => {
      c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      if (bold) c.font = { bold: true };
      if (fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      c.alignment = { vertical: 'middle', wrapText: true };
    });
  };

  // ── Summary ──
  const s = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 4 }] });
  const sCols = ['#', 'Package / scope', 'Contractor', 'S.No', 'Work done %', 'Contract value', 'Value of work done', 'Retention', 'Payable to date', 'Paid to date', 'Due now', 'Balance to pay', 'Paid %', 'Balance to pay %', 'Last payment'];
  head(s, 'Contractor & Payments summary', sCols.length);
  style(s.addRow([]), false);
  style(s.getRow(4), false);
  const hr = s.getRow(4); hr.values = sCols; style(hr, true, 'FFDCE6F1');
  rows.forEach((r, i) => {
    const row = s.addRow([i + 1, r.pkg.name, r.pkg.contractor || 'Not entered', snoListText(r.lines.map((l) => Number(l.activity.sNo))) + (r.pkg.sections.length ? ` (${r.pkg.sections.join(', ')})` : ''),
      r.workDonePct, r.contractValue, r.valueDone, r.retention, r.payable, r.paid, r.dueNow, r.balance, r.paidPct, r.balancePct, dmy(r.lastPaidOn)]);
    style(row);
  });
  const tr = s.addRow(['', 'TOTAL', '', '', t.workDonePct, t.contractValue, t.valueDone, t.retention, t.payable, t.paid, t.dueNow, t.balance, t.paidPct, t.balancePct, '']);
  style(tr, true, 'FFF2F2F2');
  [5, 13, 14].forEach((c) => (s.getColumn(c).numFmt = PCT));
  [6, 7, 8, 9, 10, 11, 12].forEach((c) => (s.getColumn(c).numFmt = INR));
  s.columns.forEach((c, i) => (c.width = [5, 30, 24, 22, 11, 16, 16, 14, 16, 16, 14, 16, 9, 11, 12][i]));

  // ── One sheet per package ──
  rows.forEach((r, i) => {
    const name = `${i + 1} ${r.pkg.name}`.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
    const ws = wb.addWorksheet(name);
    const cols = ['S.No', 'Activity', 'Contractor', 'Progress %', 'Weight %', 'Value share', 'Value of work done'];
    head(ws, `${r.pkg.name} — ${r.pkg.contractor || 'contractor not entered'}`, cols.length);
    ws.addRow([]);
    style(ws.addRow(cols), true, 'FFDCE6F1');
    const first = ws.rowCount + 1;
    for (const l of r.lines) {
      const a = l.activity;
      style(ws.addRow([a.sNo, a.activityName, r.pkg.contractor || 'Not entered', l.progress, l.weightPct, l.valueShare, l.valueDone]));
    }
    if (r.lines.length > 1) ws.mergeCells(first, 3, ws.rowCount, 3); // contractor shown once for the package
    const cc = ws.getCell(first, 3);
    cc.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cc.font = { bold: true };
    style(ws.addRow(['Package total', '', '', r.workDonePct, 100, r.contractValue, r.valueDone]), true, 'FFF2F2F2');
    ws.addRow([]);
    const st: [string, number | string | null, string?][] = [
      ['Contract value', r.contractValue, INR], ['Work done %', r.workDonePct, PCT], ['Value of work done', r.valueDone, INR],
      [`Less retention @ ${r.pkg.retentionPct}%`, r.retention, INR], ['Payable to date', r.payable, INR], ['Paid to date', r.paid, INR],
      [r.dueNow != null && r.dueNow < 0 ? 'Paid ahead of work (advance)' : 'Due now', r.dueNow == null ? null : Math.abs(r.dueNow), INR],
      ['Balance contract value to pay', r.balance, INR], ['Paid % of contract', r.paidPct, PCT], ['Balance to pay %', r.balancePct, PCT],
    ];
    style(ws.addRow(['', 'RA bill statement', '', 'Amount / %']), true, 'FFDCE6F1');
    for (const [k, v, f] of st) {
      const row = ws.addRow(['', k, '', v ?? 'Not entered']);
      if (f && typeof v === 'number') row.getCell(4).numFmt = f;
      style(row);
    }
    [4, 5].forEach((c) => (ws.getColumn(c).numFmt = PCT));
    [6, 7].forEach((c) => (ws.getColumn(c).numFmt = INR));
    ws.columns.forEach((c, k) => (c.width = [7, 48, 26, 14, 10, 16, 18][k]));
  });

  // ── Payments register ──
  const pr = wb.addWorksheet('Payments');
  head(pr, 'Payments register', 7);
  pr.addRow([]);
  style(pr.addRow(['Date', 'Package', 'Contractor', 'RA bill / reference', 'Amount', 'Remarks', 'Entered by']), true, 'FFDCE6F1');
  const byId = new Map(packages.map((p) => [p.id, p]));
  for (const p of [...payments].sort((a, b) => a.paidOn.localeCompare(b.paidOn))) {
    const row = pr.addRow([dmy(p.paidOn), byId.get(p.packageId)?.name ?? '', byId.get(p.packageId)?.contractor ?? '', p.ref, p.amount, p.note, p.createdBy ?? '']);
    row.getCell(5).numFmt = INR;
    style(row);
  }
  pr.columns.forEach((c, k) => (c.width = [12, 28, 24, 20, 16, 36, 24][k]));

  downloadBlob(await wb.xlsx.writeBuffer(), `SWELECT_${project.name.replace(/[^\w-]+/g, '_')}_contractor_payments_${today}.xlsx`);
}
