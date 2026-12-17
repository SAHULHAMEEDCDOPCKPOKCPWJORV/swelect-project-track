'use client';
// One PDF document shared by several page exporters (the Master Schedule's combined download draws every page into
// one file). Pages are numbered in a last pass, so each exporter does not need to know the total.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = any;
export interface PdfSession { doc: Doc; started: boolean }

export async function newPdf(): Promise<PdfSession> {
  const { jsPDF } = await import('jspdf');
  return { doc: new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }), started: false };
}

/** Start a new page (the first call uses the document's first page). Returns its page number. */
export function nextPage(s: PdfSession): number {
  if (s.started) s.doc.addPage();
  s.started = true;
  return s.doc.getNumberOfPages();
}

/** Number every page ("Page n of N", bottom right) and download the file. */
export function finishPdf(s: PdfSession, file: string) {
  const doc = s.doc;
  if (!s.started) { nextPage(s); doc.setFontSize(12); doc.text('Nothing to show.', 20, 30); }
  const n = doc.getNumberOfPages();
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(100, 116, 139);
    doc.text(`Page ${i} of ${n}`, W - 10, H - 4, { align: 'right' });
  }
  doc.save(file);
}

export const fileSafe = (s: string) => s.replace(/[^\w-]+/g, '_');
