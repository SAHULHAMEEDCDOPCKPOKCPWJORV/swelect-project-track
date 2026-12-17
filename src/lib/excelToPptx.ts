'use client';
// Excel sheets → PowerPoint slides. Every sheet of a workbook (exceljs) becomes slides of its own:
// its pictures (charts) first, then its table — same cell text, fill colours and bold as in Excel,
// header row repeated on every slide, columns with no value (e.g. Gantt timeline colour cells) left out.
import type PptxGenJS from 'pptxgenjs';

const W = 13.333, M = 0.5, CW = W - 2 * M, TOP = 1.15, BOT = 6.9;
const ROW_H = 0.31, FONT = 10, CHAR_W = 0.074; // Calibri 10 pt: about 13.5 characters per inch
const MAX_COLS = 12, MIN_COL = 0.5, MAX_COL = 3.4;
const MAX_SLIDES_PER_SHEET = 12;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
interface Cell { text: string; bold: boolean; fill?: string; color?: string; right: boolean; span?: boolean }

const argbHex = (c: Any): string | undefined => {
  const a = c?.argb as string | undefined;
  if (!a || a.length < 6) return undefined;
  const h = a.slice(-6).toUpperCase();
  return /^[0-9A-F]{6}$/.test(h) ? h : undefined;
};
const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;

/** The text Excel shows for a cell (number formats: %, ₹, decimals, dates). */
function cellText(cell: Any): { text: string; num: boolean } {
  let v = cell.value;
  if (v == null) return { text: '', num: false };
  if (typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) v = v.result;
    else if ('richText' in v) v = (v.richText as { text: string }[]).map((r) => r.text).join('');
    else if ('text' in v) v = v.text;
    else if ('error' in v) v = v.error;
  }
  if (v == null) return { text: '', num: false };
  if (v instanceof Date) return { text: dmy(v), num: false };
  if (typeof v === 'boolean') return { text: v ? 'Yes' : 'No', num: false };
  if (typeof v === 'number') {
    const f = String(cell.numFmt ?? '');
    const dec = (/\.(0+)/.exec(f)?.[1].length) ?? (Number.isInteger(v) ? 0 : 2);
    const pctFmt = /%/.test(f.replace(/"[^"]*"/g, ''));
    const n = pctFmt ? v * 100 : v;
    const s = n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    if (/₹/.test(f)) return { text: `₹ ${s}`, num: true };
    if (pctFmt || /"%"/.test(f)) return { text: `${s}%`, num: true };
    if (/d+[-/]m+|m+[-/]d+|yy/i.test(f) && v > 20000 && v < 80000) return { text: dmy(new Date(Math.round((v - 25569) * 864e5))), num: false };
    return { text: s, num: true };
  }
  return { text: String(v).replace(/\s+/g, ' ').trim(), num: false };
}

export interface SheetSlidesOpts {
  masterName: string;
  /** title prefix of every slide, e.g. "Excel · " */
  prefix?: string;
  onSlide?: (s: PptxGenJS.Slide) => void;
  /** sheets left out (e.g. ones that repeat another sheet's rows) */
  skip?: RegExp;
}

/** Add the slides of every sheet of the workbook. Returns the number of slides added. */
export function addWorkbookSlides(pres: PptxGenJS, wb: Any, o: SheetSlidesOpts): number {
  let count = 0;
  const slide = (title: string) => {
    const s = pres.addSlide({ masterName: o.masterName });
    s.addText(`${o.prefix ?? ''}${title}`, { placeholder: 'title' });
    o.onSlide?.(s);
    count++;
    return s;
  };

  for (const ws of wb.worksheets as Any[]) {
    if (ws.name === 'Empty' || o.skip?.test(ws.name)) continue;
    // ── pictures (charts) of the sheet, one per slide, in sheet order ──
    const pics = (ws.getImages?.() ?? []) as Any[];
    pics.sort((a, b) => (a.range?.tl?.nativeRow ?? a.range?.tl?.row ?? 0) - (b.range?.tl?.nativeRow ?? b.range?.tl?.row ?? 0));
    pics.forEach((pic, i) => {
      const im = wb.getImage(Number(pic.imageId));
      if (!im) return;
      let data: string | undefined = im.base64;
      if (!data && im.buffer) {
        const bytes = new Uint8Array(im.buffer as ArrayBuffer);
        let bin = ''; for (let j = 0; j < bytes.length; j++) bin += String.fromCharCode(bytes[j]);
        data = `data:image/${im.extension ?? 'png'};base64,${btoa(bin)}`;
      }
      if (!data) return;
      if (!data.startsWith('data:')) data = `data:image/${im.extension ?? 'png'};base64,${data}`;
      const ew = Number(pic.range?.ext?.width) || 1200, eh = Number(pic.range?.ext?.height) || 600;
      const s = slide(`${ws.name}${pics.length > 1 ? ` · chart ${i + 1}` : ''}`);
      let w = CW, h = (eh / ew) * w;
      if (h > BOT - TOP) { h = BOT - TOP; w = (ew / eh) * h; }
      s.addImage({ data: data.replace(/^data:/, ''), x: M + (CW - w) / 2, y: TOP + (BOT - TOP - h) / 2, w, h, altText: `${ws.name} chart`, objectName: `${ws.name} chart ${i + 1}` });
    });

    // ── table of the sheet ──
    const rows: Cell[][] = [];
    const nCols = Math.min(ws.columnCount || 0, 60);
    ws.eachRow({ includeEmpty: false }, (row: Any) => {
      const r: Cell[] = [];
      for (let c = 1; c <= nCols; c++) {
        const cell = row.getCell(c);
        // merged cells: the value belongs to the first (master) cell only
        const slave = cell.isMerged && cell.master && cell.master.address !== cell.address;
        const { text, num } = slave ? { text: '', num: false } : cellText(cell);
        const span = !slave && cell.isMerged && c < nCols && row.getCell(c + 1).isMerged && row.getCell(c + 1).master?.address === cell.address;
        const fill = cell.fill?.type === 'pattern' && cell.fill.pattern === 'solid' ? argbHex(cell.fill.fgColor) : undefined;
        r.push({ text, bold: !!cell.font?.bold, fill: fill === 'FFFFFF' ? undefined : fill, color: argbHex(cell.font?.color), right: num || cell.alignment?.horizontal === 'right', span });
      }
      if (r.some((q) => q.text)) rows.push(r);
    });
    if (!rows.length) continue;
    // header: the first row that fills at least half of the used columns
    const used = Array.from({ length: nCols }, (_, c) => rows.some((r) => r[c]?.text));
    const usedCount = used.filter(Boolean).length;
    const hi = Math.max(0, rows.findIndex((r) => r.filter((q, c) => used[c] && q.text).length >= Math.max(2, Math.ceil(usedCount / 2))));
    const header = rows[hi], body = rows.slice(hi + 1), notes = rows.slice(0, hi).map((r) => r.map((q) => q.text).filter(Boolean).join('  ·  ')).filter(Boolean);
    // keep columns that have a value below the header (drops colour-only timeline columns)
    let keep = used.map((u, c) => u && (body.some((r) => r[c]?.text) || !body.length));
    let cols = keep.map((k2, c) => (k2 ? c : -1)).filter((c) => c >= 0);
    // nothing but titles / notes (every row one cell): the sheet's charts are already on slides
    if (!cols.length || !body.some((r) => cols.filter((c) => r[c]?.text).length >= 2)) continue;
    // column widths from their content (header words and the longest value), so dates and amounts show in full
    const need = (c: number) => {
      const longest = Math.max(...body.slice(0, 400).map((r) => (r[c]?.span ? 0 : (r[c]?.text ?? '').length)), 0);
      const headWord = Math.max(...(header[c]?.text ?? '').split(/\s+/).map((w2) => w2.length), 0);
      return Math.min(MAX_COL, Math.max(MIN_COL, (Math.max(longest, headWord) + 2.2) * CHAR_W));
    };
    let widths = cols.map(need);
    while (cols.length > 2 && (cols.length > MAX_COLS || widths.reduce((t, x) => t + Math.min(x, 1.2), 0) > CW)) { cols = cols.slice(0, -1); widths = widths.slice(0, -1); }
    keep = keep.map((_, c) => cols.includes(c));
    const sum = widths.reduce((t, x) => t + x, 0);
    let colW = widths.map((x) => (x * CW) / sum);
    if (sum > CW) {
      // too wide: shrink only the long text columns, keep short ones (dates, numbers) whole
      const fixed = widths.map((x) => x <= 1.0), fixedW = widths.reduce((t, x, j) => t + (fixed[j] ? x : 0), 0);
      const flexW = widths.reduce((t, x, j) => t + (fixed[j] ? 0 : x), 0);
      colW = widths.map((x, j) => (fixed[j] ? x : (x * Math.max(0.5, CW - fixedW)) / flexW));
      const tot = colW.reduce((t, x) => t + x, 0); colW = colW.map((x) => (x * CW) / tot);
    }
    // capitals are wider than average text: allow for them so a cell never wraps onto a second line
    const fit = (t: string, w: number) => { const cw = /[A-Z]/.test(t) && !/[a-z]/.test(t) ? CHAR_W * 1.22 : CHAR_W; const n = Math.max(3, Math.floor((w - 0.12) / cw)); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
    const toCells = (r: Cell[], isHead: boolean, zebra: boolean) => {
      // a heading row (one merged cell across the table, e.g. a Gantt section row) spans the whole width
      const filled = cols.filter((c) => r[c]?.text);
      if (!isHead && filled.length === 1 && r[filled[0]].span) {
        const q = r[filled[0]];
        return [{ text: fit(q.text, CW - 0.1), options: { bold: true, fontSize: FONT, colspan: cols.length, color: q.color && q.color !== '000000' ? q.color : '0F172A', fill: { color: q.fill ?? 'F1F5F9' }, align: 'left' as PptxGenJS.HAlign } }];
      }
      return cols.map((c, j) => {
      const q = r[c] ?? { text: '', bold: false, right: false };
      // header names wrap onto a second line instead of being cut
      return { text: isHead ? q.text.slice(0, 40) : fit(q.text, colW[j]), options: {
        bold: isHead || q.bold, fontSize: FONT, color: q.color && q.color !== '000000' ? q.color : isHead ? '334155' : '0F172A',
        fill: { color: q.fill ?? (isHead ? 'E2E8F0' : zebra ? 'F8FAFC' : 'FFFFFF') }, align: (q.right && !isHead ? 'right' : 'left') as PptxGenJS.HAlign,
      } };
      });
    };
    const noteH = notes.length ? 0.3 : 0;
    const HEAD_H = 0.48;
    const perSlide = Math.max(1, Math.floor((BOT - TOP - noteH - HEAD_H) / ROW_H) - 1);
    const pages = Math.max(1, Math.ceil(body.length / perSlide));
    const shownPages = Math.min(pages, MAX_SLIDES_PER_SHEET);
    for (let pg = 0; pg < shownPages; pg++) {
      const s = slide(`${ws.name}${pages > 1 ? ` (${pg + 1}/${shownPages})` : ''}`);
      if (notes.length) s.addText(fit(notes.slice(0, 2).join('   |   '), CW * 1.05), { isTextBox: true, x: M, y: TOP - 0.05, w: CW, h: 0.28, margin: 0, fontSize: 10, color: '64748B', fontFace: 'Calibri' });
      const more = pg === shownPages - 1 && pages > shownPages;
      const part = body.slice(pg * perSlide, (pg + 1) * perSlide - (more ? 1 : 0));
      const tableRows = [toCells(header, true, false), ...part.map((r, i) => toCells(r, false, i % 2 === 1))];
      if (more) {
        tableRows.push([{ text: `+ ${body.length - (shownPages * perSlide - 1)} more rows: see the Excel download`, options: { bold: true, fontSize: FONT, color: '64748B', fill: { color: 'FFFFFF' }, colspan: cols.length, align: 'left' as PptxGenJS.HAlign } } as never]);
      }
      s.addTable(tableRows, { x: M, y: TOP + noteH, w: CW, colW, rowH: [HEAD_H, ...tableRows.slice(1).map(() => ROW_H)], fontFace: 'Calibri', border: { type: 'solid', pt: 0.5, color: 'E2E8F0' }, valign: 'middle', margin: [0.02, 0.06, 0.02, 0.06] });
    }
  }
  return count;
}
