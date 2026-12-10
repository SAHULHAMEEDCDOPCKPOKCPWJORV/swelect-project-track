// A very small PDF writer for the backup summary (text only, A4, Helvetica). No extra library needed.
export interface PdfLine { text: string; size?: number; bold?: boolean; gap?: number; color?: [number, number, number] }

const esc = (s: string) => s.replace(/[^\x20-\x7e]/g, (ch) => ({ '₹': 'Rs', '–': '-', '—': '-', '’': "'", '‘': "'", '“': '"', '”': '"', '·': '-', '✓': 'OK' } as Record<string, string>)[ch] ?? '?')
  .replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

export function textPdf(lines: PdfLine[], title = 'Document'): Buffer {
  const W = 595, H = 842, M = 48;
  const pages: string[] = [];
  let ops: string[] = [], y = H - M;
  const flush = () => { pages.push(ops.join('\n')); ops = []; y = H - M; };
  for (const l of lines) {
    const size = l.size ?? 10, lead = size * 1.45 + (l.gap ?? 0);
    // wrap long lines (approximate Helvetica width)
    const maxChars = Math.floor((W - 2 * M) / (size * 0.5));
    const parts: string[] = [];
    let rest = l.text;
    while (rest.length > maxChars) { let cut = rest.lastIndexOf(' ', maxChars); if (cut < maxChars * 0.5) cut = maxChars; parts.push(rest.slice(0, cut)); rest = rest.slice(cut).trimStart(); }
    parts.push(rest);
    for (const p of parts) {
      if (y - lead < M) flush();
      y -= lead;
      const [r, g, b] = l.color ?? [0.1, 0.12, 0.16];
      ops.push(`BT ${r} ${g} ${b} rg /${l.bold ? 'F2' : 'F1'} ${size} Tf ${M} ${y.toFixed(1)} Td (${esc(p)}) Tj ET`);
    }
  }
  flush();
  // footer with page numbers
  const total = pages.length;
  const withFooter = pages.map((p, i) => `${p}\nBT 0.45 0.5 0.55 rg /F1 8 Tf ${M} 24 Td (${esc(title)} - page ${i + 1} of ${total}) Tj ET`);

  const objs: string[] = [];
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = withFooter.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${total} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  withFooter.forEach((content, i) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Title (${esc(title)}) /Producer (SWELECT Project Control) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
