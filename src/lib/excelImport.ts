'use client';
// Excel import (parse) + template download, using ExcelJS in the browser.
import type { Activity } from './types';
import { parseAnyDate, fmt, isValidIso } from './calendar';
import { matchToMaster, type MatchResult } from './matching';
import { SECTION_NAMES, CUSTOM_SECTION } from './master';
import { loadXlsx } from './xlsxLoad';
import { orderSections, sectionColorMap } from './sectionColors';

export type ImportField = 'activityId' | 'activityName' | 'section' | 'department' | 'plannedDuration' | 'plannedStartDate' | 'plannedEndDate' | 'actualDuration' | 'actualStartDate' | 'actualEndDate' | 'progressPercent' | 'incharge' | 'delayReason' | 'remarks' | 'extra';

const SYNONYMS: Record<ImportField, string[]> = {
  activityId: ['activity id', 'act id', 'activity code', 'code', 'id', 'wbs', 'task id'],
  activityName: ['activity name', 'activities', 'activity', 'activity description', 'task name', 'tasks', 'task', 'description', 'particulars', 'scope of work', 'work description', 'name', 'work package'],
  section: ['section', 'phase', 'package'],
  department: ['department', 'dept', 'responsible', 'owner'],
  actualDuration: ['actual duration', 'actual durations', 'act duration', 'actual days'],
  plannedDuration: ['planned duration', 'duration', 'dur', 'working days', 'days'],
  plannedStartDate: ['planned start', 'plan start', 'start date', 'start', 'baseline start', 'early start'],
  plannedEndDate: ['planned end', 'planned finish', 'plan end', 'plan finish', 'finish date', 'end date', 'finish', 'end', 'early finish'],
  actualStartDate: ['actual start', 'act start', 'act. start'],
  actualEndDate: ['actual end', 'actual finish', 'act end', 'act finish', 'act. end'],
  progressPercent: ['progress %', '% complete', 'percent complete', '% progress', 'progress', 'completion', 'complete %', 'status %', '%'],
  incharge: ['activity incharge', 'incharge', 'in charge', 'in-charge', 'responsible person', 'assigned to', 'resource names', 'resource name', 'person'],
  delayReason: ['delay reason', 'reason for delay', 'delay remarks', 'reason'],
  remarks: ['remarks', 'comments', 'notes', 'comment'],
  extra: [],
};
// Columns that are only a row number; everything else that is not mapped is kept in Remarks.
const IGNORE_HEADER = /^(s\.?\s*no\.?|sl\.?\s*no\.?|sr\.?\s*no\.?|#|no\.?|serial.*|task mode|mode|indicators|unique id|outline level|(baseline )?(estimated )?duration|dur)$/;

export interface ImportRow {
  rowNo: number;
  values: Partial<Record<ImportField, string | number | null>>;
  match: MatchResult | null;
  decision: string; // master activityId | 'CUSTOM' | 'SKIP'
}

export interface ParsedImport {
  sheetName: string;
  headerRow: number;
  columns: Partial<Record<ImportField, number>>;
  headers: string[];
  rows: ImportRow[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cellVal(v: any): string | number | Date | null {
  if (v == null) return null;
  if (v instanceof Date || typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'object') {
    // Formula cells: use the value Excel saved. Files saved by some tools have no saved value -> empty.
    if ('formula' in v || 'sharedFormula' in v) return v.result === undefined || v.result === null ? null : cellVal(v.result);
    if ('result' in v) return cellVal(v.result);
    if ('error' in v) return null; // #N/A, #REF! ...
    if ('richText' in v) return v.richText.map((t: { text: string }) => t.text).join('');
    if ('text' in v) return String(v.text);
  }
  return String(v);
}

const keyOf = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]+/g, '');
const SECTION_KEYS = new Map([...SECTION_NAMES, CUSTOM_SECTION].map((n) => [keyOf(n), n]));
/** Section heading rows (e.g. "Engineering & Design") and total rows are not activities. */
function headingOf(id: string, name: string): { section: string | null } | null {
  if (/^[A-Za-z]{2,6}-\d+/.test(id.trim())) return null; // a real activity code like ENG-01
  const t = `${id} ${name}`.trim();
  if (/\b(sub\s*-?\s*)?total\b|\btotal\s*(days|duration)\b|\bgrand total\b/i.test(t)) return { section: null };
  const n = name.replace(/^[\s\dA-Za-z]{0,3}[.)\-:]\s+/, '').replace(/\(.*?\)|[-–:]?\s*\d+\s*(days?|d)\b.*$/i, '').trim();
  const k = keyOf(n || id);
  if (k && SECTION_KEYS.has(k)) return { section: SECTION_KEYS.get(k)! };
  for (const [sk, sn] of SECTION_KEYS) if (k.length > 6 && sk.startsWith(k)) return { section: sn };
  return null;
}

/**
 * Numbered section titles such as "SECTION 1: LAND AND SITE DEVELOPMENT (9 Activities)" or "Phase 2 - Civil Works".
 * Returns the section's name, or null when the text is not such a title.
 */
function numberedSection(text: string): string | null {
  const m = text.trim().match(/^(?:section|phase|stage|part|package)\s*[-#]?\s*(?:\d+|[ivxlc]+|[a-z])\b\s*[:.\-–)]?\s*(.+)$/i);
  if (!m) return null;
  const name = m[1].replace(/\(\s*\d+\s*(activit(y|ies)|items?|tasks?|nos?\.?)\s*\)/i, '').replace(/\s*[-–:(]?\s*\d+\s*(working\s*)?(days?|d)\)?\s*$/i, '').trim();
  return name || null; // kept exactly as written (abbreviations like OHTL, CEIG, TANGEDCO stay correct)
}

/** Maps a section name from Excel (any spelling) to the matching website section heading. */
function sectionOf(name: string): string | null {
  const k = keyOf(name.replace(/^[\s\dA-Za-z]{0,3}[.)\-:]\s+/, ''));
  if (!k) return null;
  if (SECTION_KEYS.has(k)) return SECTION_KEYS.get(k)!;
  for (const [sk, sn] of SECTION_KEYS) if (k.length > 5 && (sk.startsWith(k) || sk.includes(k))) return sn;
  return null;
}

/** Best-guess department for a section heading from the sheet (so department logins see their rows). */
export function guessDept(section: string | null | undefined): string | null {
  const t = String(section ?? '').toLowerCase();
  if (!t) return null;
  if (/commission|synchron|testing|cod\b|handover/.test(t)) return 'COMM';
  if (/transmission|ohtl|evacuat|grid|tangedco|discom|bay|substation/.test(t)) return 'TRN';
  if (/procure|material|purchase|order|vendor|logistic|supply|services/.test(t)) return 'PRO';
  if (/engineer|design|drawing/.test(t)) return 'ENG';
  if (/land|statutory|approval|ceig|permit|clearance|noc|liaison/.test(t)) return 'LAND';
  if (/civil|site|mechanical|electrical|execution|install|erection|construct|module|mms|pile|structure/.test(t)) return 'SITE';
  if (/plan|initiation|kick|management/.test(t)) return 'PLAN';
  return null;
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[_\n\r]+/g, ' ').replace(/\s+/g, ' ').replace(/[()]/g, '').trim();

/**
 * MS Project schedules (Start, Finish, Baseline Start, Baseline Finish): the baseline is the plan, so
 * Baseline Start / Finish -> Planned Start / End, and Start / Finish -> Actual Start / End. Their Duration
 * column is not used: the app counts the durations from the dates (Sundays included, holidays skipped).
 */
export function isMsProjectLayout(headers: string[]) {
  const bs = headers.some((h) => /^baseline\b.*\bstart\b/.test(h));
  const bf = headers.some((h) => /^baseline\b.*\b(finish|end)\b/.test(h));
  const hasActual = headers.some((h) => /^act(ual)?\.?\s*(start|finish|end)\b/.test(h));
  return bs && bf && !hasActual;
}

function mapHeaders(headers: string[]) {
  const cols: Partial<Record<ImportField, number>> = {};
  const used = new Set<number>();
  const msProject = isMsProjectLayout(headers);
  if (msProject) {
    const pick = (f: ImportField, re: RegExp) => {
      const i = headers.findIndex((h, j) => !used.has(j) && re.test(h));
      if (i >= 0) { cols[f] = i; used.add(i); }
    };
    pick('plannedStartDate', /^baseline\b.*\bstart\b/);
    pick('plannedEndDate', /^baseline\b.*\b(finish|end)\b/);
    pick('actualStartDate', /^(start|start date|scheduled start|estimated start)$/);
    pick('actualEndDate', /^(finish|end|finish date|end date|scheduled finish|estimated finish)$/);
    // Every duration column is left out (the app counts durations from the dates).
    headers.forEach((h, j) => { if (/\bduration\b|^dur$/.test(h)) used.add(j); });
  }
  // exact synonym first, then "contains"
  for (const pass of ['exact', 'contains'] as const) {
    for (const f of Object.keys(SYNONYMS) as ImportField[]) {
      if (f === 'extra') continue;
      if (cols[f] != null) continue;
      if (msProject && (f === 'plannedDuration' || f === 'actualDuration')) continue;
      for (const syn of SYNONYMS[f]) {
        const idx = headers.findIndex((h, i) => !used.has(i) && !!h && (pass === 'exact' ? h === syn : syn.length > 2 && h.includes(syn)));
        if (idx >= 0) {
          cols[f] = idx;
          used.add(idx);
          break;
        }
      }
    }
  }
  return cols;
}

/** Bold text or a coloured fill marks a row as highlighted (how most sheets show section headings). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function styleOf(row: any): { bold: boolean; filled: boolean } {
  let bold = !!row?.font?.bold, filled = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  row?.eachCell?.({ includeEmpty: false }, (c: any) => {
    if (c.value == null || String(cellVal(c.value) ?? '').trim() === '') return;
    if (c.font?.bold) bold = true;
    const f = c.fill;
    if (f?.type === 'pattern' && f.pattern && f.pattern !== 'none') {
      const argb = String(f.fgColor?.argb ?? (f.fgColor?.theme != null ? `theme${f.fgColor.theme}` : ''));
      const hex = /^[0-9A-F]{8}$/i.test(argb) ? argb.slice(2) : /^[0-9A-F]{6}$/i.test(argb) ? argb : '';
      const light = hex ? [0, 2, 4].every((i) => parseInt(hex.slice(i, i + 2), 16) >= 0xee) : false; // zebra stripes are not headings
      if (argb && !light && argb !== 'theme0' && argb !== 'theme1') filled = true;
    }
  });
  return { bold, filled };
}

function readRows({ ws, row, cols, headers, rawHeaders }: { ws: { rowCount: number; getRow: (r: number) => { values: unknown } }; row: number; cols: Partial<Record<ImportField, number>>; headers: string[]; rawHeaders: string[] }): ImportRow[] {
  const rows: ImportRow[] = [];
  const used = new Set(Object.values(cols));
  const extraCols = headers.map((h, i) => i).filter((i) => headers[i] && !used.has(i) && !IGNORE_HEADER.test(headers[i]));
  // If almost every row is highlighted the styling means nothing, so ignore it.
  let filledRows = 0, total = 0;
  for (let r = row + 1; r <= ws.rowCount; r++) {
    const st = styleOf(ws.getRow(r));
    if (Array.from(ws.getRow(r).values as unknown[]).some((v) => v != null && String(cellVal(v) ?? '').trim() !== '')) { total++; if (st.bold || st.filled) filledRows++; }
  }
  const useStyle = total > 0 && filledRows / total < 0.6;
  const msLayout = isMsProjectLayout(headers);
  let curSection: string | null = null;
  for (let r = row + 1; r <= ws.rowCount; r++) {
    const raw = Array.from(ws.getRow(r).values as unknown[]).slice(1).map(cellVal);
    if (!raw.some((v) => v != null && String(v).trim() !== '')) continue;
    const values: ImportRow['values'] = {};
    for (const [f, i] of Object.entries(cols) as [ImportField, number][]) {
      const v = raw[i];
      if (v == null || v === '') continue;
      if (f.endsWith('Date')) values[f] = parseAnyDate(v);
      else if (f === 'progressPercent' && typeof v === 'string' && /^\s*n\s*\/?\s*a\s*$/i.test(v)) (values as Record<string, unknown>)[f] = 'NA'; // not applicable
      else if (f === 'progressPercent' && typeof v === 'string' && /^(completed?|done|finished|closed)$/i.test(v.trim())) values[f] = 100;
      else if (f === 'progressPercent' && typeof v === 'string' && /^(not\s*started|pending|yet to start|nil|-)$/i.test(v.trim())) values[f] = 0;
      else if (f === 'plannedDuration' || f === 'actualDuration' || f === 'progressPercent') {
        const n = typeof v === 'number' ? v : Number(String(v).replace(/[%,\s]/g, ''));
        // Durations with a part day (5.4) count as a full day (6).
        values[f] = !Number.isFinite(n) ? null : f === 'progressPercent' ? n : Math.ceil(n - 1e-9);
      } else if (f === 'extra') continue;
      else values[f] = v instanceof Date ? fmt(parseAnyDate(v)) : String(v).trim();
    }
    // Every other filled column from the sheet is kept, e.g. "Vendor: ABC | Location: Block 3".
    const extra = extraCols.map((i) => [rawHeaders[i], raw[i]] as const).filter(([, v]) => v != null && String(v).trim() !== '')
      .map(([h, v]) => `${h}: ${v instanceof Date ? fmt(parseAnyDate(v)) : String(v).trim()}`).join(' | ');
    if (extra) values.extra = extra;
    if (!values.activityId && !values.activityName) continue;
    // MS Project summary rows are found after reading (dropMsProjectSummaries), not by their names.
    let h = msLayout ? null : headingOf(String(values.activityId ?? ''), String(values.activityName ?? ''));
    // "SECTION 1: LAND AND SITE DEVELOPMENT (9 Activities)" with no dates or durations = a section title row.
    if (!h && !values.plannedStartDate && !values.plannedEndDate && values.plannedDuration == null) {
      const titled = numberedSection(String(values.activityName ?? values.activityId ?? ''));
      if (titled) h = { section: sectionOf(titled) ?? titled };
    }
    if (!h && useStyle && !/^[A-Za-z]{2,6}-\d+/.test(String(values.activityId ?? '').trim())) {
      const st = styleOf(ws.getRow(r));
      const hasDates = !!(values.plannedStartDate || values.plannedEndDate);
      // Highlighted row = section heading (bold rows even with summary dates; coloured rows only when they have no dates).
      if (st.bold || (st.filled && !hasDates)) {
        const text = String(values.activityName ?? values.activityId ?? raw.find((v) => typeof v === 'string' && v.trim()) ?? '').trim();
        const clean = text.replace(/^[\s\dA-Za-z]{0,3}[.)\-:]\s+/, '').replace(/\s*[-–:(]?\s*\d+\s*(working\s*)?(days?|d)\)?\s*$/i, '').trim();
        if (clean) h = { section: sectionOf(clean) ?? clean };
      }
    }
    if (h) {
      if (h.section) curSection = h.section;
      continue; // skip section headings and their total-days rows
    }
    // Section = the sheet's own Section column or highlighted heading (matched to a website section when the names agree).
    const own = values.section ? sectionOf(String(values.section)) ?? String(values.section).trim() : null;
    if (own) values.section = own;
    else if (curSection) values.section = curSection;
    else delete values.section;
    const match = matchToMaster({ activityId: String(values.activityId ?? ''), activityName: String(values.activityName ?? '') });
    rows.push({ rowNo: r, values, match, decision: match ? match.activityId : 'CUSTOM' });
  }
  return isMsProjectLayout(headers) ? dropMsProjectSummaries(rows) : rows;
}

/** Section for an MS Project summary row ("Land", "Site Execution", "CEIG Approvals", ...), or null. */
function msSectionOf(name: string): string | null {
  const t = name.toLowerCase();
  const byWord = (re: RegExp) => SECTION_NAMES.find((n) => re.test(n.toLowerCase())) ?? null;
  if (/^land\b/.test(t)) return byWord(/^land/);
  if (/ceig|statutory/.test(t)) return byWord(/statutory|ceig/);
  if (/synchron|commission/.test(t)) return byWord(/synchron/);
  if (/discom|tangedco|nces|grid/.test(t)) return byWord(/grid/);
  return sectionOf(name);
}

/**
 * MS Project files list summary rows (the project, "Land", "Engineering", "Site Execution", ...) between the
 * tasks. A summary row spans exactly from the earliest start to the latest finish of the rows below it, on both
 * the baseline and the scheduled dates (no single row below it has its exact dates), and its name is not an
 * exact activity name. Summary rows are not
 * activities: they are left out, and their name gives the section of new activities below them.
 */
function dropMsProjectSummaries(rows: ImportRow[]): ImportRow[] {
  const d = (r: ImportRow, k: ImportField) => (isValidIso(r.values[k]) ? (r.values[k] as string) : null);
  const spans = (i: number, a: ImportField, b: ImportField) => {
    const ps = d(rows[i], a), pe = d(rows[i], b);
    if (!ps || !pe) return null;
    const kids: ImportRow[] = [];
    for (const q of rows.slice(i + 1)) {
      const qs = d(q, a), qe = d(q, b);
      if (!qs || !qe) continue;
      if (qs < ps || qe > pe) break;
      kids.push(q);
    }
    // A task followed by a twin with the same dates is not a summary: a summary is never matched by one child.
    if (kids.length < 2 || kids.some((q) => d(q, a) === ps && d(q, b) === pe)) return false;
    const lo = kids.map((q) => d(q, a)!).sort()[0], hi = kids.map((q) => d(q, b)!).sort().pop();
    return lo === ps && hi === pe && kids.some((q) => d(q, a)! > ps || d(q, b)! < pe);
  };
  const out: ImportRow[] = [];
  let section: string | null = null;
  rows.forEach((r, i) => {
    const exactName = r.match && r.match.method !== 'fuzzy';
    const plan = spans(i, 'plannedStartDate', 'plannedEndDate');
    const act = spans(i, 'actualStartDate', 'actualEndDate');
    if (!exactName && plan && act !== false) {
      section = msSectionOf(String(r.values.activityName ?? '')) ?? section;
      return;
    }
    if (section) r.values.section = section;
    out.push(r);
  });
  return out;
}

export async function parseExcel(file: File): Promise<ParsedImport> {
  const ExcelJS = (await import('exceljs')).default;
  const buf = await file.arrayBuffer();
  let wb: InstanceType<typeof ExcelJS.Workbook>;
  if (file.name.toLowerCase().endsWith('.csv')) {
    wb = new ExcelJS.Workbook();
    const text = new TextDecoder().decode(buf);
    const ws = wb.addWorksheet('CSV');
    text.split(/\r?\n/).filter(Boolean).forEach((line) => ws.addRow(line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'))));
  } else {
    // Files with logos, shapes, charts or text boxes can crash ExcelJS; loadXlsx reads the cells anyway.
    wb = await loadXlsx(ExcelJS, buf);
  }
  // Find the header row on every sheet, read its rows, and keep the sheet with the most activities.
  type Cand = { ws: (typeof wb.worksheets)[number]; row: number; cols: Partial<Record<ImportField, number>>; headers: string[]; rawHeaders: string[] };
  let best: (Cand & { rows: ImportRow[] }) | null = null;
  let anyHeader = false;
  for (const ws of wb.worksheets) {
    let cand: Cand | null = null;
    let candScore = 0;
    for (let r = 1; r <= Math.min(30, ws.rowCount); r++) {
      const rawVals = Array.from(ws.getRow(r).values as unknown[]).slice(1).map((v) => String(cellVal(v) ?? '').trim()); // Array.from fills empty cells
      const vals = rawVals.map(norm);
      const cols = mapHeaders(vals);
      if (cols.activityName == null && cols.activityId == null) continue;
      const score = Object.keys(cols).length + 3;
      if (Object.keys(cols).length >= 2 && score > candScore) { cand = { ws, row: r, cols, headers: vals, rawHeaders: rawVals }; candScore = score; }
    }
    if (!cand) continue;
    anyHeader = true;
    const rows = readRows(cand);
    if (!best || rows.length > best.rows.length) best = { ...cand, rows };
  }
  if (!best) throw new Error(anyHeader ? 'No activity rows found under the header.' : 'Could not find a header row. Include columns such as "Activity ID", "Activity Name", "Planned Start", "Planned End", "Progress %".');
  const { ws, row, cols, headers, rows } = best;
  if (!rows.length) throw new Error(`Sheet "${ws.name}" has a header row (row ${row}) but no activity rows below it.`);
  // Fractions (0–1) → percent
  const prog = rows.map((r) => r.values.progressPercent).filter((v): v is number => typeof v === 'number');
  const allFractions = prog.length > 0 && prog.every((v) => v <= 1);
  rows.forEach((r) => {
    const v = r.values.progressPercent;
    // Percent-formatted Excel cells arrive as fractions (0.75 = 75%).
    if (typeof v === 'number' && (allFractions || (v > 0 && v < 1))) r.values.progressPercent = Math.round(v * 1000) / 10;
  });
  return { sheetName: ws.name, headerRow: row, columns: cols, headers, rows };
}

export function downloadBlob(data: BlobPart, name: string, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Import template = this project's Master Schedule: the same sections, in the same order, with every activity
 * in each section, and the schedule columns from S.No. to Progress %. Edit it and import it back.
 */
export async function downloadTemplate(projectName: string, acts: Activity[]) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Master Schedule', { views: [{ state: 'frozen', ySplit: 2, xSplit: 3 }] });
  const COLS = [
    { h: 'S.No.', w: 7 }, { h: 'Activity ID', w: 12 }, { h: 'Activity Name', w: 52 },
    { h: 'Planned Duration', w: 11 }, { h: 'Planned Start Date', w: 13 }, { h: 'Planned End Date', w: 13 },
    { h: 'Actual Duration', w: 11 }, { h: 'Actual Start Date', w: 13 }, { h: 'Actual End Date', w: 13 }, { h: 'Progress %', w: 11 },
  ];
  const N = COLS.length;
  COLS.forEach((c, i) => (ws.getColumn(i + 1).width = c.w));
  const border = { style: 'thin' as const, color: { argb: 'FFCBD5E1' } };
  const box = { top: border, left: border, bottom: border, right: border };
  const argb = (hex: string) => 'FF' + hex.replace('#', '').toUpperCase();
  const light = (hex: string, k = 0.8) => {
    const n = parseInt(hex.replace('#', ''), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * k));
    return 'FF' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  };

  // Title row
  ws.mergeCells(1, 1, 1, N);
  const t = ws.getCell(1, 1);
  t.value = `${projectName} - Master Schedule import template (${acts.length} activities)`;
  t.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  t.alignment = { vertical: 'middle' };
  ws.getRow(1).height = 24;
  // Column headings (planned = gold, actual = cyan, progress = green, like the Master Schedule page)
  const head = ws.getRow(2);
  COLS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.h;
    cell.font = { bold: true, color: { argb: 'FF0B1220' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i >= 3 && i <= 5 ? 'FFFCD34D' : i >= 6 && i <= 8 ? 'FF67E8F9' : i === 9 ? 'FF6EE7B7' : 'FFE2E8F0' } };
    cell.alignment = { horizontal: i === 2 ? 'left' : 'center', vertical: 'middle', wrapText: true };
    cell.border = box;
  });
  head.height = 32;

  const sections = orderSections(acts.map((a) => a.section));
  const colors = sectionColorMap(sections);
  sections.forEach((sec, si) => {
    const list = acts.filter((a) => a.section === sec).sort((a, b) => a.sNo - b.sNo);
    const color = colors.get(sec) ?? '#64748b';
    // Section heading row (the importer reads it as the section for the rows below it)
    const hr = ws.addRow([]);
    hr.getCell(3).value = `SECTION ${si + 1}: ${sec} (${list.length} activities)`;
    for (let c = 1; c <= N; c++) {
      const cell = hr.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: light(color, 0.72) } };
      cell.font = { bold: true, color: { argb: 'FF0B1220' } };
      cell.border = { top: { style: 'thin', color: { argb: argb(color) } }, bottom: { style: 'thin', color: { argb: argb(color) } } };
    }
    hr.getCell(1).border = { ...hr.getCell(1).border, left: { style: 'thick', color: { argb: argb(color) } } };
    hr.height = 20;
    for (const a of list) {
      const r = ws.addRow([
        a.sNo, a.activityId, a.activityName,
        a.isMilestone ? 0 : a.plannedDuration, fmt(a.plannedStartDate), fmt(a.plannedEndDate),
        a.actualDuration ?? '', a.actualStartDate ? fmt(a.actualStartDate) : '', a.actualEndDate ? fmt(a.actualEndDate) : '',
        Number(a.progressPercent) || 0,
      ]);
      for (let c = 1; c <= N; c++) {
        const cell = r.getCell(c);
        cell.border = box;
        cell.alignment = { horizontal: c === 3 ? 'left' : 'center', vertical: 'middle' };
      }
      r.getCell(1).border = { ...box, left: { style: 'thick', color: { argb: argb(color) } } };
    }
  });
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: N } };

  const notes = wb.addWorksheet('How to use');
  [
    'SWELECT Master Schedule import template',
    `This file lists every activity of ${projectName} section by section, in the same order as the Master Schedule page.`,
    'Edit the dates, durations and Progress %, then use Import Excel File on the Master Schedule page.',
    'Dates: DD-MM-YYYY. Duration: working days (Sundays included; gazetted holidays excluded).',
    'Planned: the Planned Start Date and Planned Duration are kept and the Planned End Date is worked out from them.',
    'Actual: actual dates are kept as entered; the Actual Duration is counted from them.',
    'Keep the Activity ID so each row updates the right activity. New rows without an ID are added as new activities under the section heading above them.',
    'Section heading rows ("SECTION 1: ...") set the section for the rows below them. Do not delete them.',
  ].forEach((x, i) => (notes.getCell(`A${i + 1}`).value = x));
  notes.getColumn(1).width = 120;
  notes.getRow(1).font = { bold: true, size: 14 };
  downloadBlob(await wb.xlsx.writeBuffer(), `${projectName.replace(/[^\w-]+/g, '_')}_master_schedule_template.xlsx`);
}
