'use client';
// Customer presentation (PowerPoint, white slides) of the open project, built in the browser from the same data and
// chart drawings as the dashboard, the PDF report and the page downloads:
//   1 title · 2 project at a glance · 3 overall S-curve + activity status · 4 section-wise S-curves
//   5 section-wise progress (planned vs actual) · 6 section status (completed / ongoing / not started)
//   7 last two weeks work · 8 manpower (when the account sees Manpower and there are entries)
//   9 contractors & payments (only for accounts that see Contractor & Payments) · 10 critical activities · 11 road to COD
//   then the project's Excel download (all pages), every sheet converted to slides (excelToPptx)
import type PptxGenJS from 'pptxgenjs';
import { fmt } from './calendar';
import type { PageExportDeps } from './pageExport';
import { buildProjectSCurve, buildTimePhasedSCurve, type SCurveOptions } from './scurve';
import { chartPoints } from './scurveView';
import { sectionColorMap, trimCurve } from './sectionColors';
import { sectionStatusRows, sharePct } from './sectionStatus';
import { weekWork } from './weekWork';
import { criticalView } from './critical';
import { siteSCurvePng, weekBarsPng, type WeekRow } from './reportCharts';
import { fileSafe } from './pdfKit';
import { isPlanned } from './schedule';
import type { Activity } from './types';

type Slide = PptxGenJS.Slide;
const W = 13.333, M = 0.5, CW = W - 2 * M, TOP = 1.2, BOT = 6.95, CH = BOT - TOP;
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const PX = 96;
/** Excel sheets not repeated as slides: the Gantt table and the section sheets list the same activities as "All Activities". */
const SKIP_SHEETS = /^(Gantt Chart|S\d+ .*)$/;
const HEX = {
  ink: '0F172A', body: '334155', mute: '64748B', line: 'E2E8F0', soft: 'F8FAFC', white: 'FFFFFF',
  emerald: '10B981', green: '059669', blue: '3B82F6', dblue: '2563EB', plan: '2F80ED', act: 'FBBF24', cyan: '0891B2',
  rose: 'F43F5E', drose: 'E11D48', violet: '9333EA', amber: 'F59E0B', brown: 'B45309', slate: '64748B',
};
const STATUS: [string, string][] = [['Completed', HEX.emerald], ['In Progress', HEX.blue], ['Not Started', HEX.slate], ['Delayed', HEX.rose], ['On Hold', HEX.amber]];
const SEC_STATUS = { done: HEX.emerald, ongoing: HEX.amber, notStarted: HEX.slate };
const pct = (v: number, d = 2) => `${v.toFixed(d)}%`;
const hex = (c: string) => c.replace('#', '').toUpperCase().slice(0, 6);
const img = (dataUrl: string) => dataUrl.replace(/^data:/, '');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function dataUrl(path: string): Promise<string | null> {
  try {
    const b = await (await fetch(path)).blob();
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => res(null); r.readAsDataURL(b); });
  } catch { return null; }
}

/** ₹ short form: ₹950, ₹12k, ₹1.25L, ₹2.4Cr */
function inr(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  const f = (n: number, d: number) => n.toLocaleString('en-IN', { maximumFractionDigits: d });
  if (a < 1000) return `${s}₹${f(Math.round(a), 0)}`;
  if (a < 1e5) return `${s}₹${f(a / 1e3, 0)}k`;
  if (a < 1e7) return `${s}₹${f(a / 1e5, 2)}L`;
  return `${s}₹${f(a / 1e7, 2)}Cr`;
}

export interface PptOptions { file?: string }

/** Download the customer presentation of the open project. Returns the list of slides made. */
export async function exportPptx(d: PageExportDeps, o: PptOptions = {}): Promise<string> {
  const x = d.report;
  if (!x || !d.project) throw new Error('Open a project first');
  const { default: Pptx } = await import('pptxgenjs');
  const pres = new Pptx();
  pres.layout = 'LAYOUT_WIDE';
  pres.theme = { headFontFace: 'Arial', bodyFontFace: 'Calibri' };
  const p = x.project, k = x.kpis, today = x.today;
  pres.title = `${p.name} - Customer Progress Review`;
  pres.author = 'SWELECT Energy Systems Limited';
  pres.company = 'SWELECT Energy Systems Limited';
  const [logo, photo] = await Promise.all([dataUrl('/swelect-logo.png'), dataUrl('/solar-farm.jpg')]);
  const place = [p.village, p.district, p.state].filter(Boolean).join(', ');
  const foot = `SWELECT Energy Systems Limited  ·  ${p.name}  ·  Data date ${fmt(today)}`;

  pres.defineSlideMaster({
    title: 'SW_CONTENT', background: { color: HEX.white },
    objects: [
      { placeholder: { options: { name: 'title', type: 'title', x: M, y: 0.3, w: 10.6, h: 0.7, fontSize: 28, bold: true, color: HEX.ink, align: 'left', valign: 'middle', margin: 0 }, text: '' } },
      ...(logo ? [{ image: { x: W - M - 1.6, y: 0.36, w: 1.6, h: 0.46, data: img(logo) } }] : []),
      { line: { x: M, y: 7.02, w: CW, h: 0, line: { color: HEX.line, width: 0.75 } } },
      { text: { text: foot, options: { x: M, y: 7.08, w: 10.5, h: 0.28, fontSize: 9, color: HEX.mute, margin: 0 } } },
    ],
    slideNumber: { x: W - M - 0.6, y: 7.08, w: 0.6, h: 0.28, fontSize: 9, color: HEX.mute, align: 'right' },
  });

  // ── helpers ───────────────────────────────────────────────────────────
  const slide = (title: string, notes?: string) => { const s = pres.addSlide({ masterName: 'SW_CONTENT' }); s.addText(title, { placeholder: 'title' }); if (notes) s.addNotes(notes); return s; };
  const txt = (s: Slide, text: string | PptxGenJS.TextProps[], opt: PptxGenJS.TextPropsOptions) => s.addText(text, { isTextBox: true, margin: 0, fontFace: 'Calibri', color: HEX.ink, ...opt });
  const panel = (s: Slide, px: number, py: number, pw: number, ph: number, name: string, fill = HEX.white) =>
    s.addShape(pres.ShapeType.roundRect, { x: px, y: py, w: pw, h: ph, rectRadius: 0.08, fill: { color: fill }, line: { color: HEX.line, width: 0.75 }, objectName: name });
  const tile = (s: Slide, tx: number, ty: number, tw: number, th: number, label: string, value: string, color: string, sub?: string) => {
    panel(s, tx, ty, tw, th, `Tile ${label}`, HEX.soft);
    txt(s, label.toUpperCase(), { x: tx + 0.18, y: ty + 0.14, w: tw - 0.36, h: 0.26, fontSize: 10, bold: true, color: HEX.mute, charSpacing: 1 });
    txt(s, value, { x: tx + 0.18, y: ty + 0.42, w: tw - 0.36, h: Math.min(0.56, th - 0.5), fontSize: th < 1.2 ? 20 : 24, bold: true, color, fontFace: 'Arial', valign: 'middle', fit: 'shrink' });
    if (sub && th >= 1.2) txt(s, sub, { x: tx + 0.18, y: ty + 1.0, w: tw - 0.36, h: th - 1.08, fontSize: 11, color: HEX.mute, valign: 'top' });
  };
  const picture = (s: Slide, url: string, bx: number, by: number, bw: number, bh: number, ratio: number, name: string) => {
    let w = bw, h = bw / ratio;
    if (h > bh) { h = bh; w = bh * ratio; }
    s.addImage({ data: img(url), x: bx + (bw - w) / 2, y: by + (bh - h) / 2, w, h, altText: name, objectName: name });
  };
  const head = (cols: string[], right: number[] = []) => cols.map((t, j) => ({ text: t, options: { bold: true, color: HEX.mute, fill: { color: 'F1F5F9' }, fontSize: 10.5, align: (right.includes(j) ? 'right' : 'left') as PptxGenJS.HAlign } }));
  const cell = (t: string, i: number, o: Partial<PptxGenJS.TableCellProps> = {}) => ({ text: t, options: { fontSize: 10.5, color: HEX.body, fill: { color: i % 2 ? HEX.white : HEX.soft }, ...o } });
  const tableOpts = (tx: number, ty: number, tw: number, colW: number[], rowH: number): PptxGenJS.TableProps => ({ x: tx, y: ty, w: tw, colW, rowH, border: { type: 'solid', pt: 0.5, color: HEX.line }, valign: 'middle', margin: [0.03, 0.08, 0.03, 0.08], fontFace: 'Calibri' });
  const chartText = { catAxisLabelFontFace: 'Calibri', valAxisLabelFontFace: 'Calibri', dataLabelFontFace: 'Calibri', legendFontFace: 'Calibri', titleFontFace: 'Calibri',
    catAxisLabelColor: HEX.mute, valAxisLabelColor: HEX.mute, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10, dataLabelFontSize: 9, dataLabelColor: HEX.ink, legendFontSize: 10, legendColor: HEX.body };

  // ── data (same engine and options as the dashboard) ──────────────────
  const scOpts: SCurveOptions = { cal: x.cal, today, hint: (a) => x.an.byId.get(a.activityId) };
  const sc = buildProjectSCurve(x.project, x.activities, scOpts);
  const secKeys = x.sections.map((s) => s.key);
  const colors = sectionColorMap(secKeys);
  const secs = x.sections.map((s, i) => {
    const acts = x.activities.filter((a) => a.section === s.key);
    const r = buildTimePhasedSCurve(acts, scOpts);
    return { s, i, acts, r, color: hex(colors.get(s.key) ?? '#10b981'), curve: trimCurve(r.points) };
  });
  const fcDelay = sc.forecastDate > sc.baselineTarget ? x.cal.workingDiff(sc.baselineTarget, sc.forecastDate) : 0;
  const made: string[] = [];

  // 1 ─ Title ──────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide();
    s.background = { color: HEX.white };
    s.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 7.9, h: 7.5, fill: { color: 'F1F5F9' }, line: { color: 'F1F5F9' }, objectName: 'Title band' });
    txt(s, 'CUSTOMER PROGRESS REVIEW', { x: 0.7, y: 1.45, w: 6.6, h: 0.35, fontSize: 13, bold: true, color: HEX.green, charSpacing: 2 });
    txt(s, p.name, { x: 0.7, y: 1.9, w: 6.8, h: 1.9, fontSize: 34, bold: true, fontFace: 'Arial', valign: 'top', fit: 'shrink' });
    txt(s, [
      { text: `${p.capacityMw} MW ${p.projectType}`, options: { breakLine: true } },
      { text: place || 'Location not set', options: { breakLine: true } },
      { text: `${p.projectCode ? `Project ID ${p.projectCode}  ·  ` : ''}Data date ${fmt(today)}` },
    ], { x: 0.7, y: 4.0, w: 6.8, h: 1.2, fontSize: 16, color: HEX.body, valign: 'top', paraSpaceAfter: 4 });
    txt(s, 'Prepared by SWELECT Energy Systems Limited from the SWELECT Project Control schedule', { x: 0.7, y: 6.55, w: 6.8, h: 0.35, fontSize: 11, color: HEX.mute });
    if (logo) s.addImage({ data: img(logo), x: 8.55, y: 0.85, w: 4.1, h: 1.19, objectName: 'SWELECT logo' });
    if (photo) s.addImage({ data: img(photo), x: 8.55, y: 2.45, w: 4.1, h: 3.1, objectName: 'Solar plant photo', altText: 'Solar plant (illustration)' });
    s.addNotes(`Progress review of ${p.name} as on ${fmt(today)}: overall and section-wise progress, the last two weeks, site manpower, contractors and the road to commissioning. All figures come from the SWELECT Project Control app.`);
    made.push('title');
  }

  // 2 ─ Project at a glance ────────────────────────────────────────────────
  {
    const s = slide('Project at a glance', `Overall progress ${pct(sc.actualToday)} against ${pct(sc.plannedToday)} planned; ${k.completed} of ${k.total} activities complete. Forecast finish ${fmt(sc.forecastDate)}${sc.expectedCod ? `, expected COD ${fmt(sc.expectedCod)}` : ''}.`);
    panel(s, M, TOP, 5.7, CH, 'Project facts', HEX.soft);
    const health = x.report.health, hc = health === 'On Track' ? HEX.green : health === 'At Risk' ? HEX.amber : HEX.drose;
    const facts: [string, string, string?][] = [
      ['Capacity', `${p.capacityMw} MW`], ['Type', p.projectType || '—'], ['Location', place || '—'], ['Project ID', p.projectCode || '—'],
      ['Timeline', `${fmt(p.plannedStartDate)} to ${fmt(sc.baselineTarget)}`], ['Duration', `${x.cal.countWorking(p.plannedStartDate, p.plannedEndDate)} working days · ${k.total} activities`],
      ['Expected COD', sc.expectedCod ? fmt(sc.expectedCod) : '—', HEX.violet], ['Project health', health, hc],
    ];
    const rh = (CH - 0.4) / facts.length;
    facts.forEach(([l, v, c], i) => {
      txt(s, l, { x: M + 0.25, y: TOP + 0.2 + i * rh, w: 1.75, h: rh, fontSize: 13, color: HEX.mute, valign: 'middle' });
      txt(s, v, { x: M + 2.0, y: TOP + 0.2 + i * rh, w: 3.55, h: rh, fontSize: 14, bold: true, color: c ?? HEX.ink, valign: 'middle', fit: 'shrink' });
    });
    const tx0 = M + 5.95, tw = (W - M - tx0 - 0.25) / 2, th = (CH - 2 * 0.22) / 3;
    const tiles: [string, string, string, string?][] = [
      ['Overall progress', pct(sc.actualToday), HEX.green, 'actual, weighted'], ['Planned progress', pct(sc.plannedToday), HEX.dblue, 'as per baseline, today'],
      ['Schedule variance', `${sc.variance > 0 ? '+' : ''}${sc.variance.toFixed(2)} pp`, sc.variance < -0.005 ? HEX.drose : HEX.green, 'actual minus planned'],
      ['Activities completed', `${k.completed} / ${k.total}`, HEX.green, `${k.delayed} delayed · ${k.onHold} on hold`],
      ['Forecast finish', fmt(sc.forecastDate), fcDelay > 0 ? HEX.drose : HEX.green, fcDelay > 0 ? `+${fcDelay} working days` : 'on / ahead of plan'],
      ['Working days left', String(k.workingDaysRemaining), HEX.brown, `planned finish ${fmt(sc.baselineTarget)}`],
    ];
    tiles.forEach(([l, v, c, sub], i) => tile(s, tx0 + (i % 2) * (tw + 0.25), TOP + Math.floor(i / 2) * (th + 0.22), tw, th, l, v, c, sub));
    made.push('glance');
  }

  // 3 ─ Overall S-curve + activity status ──────────────────────────────────
  {
    const s = slide('Overall S-curve progression', `Blue: planned baseline. Green: actual earned. Dashed green: forecast. Vertical lines: Today, Planned COD${sc.expectedCod ? ' and Expected COD' : ''}. Actual ${pct(sc.actualToday)} against ${pct(sc.plannedToday)} planned.`);
    const lw = 8.55;
    panel(s, M, TOP, lw, CH, 'S-curve panel');
    txt(s, [
      { text: 'Baseline target ', options: { color: HEX.mute } }, { text: fmt(sc.baselineTarget), options: { bold: true, color: HEX.brown } },
      { text: '   |   Forecast ', options: { color: HEX.mute } }, { text: fmt(sc.forecastDate), options: { bold: true, color: sc.forecastDate > sc.baselineTarget ? HEX.drose : HEX.green } },
      ...(sc.expectedCod ? [{ text: '   |   Expected COD ', options: { color: HEX.mute } }, { text: fmt(sc.expectedCod), options: { bold: true, color: HEX.violet } }] : []),
    ], { x: M + 0.25, y: TOP + 0.15, w: lw - 0.5, h: 0.35, fontSize: 12 });
    const pts = chartPoints(sc.points, { mode: 'week', today, baseline: sc.baselineTarget, expectedCod: sc.expectedCod, plannedCod: sc.plannedCod });
    const cw = lw - 0.3, chh = CH - 0.65;
    s.addImage({ data: img(siteSCurvePng(pts, { width: cw * PX, height: chh * PX, today, baseline: sc.baselineTarget, forecast: sc.forecastDate, expectedCod: sc.expectedCod, plannedCod: sc.plannedCod })), x: M + 0.15, y: TOP + 0.55, w: cw, h: chh, objectName: 'Overall S-curve', altText: 'Overall project S-curve: planned, actual and forecast' });
    const rx = M + lw + 0.25, rw = W - M - rx;
    panel(s, rx, TOP, rw, CH, 'Activity status panel');
    txt(s, 'Activity status', { x: rx + 0.2, y: TOP + 0.15, w: rw - 0.4, h: 0.35, fontSize: 14, bold: true });
    txt(s, `${k.total} activities`, { x: rx + 0.2, y: TOP + 0.48, w: rw - 0.4, h: 0.28, fontSize: 11, color: HEX.mute });
    const counts: Record<string, number> = { Completed: k.completed, 'In Progress': k.inProgress, 'Not Started': k.notStarted, Delayed: k.delayed, 'On Hold': k.onHold };
    const st = STATUS.filter(([n]) => counts[n] > 0);
    s.addChart(pres.ChartType.doughnut, [{ name: 'Activities', labels: st.map(([n]) => n), values: st.map(([n]) => counts[n]) }], {
      x: rx + 0.2, y: TOP + 0.8, w: rw - 0.4, h: 2.9, holeSize: 62, chartColors: st.map(([, c]) => c), showLegend: false, showValue: true, showPercent: false, ...chartText, dataLabelColor: HEX.white, dataLabelFontSize: 11, dataLabelFontBold: true, objectName: 'Activity status chart' });
    txt(s, pct(sc.actualToday), { x: rx + 0.2, y: TOP + 2.0, w: rw - 0.4, h: 0.4, fontSize: 18, bold: true, align: 'center', fontFace: 'Arial' });
    txt(s, 'complete', { x: rx + 0.2, y: TOP + 2.38, w: rw - 0.4, h: 0.25, fontSize: 10, color: HEX.mute, align: 'center' });
    STATUS.forEach(([n, c], i) => {
      const ly = TOP + 3.9 + i * 0.34;
      s.addShape(pres.ShapeType.rect, { x: rx + 0.3, y: ly + 0.08, w: 0.16, h: 0.16, fill: { color: c }, line: { color: c }, objectName: `Legend ${n}` });
      txt(s, n, { x: rx + 0.56, y: ly, w: 2.2, h: 0.32, fontSize: 12, color: HEX.body, valign: 'middle' });
      txt(s, String(counts[n]), { x: rx + rw - 1.1, y: ly, w: 0.8, h: 0.32, fontSize: 12, bold: true, align: 'right', valign: 'middle' });
    });
    made.push('S-curve');
  }

  // 4 ─ Section-wise S-curves (6 per slide, large enough to read) ─────────────
  chunk(secs, 6).forEach((group, gi, all) => {
    const s = slide(`Section-wise S-curves${all.length > 1 ? ` (${gi + 1}/${all.length})` : ''}`, 'Each chart is one section: planned baseline (blue), actual earned (green), forecast (dashed). Under the title: planned and actual % today and the forecast finish.');
    // same card size on every slide: 3 × 2 when the project has more than four sections
    const many = secs.length > 4, cols = many ? 3 : Math.min(2, secs.length), rows = many ? 2 : Math.ceil(group.length / cols), gap = 0.2;
    const cw = (CW - gap * (cols - 1)) / cols, chh = (CH - gap * (rows - 1)) / rows;
    group.forEach(({ s: g, i, r, color, curve }, j) => {
      const cx = M + (j % cols) * (cw + gap), cy = TOP + Math.floor(j / cols) * (chh + gap);
      panel(s, cx, cy, cw, chh, `Section ${i + 1}`);
      s.addShape(pres.ShapeType.roundRect, { x: cx + 0.12, y: cy + 0.1, w: 0.3, h: 0.26, rectRadius: 0.05, fill: { color }, line: { color }, objectName: `Section ${i + 1} number` });
      txt(s, String(i + 1), { x: cx + 0.12, y: cy + 0.1, w: 0.3, h: 0.26, fontSize: 11, bold: true, color: HEX.white, align: 'center', valign: 'middle' });
      txt(s, cut(g.key, cols === 3 ? 40 : 60), { x: cx + 0.5, y: cy + 0.08, w: cw - 0.6, h: 0.3, fontSize: 11.5, bold: true, color, valign: 'middle' });
      const late = r.forecastDate > r.baselineTarget;
      txt(s, [
        { text: 'Planned ', options: { color: HEX.mute } }, { text: pct(r.plannedToday, 1), options: { bold: true, color: HEX.dblue } },
        { text: '  ·  Actual ', options: { color: HEX.mute } }, { text: pct(r.actualToday, 1), options: { bold: true, color: HEX.green } },
        { text: '  ·  Forecast ', options: { color: HEX.mute } }, { text: fmt(r.forecastDate), options: { bold: true, color: late ? HEX.drose : HEX.green } },
      ], { x: cx + 0.15, y: cy + 0.4, w: cw - 0.3, h: 0.24, fontSize: 9.5 });
      const iw = cw - 0.16, ih = chh - 0.72, up = 1.2; // drawn 1.2x larger, so the plot keeps its room next to the labels
      const pts = chartPoints(curve, { mode: 'week', today, baseline: r.baselineTarget, expectedCod: r.expectedCod });
      s.addImage({ data: img(siteSCurvePng(pts, { width: iw * PX * up, height: ih * PX * up, today, baseline: r.baselineTarget, forecast: r.forecastDate, expectedCod: r.expectedCod, compact: true })), x: cx + 0.08, y: cy + 0.66, w: iw, h: ih, objectName: `Section ${i + 1} S-curve`, altText: `S-curve: ${g.key}` });
    });
  });
  made.push('section S-curves');

  // 5 ─ Section-wise progress, planned vs actual ───────────────────────────
  {
    const s = slide('Section-wise progress: planned vs actual', 'Blue: planned % to date. Yellow: actual %. The table gives activities done, the variance and the forecast finish of each section; red forecast = later than the planned finish.');
    const lw = 7.55;
    panel(s, M, TOP, lw, CH, 'Section progress chart panel');
    const labels = [...secs.map(({ s: g, i }) => `${i + 1}. ${cut(g.key, 30)}`), 'OVERALL PROJECT'];
    s.addChart(pres.ChartType.bar, [
      { name: 'Planned %', labels, values: [...secs.map(({ r }) => Math.round(r.plannedToday * 10) / 10), Math.round(sc.plannedToday * 10) / 10] },
      { name: 'Actual %', labels, values: [...secs.map(({ r }) => Math.round(r.actualToday * 10) / 10), Math.round(sc.actualToday * 10) / 10] },
    ], { x: M + 0.1, y: TOP + 0.1, w: lw - 0.2, h: CH - 0.2, barDir: 'bar', barGrouping: 'clustered', barGapWidthPct: 45, chartColors: [HEX.plan, HEX.act], showLegend: true, legendPos: 't',
      showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: '0.0', valAxisMinVal: 0, valAxisMaxVal: 110, valAxisMajorUnit: 25, valAxisLabelFormatCode: '0"%"', catAxisOrientation: 'maxMin' as 'minMax', // the library supports maxMin (top-to-bottom order); its types list only minMax
     
      valGridLine: { color: HEX.line, size: 0.75 }, catGridLine: { style: 'none' }, ...chartText, catAxisLabelFontSize: secs.length > 10 ? 8 : 9.5, objectName: 'Section progress chart' });
    const rx = M + lw + 0.2, rw = W - M - rx;
    const rows = [...secs.map(({ s: g, i, r }) => ({ no: String(i + 1), done: `${g.completed}/${g.total}`, v: r.actualToday - r.plannedToday, fc: r.forecastDate, late: r.forecastDate > r.baselineTarget })),
      { no: 'All', done: `${k.completed}/${k.total}`, v: sc.actualToday - sc.plannedToday, fc: sc.forecastDate, late: sc.forecastDate > sc.baselineTarget }];
    const rh = Math.min(0.42, (CH - 0.05) / (rows.length + 1));
    s.addTable([head(['No.', 'Done', 'Variance', 'Forecast'], [1, 2, 3]), ...rows.map((q, i) => [
      cell(q.no, i, { bold: true }), cell(q.done, i, { align: 'right' }),
      cell(`${q.v > 0 ? '+' : ''}${q.v.toFixed(1)} pp`, i, { align: 'right', bold: true, color: q.v < -0.005 ? HEX.drose : HEX.green }),
      cell(fmt(q.fc), i, { align: 'right', color: q.late ? HEX.drose : HEX.green }),
    ])], tableOpts(rx, TOP, rw, [0.6, 0.85, 1.15, rw - 2.6], rh));
    made.push('section progress');
  }

  // 6 ─ Section status: completed / ongoing / not started ───────────────────
  const statusRows = sectionStatusRows(x.activities, secKeys);
  chunk(statusRows.map((r, i) => ({ r, i })), 9).forEach((group, gi, all) => {
    const s = slide(`Section status: completed, ongoing, not started${all.length > 1 ? ` (${gi + 1}/${all.length})` : ''}`, 'Each ring is one section: green completed, amber ongoing, grey not started. The number in the centre is the section\'s weighted progress.');
    const cols = group.length <= 4 ? 2 : 3, rows = Math.ceil(group.length / cols), gap = 0.2;
    const cw = (CW - gap * (cols - 1)) / cols, chh = (CH - gap * (rows - 1)) / rows;
    group.forEach(({ r, i }, j) => {
      const cx = M + (j % cols) * (cw + gap), cy = TOP + Math.floor(j / cols) * (chh + gap), color = hex(colors.get(r.key) ?? '#10b981');
      panel(s, cx, cy, cw, chh, `Status ${i + 1}`);
      txt(s, `${i + 1}. ${cut(r.key, cols === 3 ? 38 : 58)}`, { x: cx + 0.15, y: cy + 0.08, w: cw - 0.3, h: 0.3, fontSize: 11.5, bold: true, color, valign: 'middle' });
      const d = Math.min(chh - 0.5, 1.55), dy = cy + 0.42 + (chh - 0.42 - d) / 2;
      const parts = [['Completed', r.done.length, SEC_STATUS.done], ['Ongoing', r.ongoing.length, SEC_STATUS.ongoing], ['Not started', r.notStarted.length, SEC_STATUS.notStarted]] as const;
      const nz = parts.filter(([, n]) => n > 0);
      if (nz.length) s.addChart(pres.ChartType.doughnut, [{ name: r.key, labels: nz.map(([l]) => l), values: nz.map(([, n]) => n) }], {
        x: cx + 0.12, y: dy, w: d, h: d, holeSize: 70, layout: { x: 0.04, y: 0.04, w: 0.92, h: 0.92 }, chartColors: nz.map(([, , c]) => c), showLegend: false, showValue: false, showPercent: false, showTitle: false, ...chartText, objectName: `Status ring ${i + 1}` });
      txt(s, pct(r.progress, 1), { x: cx + 0.12, y: dy + d / 2 - 0.15, w: d, h: 0.3, fontSize: d > 1.3 ? 13 : 11, bold: true, align: 'center', valign: 'middle', fontFace: 'Arial' });
      const lx = cx + d + 0.3, lw2 = cw - d - 0.45;
      parts.forEach(([l, n, c], q) => {
        const ly = dy + 0.12 + q * (d / 3);
        s.addShape(pres.ShapeType.rect, { x: lx, y: ly + 0.07, w: 0.14, h: 0.14, fill: { color: c }, line: { color: c }, objectName: `${l} key ${i + 1}` });
        txt(s, l, { x: lx + 0.22, y: ly, w: lw2 - 0.22, h: 0.28, fontSize: 11, color: HEX.body, valign: 'middle' });
        txt(s, `${n}/${r.total}  (${sharePct(n, r.total)}%)`, { x: lx + 0.22, y: ly, w: lw2 - 0.22, h: 0.28, fontSize: 11, bold: true, align: 'right', valign: 'middle' });
      });
    });
  });
  made.push('section status');

  // 7 ─ Last two weeks work ─────────────────────────────────────────────────
  {
    const ww = weekWork(x.activities, scOpts, secKeys, x.hist);
    const [A0, A1, A2] = ww.A, [P0, P1, P2] = ww.P;
    const dd = (v: string) => fmt(v).slice(0, 5);
    const s = slide('Last two weeks work', `Previous week ${fmt(ww.prevFrom)} to ${fmt(ww.prevTo)}: +${(A1 - A0).toFixed(2)}% achieved against +${(P1 - P0).toFixed(2)}% planned. Last week ${fmt(ww.lastFrom)} to ${fmt(today)}: +${(A2 - A1).toFixed(2)}% against +${(P2 - P1).toFixed(2)}% planned. ${ww.items.length} activities were completed, started or updated.`);
    const gap = 0.25, cw = (CW - 2 * gap) / 3, ch = 1.6;
    const week = (j: number, title: string, range: string, ach: number, plan: number, from: number, to: number, c: [number, number, number]) => {
      const cx = M + j * (cw + gap);
      panel(s, cx, TOP, cw, ch, title, HEX.soft);
      txt(s, title, { x: cx + 0.2, y: TOP + 0.12, w: cw - 1.8, h: 0.3, fontSize: 13, bold: true });
      txt(s, range, { x: cx + cw - 1.75, y: TOP + 0.12, w: 1.55, h: 0.3, fontSize: 10, color: HEX.mute, align: 'right' });
      txt(s, `${ach >= 0 ? '+' : ''}${ach.toFixed(2)}%`, { x: cx + 0.2, y: TOP + 0.45, w: 1.9, h: 0.55, fontSize: 24, bold: true, fontFace: 'Arial', color: ach + 0.005 >= plan ? HEX.green : HEX.drose, valign: 'middle' });
      txt(s, 'achieved', { x: cx + 0.2, y: TOP + 0.98, w: 1.9, h: 0.25, fontSize: 10, color: HEX.mute });
      txt(s, [{ text: `Planned +${plan.toFixed(2)}%`, options: { bold: true, color: HEX.dblue, breakLine: true } }, { text: `${from.toFixed(2)}% → ${to.toFixed(2)}%`, options: { breakLine: true } }, { text: `Completed ${c[0]} · Started ${c[1]} · Updated ${c[2]}` }],
        { x: cx + 2.05, y: TOP + 0.48, w: cw - 2.25, h: 0.95, fontSize: 10.5, color: HEX.body, align: 'right', valign: 'top' });
    };
    const cnt = (w: 'prev' | 'last') => [ww.count(w, 'Completed'), ww.count(w, 'Started'), ww.count(w, 'Updated')] as [number, number, number];
    const pv = cnt('prev'), lt = cnt('last');
    week(0, 'Previous week', `${dd(ww.prevFrom)} – ${dd(ww.prevTo)}`, A1 - A0, P1 - P0, A0, A1, pv);
    week(1, 'Last week', `${dd(ww.lastFrom)} – ${dd(today)}`, A2 - A1, P2 - P1, A1, A2, lt);
    week(2, 'Two weeks total', `${dd(ww.prevFrom)} – ${dd(today)}`, A2 - A0, P2 - P0, A0, A2, [pv[0] + lt[0], pv[1] + lt[1], pv[2] + lt[2]]);
    const by = TOP + ch + 0.2, bh = BOT - by, lw = 6.0;
    panel(s, M, by, lw, bh, 'Progress gained panel');
    txt(s, 'Progress gained by section', { x: M + 0.2, y: by + 0.1, w: lw - 0.4, h: 0.3, fontSize: 13, bold: true });
    const wrows: WeekRow[] = ww.sections.map((q) => ({ name: q.key, color: colors.get(q.key) ?? '#10b981', prev: q.prev, last: q.last }));
    const iw = lw - 0.2, ih = bh - 0.5;
    s.addImage({ data: img(weekBarsPng(wrows, { width: iw * PX, height: ih * PX, prevLabel: `Previous week (${dd(ww.prevFrom)} – ${dd(ww.prevTo)})`, lastLabel: `Last week (${dd(ww.lastFrom)} – ${dd(today)})` })), x: M + 0.1, y: by + 0.45, w: iw, h: ih, objectName: 'Progress gained chart', altText: 'Progress gained by section in the last two weeks' });
    const rx = M + lw + 0.25, rw = W - M - rx;
    const maxRows = Math.floor((bh - 0.05) / 0.34) - 1;
    const shown = ww.items.length > maxRows ? ww.items.slice(0, maxRows - 1) : ww.items;
    const kc = { Completed: HEX.green, Started: HEX.dblue, Updated: HEX.brown } as const;
    const rowsT = shown.map((it, i) => [cell(dd(it.date), i), cell(it.a.activityId, i, { bold: true }), cell(cut(it.a.activityName, 30), i), cell(it.kind, i, { bold: true, color: kc[it.kind] }), cell(it.note, i, { align: 'right' })]);
    if (ww.items.length > shown.length) rowsT.push([cell(`+ ${ww.items.length - shown.length} more activities (see the dashboard)`, shown.length, { colspan: 5, bold: true, color: HEX.mute })] as never);
    if (!ww.items.length) txt(s, 'No activity was completed, started or updated in these two weeks.', { x: rx + 0.2, y: by + 0.5, w: rw - 0.4, h: 0.4, fontSize: 12, color: HEX.mute });
    else s.addTable([head(['Date', 'ID', 'Activity', 'Status', 'Progress'], [4]), ...rowsT], tableOpts(rx, by, rw, [0.62, 0.85, rw - 0.62 - 0.85 - 0.95 - 1.15, 0.95, 1.15], 0.34));
    made.push('last two weeks');
  }

  // 8 ─ Manpower ────────────────────────────────────────────────────────────
  if (d.canManpower) {
    const mp = await d.loadManpower(p.id).then(async (m) => (await import('./pageExport')).manpowerCtx(m, d.activities ?? [])).catch(() => null);
    const { periodReport } = await import('./manpower');
    const days = mp ? periodReport(mp.views, 'day', today).filter((r) => r.actual > 0) : [];
    if (mp && days.length) {
      const weeks = periodReport(mp.views, 'week', today).filter((r) => r.daysTotal || r.actual);
      const total = days.reduce((t, r) => t + r.actual, 0);
      const pw = weeks.reduce((b, r) => (r.actual > b.actual ? r : b), weeks[0]), pd = days.reduce((b, r) => (r.actual > b.actual ? r : b), days[0]);
      const s = slide('Manpower on site', `${total} man-days recorded on ${days.length} days. Busiest week ${pw.label}: ${pw.actual} man-days. Busiest day ${fmt(pd.from)}: ${pd.actual} people.`);
      const { manpowerChart } = await import('./manpowerExport');
      const ch = CH - 1.55;
      panel(s, M, TOP, CW, ch, 'Manpower chart panel');
      picture(s, manpowerChart(mp, 'week'), M + 0.1, TOP + 0.08, CW - 0.2, ch - 0.16, 1500 / 560, 'Manpower on site, weekly');
      const tw = (CW - 3 * 0.25) / 4, ty = TOP + ch + 0.2, th = BOT - ty;
      [['Total manpower', String(total), HEX.green, 'man-days recorded'], ['Days with manpower', String(days.length), HEX.cyan, `${fmt(days[0].from)} to ${fmt(days[days.length - 1].from)}`],
        ['Peak week', String(pw.actual), HEX.amber, `man-days, ${pw.label}`], ['Peak day', String(pd.actual), HEX.violet, `people on site, ${fmt(pd.from)}`]]
        .forEach(([l, v, c, sub], i) => tile(s, M + i * (tw + 0.25), ty, tw, th, l, v, c, sub));
      made.push('manpower');
    }
  }

  // 9 ─ Contractors & payments (only for accounts that see Contractor & Payments) ──
  if (d.canContracts) {
    const c = await d.loadContracts(p.id).catch(() => null);
    if (c?.packages.length) {
      const cr = await import('./contractsReport');
      const ctx = { project: p, activities: c.activities ?? d.activities ?? x.activities, packages: c.packages, payments: c.payments, today, user: d.user };
      const { vendors, total, advance } = cr.rowsOf(ctx);
      const graph = cr.vendorGraph(ctx);
      const named = vendors.filter((v) => !/^n\/?a$/i.test(v.vendor.trim()));
      const adv = c.packages.reduce((t, q) => t + advance(q.id), 0);
      const s = slide('Contractors & payments', `Vendor-wise progress (from the Master Schedule) and amounts incl. GST: PO value ${inr(total.po)}, invoiced ${inr(total.invoiced)}, paid ${inr(total.paid)}, balance ${inr(total.balance)}. L = lakh, k = thousand.`);
      const lw = 7.3;
      panel(s, M, TOP, lw, CH, 'Vendor graph panel');
      if (graph) {
        const H = 110 + named.length * (22 * 2 + 7 * 28) + 30;
        picture(s, graph, M + 0.08, TOP + 0.08, lw - 0.16, CH - 0.16, 1500 / H, 'Vendor-wise progress and amounts');
      }
      const rx = M + lw + 0.25, tw = (W - M - rx - 0.2) / 2, th = (CH - 2 * 0.2) / 3;
      [['Total PO value', inr(total.po), HEX.ink, `${total.withPo} of ${c.packages.length} contracts entered`], ['Progress', total.progressPct == null ? '—' : pct(total.progressPct, 1), HEX.cyan, 'Master Schedule, all contracts'],
        ['Invoiced', inr(total.invoiced), HEX.dblue, 'by the contractors'], ['Paid', inr(total.paid), HEX.green, adv ? `incl. advance ${inr(adv)}` : 'to the contractors'],
        ['Balance', inr(total.balance), HEX.amber, 'PO value − paid'], ['Contracts', String(c.packages.length), HEX.violet, `${named.length} vendor${named.length === 1 ? '' : 's'}`]]
        .forEach(([l, v, col, sub], i) => tile(s, rx + (i % 2) * (tw + 0.2), TOP + Math.floor(i / 2) * (th + 0.2), tw, th, l, v, col, sub));
      made.push('contracts');
    }
  }

  // 10 ─ Critical activities ────────────────────────────────────────────────
  {
    const cv = criticalView(x.activities, x.an, secKeys, x.cal);
    const s = slide('Areas needing attention', `${cv.items.length} critical / high activities. Longest delay ${cv.totals.maxDelay} days. Reasons are those entered in the Master Schedule.`);
    const tw = (CW - 3 * 0.25) / 4, th = 1.05;
    [['Critical', String(cv.totals.Critical), HEX.drose], ['High', String(cv.totals.High), HEX.amber], ['On critical path', String(cv.totals.onPath), HEX.violet], ['Longest delay', `${cv.totals.maxDelay} days`, HEX.ink]]
      .forEach(([l, v, c], i) => tile(s, M + i * (tw + 0.25), TOP, tw, th, l, v, c));
    const ty = TOP + th + 0.2, rh = 0.42, maxRows = Math.floor((BOT - ty) / rh) - 1;
    const items = cv.items.slice(0, maxRows);
    if (!items.length) txt(s, 'No critical or high-risk activities: the schedule is under control.', { x: M, y: ty + 0.2, w: CW, h: 0.4, fontSize: 14, color: HEX.green });
    else s.addTable([head(['Activity', 'Section', 'Severity', 'Behind plan', 'Forecast', 'Reason (Master Schedule)'], [3, 4]), ...items.map((it, i) => [
      cell(`${it.activityId}  ${cut(it.activityName, 40)}`, i), cell(cut(it.section, 32), i, { color: hex(colors.get(it.section) ?? '#334155') }),
      cell(it.severity, i, { bold: true, color: it.severity === 'Critical' ? HEX.drose : HEX.amber }), cell(`${it.delayDays} days`, i, { align: 'right', bold: true, color: HEX.drose }),
      cell(fmt(it.forecastEnd), i, { align: 'right' }), cell(it.reason ? cut(it.reason, 60) : 'Not entered', i, { color: it.reason ? HEX.body : HEX.mute, italic: !it.reason }),
    ])], tableOpts(M, ty, CW, [3.6, 2.6, 0.9, 1.05, 1.05, CW - 9.2], rh));
    made.push('critical activities');
  }

  // 11 ─ Road to commissioning ─────────────────────────────────────────────
  {
    const open = secs.filter(({ r }) => r.actualToday < 99.995).sort((a, b) => a.r.forecastDate.localeCompare(b.r.forecastDate));
    // milestones in date order: the last open sections, the expected COD and the forecast finish of all works
    const ms: [string, string, string, number][] = open.slice(-4).map(({ s: g, color, r }) => [cut(g.key, 34), r.forecastDate, color, 0]);
    if (sc.expectedCod) ms.push(['Expected COD', sc.expectedCod, HEX.green, 1]);
    ms.push(['Forecast finish (all works)', sc.forecastDate, HEX.slate, 2]);
    const steps = ms.sort((a, b) => a[1].localeCompare(b[1]) || a[3] - b[3]).map(([t, dt, c]) => [t, fmt(dt), c] as [string, string, string]);
    const s = slide('Road to commissioning', `Remaining sections in forecast order, then ${sc.expectedCod ? `the expected COD (${fmt(sc.expectedCod)}) and ` : ''}the forecast finish of all works (${fmt(sc.forecastDate)}).`);
    const th = 2.3;
    panel(s, M, TOP, CW, th, 'Timeline panel');
    const y0 = TOP + 1.05, x0 = M + 1.2, span = CW - 2.4, n = steps.length;
    s.addShape(pres.ShapeType.line, { x: x0, y: y0, w: span, h: 0, line: { color: 'CBD5E1', width: 3 }, objectName: 'Timeline' });
    steps.forEach(([t, dt, c], i) => {
      const cx = n === 1 ? x0 + span / 2 : x0 + (span / (n - 1)) * i, bw = Math.min(2.2, CW / n - 0.1);
      txt(s, dt, { x: cx - bw / 2, y: y0 - 0.75, w: bw, h: 0.35, fontSize: 15, bold: true, align: 'center', color: t === 'Expected COD' ? HEX.green : HEX.ink });
      s.addShape(pres.ShapeType.ellipse, { x: cx - 0.25, y: y0 - 0.25, w: 0.5, h: 0.5, fill: { color: c }, line: { color: HEX.white, width: 2 }, objectName: `Milestone ${i + 1}` });
      txt(s, String(i + 1), { x: cx - 0.25, y: y0 - 0.25, w: 0.5, h: 0.5, fontSize: 13, bold: true, color: HEX.white, align: 'center', valign: 'middle' });
      txt(s, t, { x: cx - bw / 2, y: y0 + 0.35, w: bw, h: 0.7, fontSize: 11, color: HEX.body, align: 'center', valign: 'top' });
    });
    const ty = TOP + th + 0.2;
    txt(s, 'Open activities, earliest planned finish first', { x: M, y: ty, w: 6, h: 0.35, fontSize: 14, bold: true });
    const next = x.activities.filter((a: Activity) => isPlanned(a) && Number(a.progressPercent) < 100).sort((a, b) => a.plannedEndDate.localeCompare(b.plannedEndDate) || a.sNo - b.sNo);
    const rh = 0.36, maxRows = Math.max(1, Math.floor((BOT - ty - 0.45) / rh) - 1);
    if (!next.length) txt(s, 'All activities are complete.', { x: M, y: ty + 0.45, w: CW, h: 0.4, fontSize: 13, color: HEX.green });
    else s.addTable([head(['S.No', 'Activity', 'Section', 'Planned finish', 'Progress'], [3, 4]), ...next.slice(0, maxRows).map((a, i) => [
      cell(String(a.sNo), i), cell(cut(a.activityName, 60), i), cell(cut(a.section, 40), i, { color: hex(colors.get(a.section) ?? '#334155') }),
      cell(fmt(a.plannedEndDate), i, { align: 'right', color: a.plannedEndDate < today ? HEX.drose : HEX.body }), cell(`${Number(a.progressPercent)}%`, i, { align: 'right', bold: true }),
    ])], tableOpts(M, ty + 0.42, CW, [0.7, 5.0, 3.8, 1.35, CW - 10.85], rh));
    txt(s, 'Thank you', { x: W - M - 3, y: 6.62, w: 3, h: 0.3, fontSize: 12, bold: true, color: HEX.green, align: 'right' });
    made.push('road to COD');
  }

  // 12+ ─ The project's Excel download (all pages), sheet by sheet ───────────
  {
    const { projectWorkbook } = await import('./pageExport');
    const wb = await projectWorkbook({ ...d, report: x });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const names = (wb.worksheets as any[]).map((w) => String(w.name)).filter((n) => n !== 'Empty' && !SKIP_SHEETS.test(n));
    if (names.length) {
      const s = slide('Project data: the Excel download as slides', 'The following slides are the sheets of the project\'s Excel download (Master Schedule: all pages), converted sheet by sheet: charts first, then the table with its colours.');
      const half = Math.ceil(names.length / 2);
      [names.slice(0, half), names.slice(half)].forEach((list, c) => txt(s, list.map((n, i) => ({ text: `${c * half + i + 1}.  ${n}`, options: { breakLine: i < list.length - 1 } })),
        { x: M + c * (CW / 2), y: TOP + 0.1, w: CW / 2 - 0.2, h: CH - 0.2, fontSize: names.length > 24 ? 12 : 15, color: HEX.body, valign: 'top', paraSpaceAfter: 4 }));
      const { addWorkbookSlides } = await import('./excelToPptx');
      addWorkbookSlides(pres, wb, { masterName: 'SW_CONTENT', skip: SKIP_SHEETS });
      made.push(`Excel data (${names.length} sheets)`);
    }
  }

  // The zip pptxgenjs writes has folder entries, which some cloud drives (OneDrive / SharePoint) refuse: drop them.
  const buf = (await pres.write({ outputType: 'arraybuffer' })) as ArrayBuffer;
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buf);
  for (const n of Object.keys(zip.files)) if (zip.files[n].dir) delete zip.files[n];
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: PPTX_MIME });
  const { downloadBlob } = await import('./excelImport');
  downloadBlob(blob, o.file ?? `SWELECT_${fileSafe(p.name)}_Presentation_${today}.pptx`, PPTX_MIME);
  return made.join(', ');
}

