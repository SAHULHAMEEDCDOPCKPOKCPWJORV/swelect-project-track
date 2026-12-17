'use client';
// Contractor & Payments downloads (Excel and PDF): the vendor-wise contracts table as on the page — vendor,
// contract, progress % (from the Master Schedule), PO value, invoiced, paid (advance in brackets), balance —
// and the register of every PO, invoice and payment with its number and date.
import type { Activity, Project } from './types';
import { isAdvance, type ContractPackage, type ContractPayment } from './contracts';
import { boardRow, boardTotals, byVendor } from './contractBoard';
import { finishPdf, fileSafe, newPdf, nextPage, type PdfSession } from './pdfKit';
import { pdfPicture, sheetPicture, vendorGraphPng } from './pageCharts';
import { finishWorkbook, newWorkbook } from './exportExcel';

export interface ContractsCtx { project: Project; activities: Activity[]; packages: ContractPackage[]; payments: ContractPayment[]; today: string; user: string }

const dmy = (iso?: string | null) => (iso ? iso.split('-').reverse().join('-') : '');
const INR = '"₹" #,##,##0.00';
const KIND = { po: 'PO', invoice: 'Invoice', payment: 'Payment' } as const;
const inr = (v: number | null | undefined) => (v == null ? '-' : `Rs ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const clean = (v: unknown) => String(v ?? '').replace(/₹/g, 'Rs ').replace(/[–—]/g, '-').replace(/[^\x00-\xFF]/g, '');

export function rowsOf(x: ContractsCtx) {
  const rows = x.packages.map((p) => boardRow(p, x.activities));
  const advance = (id: string) => x.payments.filter((e) => e.packageId === id && isAdvance(e)).reduce((s, e) => s + e.amount, 0);
  return { vendors: byVendor(rows, x.activities), total: boardTotals(rows, x.activities), advance };
}
/** The vendor graph of the page (vendors with a real name; N/A left out, as on the page). */
export function vendorGraph(x: ContractsCtx): string | null {
  const { vendors, advance } = rowsOf(x);
  const list = vendors.filter((v) => !/^n\/?a$/i.test(v.vendor.trim()));
  if (!list.length) return null;
  return vendorGraphPng(list.map((v) => ({ vendor: v.vendor, contracts: v.rows.map((r) => r.pkg.name).join(', '), progressPct: v.progressPct, po: v.po, workDone: v.workDone, invoiced: v.invoiced, paid: v.paid, balance: v.balance,
    advance: v.rows.reduce((t, r) => t + advance(r.pkg.id), 0) })), `${x.project.name} · progress % from the Master Schedule · one ₹ scale for every vendor · as on ${dmy(x.today)}`);
}
const register = (x: ContractsCtx) => {
  const byId = new Map(x.packages.map((p) => [p.id, p]));
  const order = { po: 0, invoice: 1, payment: 2 } as const;
  return [...x.payments].sort((a, b) => (byId.get(a.packageId)?.sort ?? 0) - (byId.get(b.packageId)?.sort ?? 0) || order[a.kind ?? 'payment'] - order[b.kind ?? 'payment'] || (a.paidOn || '9999').localeCompare(b.paidOn || '9999'))
    .map((e) => ({ e, p: byId.get(e.packageId) }));
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addContractSheets(wb: any, x: ContractsCtx, prefix = '') {
  const { vendors, total, advance } = rowsOf(x);
  const border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const style = (row: any, head = false, fill?: string) => row.eachCell({ includeEmpty: true }, (c: any) => {
    c.border = border; c.alignment = { vertical: 'top', wrapText: true };
    if (head || fill) { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill ?? 'FF0F172A' } }; c.font = { bold: true, color: { argb: head ? 'FFFFFFFF' : 'FF0F172A' } }; }
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const title = (ws: any, t: string, n: number) => {
    ws.mergeCells(1, 1, 1, n); ws.getCell(1, 1).value = `${x.project.name} — ${t}`; ws.getCell(1, 1).font = { bold: true, size: 13 };
    ws.mergeCells(2, 1, 2, n); ws.getCell(2, 1).value = `As on ${dmy(x.today)} · Progress % from the Master Schedule · Amounts in ₹ · Balance = PO value − Paid · Exported by ${x.user}`;
    ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF555555' } };
  };

  const ws = wb.addWorksheet(`${prefix}Vendor-wise contracts`.slice(0, 31));
  title(ws, 'Vendor-wise contracts', 8);
  ws.addRow([]);
  style(ws.addRow(['Vendor', 'Contract', 'Progress %', 'PO value', 'Invoiced', 'Paid', 'of which advance', 'Balance']), true);
  for (const v of vendors) for (const r of v.rows) {
    const adv = advance(r.pkg.id);
    const row = ws.addRow([r.vendor, r.pkg.name, r.progressPct, r.po, r.invoiced, r.paid, adv || null, r.balance]);
    [4, 5, 6, 7, 8].forEach((c) => (row.getCell(c).numFmt = INR));
    row.getCell(3).numFmt = '0.0"%"';
    style(row);
  }
  const tr = ws.addRow([`Total — ${vendors.length} vendors`, `${vendors.reduce((s, v) => s + v.rows.length, 0)} contracts`, total.progressPct, total.po, total.invoiced, total.paid, null, total.balance]);
  [4, 5, 6, 8].forEach((c) => (tr.getCell(c).numFmt = INR));
  tr.getCell(3).numFmt = '0.0"%"';
  style(tr, false, 'FFE2E8F0');
  ws.columns.forEach((c: { width?: number }, i: number) => (c.width = [26, 28, 12, 18, 18, 18, 16, 18][i]));

  const img = vendorGraph(x);
  if (img) {
    const gs = wb.addWorksheet(`${prefix}Vendor graph`.slice(0, 31));
    title(gs, 'Vendor-wise graph', 14);
    sheetPicture(wb, gs, img, 0, 3, 1100);
  }

  const rs = wb.addWorksheet(`${prefix}PO, invoices & payments`.slice(0, 31));
  title(rs, 'PO, invoice and payment register', 8);
  rs.addRow([]);
  const h = rs.addRow(['Contract', 'Vendor', 'Type', 'PO / invoice / ref. no.', 'Date', 'Amount', 'Advance', 'Remarks']);
  style(h, true);
  for (const { e, p } of register(x)) {
    const row = rs.addRow([p?.name ?? '', p?.contractor ?? '', KIND[e.kind ?? 'payment'], e.ref || '', e.paidOn ? dmy(e.paidOn) : 'not given', e.amount, isAdvance(e) ? 'Advance' : '', e.note || '']);
    row.getCell(6).numFmt = INR;
    style(row);
  }
  rs.columns.forEach((c: { width?: number }, i: number) => (c.width = [24, 24, 10, 22, 12, 18, 10, 70][i]));
}

export async function exportContractsExcel(x: ContractsCtx) {
  const wb = await newWorkbook();
  addContractSheets(wb, x);
  await finishWorkbook(wb, `SWELECT_${fileSafe(x.project.name)}_Contracts_${x.today}.xlsx`);
}

export async function drawContractsPdf(s: PdfSession, x: ContractsCtx) {
  const { autoTable } = await import('jspdf-autotable');
  const doc = s.doc;
  const W = doc.internal.pageSize.getWidth();
  const navy: [number, number, number] = [15, 27, 51];
  const banner = (t: string) => {
    doc.setFillColor(...navy); doc.rect(0, 0, W, 18, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text(clean(`SWELECT Project Control - ${t}`), 10, 11.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text(clean(`${x.project.name}  |  ${dmy(x.today)}`), W - 10, 11.5, { align: 'right' });
    doc.setTextColor(30, 41, 59);
  };
  const { vendors, total, advance } = rowsOf(x);
  const img = vendorGraph(x);
  if (img) {
    nextPage(s);
    banner('Contractor & Payments - Vendor-wise graph');
    pdfPicture(doc, img, 10, 23, W - 20, doc.internal.pageSize.getHeight() - 33);
  }
  nextPage(s);
  banner('Contractor & Payments');
  doc.setFontSize(9);
  doc.text('Progress % from the Master Schedule  |  Amounts in Rs  |  Balance = PO value - Paid  |  (Advance) = part of the paid amount paid as advance', 10, 25);
  const pos = (id: string, kind: 'po' | 'invoice' | 'payment') => x.payments.filter((e) => e.packageId === id && (e.kind ?? 'payment') === kind)
    .map((e) => clean(`${e.ref || (kind === 'po' ? 'no. not given' : '-')}  ${e.paidOn ? dmy(e.paidOn) : 'date not given'}  ${inr(e.amount)}${isAdvance(e) ? ' (Advance)' : ''}`)).join('\n');
  const body = vendors.flatMap((v) => v.rows.map((r) => {
    const adv = advance(r.pkg.id);
    return [clean(r.vendor), clean(r.pkg.name) + (pos(r.pkg.id, 'po') ? `\n${pos(r.pkg.id, 'po').split('\n').map((l) => `PO ${l}`).join('\n')}` : ''),
      r.progressPct == null ? '-' : `${r.progressPct.toFixed(1)}%`, inr(r.po),
      inr(r.invoiced) + (pos(r.pkg.id, 'invoice') ? `\n${pos(r.pkg.id, 'invoice')}` : ''),
      inr(r.paid) + (adv ? `\n(Advance ${inr(adv)})` : '') + (pos(r.pkg.id, 'payment') ? `\n${pos(r.pkg.id, 'payment')}` : ''),
      inr(r.balance)];
  }));
  autoTable(doc, {
    startY: 29, theme: 'grid', styles: { fontSize: 7.5, valign: 'top', cellPadding: 1.6 }, headStyles: { fillColor: navy },
    head: [['Vendor', 'Contract & POs', 'Progress %', 'PO value', 'Invoiced', 'Paid', 'Balance']],
    body: [...body, [`Total - ${vendors.length} vendors`, '', total.progressPct == null ? '-' : `${total.progressPct.toFixed(1)}%`, inr(total.po), inr(total.invoiced), inr(total.paid), inr(total.balance)]],
    columnStyles: { 0: { cellWidth: 30, fontStyle: 'bold' }, 1: { cellWidth: 58 }, 2: { halign: 'right', cellWidth: 17 }, 3: { halign: 'right', cellWidth: 28 }, 4: { halign: 'right', cellWidth: 56 }, 5: { halign: 'right', cellWidth: 60 }, 6: { halign: 'right' } },
    didParseCell: (c) => { if (c.section === 'body' && c.row.index === body.length) { c.cell.styles.fillColor = [226, 232, 240]; c.cell.styles.fontStyle = 'bold'; } },
  });
}

export async function exportContractsPdf(x: ContractsCtx) {
  const s = await newPdf();
  await drawContractsPdf(s, x);
  finishPdf(s, `SWELECT_${fileSafe(x.project.name)}_Contracts_${x.today}.pdf`);
}
