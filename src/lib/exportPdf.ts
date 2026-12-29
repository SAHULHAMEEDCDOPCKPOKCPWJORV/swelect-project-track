'use client';
// Client PDF report: 4 landscape A4 pages, presentation style.
//  1. Project dashboard: overall S-curve (same as the website) with the progress details
//  2. Section-wise progress (rings and bars, actual vs planned %)
//  3. Section-wise S-curves (same as the website)
//  4. Work done in the last week and the week before, as charts
import { addDays, fmt } from './calendar';
import type { ExportCtx } from './exportExcel';
import { buildProjectSCurve, buildTimePhasedSCurve, type SCurveOptions } from './scurve';
import { weekWork } from './weekWork';
import { STATUS_HEX, sectionStatusRows, sharePct } from './sectionStatus';
import { criticalView, SEVERITY_HEX } from './critical';
import { chartPoints } from './scurveView';
import { sectionColorMap, trimCurve } from './sectionColors';
import { ringPng, siteSCurvePng, weekBarsPng, type WeekRow } from './reportCharts';
import type { ManpowerData } from './api';
import { dmy, fmtCount, manpowerGraph, workPlan, type GraphBar } from './manpower';
import { finishPdf, fileSafe, newPdf, nextPage, type PdfSession } from './pdfKit';

// Standard PDF fonts only cover WinAnsi; replace characters they cannot draw.
const clean = (v: unknown): string =>
  String(v ?? '').replace(/→/g, '->').replace(/←/g, '<-').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/◆/g, '*').replace(/[^\x00-\xFF–—‘’“”•…€]/g, '');

type RGB = [number, number, number];
const rgb = (hex: string): RGB => { const h = hex.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB; };
const mix = (hex: string, a: number): RGB => rgb(hex).map((v) => Math.round(v + (255 - v) * a)) as RGB;
const INK: RGB = [15, 23, 42], MUTED: RGB = [100, 116, 139], LINE: RGB = [226, 232, 240], SOFT: RGB = [248, 250, 252];
const GREEN = '#10b981', BLUE = '#3b82f6', ROSE = '#f43f5e', AMBER = '#f59e0b';
const PLAN_HEX = '#2f80ed', ACT_HEX = '#fbbf24';
const PX = 3.78; // canvas px per mm at 96 dpi
const pct = (v: number) => `${v.toFixed(2)}%`;
const pp = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)} pp`;
const ddmm = (d: string) => fmt(d).slice(0, 5);

async function logoDataUrl(): Promise<string | null> {
  try {
    const b = await (await fetch('/swelect-logo.png')).blob();
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => res(null); r.readAsDataURL(b); });
  } catch { return null; }
}


/** Parts of the project report: the dashboard pages (1–4) and the delay pages (critical activities). */
export interface ReportParts {
  dashboard?: boolean;
  delays?: boolean;
  /** Manpower data for the manpower graph page; null = it could not be loaded; undefined = no such page. */
  manpower?: ManpowerData | null;
}

/** The whole project report as a PDF (dashboard and critical-activity pages). */
export async function exportPdf(x: ExportCtx, parts: ReportParts = { dashboard: true, delays: true }, file?: string) {
  const s = await newPdf();
  await drawReportPdf(s, x, parts);
  finishPdf(s, file ?? `SWELECT_${fileSafe(x.project.name)}_Report_${x.today}.pdf`);
}

/** Draw the report pages into a shared document. */
export async function drawReportPdf(s: PdfSession, x: ExportCtx, parts: ReportParts) {
  const doc = s.doc;
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 10;
  const p = x.project, k = x.kpis, r = x.report, today = x.today;
  const logo = await logoDataUrl();
  const { manpower } = parts;

  // Same engine and options as the website dashboard.
  const scOpts: SCurveOptions = { cal: x.cal, today, hint: (a) => x.an.byId.get(a.activityId) };
  const sc = buildProjectSCurve(x.project, x.activities, scOpts);
  const secKeys = x.sections.map((s) => s.key);
  const colors = sectionColorMap(secKeys);
  const secs = x.sections.map((s, i) => {
    const acts = x.activities.filter((a) => a.section === s.key);
    const cr = buildTimePhasedSCurve(acts, scOpts);
    return { s, i, acts, r: cr, color: colors.get(s.key) ?? GREEN, curve: trimCurve(cr.points) };
  });
  const fcDelay = sc.forecastDate > sc.baselineTarget ? x.cal.workingDiff(sc.baselineTarget, sc.forecastDate) : 0;

  // ── shared page furniture ──────────────────────────────────────────────
  const text = (t: unknown, tx: number, ty: number, o: { size?: number; bold?: boolean; color?: RGB; align?: 'left' | 'center' | 'right'; maxWidth?: number } = {}) => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize(o.size ?? 9);
    doc.setTextColor(...(o.color ?? INK));
    doc.text(clean(t), tx, ty, { align: o.align ?? 'left', maxWidth: o.maxWidth });
  };
  const card = (cx: number, cy: number, cw: number, ch: number, accent?: string) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...(accent ? mix(accent, 0.55) : LINE));
    doc.setLineWidth(0.3);
    doc.roundedRect(cx, cy, cw, ch, 2.5, 2.5, 'FD');
    if (accent) { doc.setFillColor(...rgb(accent)); doc.roundedRect(cx, cy, cw, 1.6, 0.8, 0.8, 'F'); }
  };
  const page = (_no: number, title: string, sub: string) => {
    const no = nextPage(s);
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, W, H, 'F');
    doc.setFillColor(11, 18, 32);
    doc.rect(0, 0, W, 17, 'F');
    doc.setFillColor(...rgb(GREEN));
    doc.rect(0, 17, W, 0.9, 'F');
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(M, 3.5, 33, 10, 2, 2, 'F');
    if (logo) doc.addImage(logo, 'PNG', M + 2.5, 4.6, 27.6, 8, 'logo', 'FAST');
    else text('SWELECT', M + 16.5, 10.5, { size: 11, bold: true, align: 'center', color: [11, 18, 32] });
    text(p.name, W - M, 8.2, { size: 10, bold: true, color: [255, 255, 255], align: 'right' });
    text(`${p.projectCode ? `Project ID: ${p.projectCode}  |  ` : ''}Project Progress Report  |  ${fmt(today)}`, W - M, 13, { size: 8, color: [148, 163, 184], align: 'right' });
    // page title
    doc.setFillColor(...rgb(GREEN));
    doc.roundedRect(M, 22.5, 9, 7, 1.5, 1.5, 'F');
    text(String(no).padStart(2, '0'), M + 4.5, 27.4, { size: 10, bold: true, color: [255, 255, 255], align: 'center' });
    text(title, M + 12, 28, { size: 16, bold: true });
    text(sub, M + 12, 33, { size: 8.5, color: MUTED });
    // footer
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.line(M, H - 8, W - M, H - 8);
    text(`SWELECT Energy Systems Limited  •  Confidential  •  Generated ${fmt(today)} by ${x.user}`, M, H - 4, { size: 7, color: MUTED });
  };
  const chip = (label: string, cx: number, cy: number, color: string, o: { fg?: RGB; size?: number } = {}) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(o.size ?? 7);
    const w = doc.getTextWidth(clean(label)) + 4;
    doc.setFillColor(...rgb(color));
    doc.roundedRect(cx, cy - 3.2, w, 4.4, 1.2, 1.2, 'F');
    text(label, cx + 2, cy, { size: o.size ?? 7, bold: true, color: o.fg ?? [255, 255, 255] });
    return w;
  };

  /** Column chart. A null value is a day without an entry: an empty space, never a 0. */
  const columns = (cx: number, cy: number, cw: number, ch: number, bars: { label: string; value: number | null }[], hex: string, avg?: number | null) => {
    const L = cx + 9, R = cx + cw - 2, top = cy + 5, bot = cy + ch - 6;
    const max = Math.max(1, avg ?? 0, ...bars.map((b) => b.value ?? 0));
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000].find((q) => max / q <= 5) ?? Math.ceil(max / 5);
    const hi = Math.ceil(max / step) * step;
    const Y = (v: number) => bot - ((bot - top) * v) / hi;
    for (let v = 0; v <= hi; v += step) {
      doc.setDrawColor(...(v === 0 ? ([148, 163, 184] as RGB) : LINE)); doc.setLineWidth(v === 0 ? 0.35 : 0.2);
      if (v) doc.setLineDashPattern([0.8, 0.8], 0);
      doc.line(L, Y(v), R, Y(v)); doc.setLineDashPattern([], 0);
      text(v, L - 1.5, Y(v) + 1, { size: 6.5, color: MUTED, align: 'right' });
    }
    const gw = (R - L) / Math.max(1, bars.length), bw = Math.min(11, gw * 0.7);
    let labelEnd = -1;
    bars.forEach((b, i) => {
      const mid = L + gw * (i + 0.5);
      if (b.value != null) {
        const h = bot - Y(b.value);
        doc.setFillColor(...rgb(hex));
        if (h > 0.1) doc.rect(mid - bw / 2, Y(b.value), bw, h, 'F');
        text(b.value, mid, Y(b.value) - 1.2, { size: bw > 6 ? 7.5 : 6.5, bold: true, align: 'center' });
      }
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5);
      const lw = doc.getTextWidth(b.label);
      if (mid - lw / 2 > labelEnd) { text(b.label, mid, bot + 4, { size: 6.5, color: MUTED, align: 'center' }); labelEnd = mid + lw / 2 + 1.5; }
    });
    if (avg != null) { doc.setDrawColor(...rgb(AMBER)); doc.setLineWidth(0.45); doc.setLineDashPattern([1.8, 1.2], 0); doc.line(L, Y(avg), R, Y(avg)); doc.setLineDashPattern([], 0); }
  };
  const fit = (t: string, w: number, size: number) => { doc.setFont('helvetica', 'normal'); doc.setFontSize(size); let v = clean(t); while (doc.getTextWidth(v) > w && v.length > 4) v = `${v.slice(0, -2)}…`; return v; };

  /** Manpower on Site: the same figures and graphs as the website dashboard (daily, weekly, monthly, and the activities of the latest day). */
  const manpowerPage = (d: ManpowerData | null) => {
    if (!d) { page(0, 'Manpower on Site', 'Manpower could not be loaded for this download. Please download the PDF again.'); return; }
    const acts = x.activities.length ? x.activities : d.activities;
    const g = manpowerGraph(acts, d.daily, d.today, d.sections);
    const top = 38, bottom = H - 11, gap = 4;
    if (!g.daysEntered) {
      const w = workPlan(acts, d.today, d.sections);
      page(0, 'Manpower on Site', 'No manpower entered yet: civil and site execution work by actual dates (Master Schedule)');
      const lw = 168, rx = M + lw + gap, rw = W - M - rx;
      card(M, top, lw, bottom - top, GREEN);
      text('Activities on Site Each Week', M + 5, top + 8, { size: 11, bold: true });
      text('Number of activities (not people), week starting Monday', M + 5, top + 12.5, { size: 7.5, color: MUTED });
      if (w.weeks.length) columns(M + 3, top + 16, lw - 6, bottom - top - 18, w.weeks.map((q) => ({ label: q.label, value: q.count })), GREEN);
      else text('No civil or site execution activity is in progress or coming up.', M + 5, top + 24, { size: 9, color: MUTED });
      card(rx, top, rw, bottom - top, BLUE);
      text(`${w.running} in progress today  •  ${w.upcoming} coming up`, rx + 5, top + 8, { size: 10, bold: true });
      const rh = 6, fits = Math.floor((bottom - top - 18) / rh), shown = w.list.slice(0, w.list.length > fits ? fits - 1 : fits);
      let y = top + 16;
      shown.forEach((a, i) => {
        if (i % 2 === 0) { doc.setFillColor(...SOFT); doc.rect(rx + 2, y - 4, rw - 4, rh, 'F'); }
        doc.setFillColor(...rgb(a.running ? GREEN : BLUE)); doc.circle(rx + 5, y - 1, 1, 'F');
        text(fit(a.name, rw - 48, 7), rx + 8, y, { size: 7 });
        text(`${dmy(a.start)} to ${dmy(a.end)}`, rx + rw - 4, y, { size: 6.5, color: MUTED, align: 'right' });
        y += rh;
      });
      if (w.list.length > shown.length) text(`+ ${w.list.length - shown.length} more`, rx + 8, y, { size: 7, bold: true, color: MUTED });
      return;
    }
    page(0, 'Manpower on Site', `People on site and man-days, from Manpower Management  |  first entry ${dmy(g.first!)}, latest ${dmy(g.latest!.date)}`);
    const avg = g.avgPerDay == null ? null : Math.round(g.avgPerDay * 10) / 10;
    const kh = 19, kw = (W - 2 * M - 2 * gap) / 3;
    ([
      ['LATEST DAY', `${g.latest!.total} people`, dmy(g.latest!.date), PLAN_HEX],
      ['AVERAGE PER DAY', `${fmtCount(avg)} people`, `${g.daysEntered} day${g.daysEntered === 1 ? '' : 's'} entered`, AMBER],
      ['HIGHEST DAY', `${g.peak!.total} people`, dmy(g.peak!.date), ROSE],
    ] as const).forEach(([l, v, sub, hex], i) => {
      const kx = M + i * (kw + gap);
      card(kx, top, kw, kh, hex);
      text(l, kx + 5, top + 6, { size: 6.8, color: MUTED });
      text(v, kx + 5, top + 12, { size: 12.5, bold: true });
      text(sub, kx + 5, top + 16.3, { size: 7, color: MUTED });
    });
    const y1 = top + kh + gap, lw = 182, h1 = 67, y2 = y1 + h1 + gap, h2 = bottom - y2, half = (lw - gap) / 2;
    const vals = (b: GraphBar[]) => b.map((q) => ({ label: q.label, value: q.people }));
    card(M, y1, lw, h1, PLAN_HEX);
    text('Daily: People on Site (last 30 days)', M + 5, y1 + 7.5, { size: 10, bold: true });
    doc.setDrawColor(...rgb(AMBER)); doc.setLineWidth(0.45); doc.setLineDashPattern([1.8, 1.2], 0); doc.line(M + lw - 71, y1 + 6.4, M + lw - 64.5, y1 + 6.4); doc.setLineDashPattern([], 0);
    text(`Average ${fmtCount(avg)}   |   Empty space = manpower not entered`, M + lw - 5, y1 + 7.3, { size: 6.8, color: MUTED, align: 'right' });
    columns(M + 3, y1 + 10, lw - 6, h1 - 11, vals(g.bars.day), PLAN_HEX, avg);
    ([['Weekly: Man-days (week starting)', g.bars.week], ['Monthly: Man-days', g.bars.month]] as const).forEach(([t, b], i) => {
      const cx = M + i * (half + gap);
      card(cx, y2, half, h2, PLAN_HEX);
      text(t, cx + 5, y2 + 7.5, { size: 10, bold: true });
      columns(cx + 3, y2 + 10, half - 6, h2 - 11, vals(b), PLAN_HEX);
    });
    const rx = M + lw + gap, rw = W - M - rx;
    card(rx, y1, rw, bottom - y1, GREEN);
    text('Activity-wise Manpower (day)', rx + 5, y1 + 7.5, { size: 10, bold: true });
    text(`Latest entry ${dmy(g.latest!.date)}  •  ${g.latest!.total} people on site`, rx + 5, y1 + 12, { size: 7.5, color: MUTED });
    const people = g.byDay.get(g.latest!.date)?.activities ?? [];
    const rh = 8, fits = Math.floor((bottom - y1 - 20) / rh), list = people.slice(0, people.length > fits ? fits - 1 : fits), rest = people.slice(list.length);
    let y = y1 + 19;
    for (const a of list) {
      text(fit(a.name, rw - 24, 7.2), rx + 5, y, { size: 7.2 });
      text(a.people, rx + rw - 5, y, { size: 7.5, bold: true, align: 'right' });
      doc.setFillColor(...LINE); doc.roundedRect(rx + 5, y + 1.4, rw - 10, 2, 1, 1, 'F');
      doc.setFillColor(...rgb(GREEN)); doc.roundedRect(rx + 5, y + 1.4, Math.max(2, ((rw - 10) * a.people) / list[0].people), 2, 1, 1, 'F');
      y += rh;
    }
    if (rest.length) text(`+ ${rest.length} more activities: ${rest.reduce((n, a) => n + a.people, 0)} people`, rx + 5, y, { size: 7, bold: true, color: MUTED });
  };

  const healthHex = r.health === 'On Track' ? GREEN : r.health === 'At Risk' ? AMBER : ROSE;

  if (parts.dashboard) {
  // ── Page 1: dashboard + overall S-curve ───────────────────────────────
  page(1, 'Project Dashboard', `${p.projectCode ? `Project ID ${p.projectCode}  |  ` : ''}${p.capacityMw} MW ${p.projectType}  |  ${[p.village, p.district, p.state].filter(Boolean).join(', ') || 'Location not set'}  |  Planned ${fmt(p.plannedStartDate)} to ${fmt(sc.baselineTarget)}`);
  doc.setFillColor(...rgb(healthHex));
  doc.roundedRect(W - M - 44, 22, 44, 10, 2.5, 2.5, 'F');
  text(`HEALTH: ${r.health.toUpperCase()}`, W - M - 22, 28.4, { size: 9.5, bold: true, color: [255, 255, 255], align: 'center' });

  const cY = 38, cW = 192, cH = 155;
  card(M, cY, cW, cH, GREEN);
  text('Overall Project S-Curve Progression', M + 5, cY + 8, { size: 12, bold: true });
  text('Baseline Target:', M + 5, cY + 13.5, { size: 8, color: MUTED });
  text(fmt(sc.baselineTarget), M + 28, cY + 13.5, { size: 8, bold: true, color: rgb('#b45309') });
  text('|   Forecast:', M + 45, cY + 13.5, { size: 8, color: MUTED });
  text(fmt(sc.forecastDate), M + 63, cY + 13.5, { size: 8, bold: true, color: rgb(sc.forecastDate > sc.baselineTarget ? '#e11d48' : '#059669') });
  if (sc.expectedCod) {
    text('|   Expected COD:', M + 80, cY + 13.5, { size: 8, color: MUTED });
    text(fmt(sc.expectedCod), M + 101, cY + 13.5, { size: 8, bold: true, color: rgb('#9333ea') });
  }
  chip('WEEKLY S-CURVE', M + cW - 32, cY + 9, BLUE);
  const overallPts = chartPoints(sc.points, { mode: 'week', today, baseline: sc.baselineTarget, expectedCod: sc.expectedCod, plannedCod: sc.plannedCod });
  const chW = cW - 6, chH = 110;
  doc.addImage(siteSCurvePng(overallPts, { width: chW * PX, height: chH * PX, today, baseline: sc.baselineTarget, forecast: sc.forecastDate, expectedCod: sc.expectedCod, plannedCod: sc.plannedCod }), 'PNG', M + 3, cY + 17, chW, chH, undefined, 'FAST');
  const tiles: [string, string, string][] = [
    ['Interval Precision', 'Weekly Tracking', '#0f172a'],
    ['Checkpoint Periods', `${overallPts.filter((q) => q.date && new Date(`${q.date}T00:00:00Z`).getUTCDay() === 0).length} Weeks`, '#b45309'],
    ['Approved Planned (today)', pct(sc.plannedToday), '#2563eb'],
    ['Verified Actual', pct(sc.actualToday), '#059669'],
  ];
  const tw = (cW - 10 - 9) / 4;
  tiles.forEach(([l, v, c], i) => {
    const tx = M + 5 + i * (tw + 3), ty = cY + cH - 21;
    doc.setFillColor(...SOFT); doc.setDrawColor(...LINE); doc.roundedRect(tx, ty, tw, 16, 2, 2, 'FD');
    text(l, tx + 3, ty + 5.5, { size: 7, color: MUTED });
    text(v, tx + 3, ty + 12, { size: 11, bold: true, color: rgb(c) });
  });

  // progress details
  const dX = M + cW + 5, dW = W - M - dX;
  card(dX, cY, dW, cH, GREEN);
  text('Progress Details', dX + 5, cY + 8, { size: 12, bold: true });
  text(`Data date ${fmt(today)}`, dX + 5, cY + 13.5, { size: 8, color: MUTED });
  const ring = 44;
  doc.addImage(ringPng(sc.actualToday, sc.plannedToday, GREEN, { size: ring * PX, big: true }), 'PNG', dX + (dW - ring) / 2, cY + 16, ring, ring, undefined, 'FAST');
  const rows: [string, string, string?][] = [
    ['Planned Progress', pct(sc.plannedToday), '#2563eb'],
    ['Schedule Variance', pp(sc.variance), sc.variance < -0.005 ? '#e11d48' : '#059669'],
    ['Planned COD', fmt(sc.plannedCod ?? sc.baselineTarget), '#b45309'],
    ['Expected COD', sc.expectedCod ? fmt(sc.expectedCod) : '—', '#9333ea'],
    ['Forecast Finish', `${fmt(sc.forecastDate)}${fcDelay > 0 ? `  (+${fcDelay} wd)` : ''}`, fcDelay > 0 ? '#e11d48' : '#059669'],
    ['Working Days Left', String(k.workingDaysRemaining)],
    ['Activities Complete', `${k.completed} / ${k.total}`, '#059669'],
    ['Critical Path Delays', String(k.criticalDelays), k.criticalDelays ? '#e11d48' : '#059669'],
  ];
  let ry = cY + 66;
  rows.forEach(([l, v, c], i) => {
    if (i % 2 === 0) { doc.setFillColor(...SOFT); doc.rect(dX + 3, ry - 4.3, dW - 6, 6.6, 'F'); }
    text(l, dX + 6, ry, { size: 8.5, color: [51, 65, 85] });
    text(v, dX + dW - 6, ry, { size: 9, bold: true, color: c ? rgb(c) : INK, align: 'right' });
    ry += 6.6;
  });
  // activity status distribution
  ry += 2;
  text('Activity Status', dX + 5, ry + 2, { size: 9, bold: true });
  const notStarted = Math.max(0, k.total - k.completed - k.inProgress - k.delayed - k.onHold);
  const parts: [string, number, string][] = [['Completed', k.completed, GREEN], ['In Progress', k.inProgress, BLUE], ['Delayed', k.delayed, ROSE], ['On Hold', k.onHold, AMBER], ['Not Started', notStarted, '#94a3b8']];
  const bx = dX + 5, bw = dW - 10, by = ry + 5;
  let acc = 0;
  doc.setFillColor(...LINE); doc.roundedRect(bx, by, bw, 5, 1.5, 1.5, 'F');
  for (const [, n, c] of parts) {
    if (!n) continue;
    const w = (bw * n) / Math.max(1, k.total);
    doc.setFillColor(...rgb(c)); doc.rect(bx + acc, by, w, 5, 'F'); acc += w;
  }
  parts.forEach(([l, n, c], i) => {
    const lx = bx + (i % 3) * (bw / 3), ly = by + 10 + Math.floor(i / 3) * 5;
    doc.setFillColor(...rgb(c)); doc.circle(lx + 1.2, ly - 1.1, 1.2, 'F');
    text(`${l} ${n}`, lx + 3.5, ly, { size: 7.2, color: [51, 65, 85] });
  });

  // ── Page 2: section-wise planned vs actual: column chart, each section on its own light colour ──
  const grid = (n: number) => { const cols = n <= 4 ? 2 : n <= 9 ? 3 : 4; return { cols, rows: Math.max(1, Math.ceil(n / cols)) }; };
  page(2, 'Section-wise Progress', 'Planned vs actual % to date for every section');
  {
    const X0 = M, Y0 = 38, CW = W - 2 * M, CH = H - 10 - Y0 - 1;
    card(X0, Y0, CW, CH, GREEN);
    const PLAN = '#2f80ed', ACT = '#fbbf24';
    // legend
    text('Planned vs Actual Progress by Section', X0 + 5, Y0 + 8.5, { size: 11, bold: true });
    doc.setFillColor(...rgb(PLAN)); doc.roundedRect(X0 + CW - 62, Y0 + 5.4, 5, 4, 0.8, 0.8, 'F');
    text('Planned %', X0 + CW - 55.5, Y0 + 8.6, { size: 8.5, color: [51, 65, 85] });
    doc.setFillColor(...rgb(ACT)); doc.roundedRect(X0 + CW - 33, Y0 + 5.4, 5, 4, 0.8, 0.8, 'F');
    text('Actual %', X0 + CW - 26.5, Y0 + 8.6, { size: 8.5, color: [51, 65, 85] });

    const groups = [
      ...secs.map(({ s, i, r: cr, color }) => ({ no: String(i + 1), name: s.key, color, planned: cr.plannedToday, actual: cr.actualToday, done: `${s.completed}/${s.total}`, fc: cr.forecastDate, late: cr.forecastDate > cr.baselineTarget, overall: false })),
      { no: '', name: 'OVERALL PROJECT', color: '#64748b', planned: sc.plannedToday, actual: sc.actualToday, done: `${k.completed}/${k.total}`, fc: sc.forecastDate, late: sc.forecastDate > sc.baselineTarget, overall: true },
    ];
    const px0 = X0 + 14, px1 = X0 + CW - 4, pTop = Y0 + 20, pBot = Y0 + 105;
    const gw = (px1 - px0) / groups.length;
    const Yv = (v: number) => pBot - ((pBot - pTop) * Math.max(0, Math.min(100, v))) / 100;
    // light section bands (chart + label area)
    groups.forEach((g, gi) => {
      const gx = px0 + gi * gw;
      doc.setFillColor(...mix(g.overall ? '#10b981' : g.color, g.overall ? 0.86 : 0.88));
      doc.roundedRect(gx + 0.8, pTop - 6, gw - 1.6, CH - (pTop - 6 - Y0) - 3.8, 2, 2, 'F');
    });
    // y grid
    for (let t = 0; t <= 100; t += 25) {
      const gy = Yv(t);
      doc.setDrawColor(...(t === 0 ? ([148, 163, 184] as RGB) : LINE)); doc.setLineWidth(t === 0 ? 0.4 : 0.25);
      if (t) doc.setLineDashPattern([0.8, 0.8], 0);
      doc.line(px0, gy, px1, gy); doc.setLineDashPattern([], 0);
      text(`${t}%`, px0 - 2, gy + 1.2, { size: 7, color: MUTED, align: 'right' });
    }
    // columns
    const bw = Math.min(9, gw * 0.3), gap = Math.min(2, gw * 0.06);
    groups.forEach((g, gi) => {
      const cx = px0 + gi * gw + gw / 2;
      const col = (v: number, x: number, hex: string) => {
        const y = Yv(v), h = pBot - y;
        doc.setFillColor(...rgb(hex));
        if (h > 0.2) doc.roundedRect(x, y, bw, h, 0.8, 0.8, 'F');
        text(v.toFixed(v >= 99.995 ? 0 : 1), x + bw / 2, y - 1.6, { size: 7.6, bold: true, color: INK, align: 'center' });
      };
      col(g.planned, cx - gap / 2 - bw, PLAN);
      col(g.actual, cx + gap / 2, ACT);
      // labels under the chart
      let ly = pBot + 5;
      if (g.no) { const cw2 = doc.getTextWidth(g.no); void cw2; chip(g.no, cx - 2.6 - (g.no.length > 1 ? 1 : 0), ly + 1.2, g.color, { size: 7.5 }); ly += 5.5; } else ly += 1.5;
      // shrink the type until the longest word fits, so words are never split
      let nfs = 6.8;
      doc.setFont('helvetica', 'bold');
      for (; nfs > 4.8; nfs -= 0.2) { doc.setFontSize(nfs); if (Math.max(...clean(g.name).split(/\s+/).map((wd) => doc.getTextWidth(wd))) <= gw - 3) break; }
      doc.setFontSize(nfs);
      const lines = (doc.splitTextToSize(clean(g.name), gw - 3) as string[]).slice(0, 4);
      lines.forEach((ln, j2) => text(ln, cx, ly + 2.2 + j2 * 2.9, { size: nfs, bold: true, color: g.overall ? rgb('#065f46') : INK, align: 'center' }));
      ly = pBot + 25;
      const v = g.actual - g.planned, bad = v < -0.005;
      doc.setFillColor(...(bad ? mix(ROSE, 0.8) : mix(GREEN, 0.75))); doc.roundedRect(cx - 9.5, ly, 19, 5.2, 2.6, 2.6, 'F');
      text(`${v > 0 ? '+' : ''}${v.toFixed(1)}`, cx, ly + 3.7, { size: 7.5, bold: true, color: rgb(bad ? '#be123c' : '#047857'), align: 'center' });
      text('Done', cx, ly + 10, { size: 6.2, color: MUTED, align: 'center' });
      text(g.done, cx, ly + 13.4, { size: 8, bold: true, align: 'center' });
      text('Forecast', cx, ly + 18.4, { size: 6.2, color: MUTED, align: 'center' });
      text(fmt(g.fc), cx, ly + 21.8, { size: 7.2, bold: true, color: rgb(g.late ? '#e11d48' : '#059669'), align: 'center' });
    });
    text('Variance', px0 - 2, pBot + 28.7, { size: 6.5, bold: true, color: MUTED, align: 'right' });
    text('Values in %. Variance = actual minus planned (percentage points). Done = activities completed / total. Red forecast = later than the planned finish.', X0 + 5, Y0 + CH - 1.8, { size: 6.3, color: MUTED });
  }

  // ── Page 3: section-wise S-curves ─────────────────────────────────────
  page(3, 'Section-wise S-Curves', 'Planned baseline, actual earned and forecast for every section (weekly checkpoints, same as the website)');
  {
    const { cols, rows: rws } = grid(secs.length);
    const gx = M, gy = 38, gw = W - 2 * M, gh = H - 10 - gy - 1, gap = 4;
    const w = (gw - gap * (cols - 1)) / cols, h = (gh - gap * (rws - 1)) / rws;
    secs.forEach(({ s, i, r: cr, color, curve }) => {
      const cx = gx + (i % cols) * (w + gap), cy = gy + Math.floor(i / cols) * (h + gap);
      card(cx, cy, w, h, color);
      doc.setFillColor(...mix(color, 0.9)); doc.rect(cx + 0.3, cy + 1.6, w - 0.6, 9.4, 'F');
      const cw = chip(String(i + 1), cx + 3, cy + 6.6, color, { size: 7.5 });
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.8);
      let nm = clean(s.key);
      while (doc.getTextWidth(nm) > w - cw - 8 && nm.length > 4) nm = `${nm.slice(0, -2)}…`;
      text(nm, cx + 5 + cw, cy + 6.6, { size: 7.8, bold: true, color: rgb(color).map((c) => Math.round(c * 0.75)) as RGB });
      text(`Baseline: ${fmt(cr.baselineTarget)}   |   Forecast: ${fmt(cr.forecastDate)}${cr.expectedCod ? `   |   Expected COD: ${fmt(cr.expectedCod)}` : ''}`, cx + 3, cy + 10, { size: 6.3, color: MUTED });
      const pts = chartPoints(curve, { mode: 'week', today, baseline: cr.baselineTarget, expectedCod: cr.expectedCod });
      const chartH = h - 11.5 - 8;
      doc.addImage(siteSCurvePng(pts, { width: (w - 2) * PX, height: chartH * PX, today, baseline: cr.baselineTarget, forecast: cr.forecastDate, expectedCod: cr.expectedCod, compact: true }), 'PNG', cx + 1, cy + 11.5, w - 2, chartH, undefined, 'FAST');
      const v = cr.actualToday - cr.plannedToday;
      const st: [string, string, string][] = [['Planned', pct(cr.plannedToday), '#2563eb'], ['Actual', pct(cr.actualToday), '#059669'], ['Variance', v.toFixed(2), v < -0.005 ? '#e11d48' : '#059669'], ['Forecast', fmt(cr.forecastDate), cr.forecastDate > cr.baselineTarget ? '#e11d48' : '#059669']];
      const sw = (w - 6 - 3 * 1.5) / 4;
      st.forEach(([l, val, c], j) => {
        const sx = cx + 3 + j * (sw + 1.5), sy = cy + h - 7.6;
        doc.setFillColor(...SOFT); doc.setDrawColor(...LINE); doc.roundedRect(sx, sy, sw, 6.4, 1, 1, 'FD');
        text(l.toUpperCase(), sx + sw / 2, sy + 2.5, { size: 4.8, color: MUTED, align: 'center' });
        text(val, sx + sw / 2, sy + 5.4, { size: 6.2, bold: true, color: rgb(c), align: 'center' });
      });
    });
  }

  // ── Manpower on site (as on the website dashboard) ────────────────────
  if (manpower !== undefined) manpowerPage(manpower);

  // ── Page 4: last week and previous week ──────────────────────────────
  const lastFrom = addDays(today, -6), prevFrom = addDays(today, -13), prevTo = addDays(today, -7);
  page(4, 'Last Two Weeks Work', `Previous week ${fmt(prevFrom)} to ${fmt(prevTo)}   |   Last week ${fmt(lastFrom)} to ${fmt(today)}`);
  const ww = weekWork(x.activities, scOpts, secKeys, x.hist);
  const [A0, A1, A2] = ww.A, [P0, P1, P2] = ww.P;
  const { items, count } = ww;

  // three summary cards
  const sy = 38, sh = 40, sgap = 4, sw3 = (W - 2 * M - 2 * sgap) / 3;
  const weekCard = (i: number, title: string, range: string, ach: number, plan: number, from: number, to: number, accent: string, counts?: [number, number, number]) => {
    const cx = M + i * (sw3 + sgap);
    card(cx, sy, sw3, sh, accent);
    text(title, cx + 5, sy + 8, { size: 10.5, bold: true });
    text(range, cx + sw3 - 5, sy + 8, { size: 7.5, color: MUTED, align: 'right' });
    text(`${ach >= 0 ? '+' : ''}${ach.toFixed(2)}%`, cx + 5, sy + 21, { size: 22, bold: true, color: rgb(ach + 0.005 >= plan ? '#059669' : '#e11d48') });
    text('achieved', cx + 5, sy + 26, { size: 7.5, color: MUTED });
    text(`Planned  +${plan.toFixed(2)}%`, cx + sw3 - 5, sy + 15.5, { size: 8.5, bold: true, color: rgb('#2563eb'), align: 'right' });
    text(`Progress ${from.toFixed(2)}% -> ${to.toFixed(2)}%`, cx + sw3 - 5, sy + 21, { size: 8, color: [51, 65, 85], align: 'right' });
    if (counts) text(`Completed ${counts[0]}   •   Started ${counts[1]}   •   Updated ${counts[2]}`, cx + sw3 - 5, sy + 26, { size: 7.5, color: [51, 65, 85], align: 'right' });
    // achieved vs planned bars
    const top = Math.max(plan, ach, 0.01);
    const bx0 = cx + 19, bw2 = sw3 - 24;
    text('Planned', cx + 5, sy + 32.1, { size: 6.5, color: MUTED });
    text('Achieved', cx + 5, sy + 36.1, { size: 6.5, color: MUTED });
    doc.setFillColor(...mix(BLUE, 0.6)); doc.roundedRect(bx0, sy + 30, Math.max(1, (bw2 * plan) / top), 2.6, 1.3, 1.3, 'F');
    doc.setFillColor(...rgb(GREEN)); doc.roundedRect(bx0, sy + 34, Math.max(ach > 0 ? 1 : 0.01, (bw2 * Math.max(0, ach)) / top), 2.6, 1.3, 1.3, 'F');
  };
  weekCard(0, 'Previous Week', `${ddmm(prevFrom)} - ${ddmm(prevTo)}`, A1 - A0, P1 - P0, A0, A1, '#818cf8', [count('prev', 'Completed'), count('prev', 'Started'), count('prev', 'Updated')]);
  weekCard(1, 'Last Week', `${ddmm(lastFrom)} - ${ddmm(today)}`, A2 - A1, P2 - P1, A1, A2, GREEN, [count('last', 'Completed'), count('last', 'Started'), count('last', 'Updated')]);
  weekCard(2, 'Two Weeks Total', `${ddmm(prevFrom)} - ${ddmm(today)}`, A2 - A0, P2 - P0, A0, A2, BLUE, [count('prev', 'Completed') + count('last', 'Completed'), count('prev', 'Started') + count('last', 'Started'), count('prev', 'Updated') + count('last', 'Updated')]);

  // progress gained by section
  const by2 = sy + sh + 4, bh2 = H - 10 - by2 - 1, bw3 = 168;
  card(M, by2, bw3, bh2, GREEN);
  text('Progress Gained by Section', M + 5, by2 + 8, { size: 11, bold: true });
  text('Percentage points of each section earned in the week', M + 5, by2 + 12.5, { size: 7.5, color: MUTED });
  const wrows: WeekRow[] = ww.sections.map((w) => ({ name: w.key, color: colors.get(w.key) ?? GREEN, prev: w.prev, last: w.last }));
  const imgW = bw3 - 6, imgH = bh2 - 17;
  doc.addImage(weekBarsPng(wrows, { width: imgW * PX, height: imgH * PX, prevLabel: `Previous week (${ddmm(prevFrom)} - ${ddmm(prevTo)})`, lastLabel: `Last week (${ddmm(lastFrom)} - ${ddmm(today)})` }), 'PNG', M + 3, by2 + 15, imgW, imgH, undefined, 'FAST');

  // activity list
  const lx = M + bw3 + 4, lw = W - M - lx;
  card(lx, by2, lw, bh2, BLUE);
  text('Work Done in the Last Two Weeks', lx + 5, by2 + 8, { size: 11, bold: true });
  text(`${items.length} activit${items.length === 1 ? 'y' : 'ies'} completed, started or updated`, lx + 5, by2 + 12.5, { size: 7.5, color: MUTED });
  const rowH = 5.6, maxRows = Math.floor((bh2 - 22) / rowH);
  const shown = items.length > maxRows ? items.slice(0, maxRows - 1) : items;
  let iy = by2 + 19;
  if (!items.length) text('No activity was completed, started or updated in these two weeks.', lx + 5, iy + 4, { size: 8, color: MUTED });
  const kindHex = { Completed: GREEN, Started: BLUE, Updated: AMBER } as const;
  shown.forEach((it, j) => {
    if (j % 2 === 0) { doc.setFillColor(...SOFT); doc.rect(lx + 2, iy - 3.9, lw - 4, rowH, 'F'); }
    doc.setFillColor(...rgb(colors.get(String(it.a.section)) ?? GREEN)); doc.rect(lx + 3, iy - 3.2, 1.2, 4, 'F');
    text(ddmm(it.date), lx + 6, iy, { size: 7, color: MUTED });
    text(it.a.activityId, lx + 15, iy, { size: 7, bold: true });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
    let nm = clean(it.a.activityName);
    const nameW = lw - 15 - 13 - 34;
    while (doc.getTextWidth(nm) > nameW && nm.length > 4) nm = `${nm.slice(0, -2)}…`;
    text(nm, lx + 28, iy, { size: 7, color: [51, 65, 85] });
    const kw = chip(it.kind, lx + lw - 33, iy, kindHex[it.kind], { size: 5.8 });
    text(it.note, lx + lw - 33 + kw + 1.5, iy, { size: 6, color: MUTED });
    iy += rowH;
  });
  if (items.length > shown.length) text(`+ ${items.length - shown.length} more activities`, lx + 6, iy, { size: 7.5, bold: true, color: MUTED });

  }

  if (parts.delays) {
  // ── Page 5: critical activities ─────────────────────────────────────
  const cv = criticalView(x.activities, x.an, secKeys, x.cal);
  page(5, 'Critical Activities', 'Delayed work graded by its threat to the finish: Critical (critical path, >10 days late or on hold) and High (critical path late, or >15 days late)');
  {
    // KPI cards
    const ky = 38, kh = 24, kg = 4, kw = (W - 2 * M - 3 * kg) / 4;
    const kpi = (i: number, label: string, value: string, sub: string, hex: string) => {
      const cx = M + i * (kw + kg);
      card(cx, ky, kw, kh, hex);
      doc.setFillColor(...mix(hex, 0.85)); doc.circle(cx + 11, ky + 13, 6.5, 'F');
      text(value, cx + 11, ky + 15.3, { size: value.length > 3 ? 9 : 12, bold: true, color: rgb(hex), align: 'center' });
      text(label, cx + 21, ky + 11.5, { size: 9.5, bold: true });
      text(sub, cx + 21, ky + 17, { size: 7.2, color: MUTED, maxWidth: kw - 24 });
    };
    kpi(0, 'Critical', String(cv.totals.Critical), 'Critical path, >10 days late or on hold', SEVERITY_HEX.Critical);
    kpi(1, 'High', String(cv.totals.High), 'Critical path late, or >15 days late', SEVERITY_HEX.High);
    kpi(2, 'On Critical Path', String(cv.totals.onPath), 'Open activities with zero float', '#7c3aed');
    kpi(3, 'Longest Delay', `${cv.totals.maxDelay}d`, `Medium-risk items: ${cv.totals.Medium}`, '#0f172a');

    // by section: completed / ongoing / not started (pie + stacked bar), same numbers as the dashboard panel
    const by = ky + kh + 4, bh = H - 10 - by - 1, bw = 150;
    card(M, by, bw, bh, STATUS_HEX.done);
    text('Section Status', M + 5, by + 8, { size: 11, bold: true });
    const leg: [string, string][] = [['Completed', STATUS_HEX.done], ['Ongoing', STATUS_HEX.ongoing], ['Not started', STATUS_HEX.notStarted]];
    let lgx = M + bw - 74;
    for (const [l, c] of leg) { doc.setFillColor(...rgb(c)); doc.roundedRect(lgx, by + 5.3, 4, 3.4, 0.7, 0.7, 'F'); text(l, lgx + 5.5, by + 8.2, { size: 7.5, color: [51, 65, 85] }); lgx += l === 'Not started' ? 26 : 24; }
    const rows = sectionStatusRows(x.activities, secKeys);
    const top = by + 13, bottom = by + bh - 4, rh = (bottom - top) / Math.max(1, rows.length);
    const labelW = 48, px = M + 5 + labelW + 6, x0 = px + 9, x1 = M + bw - 22, sw = x1 - x0;
    // a pie as a fan of thin triangles (jsPDF has no arc fill)
    const pie = (cx: number, cy: number, r: number, parts: { n: number; hex: string }[]) => {
      const tot = parts.reduce((t, p) => t + p.n, 0) || 1;
      let a0 = -Math.PI / 2;
      for (const p of parts) {
        if (!p.n) continue;
        const a1 = a0 + (2 * Math.PI * p.n) / tot, steps = Math.max(2, Math.ceil(((a1 - a0) / (2 * Math.PI)) * 72));
        doc.setFillColor(...rgb(p.hex));
        for (let k = 0; k < steps; k++) {
          const t0 = a0 + ((a1 - a0) * k) / steps, t1 = a0 + ((a1 - a0) * (k + 1)) / steps + 0.002;
          doc.triangle(cx, cy, cx + r * Math.cos(t0), cy + r * Math.sin(t0), cx + r * Math.cos(t1), cy + r * Math.sin(t1), 'F');
        }
        a0 = a1;
      }
      doc.setFillColor(255, 255, 255); doc.circle(cx, cy, r * 0.5, 'F');
    };
    rows.forEach((r, i) => {
      const cy = top + i * rh + rh / 2, color = colors.get(r.key) ?? GREEN;
      doc.setFillColor(...mix(color, 0.88)); doc.roundedRect(M + 3, top + i * rh + 0.6, bw - 6, rh - 1.2, 1.5, 1.5, 'F');
      doc.setFillColor(...rgb(color)); doc.rect(M + 4, cy - rh * 0.3, 1.1, rh * 0.6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
      let lines = doc.splitTextToSize(clean(r.key), labelW - 4) as string[];
      if (lines.length > 2) { lines = lines.slice(0, 2); while (doc.getTextWidth(`${lines[1]}…`) > labelW - 4 && lines[1].length > 3) lines[1] = lines[1].slice(0, -1); lines[1] = `${lines[1]}…`; }
      lines.forEach((ln, j) => text(ln, M + 7, cy + 1 + (j - (lines.length - 1) / 2) * 3, { size: 7, bold: true }));
      const parts = [{ n: r.done.length, hex: STATUS_HEX.done }, { n: r.ongoing.length, hex: STATUS_HEX.ongoing }, { n: r.notStarted.length, hex: STATUS_HEX.notStarted }];
      pie(px, cy, Math.min(4.8, rh * 0.42), parts);
      const h = Math.min(6.5, rh * 0.5);
      let bx = x0;
      for (const p of parts) {
        if (!p.n) continue;
        const w = (sw * p.n) / Math.max(1, r.total);
        doc.setFillColor(...rgb(p.hex)); doc.rect(bx, cy - h / 2, w, h, 'F');
        const lab = `${p.n} (${sharePct(p.n, r.total)}%)`;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(6.3);
        if (doc.getTextWidth(lab) + 1.5 < w) text(lab, bx + w / 2, cy + 1, { size: 6.3, bold: true, color: [255, 255, 255], align: 'center' });
        else if (doc.getTextWidth(String(p.n)) + 1 < w) text(String(p.n), bx + w / 2, cy + 1, { size: 6.3, bold: true, color: [255, 255, 255], align: 'center' });
        bx += w;
      }
      text(`${r.progress.toFixed(1)}%`, M + bw - 5, cy - 0.2, { size: 8, bold: true, align: 'right' });
      text(`${r.done.length}/${r.ongoing.length}/${r.notStarted.length}`, M + bw - 5, cy + 3, { size: 5.8, color: MUTED, align: 'right' });
    });

    // top critical activities with delay bars
    const lx = M + bw + 4, lw = W - M - lx;
    card(lx, by, lw, bh, SEVERITY_HEX.High);
    text('Top Critical Activities', lx + 5, by + 8, { size: 11, bold: true });
    text(`${cv.items.length} critical / high items, most severe first`, lx + 5, by + 12.5, { size: 7.5, color: MUTED });
    const rowH = 6.4, maxRows = Math.floor((bh - 22) / rowH);
    const shownC = cv.items.slice(0, maxRows - (cv.items.length > maxRows ? 1 : 0));
    const maxD = Math.max(1, ...shownC.map((it) => it.delayDays));
    let iy = by + 20;
    if (!cv.items.length) text('No critical or high-risk activities. The schedule is under control.', lx + 5, iy + 4, { size: 8.5, color: rgb('#059669') });
    shownC.forEach((it, j) => {
      if (j % 2 === 0) { doc.setFillColor(...SOFT); doc.rect(lx + 2, iy - 4.3, lw - 4, rowH, 'F'); }
      doc.setFillColor(...rgb(colors.get(it.section) ?? GREEN)); doc.rect(lx + 3, iy - 3.6, 1.2, 4.6, 'F');
      const kw2 = chip(it.severity === 'Critical' ? 'CRIT' : 'HIGH', lx + 6, iy, SEVERITY_HEX[it.severity as 'Critical' | 'High'], { size: 5.6 });
      text(it.activityId, lx + 7.5 + kw2, iy, { size: 7, bold: true });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8);
      let nm = clean(it.activityName);
      const nx = lx + 22 + kw2, nameW = 40;
      while (doc.getTextWidth(nm) > nameW && nm.length > 4) nm = `${nm.slice(0, -2)}…`;
      text(nm, nx, iy, { size: 6.8, color: [51, 65, 85] });
      const dbx = nx + nameW + 2, dbw = lx + lw - 22 - dbx;
      const dw = Math.max(1, (dbw * it.delayDays) / maxD);
      doc.setFillColor(...rgb(colors.get(it.section) ?? GREEN)); doc.roundedRect(dbx, iy - 2.9, dw, 3.4, 1, 1, 'F');
      text(`+${it.delayDays}d`, dbx + dw + 1.2, iy, { size: 6.6, bold: true, color: rgb('#be123c') });
      text(ddmm(it.forecastEnd), lx + lw - 4, iy, { size: 6.6, color: MUTED, align: 'right' });
      iy += rowH;
    });
    if (cv.items.length > shownC.length) text(`+ ${cv.items.length - shownC.length} more critical / high activities`, lx + 6, iy, { size: 7.5, bold: true, color: MUTED });
    text('Bar = days late.  Right = forecast finish (dd-mm).', lx + 5, by + bh - 2.5, { size: 6.3, color: MUTED });
  }

  // ── Page 6: critical activity details (planned vs actual, delay, reason) ──
  page(6, 'Critical Activity Details', 'Planned vs actual progress, delay and the reason entered in the Master Schedule for each critical / high activity');
  {
    const ty = 38, th = H - 10 - ty - 1;
    card(M, ty, W - 2 * M, th, SEVERITY_HEX.Critical);
    // columns
    const cSev = M + 4, cAct = M + 18, cPA = M + 104, cDel = cPA + 46, cFc = cDel + 40, cRe = cFc + 20, cEnd = W - M - 4;
    const hy = ty + 8;
    const head: [string, number][] = [['SEVERITY', cSev], ['ACTIVITY', cAct], ['PLANNED vs ACTUAL', cPA], ['DELAY', cDel], ['FORECAST', cFc], ['REASON (from Master Schedule)', cRe]];
    head.forEach(([t2, xx]) => text(t2, xx, hy, { size: 6.8, bold: true, color: MUTED }));
    doc.setFillColor(...rgb(PLAN_HEX)); doc.roundedRect(cPA + 31, hy - 2.4, 3, 2.4, 0.5, 0.5, 'F');
    doc.setFillColor(...rgb(ACT_HEX)); doc.roundedRect(cPA + 35, hy - 2.4, 3, 2.4, 0.5, 0.5, 'F');
    doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(M + 3, hy + 2.5, W - M - 3, hy + 2.5);
    const rh = 8.6, maxR = Math.floor((th - 18) / rh);
    const rowsD = cv.items.slice(0, maxR - (cv.items.length > maxR ? 1 : 0));
    const maxD = Math.max(1, ...rowsD.map((it) => it.delayDays));
    let ry = hy + 4;
    if (!cv.items.length) text('No critical or high-risk activities. The schedule is under control.', M + 6, ry + 8, { size: 9, color: rgb('#059669') });
    rowsD.forEach((it) => {
      const sc2 = colors.get(it.section) ?? GREEN, cy = ry + rh / 2;
      doc.setFillColor(...mix(sc2, 0.92)); doc.roundedRect(M + 3, ry + 0.4, W - 2 * M - 6, rh - 0.8, 1.2, 1.2, 'F');
      chip(it.severity === 'Critical' ? 'CRIT' : 'HIGH', cSev, cy + 1.2, SEVERITY_HEX[it.severity as 'Critical' | 'High'], { size: 6 });
      doc.setFillColor(...rgb(sc2)); doc.rect(cAct - 2.5, ry + 1.4, 1.1, rh - 2.8, 'F');
      text(it.activityId, cAct, cy - 0.6, { size: 7.2, bold: true });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
      let nm = clean(it.activityName);
      while (doc.getTextWidth(nm) > cPA - cAct - 18 && nm.length > 4) nm = `${nm.slice(0, -2)}…`;
      text(nm, cAct + 13, cy - 0.6, { size: 7, color: [30, 41, 59] });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(5.8);
      let sn = clean(it.section);
      while (doc.getTextWidth(sn) > cPA - cAct - 4 && sn.length > 4) sn = `${sn.slice(0, -2)}…`;
      text(sn, cAct, cy + 2.8, { size: 5.8, color: rgb(sc2).map((c) => Math.round(c * 0.7)) as RGB });
      // planned vs actual
      const pb = (v: number, yy: number, hex: string) => {
        doc.setFillColor(...mix('#94a3b8', 0.82)); doc.roundedRect(cPA, yy, 30, 1.9, 0.9, 0.9, 'F');
        if (v > 0) { doc.setFillColor(...rgb(hex)); doc.roundedRect(cPA, yy, Math.max(1.9, (30 * Math.min(100, v)) / 100), 1.9, 0.9, 0.9, 'F'); }
        text(`${v.toFixed(0)}%`, cPA + 32, yy + 1.7, { size: 6, bold: true, color: [51, 65, 85] });
      };
      pb(it.plannedPct, cy - 2.6, PLAN_HEX);
      pb(it.progress, cy + 0.7, ACT_HEX);
      // delay
      const dw = Math.max(1.5, (30 * it.delayDays) / maxD);
      doc.setFillColor(...rgb(sc2)); doc.roundedRect(cDel, cy - 1.6, dw, 3.2, 1.2, 1.2, 'F');
      text(`+${it.delayDays}d`, cDel + dw + 1.2, cy + 0.9, { size: 6.8, bold: true, color: rgb('#be123c') });
      text(fmt(it.forecastEnd), cFc, cy + 0.9, { size: 6.8, color: [51, 65, 85] });
      // reason (two lines)
      if (it.reason) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.6);
        const lines = (doc.splitTextToSize(clean(it.reason), cEnd - cRe) as string[]).slice(0, 2);
        if ((doc.splitTextToSize(clean(it.reason), cEnd - cRe) as string[]).length > 2) lines[1] = `${lines[1].slice(0, -1)}…`;
        lines.forEach((ln, j) => text(ln, cRe, cy - 0.6 + j * 2.9 - (lines.length - 1) * 0.9, { size: 6.6, color: [30, 41, 59] }));
      } else text('Reason not entered', cRe, cy + 0.9, { size: 6.6, color: rgb('#e11d48') });
      ry += rh;
    });
    if (cv.items.length > rowsD.length) text(`+ ${cv.items.length - rowsD.length} more critical / high activities (see the Master Schedule)`, M + 6, ry + 4, { size: 7.5, bold: true, color: MUTED });
  }

  }
}
