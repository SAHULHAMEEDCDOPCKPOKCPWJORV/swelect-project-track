'use client';
// Chart pictures for the client PDF report. They follow the website charts (same points, colours and markers)
// on a white page, drawn at 2x so they stay sharp when printed.
import { fmt } from './calendar';
import type { ChartPoint } from './scurveView';

type Ctx = CanvasRenderingContext2D;
const FONT = 'Helvetica, Arial, sans-serif';
const SCALE = 2;
export const BLUE = '#3b82f6';
export const GREEN = '#10b981';
export const AMBER = '#f59e0b';
const INK = '#0f172a', MUTED = '#64748b', GRID = '#e2e8f0';

function surface(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * SCALE);
  cv.height = Math.round(h * SCALE);
  const g = cv.getContext('2d')!;
  g.scale(SCALE, SCALE);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, w, h);
  return [cv, g];
}
const font = (g: Ctx, px: number, weight = 'normal') => { g.font = `${weight} ${px}px ${FONT}`; };

/** Monotone cubic path through the points (like the website's "monotone" lines). */
function smooth(g: Ctx, pts: [number, number][]) {
  const n = pts.length;
  g.moveTo(pts[0][0], pts[0][1]);
  if (n < 3) { for (let i = 1; i < n; i++) g.lineTo(pts[i][0], pts[i][1]); return; }
  const d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0] || 1));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = (x1 - x0) / 3;
    g.bezierCurveTo(x0 + h, y0 + m[i] * h, x1 - h, y1 - m[i + 1] * h, x1, y1);
  }
}

export interface SiteCurveOpts {
  width: number;
  height: number;
  today: string;
  baseline: string;
  /** Planned COD fixed by hand; otherwise the baseline. */
  plannedCod?: string;
  forecast: string;
  /** Expected COD: actual end date of the last activity (violet line, like Planned COD) */
  expectedCod?: string | null;
  /** smaller type and dots for the section grid */
  compact?: boolean;
}

/** The website S-curve: planned (blue), actual earned (green), forecast (green dashed), Planned COD and Today lines. */
export function siteSCurvePng(data: ChartPoint[], o: SiteCurveOpts): string {
  const { width: W, height: H, compact } = o;
  const [cv, g] = surface(W, H);
  const fs = compact ? 10 : 12;
  // an Expected COD label needs one more text row above the plot
  const L = compact ? 40 : 48, R = compact ? 14 : 20, T = (compact ? 22 : 28) + (o.expectedCod ? fs + 4 : 0), B = compact ? 46 : 52;
  const pw = W - L - R, ph = H - T - B;
  // grid + y axis
  font(g, fs);
  g.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const y = T + ph - (i / 4) * ph;
    g.strokeStyle = GRID;
    g.lineWidth = 1;
    g.setLineDash([3, 3]);
    g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke();
    g.setLineDash([]);
    g.fillStyle = MUTED;
    g.fillText(`${i * 25}%`, L - 6, y + 4);
  }
  g.strokeStyle = '#cbd5e1';
  g.beginPath(); g.moveTo(L, T); g.lineTo(L, T + ph); g.lineTo(L + pw, T + ph); g.stroke();
  const n = data.length;
  if (n < 2) {
    g.textAlign = 'center';
    g.fillStyle = MUTED;
    g.fillText('Not enough data for a curve yet', L + pw / 2, T + ph / 2);
    return cv.toDataURL('image/png');
  }
  const X = (i: number) => L + (i / (n - 1)) * pw;
  const Y = (v: number) => T + ph - (Math.max(0, Math.min(100, v)) / 100) * ph;
  // x labels without overlap (first and last always shown)
  g.textAlign = 'center';
  g.fillStyle = MUTED;
  const lw = Math.max(...data.map((p) => g.measureText(p.label).width)) + (compact ? 8 : 14);
  // last label first (kept inside the chart), then left to right with no overlap
  const lastX = Math.min(X(n - 1), W - 4 - lw / 2 + (compact ? 4 : 7));
  g.fillText(data[n - 1].label, lastX, T + ph + fs + 6);
  let prevX = -Infinity;
  for (let i = 0; i < n - 1; i++) {
    const xi = Math.max(X(i), L + 2);
    if (xi - prevX < lw || lastX - xi < lw) continue;
    g.fillText(data[i].label, xi, T + ph + fs + 6);
    prevX = xi;
  }

  const vline = (i: number, color: string, dash: number[]) => {
    g.strokeStyle = color; g.lineWidth = 1.5; g.setLineDash(dash);
    g.beginPath(); g.moveTo(X(i), T); g.lineTo(X(i), T + ph); g.stroke(); g.setLineDash([]);
  };
  const ti = data.findIndex((p) => p.date && p.date >= o.today);
  const pcod = o.plannedCod ?? o.baseline;
  const ci = data.findIndex((p) => p.date === pcod) >= 0 ? data.findIndex((p) => p.date === pcod) : data.findIndex((p) => p.date && p.date >= pcod);
  if (ti >= 0) vline(ti, '#34d399', [2, 3]);
  if (ci >= 0) vline(ci, AMBER, [6, 3]);
  const ai = o.expectedCod ? (data.findIndex((p) => p.date === o.expectedCod) >= 0 ? data.findIndex((p) => p.date === o.expectedCod) : data.findIndex((p) => p.date && p.date >= o.expectedCod!)) : -1;
  if (ai >= 0) vline(ai, '#a855f7', [6, 3]);

  const series = (key: 'planned' | 'actual' | 'forecast', color: string, dash: number[], dots: boolean, width: number) => {
    // a null breaks the line, as on the website
    const runs: [number, number][][] = [[]];
    data.forEach((p, i) => { const v = p[key]; if (v == null) { if (runs[runs.length - 1].length) runs.push([]); } else runs[runs.length - 1].push([X(i), Y(v)]); });
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash(dash);
    for (const r of runs) if (r.length) { g.beginPath(); smooth(g, r); g.stroke(); }
    g.setLineDash([]);
    if (dots) for (const r of runs) for (const [x, y] of r) { g.fillStyle = color; g.beginPath(); g.arc(x, y, compact ? 2.2 : 3, 0, Math.PI * 2); g.fill(); }
  };
  series('planned', BLUE, [], true, compact ? 2 : 2.5);
  series('actual', GREEN, [], true, compact ? 2 : 2.5);
  series('forecast', GREEN, [5, 4], false, 2);

  // labels for the reference lines
  if (ti >= 0) {
    // small pill at the foot of the Today line, so it never sits on top of the curves
    font(g, fs - 1.5, 'bold');
    const t = 'Today', tw = g.measureText(t).width + 10, th = fs + 3;
    const px = Math.max(L + 1, Math.min(X(ti) - tw / 2, L + pw - tw - 1)), py = T + ph - th - 3;
    g.fillStyle = '#059669';
    g.beginPath(); g.roundRect(px, py, tw, th, th / 2); g.fill();
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.fillText(t, px + tw / 2, py + th - 4);
  }
  if (ci >= 0) {
    font(g, fs, 'bold');
    const right = ci / Math.max(1, n - 1) > 0.5;
    g.fillStyle = '#d97706';
    g.textAlign = right ? 'right' : 'left';
    g.fillText(`Planned COD ${fmt(pcod)}`, X(ci) + (right ? -5 : 5), T - 7);
  }
  if (ai >= 0) {
    // one row above the Planned COD text, above the plot (same as the website)
    font(g, fs, 'bold');
    const right = ai / Math.max(1, n - 1) > 0.5;
    g.fillStyle = '#9333ea';
    g.textAlign = right ? 'right' : 'left';
    g.fillText(`Expected COD ${fmt(o.expectedCod!)}`, X(ai) + (right ? -5 : 5), T - 7 - (fs + 4));
  }
  // legend
  font(g, fs);
  let items: [string, string, boolean][] = [['Actual Earned %', GREEN, false], ['Forecast %', GREEN, true], ['Planned Baseline %', BLUE, false]];
  if (items.reduce((sum, [t]) => sum + g.measureText(t).width + 30, 0) > W - 8) items = [['Actual %', GREEN, false], ['Forecast %', GREEN, true], ['Planned %', BLUE, false]];
  const widths = items.map(([t]) => g.measureText(t).width + 30);
  let x = L + pw / 2 - widths.reduce((s, w) => s + w, 0) / 2;
  const ly = H - (compact ? 9 : 12);
  items.forEach(([t, c, dashed], i) => {
    g.strokeStyle = c; g.lineWidth = 2; g.setLineDash(dashed ? [4, 3] : []);
    g.beginPath(); g.moveTo(x, ly - 4); g.lineTo(x + 16, ly - 4); g.stroke(); g.setLineDash([]);
    g.fillStyle = c; g.beginPath(); g.arc(x + 8, ly - 4, 2.6, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#334155'; g.textAlign = 'left'; g.fillText(t, x + 21, ly);
    x += widths[i];
  });
  return cv.toDataURL('image/png');
}

/** Progress ring: thick arc = actual %, thin outer arc = planned %, big number in the centre. */
export function ringPng(actual: number, planned: number, color: string, o: { size: number; label?: string; big?: boolean }): string {
  const S = o.size;
  const [cv, g] = surface(S, S);
  const c = S / 2, r = S / 2 - (o.big ? 16 : 11), lw = o.big ? 20 : 13;
  const start = -Math.PI / 2;
  const arc = (rad: number, frac: number, color2: string, width: number) => {
    g.strokeStyle = color2; g.lineWidth = width; g.lineCap = 'round';
    g.beginPath(); g.arc(c, c, rad, start, start + Math.PI * 2 * Math.max(0, Math.min(1, frac))); g.stroke();
  };
  g.strokeStyle = '#eef2f7'; g.lineWidth = lw; g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); g.stroke();
  if (actual > 0) arc(r, actual / 100, color, lw);
  g.strokeStyle = '#e2e8f0'; g.lineWidth = 3; g.beginPath(); g.arc(c, c, r + lw / 2 + 5, 0, Math.PI * 2); g.stroke();
  if (planned > 0) arc(r + lw / 2 + 5, planned / 100, '#94a3b8', 3);
  g.textAlign = 'center';
  g.fillStyle = INK;
  font(g, o.big ? S * 0.17 : S * 0.2, 'bold');
  g.fillText(`${actual.toFixed(o.big ? 2 : 1)}%`, c, c + (o.big ? 2 : S * 0.05));
  if (o.big) {
    font(g, S * 0.065);
    g.fillStyle = MUTED;
    g.fillText(o.label ?? 'PHYSICAL PROGRESS', c, c + S * 0.12);
    g.fillText(`Planned ${planned.toFixed(2)}%`, c, c + S * 0.2);
  }
  return cv.toDataURL('image/png');
}

export interface WeekRow { name: string; color: string; prev: number; last: number }

/** Horizontal grouped bars: progress gained by each section in the previous week and the last week. */
export function weekBarsPng(rows: WeekRow[], o: { width: number; height: number; prevLabel: string; lastLabel: string }): string {
  const { width: W, height: H } = o;
  const [cv, g] = surface(W, H);
  const L = 190, R = 46, T = 30, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const max = Math.max(5, ...rows.flatMap((r) => [r.prev, r.last]));
  const top = Math.ceil(max / 5) * 5;
  const X = (v: number) => L + (v / top) * pw;
  font(g, 11);
  // legend
  const leg: [string, string][] = [[o.prevLabel, '#818cf8'], [o.lastLabel, GREEN]];
  let lx = L;
  for (const [t, c] of leg) { g.fillStyle = c; g.fillRect(lx, 8, 12, 12); g.fillStyle = '#334155'; g.textAlign = 'left'; g.fillText(t, lx + 17, 18); lx += g.measureText(t).width + 40; }
  // grid
  for (let i = 0; i <= 5; i++) {
    const v = (top / 5) * i, x = X(v);
    g.strokeStyle = GRID; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, T); g.lineTo(x, T + ph); g.stroke(); g.setLineDash([]);
    g.fillStyle = MUTED; g.textAlign = 'center'; g.fillText(`${Math.round(v * 10) / 10}%`, x, T + ph + 16);
  }
  const band = ph / Math.max(1, rows.length), bh = Math.min(13, band * 0.32);
  rows.forEach((r, i) => {
    const cy = T + band * i + band / 2;
    g.fillStyle = r.color; g.fillRect(8, cy - 7, 5, 14);
    g.fillStyle = '#1e293b'; g.textAlign = 'left'; font(g, 11, 'bold');
    let name = r.name;
    while (g.measureText(name).width > L - 30 && name.length > 4) name = `${name.slice(0, -2)}…`;
    g.fillText(name, 18, cy + 4);
    font(g, 10.5);
    const bar = (v: number, y: number, c: string, strong: boolean) => {
      g.fillStyle = c;
      const w = Math.max(v > 0 ? 2 : 0, X(v) - L);
      g.beginPath(); g.roundRect(L, y, w, bh, 3); g.fill();
      g.fillStyle = strong ? '#065f46' : '#4338ca'; font(g, 10.5, strong ? 'bold' : 'normal'); g.textAlign = 'left';
      g.fillText(`${v.toFixed(2)}%`, L + w + 5, y + bh - 2);
    };
    bar(r.prev, cy - bh - 1, '#818cf8', false);
    bar(r.last, cy + 1, GREEN, true);
  });
  return cv.toDataURL('image/png');
}
