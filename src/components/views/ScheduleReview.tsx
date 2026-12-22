'use client';
// The Master Schedule in the form of MS Project: task table on the left, Gantt chart with links on the right.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { Button } from '../ui';
import { addDays, diffDays, fmt, fmtMonth, toDate } from '@/lib/calendar';
import { groupRows, linksText, type TypeDates, type TypePlan, type TypeRow } from '@/lib/projectTypes';

export interface RowEdit {
  patch: (key: number, p: Partial<TypeRow>) => void;
  /** These three return false when the value is not possible (the old value then comes back). */
  start: (key: number, iso: string) => boolean;
  finish: (key: number, iso: string) => boolean;
  links: (key: number, text: string) => boolean;
}

/** One editable cell: the value is used when the cell is left or Enter is pressed; Esc or an impossible value brings the old one back. */
export function Cell({ value, onSave, type = 'text', className, label, title, placeholder, disabled, list }: {
  value: string; onSave: (v: string) => boolean | void; type?: 'text' | 'number' | 'date'; className?: string; label: string; title?: string; placeholder?: string; disabled?: boolean; list?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const esc = useRef(false);
  const done = () => {
    const v = draft;
    setDraft(null);
    if (!esc.current && v !== null && v !== value) onSave(v);
    esc.current = false;
  };
  return (
    <input type={type} list={list} disabled={disabled} aria-label={label} title={title ?? (type === 'text' ? value : undefined)} placeholder={placeholder} value={draft ?? value} {...(type === 'number' ? { min: 0, step: 'any' } : {})}
      onChange={(e) => setDraft(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { esc.current = true; e.currentTarget.blur(); } }}
      className={clsx('w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[13px] text-slate-100 hover:border-dark-500 focus:border-solar-amber focus:bg-dark-900 focus:outline-none disabled:opacity-50', className)} />
  );
}

const H = 30, HEAD = 44;
const ZOOM = { Fit: 0, Months: 3, Weeks: 9, Days: 24 } as const;
type Zoom = keyof typeof ZOOM;
interface Line { kind: 'project' | 'section' | 'task'; wbs: string; name: string; id?: number; row?: TypeRow; d?: TypeDates; days: number; critical?: boolean; float?: number }

const TaskCells = memo(function TaskCells({ l, noText, edit, bad }: { l: Line; noText: string; edit?: RowEdit; bad: boolean }) {
  const r = l.row!, d = l.d, ro = !edit;
  const td = 'h-[30px] border-b border-r border-dark-800 px-1 py-0 align-middle leading-none';
  const inp = '!block !h-[26px] !py-0 !text-[13px]'; // the row must stay exactly as high as its bar in the Gantt chart
  return (
    <>
      <td className={clsx(td, 'text-right font-mono text-xs text-slate-400', bad && 'bg-amber-400/20')}>{l.id}</td>
      <td className={clsx(td, 'font-mono text-xs text-slate-400')}>{l.wbs}</td>
      <td className={clsx(td, 'pl-4')}>{ro ? <span className="block truncate text-[13px] text-slate-100" title={r.name}>{r.name}</span> : <Cell className={inp} value={r.name} label={`Name of activity ${l.id}`} onSave={(v) => edit.patch(r.key, { name: v })} />}</td>
      <td className={td}>{ro ? <span className="block text-right font-mono text-xs">{r.days}</span> : <Cell type="number" className={`${inp} text-right font-mono`} value={String(r.days)} label={`Duration of activity ${l.id}`} onSave={(v) => { const n = Math.round(Number(v)); if (v !== '' && n >= 0 && n <= 3000) edit.patch(r.key, { days: n }); }} />}</td>
      <td className={td}>{ro || !d ? <span className="font-mono text-xs">{d ? fmt(d.start) : '—'}</span> : <Cell type="date" className={`${inp} font-mono`} value={d.start} label={`Start of activity ${l.id}`} onSave={(v) => edit.start(r.key, v)} />}</td>
      <td className={td}>{ro || !d ? <span className="font-mono text-xs">{d ? fmt(d.end) : '—'}</span> : <Cell type="date" className={`${inp} font-mono`} value={d.end} label={`Finish of activity ${l.id}`} onSave={(v) => edit.finish(r.key, v)} />}</td>
      <td className={td}>{ro ? <span className="font-mono text-xs">{noText}</span> : <Cell className={`${inp} font-mono`} value={noText} label={`Predecessors of activity ${l.id}`} onSave={(v) => edit.links(r.key, v)} />}</td>
      <td className={clsx(td, 'text-right font-mono text-xs', l.critical ? 'font-bold text-rose-400' : 'text-slate-400')}>{l.critical ? 'Critical' : l.float}</td>
      <td className={td}>{ro ? <span className="block text-right font-mono text-xs">{r.quantity ?? ''}</span> : <Cell type="number" className={`${inp} text-right font-mono`} value={r.quantity == null ? '' : String(r.quantity)} label={`Total quantity of activity ${l.id}`} onSave={(v) => edit.patch(r.key, { quantity: v === '' ? null : Math.max(0, Number(v)) })} />}</td>
      <td className={td}>{ro ? <span className="text-xs">{r.uom}</span> : <Cell className={inp} value={r.uom} label={`Unit of activity ${l.id}`} onSave={(v) => edit.patch(r.key, { uom: v.trim().slice(0, 20) })} />}</td>
    </>
  );
});

export default function ScheduleReview({ title, rows, plan, floats, edit, marked }: { title: string; rows: TypeRow[]; plan: Pick<TypePlan, 'dates' | 'start' | 'finish' | 'calendarDays' | 'workingDays'>; floats: Map<number, number>; edit?: RowEdit; marked?: Set<number> }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState<Zoom>('Fit');
  const [onlyCritical, setOnlyCritical] = useState(false);
  const [showLinks, setShowLinks] = useState(true);
  const left = useRef<HTMLDivElement>(null), right = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(600);
  useEffect(() => {
    const el = right.current;
    if (!el) return;
    const o = new ResizeObserver(() => setWide(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const noOf = useMemo(() => new Map(rows.map((r, i) => [r.key, i + 1])), [rows]);
  const isCrit = (k: number) => (floats.get(k) ?? 1) <= 0;

  const lines = useMemo(() => {
    const out: Line[] = [{ kind: 'project', wbs: '0', name: title, d: { start: plan.start, end: plan.finish }, days: plan.workingDays }];
    groupRows(rows).forEach((s, i) => {
      const on = s.rows.filter((r) => r.on && (!onlyCritical || (floats.get(r.key) ?? 1) <= 0));
      if (!on.length) return;
      const ds = s.rows.filter((r) => r.on).map((r) => plan.dates.get(r.key)).filter(Boolean) as TypeDates[];
      const start = ds.reduce((a, d) => (!a || d.start < a ? d.start : a), ''), end = ds.reduce((a, d) => (d.end > a ? d.end : a), '');
      out.push({ kind: 'section', wbs: String(i + 1), name: s.name, d: start ? { start, end } : undefined, days: start ? diffDays(start, end) + 1 : 0 });
      if (closed.has(s.name)) return;
      let n = 0;
      for (const r of s.rows) { if (!r.on) continue; n++; if (!onlyCritical || (floats.get(r.key) ?? 1) <= 0) out.push({ kind: 'task', wbs: `${i + 1}.${n}`, name: r.name, id: noOf.get(r.key), row: r, d: plan.dates.get(r.key), days: r.days, critical: (floats.get(r.key) ?? 1) <= 0, float: floats.get(r.key) }); }
    });
    return out;
  }, [rows, plan, floats, closed, onlyCritical, title, noOf]);

  // ── Time scale ──
  const from = addDays(plan.start, -3), total = Math.max(14, diffDays(from, plan.finish) + 8);
  const px = ZOOM[zoom] || Math.max(0.8, (wide - 2) / total);
  const W = Math.round(total * px), body = lines.length * H;
  const x = (iso: string) => diffDays(from, iso) * px;
  const months: { x: number; w: number; t: string }[] = [], ticks: { x: number; t: string }[] = [];
  for (let i = 0; i < total; ) {
    const day = addDays(from, i), dt = toDate(day);
    const len = Math.min(total - i, new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate() - dt.getUTCDate() + 1);
    months.push({ x: i * px, w: len * px, t: fmtMonth(day) });
    i += len;
  }
  const every = px >= 18 ? 1 : px >= 6 ? 7 : px >= 2.2 ? 14 : 0;
  if (every) for (let i = 0; i < total; i++) { const dt = toDate(addDays(from, i)); if (every === 1 || (dt.getUTCDay() === 1 && (every === 7 || Math.floor(dt.getTime() / 6048e5) % 2 === 0))) ticks.push({ x: i * px, t: String(dt.getUTCDate()) }); }
  const at = new Map(lines.map((l, i) => [l.row?.key, i]));

  const sync = (a: HTMLDivElement | null, b: HTMLDivElement | null) => { if (a && b && Math.abs(a.scrollTop - b.scrollTop) > 1) b.scrollTop = a.scrollTop; };
  const names = groupRows(rows).map((s) => s.name), allClosed = names.every((n) => closed.has(n));
  const th = 'sticky top-0 z-10 border-b border-r border-dark-600 bg-dark-800 px-1.5 text-left text-xs font-semibold text-slate-300';
  return (
    <div data-testid="schedule-review">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
        <Button variant="outline" size="sm" onClick={() => setClosed(allClosed ? new Set() : new Set(names))}>{allClosed ? <ChevronsUpDown className="h-4 w-4" /> : <ChevronsDownUp className="h-4 w-4" />}{allClosed ? 'Open all' : 'Close all'}</Button>
        <span className="flex overflow-hidden rounded-lg border border-dark-600" role="group" aria-label="Time scale">{(Object.keys(ZOOM) as Zoom[]).map((z) => <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)} className={clsx('px-2.5 py-1.5 font-semibold', zoom === z ? 'bg-brand-emerald/25 text-emerald-300' : 'hover:bg-dark-800')}>{z}</button>)}</span>
        <label className="flex items-center gap-1.5"><input type="checkbox" className="h-4 w-4 accent-rose-500" checked={onlyCritical} onChange={(e) => setOnlyCritical(e.target.checked)} />Critical path only</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={showLinks} onChange={(e) => setShowLinks(e.target.checked)} />Links</label>
        <span className="ml-auto flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1"><i className="h-2.5 w-5 rounded-sm bg-sky-500" />Activity</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-5 rounded-sm bg-rose-500" />Critical</span>
          <span className="flex items-center gap-1"><i className="h-1.5 w-5 bg-slate-400" />Summary</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rotate-45 bg-amber-400" />Milestone</span>
        </span>
      </div>
      <div className="flex h-[68vh] min-h-[360px] overflow-hidden rounded-lg border border-dark-600 bg-dark-950">
        <div ref={left} onScroll={() => sync(left.current, right.current)} className="w-[62%] shrink-0 overflow-auto border-r-2 border-dark-500">
          <table className="table-fixed border-separate border-spacing-0 text-slate-200" style={{ width: 944 }}>
            <colgroup>{[34, 40, 230, 62, 122, 122, 92, 66, 96, 80].map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
            <thead><tr style={{ height: HEAD }}>{['ID', 'WBS', 'Task name', 'Duration (days)', 'Start', 'Finish', 'Predecessors', 'Total float', 'Total qty', 'UOM'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {lines.map((l) => (l.kind === 'task'
                ? <tr key={l.row!.key} style={{ height: H }} data-testid="review-row"><TaskCells l={l} noText={linksText(l.row!.links, (k) => noOf.get(k) ?? 0)} edit={edit} bad={!!marked?.has(l.row!.key)} /></tr>
                : (
                  <tr key={`${l.kind}-${l.name}`} style={{ height: H }} className={clsx('sec-row font-bold', l.kind === 'project' ? 'bg-brand-emerald/15' : 'bg-dark-800')}>
                    <td className="border-b border-r border-dark-700" /><td className="border-b border-r border-dark-700 px-1 font-mono text-xs">{l.wbs}</td>
                    <td className="border-b border-r border-dark-700 px-1 text-[13px] text-white">
                      {l.kind === 'section'
                        ? <button type="button" className="flex w-full items-center gap-1 text-left" aria-expanded={!closed.has(l.name)} onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(l.name)) n.delete(l.name); else n.add(l.name); return n; })}>{closed.has(l.name) ? <ChevronRight className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}<span className="truncate" title={l.name}>{l.name}</span></button>
                        : <span className="block truncate" title={l.name}>{l.name}</span>}
                    </td>
                    <td className="border-b border-r border-dark-700 px-2 text-right font-mono text-xs">{l.kind === 'project' ? plan.workingDays : l.days}</td>
                    <td className="border-b border-r border-dark-700 px-2 font-mono text-xs">{l.d ? fmt(l.d.start) : '—'}</td><td className="border-b border-r border-dark-700 px-2 font-mono text-xs">{l.d ? fmt(l.d.end) : '—'}</td>
                    <td colSpan={4} className="border-b border-dark-700" />
                  </tr>
                )))}
            </tbody>
          </table>
        </div>
        <div ref={right} onScroll={() => sync(right.current, left.current)} className="min-w-0 flex-1 overflow-auto">
          <div style={{ width: W }}>
            <div className="sticky top-0 z-10 border-b border-dark-600 bg-dark-800" style={{ height: HEAD, width: W }}>
              {months.map((m) => <span key={m.x} className="absolute top-0 overflow-hidden whitespace-nowrap border-r border-dark-600 px-1 text-center text-[11px] font-semibold leading-[22px] text-slate-200" style={{ left: m.x, width: m.w, height: every ? 22 : HEAD }}>{m.w > 34 ? m.t : m.w > 20 ? m.t.slice(0, 3) : ''}</span>)}
              {ticks.map((t) => <span key={t.x} className="absolute top-[22px] border-l border-dark-700 pl-0.5 font-mono text-[10px] leading-[22px] text-slate-400" style={{ left: t.x, height: 22 }}>{t.t}</span>)}
            </div>
            <svg width={W} height={body} role="img" aria-label="Gantt chart" className="block" data-testid="review-gantt">
              <defs>{[['a', '#94a3b8'], ['c', '#f43f5e']].map(([id, c]) => <marker key={id} id={`rv-${id}`} viewBox="0 0 6 6" refX="5.5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L6 3L0 6z" fill={c} /></marker>)}</defs>
              {lines.map((l, i) => (l.kind !== 'task' ? <rect key={i} x={0} y={i * H} width={W} height={H} fill="#94a3b8" opacity={0.1} /> : <line key={i} x1={0} x2={W} y1={(i + 1) * H - 0.5} y2={(i + 1) * H - 0.5} stroke="#94a3b8" opacity={0.14} />))}
              {months.map((m) => <line key={m.x} x1={m.x} x2={m.x} y1={0} y2={body} stroke="#94a3b8" opacity={0.22} />)}
              {lines.map((l, i) => {
                if (!l.d) return null;
                const x1 = x(l.d.start), w = Math.max(2, x(l.d.end) + px - x1), y = i * H;
                const tip = <title>{`${l.name}\n${fmt(l.d.start)} to ${fmt(l.d.end)}`}</title>;
                if (l.kind !== 'task') return <path key={i} d={`M${x1} ${y + 9}h${w}v10l-5 -5h${-Math.max(0, w - 10)}l-5 5z`} fill={l.kind === 'project' ? '#10b981' : '#94a3b8'}>{tip}</path>;
                if (l.days === 0) return <path key={i} d={`M${x1 + px / 2} ${y + 7}l8 8l-8 8l-8 -8z`} fill="#fbbf24" stroke={l.critical ? '#f43f5e' : '#b45309'} strokeWidth={l.critical ? 2 : 1}>{tip}</path>;
                return <rect key={i} x={x1} y={y + 8} width={w} height={14} rx={2} fill={l.critical ? '#f43f5e' : '#0ea5e9'}>{tip}</rect>;
              })}
              {showLinks && lines.flatMap((l, i) => (l.row?.links ?? []).map((k) => {
                const j = at.get(k.to), p = plan.dates.get(k.to);
                if (j === undefined || !p || !l.d) return null;
                const fromEnd = k.type === 'FS' || k.type === 'FF', toEnd = k.type === 'FF' || k.type === 'SF';
                const a = fromEnd ? x(p.end) + px : x(p.start), b = toEnd ? x(l.d.end) + px : x(l.d.start);
                const y1 = j * H + 15, y2 = i * H + 15, out = fromEnd ? a + 5 : a - 5, inn = toEnd ? b + 9 : b - 9, turn = y2 > y1 ? y2 - 15 : y2 + 15;
                const c = l.critical && isCrit(k.to);
                const straight = fromEnd ? inn >= out : inn <= out;
                return <path key={`${l.row!.key}-${k.to}`} d={straight && !toEnd ? `M${a} ${y1}H${out}V${y2}H${b}` : `M${a} ${y1}H${out}V${turn}H${inn}V${y2}H${b}`} fill="none" stroke={c ? '#f43f5e' : '#94a3b8'} strokeWidth={c ? 1.4 : 1} opacity={c ? 0.95 : 0.6} markerEnd={`url(#rv-${c ? 'c' : 'a'})`} />;
              }))}
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
