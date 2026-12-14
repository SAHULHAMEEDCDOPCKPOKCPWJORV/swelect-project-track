// Excel download of Contractor & Payments: a summary sheet, one sheet per contractor package and a payments
// register. Same figures as the page (src/lib/contracts.ts).
import type { Activity, Project } from './types';
import { downloadBlob } from './excelImport';
import { summarize, totals, type ContractPackage, type ContractPayment } from './contracts';
import { isPaid, poByVendor, poTotals, type PoLine, type PoLinks } from './poReport';
import { snoListText } from './contracts';

const dmy = (iso?: string | null) => (iso ? iso.split('-').reverse().join('-') : '');
const INR = '"₹" #,##,##0';
const PCT = '0.0"%"';

export async function exportContracts(project: Project, acts: Activity[], packages: ContractPackage[], payments: ContractPayment[], poLines: PoLine[] = [], poLinks: PoLinks = {}) {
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
    ws.getCell(2, 1).value = `As on ${dmy(today)} · Work progress % from the Master Schedule · Amounts in ₹ · Pending payment = value share − work done value`;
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

  // ── Purchase orders by contractor (Project-wise PO report) ──
  if (poLines.length) {
    const day = (x: string) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? dmy(x) : x);
    const vendors = poByVendor(poLines, poLinks, acts);
    const pt = poTotals(vendors);
    const ps = wb.addWorksheet('PO summary', { views: [{ state: 'frozen', ySplit: 4 }] });
    const pCols = ['#', 'Contractor', 'POs', 'PO value', 'Work progress %', 'Work done value', 'Invoiced', 'Paid (basic)', 'Paid %', 'Payable as per work progress', 'Not yet paid (invoice basic)'];
    head(ps, `Purchase orders by contractor — Project ID ${project.projectCode ?? ''}`, pCols.length);
    ps.getCell(2, 1).value = `As on ${dmy(today)} · Work done value = PO value × work progress % (Master Schedule) · Payable as per work progress = work done value − paid (invoice basic)`;
    ps.addRow([]);
    style(ps.addRow(pCols), true, 'FFDCE6F1');
    vendors.forEach((v, i) => style(ps.addRow([i + 1, v.vendor, v.pos.length, v.poValue, v.progress, v.workDone, v.invoiced, v.paidBasic, v.paidPct, v.payable, v.notPaidValue])));
    style(ps.addRow(['', 'TOTAL', pt.pos, pt.poValue, pt.progress, pt.workDone, pt.invoiced, pt.paidBasic, pt.paidPct, pt.payable, pt.notPaidValue]), true, 'FFF2F2F2');
    [5, 9].forEach((c) => (ps.getColumn(c).numFmt = PCT));
    [4, 6, 7, 8, 10, 11].forEach((c) => (ps.getColumn(c).numFmt = INR));
    ps.columns.forEach((c, i) => (c.width = [5, 36, 7, 16, 11, 16, 16, 16, 9, 18, 18][i]));

    const pw = wb.addWorksheet('PO by contractor');
    const cols = ['PO No', 'PO date', 'Scope of work', 'Work progress from (S.No)', 'Work progress %', 'PO value', 'Work done value', 'Invoice no', 'Invoice date', 'Invoice basic value', 'Payment value', 'Payment date', 'Status'];
    head(pw, 'Purchase orders, invoices and payments — one table per contractor', cols.length);
    pw.getCell(2, 1).value = ps.getCell(2, 1).value;
    vendors.forEach((v, i) => {
      pw.addRow([]);
      const h = pw.addRow([`${i + 1}. ${v.vendor}`]);
      pw.mergeCells(h.number, 1, h.number, cols.length);
      h.getCell(1).font = { bold: true, size: 12 };
      style(pw.addRow(cols), true, 'FFDCE6F1');
      for (const p of v.pos) {
        const first = pw.rowCount + 1;
        const from = p.progressFrom === 'entered' ? 'entered' : p.activities.length ? `S.No ${snoListText(p.activities.map((a) => Number(a.sNo)))}` : p.progressFrom === 'heading' ? `${p.progressHeading} (${p.headingActs} activities)` : 'not linked';
        for (const l of p.lines) {
          const r = pw.addRow([p.poNo.startsWith('NOPO-') ? 'PO not issued' : p.poNo, day(p.poDate), p.scope, from, p.progress, p.poValue, p.workDone, l.invoiceNo, day(l.invoiceDate), l.invoiceValue, l.paymentValue, day(l.paymentDate), isPaid(l.status) ? 'Payment done' : `Not paid${l.status ? ` (${l.status})` : ''}`]);
          style(r);
        }
        if (p.lines.length > 1) for (const c of [1, 2, 3, 4, 5, 6, 7]) pw.mergeCells(first, c, pw.rowCount, c); // PO details shown once
      }
      style(pw.addRow(['Total', '', '', '', v.progress, v.poValue, v.workDone, '', '', v.invoiced, v.paid, '', v.notPaidInvoices ? `${v.notPaidInvoices} not yet paid` : 'All paid']), true, 'FFF2F2F2');
      const s2 = pw.addRow(['', '', '', '', '', '', '', '', 'Paid (basic)', v.paidBasic, 'Payable as per work progress', v.payable]);
      style(s2, true);
    });
    pw.getColumn(5).numFmt = PCT;
    [6, 7, 10, 11].forEach((c) => (pw.getColumn(c).numFmt = INR));
    pw.getColumn(12).numFmt = INR; // payable figure in the last row of each table (dates are text)
    pw.columns.forEach((c, k) => (c.width = [13, 11, 34, 18, 10, 15, 15, 18, 11, 15, 15, 13, 18][k]));
  }

  // ── Summary ──
  if (packages.length) {
  const s = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 4 }] });
  const sCols = ['#', 'Package / scope', 'Contractor', 'Work progress %', 'Contract value', 'Work done value', 'Work done %', 'Pending payment', 'Paid to date', 'Paid %', 'Last payment'];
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
    const cols = ['S.No', 'Activity', 'Contractor', 'Work progress %', 'Value share', 'Work done value', 'Pending payment'];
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
  }

  downloadBlob(await wb.xlsx.writeBuffer(), `SWELECT_${project.name.replace(/[^\w-]+/g, '_')}_contractor_payments_${today}.xlsx`);
}
