'use client';
// Chart pictures (PNG) for the page downloads, drawn like the graphs in the app:
//   vendorGraphPng — Contractor & Payments vendor graph (progress % + PO value, work done, invoiced, paid, balance)
//   manpowerPng    — Manpower "Manpower on site" (bars: man-days, line: manpower %)
//   delaysPng      — Delays & Hold: delay in working days per activity (on hold / delayed, critical marked)

const FONT = 'Arial, Helvetica, sans-serif';
type G = CanvasRenderingContext2D;
function canvas(W: number, H: number): [HTMLCanvasElement, G] {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  return [cv, g];
}
function rr(g: G, x: number, y: number, w: number, h: number, r: number) {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath(); g.moveTo(x + q, y); g.arcTo(x + w, y, x + w, y + h, q); g.arcTo(x + w, y + h, x, y + h, q); g.arcTo(x, y + h, x, y, q); g.arcTo(x, y, x + w, y, q); g.closePath();
}
function title(g: G, W: number, t: string, sub: string, accent: string) {
  g.fillStyle = accent; g.fillRect(0, 0, W, 8);
  g.fillStyle = '#0f172a'; g.font = `bold 26px ${FONT}`; g.textAlign = 'left'; g.fillText(t, 28, 48);
  g.fillStyle = '#64748b'; g.font = `17px ${FONT}`; g.fillText(sub, 28, 74);
}
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** ₹ short form, as on the page: ₹950, ₹12k, ₹1.25L, ₹2.4Cr */
export function shortInr(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  const f = (n: number, d: number) => n.toLocaleString('en-IN', { maximumFractionDigits: d });
  if (a < 1000) return `${s}₹${f(Math.round(a), 0)}`;
  if (a < 1e5) return `${s}₹${f(a / 1e3, 0)}k`;
  if (a < 1e7) return `${s}₹${f(a / 1e5, 2)}L`;
  return `${s}₹${f(a / 1e7, 2)}Cr`;
}

export interface VendorBars { vendor: string; contracts: string; progressPct: number | null; po: number | null; workDone: number | null; eligible?: number | null; invoiced: number | null; paid: number | null; balance: number | null; advance?: number }
const AMT = [['po', 'PO value', '#94a3b8'], ['workDone', 'Work done', '#06b6d4'], ['eligible', 'Eligible', '#ec4899'], ['invoiced', 'Invoiced', '#3b82f6'], ['paid', 'Paid', '#10b981'], ['balance', 'Balance', '#f59e0b']] as const;

export function vendorGraphPng(rows: VendorBars[], sub: string, scale?: number): string {
  const W = 1500, T = 110, BAR = 22, GAP = 6, PAD = 22;
  const rowH = PAD * 2 + 7 * (BAR + GAP);
  const H = T + rows.length * rowH + 30;
  const [cv, g] = canvas(W, H);
  title(g, W, 'Vendor-wise contracts', sub, '#a855f7');
  const L = 380, LBL = 120, R = 230, pw = W - L - LBL - R;
  const max = scale ?? Math.max(1, ...rows.flatMap((r) => AMT.map(([k]) => Math.max(0, Number(r[k]) || 0))));
  // legend
  const legend: [string, string][] = [['Progress %', '#a855f7'], ...AMT.map(([, label, c]) => [label, c] as [string, string])];
  g.font = `15px ${FONT}`; g.textAlign = 'left';
  let lx = W - 28 - legend.reduce((t, [l]) => t + g.measureText(l).width + 44, 0);
  for (const [label, c] of legend) { g.fillStyle = c; rr(g, lx, 36, 18, 14, 3); g.fill(); g.fillStyle = '#475569'; g.fillText(label, lx + 24, 48); lx += g.measureText(label).width + 44; }
  rows.forEach((r, i) => {
    const y0 = T + i * rowH;
    if (i % 2 === 0) { g.fillStyle = '#f8fafc'; g.fillRect(0, y0, W, rowH); }
    g.strokeStyle = '#e2e8f0'; g.beginPath(); g.moveTo(0, y0 + rowH); g.lineTo(W, y0 + rowH); g.stroke();
    g.textAlign = 'left'; g.fillStyle = '#0f172a'; g.font = `bold 21px ${FONT}`; g.fillText(cut(r.vendor, 28), 28, y0 + PAD + 20);
    g.fillStyle = '#64748b'; g.font = `15px ${FONT}`;
    const words = cut(r.contracts, 120).split(' '); let line = '', ly = y0 + PAD + 46;
    for (const w of words) { if (g.measureText(`${line} ${w}`).width > L - 60 && line) { g.fillText(line, 28, ly); ly += 19; line = w; } else line = line ? `${line} ${w}` : w; }
    if (line && ly < y0 + rowH - 8) g.fillText(line, 28, ly);
    const bars: [string, string, number | null, string][] = [['Progress', '#a855f7', r.progressPct, r.progressPct == null ? '—' : `${r.progressPct.toFixed(1)}%`],
      ...AMT.map(([k, label, c]) => [label, c, r[k] ?? null, shortInr(r[k] as number | null) + (k === 'paid' && r.advance ? `  (Advance ${shortInr(r.advance)})` : '')] as [string, string, number | null, string])];
    bars.forEach(([label, c, v, txt], j) => {
      const y = y0 + PAD + j * (BAR + GAP);
      g.fillStyle = '#475569'; g.font = `15px ${FONT}`; g.textAlign = 'right'; g.fillText(label, L + LBL - 12, y + 16);
      g.fillStyle = '#eef2f7'; rr(g, L + LBL, y, pw, BAR, 6); g.fill();
      const frac = v == null ? 0 : j === 0 ? Math.min(1, Math.max(0, v / 100)) : Math.max(0, v) / max;
      if (v != null && v !== 0) { g.fillStyle = c; rr(g, L + LBL, y, Math.max(8, pw * frac), BAR, 6); g.fill(); }
      g.textAlign = 'left'; g.fillStyle = '#0f172a'; g.font = `bold 15px ${FONT}`; g.fillText(txt, L + LBL + Math.max(8, pw * frac) + 10, y + 16);
    });
  });
  return cv.toDataURL('image/png');
}

export interface ManpowerBar { name: string; mandays: number; pct: number | null }
export function manpowerPng(rows: ManpowerBar[], ttl: string, sub: string): string {
  const W = 1500, H = 560, L = 90, R = 90, T = 110, B = 110;
  const [cv, g] = canvas(W, H);
  title(g, W, ttl, sub, '#10b981');
  const pw = W - L - R, ph = H - T - B;
  const max = Math.max(1, ...rows.map((r) => r.mandays));
  // round axis steps (1, 2, 5 × 10ⁿ), four of them
  const raw = max / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const stepV = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw) ?? 10 * mag;
  const top = Math.max(4, stepV * 4);
  g.font = `14px ${FONT}`;
  for (let i = 0; i <= 4; i++) {
    const y = T + ph - (i / 4) * ph;
    g.strokeStyle = '#e2e8f0'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#64748b'; g.textAlign = 'right'; g.fillText(String(Math.round((top * i) / 4)), L - 10, y + 5);
    g.textAlign = 'left'; g.fillText(`${i * 25}%`, L + pw + 10, y + 5);
  }
  if (!rows.length) { g.fillStyle = '#94a3b8'; g.font = `20px ${FONT}`; g.textAlign = 'center'; g.fillText('No manpower recorded yet', W / 2, T + ph / 2); return cv.toDataURL('image/png'); }
  const slot = pw / rows.length, bw = Math.max(3, Math.min(46, slot * 0.6));
  const every = Math.ceil(rows.length / 18);
  rows.forEach((r, i) => {
    const x = L + i * slot + slot / 2, h = (r.mandays / top) * ph;
    g.fillStyle = '#10b981'; rr(g, x - bw / 2, T + ph - h, bw, Math.max(0, h), 3); g.fill();
    if (i % every === 0) { g.save(); g.translate(x, T + ph + 12); g.rotate(-Math.PI / 5); g.fillStyle = '#475569'; g.font = `13px ${FONT}`; g.textAlign = 'right'; g.fillText(cut(r.name, 22), 0, 0); g.restore(); }
  });
  g.strokeStyle = '#f59e0b'; g.lineWidth = 3; g.beginPath(); let on = false;
  rows.forEach((r, i) => { if (r.pct == null) return; const x = L + i * slot + slot / 2, y = T + ph - (Math.min(100, r.pct) / 100) * ph; if (on) g.lineTo(x, y); else { g.moveTo(x, y); on = true; } });
  g.stroke();
  rows.forEach((r, i) => { if (r.pct == null) return; const x = L + i * slot + slot / 2, y = T + ph - (Math.min(100, r.pct) / 100) * ph; g.fillStyle = '#f59e0b'; g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill(); });
  // legend
  g.font = `15px ${FONT}`; g.textAlign = 'left';
  g.fillStyle = '#10b981'; rr(g, W - 470, 38, 18, 14, 3); g.fill(); g.fillStyle = '#475569'; g.fillText('Manpower (man-days)', W - 444, 50);
  g.strokeStyle = '#f59e0b'; g.lineWidth = 3; g.beginPath(); g.moveTo(W - 250, 45); g.lineTo(W - 226, 45); g.stroke(); g.fillStyle = '#475569'; g.fillText('Manpower % (right axis)', W - 218, 50);
  return cv.toDataURL('image/png');
}

export interface DelayBar { name: string; delay: number; status: string; critical: boolean }
export function delaysPng(items: DelayBar[], sub: string): string {
  const list = [...items].sort((a, b) => b.delay - a.delay).slice(0, 25);
  const W = 1500, T = 110, rowH = 34, H = T + Math.max(1, list.length) * rowH + 50;
  const [cv, g] = canvas(W, H);
  title(g, W, 'Delays & hold — delay in working days', sub, '#f43f5e');
  const L = 560, R = 160, pw = W - L - R;
  const max = Math.max(1, ...list.map((x) => x.delay));
  if (!list.length) { g.fillStyle = '#10b981'; g.font = `bold 22px ${FONT}`; g.fillText('No delayed or on-hold activities', 28, T + 30); return cv.toDataURL('image/png'); }
  list.forEach((x, i) => {
    const y = T + i * rowH;
    if (i % 2 === 0) { g.fillStyle = '#f8fafc'; g.fillRect(0, y, W, rowH); }
    g.fillStyle = '#1e293b'; g.font = `16px ${FONT}`; g.textAlign = 'left'; g.fillText(cut(x.name, 58), 28, y + 22);
    const c = x.status === 'On Hold' ? '#f59e0b' : x.critical ? '#be123c' : '#f43f5e';
    const w = Math.max(6, (x.delay / max) * pw);
    g.fillStyle = c; rr(g, L, y + 7, w, rowH - 14, 5); g.fill();
    g.fillStyle = '#0f172a'; g.font = `bold 15px ${FONT}`;
    g.fillText(`${x.status === 'On Hold' ? 'HOLD ' : ''}+${x.delay}d${x.critical ? '  critical' : ''}`, L + w + 10, y + 22);
  });
  g.font = `15px ${FONT}`; g.textAlign = 'left';
  for (const [i, [label, c]] of ([['Critical path', '#be123c'], ['Delayed', '#f43f5e'], ['On hold', '#f59e0b']] as const).entries()) {
    const x = W - 470 + i * 160; g.fillStyle = c; rr(g, x, 38, 18, 14, 3); g.fill(); g.fillStyle = '#475569'; g.fillText(label, x + 26, 50);
  }
  return cv.toDataURL('image/png');
}

/** Width / height of a PNG data URL. */
export function pngSize(dataUrl: string): [number, number] {
  const b = atob(dataUrl.split(',')[1].slice(0, 64));
  const n = (i: number) => ((b.charCodeAt(i) << 24) | (b.charCodeAt(i + 1) << 16) | (b.charCodeAt(i + 2) << 8) | b.charCodeAt(i + 3)) >>> 0;
  return [n(16), n(20)];
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function sheetPicture(wb: any, ws: any, dataUrl: string, col: number, row: number, width: number): number {
  const [w, h] = pngSize(dataUrl);
  const height = Math.round((h / w) * width);
  ws.addImage(wb.addImage({ base64: dataUrl, extension: 'png' }), { tl: { col, row }, ext: { width, height }, editAs: 'oneCell' });
  return height;
}
/** Put a picture on the current PDF page, fitted into the box (mm). Returns the height used. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pdfPicture(doc: any, dataUrl: string, x: number, y: number, maxW: number, maxH: number): number {
  const [w, h] = pngSize(dataUrl);
  let pw = maxW, ph = (h / w) * maxW;
  if (ph > maxH) { ph = maxH; pw = (w / h) * maxH; }
  doc.addImage(dataUrl, 'PNG', x, y, pw, ph, undefined, 'FAST');
  return ph;
}
