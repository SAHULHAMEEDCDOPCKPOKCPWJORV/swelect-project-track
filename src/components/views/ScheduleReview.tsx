'use client';
// The Master Schedule in the form of MS Project: task table on the left, Gantt chart with links on the right.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, CalendarCheck2, Info, Pin, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FolderPlus, IndentDecrease, IndentIncrease, ListPlus, Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { Button } from '../ui';
import { addDays, diffDays, fmt, fmtMonth, toDate } from '@/lib/calendar';
import { LEVEL, linksText, outline, type TypeDates, type TypePlan, type TypeRow } from '@/lib/projectTypes';

export interface RowEdit {
  patch: (key: number, p: Partial<TypeRow>) => void;
  /** These return false when the value is not possible (the old value then comes back). */
  start: (key: number, iso: string) => boolean;
  finish: (key: number, iso: string) => boolean;
  links: (key: number, text: string) => boolean;
  successors: (key: number, text: string) => boolean;
  /** Changes of the outline (WBS). `section` = path of a section line. */
  insert: (at: { key: number } | { section: string }, where: 'above' | 'below') => void;
  remove: (at: { key: number } | { section: string }) => void;
  move: (at: { key: number } | { section: string }, by: -1 | 1) => void;
  indent: (key: number, by: -1 | 1) => void;
  renameSection: (path: string, name: string) => void;
  addSection: () => void;
  /** The project line: its name, total days, start (everything moves) and finish (everything is stretched or shortened). */
  project: { name: (v: string) => void; days: (n: number) => void; start: (iso: string) => void; finish: (iso: string) => void };
  undo?: () => void;
  redo?: () => void;
}

/** One editable cell: the value is used when the cell is left or Enter is pressed; Esc or an impossible value brings the old one back. */
export function Cell({ value, onSave, type = 'text', className, label, title, placeholder, disabled, list }: {
  value: string; onSave: (v: string) => boolean | void; type?: 'text' | 'number' | 'date'; className?: string; label: string; title?: string; placeholder?: string; disabled?: boolean; list?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const esc = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);
  // A chosen date is used by itself after a moment (day, month and year are often changed one after the other).
  const save = useRef(onSave); save.current = onSave;
  const change = (v: string) => {
    setDraft(v);
    if (type !== 'date') return;
    stop();
    if (v >= '2000-01-01' && v !== value) timer.current = setTimeout(() => { timer.current = null; setDraft(null); save.current(v); }, 900);
  };
  const done = () => {
    stop();
    const v = draft;
    setDraft(null);
    if (!esc.current && v !== null && v !== value) onSave(v);
    esc.current = false;
  };
  return (
    <input type={type} list={list} disabled={disabled} aria-label={label} title={title ?? (type === 'text' ? value : undefined)} placeholder={placeholder} value={draft ?? value} {...(type === 'number' ? { min: 0, step: 'any' } : {})}
      onChange={(e) => change(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === 'Enter') { const i = e.currentTarget; const n = i.closest('td')?.cellIndex; let tr = i.closest('tr')?.nextElementSibling as HTMLTableRowElement | null; i.blur(); while (tr && !tr.dataset.task) tr = tr.nextElementSibling as HTMLTableRowElement | null; if (n !== undefined) tr?.cells[n]?.querySelector('input')?.focus(); } else if (e.key === 'Escape') { esc.current = true; e.currentTarget.blur(); } }}
      className={clsx('w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[13px] text-slate-100 hover:border-dark-500 focus:border-solar-amber focus:bg-dark-900 focus:outline-none disabled:opacity-50', className)} />
  );
}

const H = 30, HEAD = 54;
const ZOOM = { Fit: 0, Months: 3, Weeks: 9, Days: 24 } as const;
type Zoom = keyof typeof ZOOM;
interface Line { kind: 'project' | 'section' | 'task'; wbs: string; name: string; path: string; level: number; id: number; row?: TypeRow; d?: TypeDates; days: number; critical?: boolean; float?: number }

/** The columns of the PDF schedules in their order, then the extra ones of this page. */
const COLS: [string, number, string?][] = [
  ['ID', 34], ['i', 26, 'Information about the activity'], ['Task Mode', 46, 'Auto: moves with its predecessors. Pin: no predecessor, starts on a fixed day'], ['Task Name', 230], ['Duration', 66, 'Days from start to finish, both included'], ['Start', 122], ['Finish', 122],
  ['% Complete', 70, 'A new project starts at 0 %. Progress is entered in the Master Schedule after the approval'], ['Quantity', 90], ['UOM', 72], ['Predecessors', 96], ['Baseline Estimated Start', 104, 'As in the PDF; it does not move'], ['Baseline Estimated Finish', 104, 'As in the PDF; it does not move'],
  ['Successors', 96], ['WBS', 56], ['Total float', 64], ['PDF duration', 64, 'Duration as printed in the PDF (its own working hours)'],
];

const TaskCells = memo(function TaskCells({ l, noText, sucText, base, edit, bad }: { l: Line; noText: string; sucText: string; base: TypeDates | null | undefined; edit?: RowEdit; bad: boolean }) {
  const r = l.row!, d = l.d, ro = !edit;
  const td = 'h-[30px] border-b border-r border-dark-800 px-1 py-0 align-middle leading-none';
  const info = base === undefined ? 'Added by you; not in the PDF' : base === null ? 'The PDF prints no baseline for this activity' : d && (d.start !== base.start || d.end !== base.end) ? `Moved from the baseline: ${diffDays(base.end, d.end) >= 0 ? '+' : ''}${diffDays(base.end, d.end)} days at the finish` : '';
  const inp = '!block !h-[26px] !py-0 !text-[13px]'; // the row must stay exactly as high as its bar in the Gantt chart
  return (
    <>
      <td className={clsx(td, 'text-right font-mono text-xs text-slate-400', bad && 'bg-amber-400/20')}>{l.id}</td>
      <td className={clsx(td, 'text-center')}>{info && <span title={info} aria-label={info} role="img"><Info className="mx-auto h-3.5 w-3.5 text-sky-400" /></span>}</td>
      <td className={clsx(td, 'text-center text-slate-400')}>{r.links.length ? <span title="Auto: moves with its predecessors"><CalendarCheck2 className="mx-auto h-3.5 w-3.5 text-emerald-400" /></span> : <span title="No predecessor: starts on a fixed day of the project"><Pin className="mx-auto h-3.5 w-3.5 text-amber-400" /></span>}</td>
      <td className={td} style={{ paddingLeft: 6 + l.level * 10 }}>{ro ? <span className="block truncate text-[13px] text-slate-100" title={r.name}>{r.name}</span> : <Cell className={inp} value={r.name} label={`Name of activity ${l.id}`} onSave={(v) => edit.patch(r.key, { name: v })} />}</td>
      <td className={td}>{ro ? <span className="block text-right font-mono text-xs">{r.days}</span> : <Cell type="number" className={`${inp} text-right font-mono`} value={String(r.days)} label={`Duration of activity ${l.id}`} onSave={(v) => { const n = Math.round(Number(v)); if (v !== '' && n >= 0 && n <= 3000) edit.patch(r.key, { days: n }); }} />}</td>
      <td className={td}>{ro || !d ? <span className="font-mono text-xs">{d ? fmt(d.start) : '—'}</span> : <Cell type="date" className={`${inp} font-mono`} value={d.start} label={`Start of activity ${l.id}`} onSave={(v) => edit.start(r.key, v)} />}</td>
      <td className={td}>{ro || !d ? <span className="font-mono text-xs">{d ? fmt(d.end) : '—'}</span> : <Cell type="date" className={`${inp} font-mono`} value={d.end} label={`Finish of activity ${l.id}`} onSave={(v) => edit.finish(r.key, v)} />}</td>
      <td className={clsx(td, 'text-right font-mono text-xs text-slate-300')}>0%</td>
      <td className={td}>{ro ? <span className="block text-right font-mono text-xs">{r.quantity ?? ''}</span> : <Cell type="number" className={`${inp} text-right font-mono`} value={r.quantity == null ? '' : String(r.quantity)} label={`Quantity of activity ${l.id}`} onSave={(v) => edit.patch(r.key, { quantity: v === '' ? null : Math.max(0, Number(v)) })} />}</td>
      <td className={td}>{ro ? <span className="text-xs">{r.uom}</span> : <Cell className={inp} value={r.uom} label={`Unit of activity ${l.id}`} onSave={(v) => edit.patch(r.key, { uom: v.trim().slice(0, 20) })} />}</td>
      <td className={td}>{ro ? <span className="font-mono text-xs">{noText}</span> : <Cell className={`${inp} font-mono`} value={noText} label={`Predecessors of activity ${l.id}`} onSave={(v) => edit.links(r.key, v)} />}</td>
      <td className={clsx(td, 'font-mono text-xs text-slate-300')} data-testid="base-start">{base ? fmt(base.start) : 'NA'}</td>
      <td className={clsx(td, 'font-mono text-xs text-slate-300')} data-testid="base-finish">{base ? fmt(base.end) : 'NA'}</td>
      <td className={td}>{ro ? <span className="font-mono text-xs">{sucText}</span> : <Cell className={`${inp} font-mono`} value={sucText} label={`Successors of activity ${l.id}`} onSave={(v) => edit.successors(r.key, v)} />}</td>
      <td className={clsx(td, 'font-mono text-xs text-slate-400')}>{l.wbs}</td>
      <td className={clsx(td, 'text-right font-mono text-xs', l.critical ? 'font-bold text-rose-400' : 'text-slate-400')}>{l.critical ? 'Critical' : l.float}</td>
      <td className={clsx(td, 'text-right font-mono text-xs text-slate-400')}>{r.scheduleDays == null ? '' : +r.scheduleDays.toFixed(1)}</td>
    </>
  );
});

export default function ScheduleReview({ title, rows, plan, floats, edit, marked, base }: { title: string; /** Dates of the PDF by activity; null = the PDF prints none. Left out = the dates shown are the baseline. */ base?: Map<number, TypeDates | null>; rows: TypeRow[]; plan: Pick<TypePlan, 'dates' | 'start' | 'finish' | 'calendarDays' | 'workingDays'>; floats: Map<number, number>; edit?: RowEdit; marked?: Set<number> }) {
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
  const tree = useMemo(() => outline(rows, title), [rows, title]);
  const noOf = useMemo(() => new Map(tree.filter((l) => l.row).map((l) => [l.row!.key, l.id])), [tree]);
  const sucOf = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const r of rows) for (const l of r.links) m.set(l.to, [...(m.get(l.to) ?? []), linksText([{ ...l, to: r.key }], (k) => noOf.get(k) ?? 0)]);
    return m;
  }, [rows, noOf]);
  const [sel, setSel] = useState<{ key: number } | { section: string } | null>(null);
  const isSel = (l: Line) => !!sel && ('key' in sel ? l.row?.key === sel.key : l.kind === 'section' && l.path === sel.section);
  const [split, setSplit] = useState(68);
  const box = useRef<HTMLDivElement>(null);
  const isCrit = (k: number) => (floats.get(k) ?? 1) <= 0;

  const lines = useMemo(() => {
    const crit = (r: TypeRow) => (floats.get(r.key) ?? 1) <= 0;
    const span = new Map<string, TypeDates>(), shown = new Set<string>();
    for (const l of tree) {
      const d = l.row?.on ? plan.dates.get(l.row.key) : undefined;
      if (!l.row || !d) continue;
      const parts = l.path ? l.path.split(LEVEL) : [];
      for (let i = 1; i <= parts.length; i++) {
        const p = parts.slice(0, i).join(LEVEL), s = span.get(p);
        span.set(p, s ? { start: d.start < s.start ? d.start : s.start, end: d.end > s.end ? d.end : s.end } : d);
        if (!onlyCritical || crit(l.row)) shown.add(p);
      }
    }
    const hidden = (path: string) => [...closed].some((c) => path === c || path.startsWith(c + LEVEL));
    const out: Line[] = [];
    for (const l of tree) {
      const { id, wbs, level, name, path, row } = l;
      if (row) {
        if (!row.on || (onlyCritical && !crit(row)) || hidden(path)) continue;
        out.push({ kind: 'task', id, wbs, level, name, path, row, d: plan.dates.get(row.key), days: row.days, critical: crit(row), float: floats.get(row.key) });
      } else if (!level) out.push({ kind: 'project', id, wbs, level, name, path, d: { start: plan.start, end: plan.finish }, days: plan.calendarDays });
      else {
        const up = path.split(LEVEL).slice(0, -1).join(LEVEL), d = span.get(path);
        if (shown.has(path) && !(up && hidden(up))) out.push({ kind: 'section', id, wbs, level, name, path, d, days: d ? diffDays(d.start, d.end) + 1 : 0 });
      }
    }
    return out;
  }, [tree, plan, floats, closed, onlyCritical]);

  // Baseline of the summary lines: first start and last finish of what is inside.
  const baseOf = base ?? (plan.dates as Map<number, TypeDates | null>);
  const baseSpan = useMemo(() => {
    const m = new Map<string, TypeDates>();
    const add = (k: string, d: TypeDates) => { const s = m.get(k); m.set(k, s ? { start: d.start < s.start ? d.start : s.start, end: d.end > s.end ? d.end : s.end } : d); };
    for (const l of tree) {
      const d = l.row?.on ? baseOf.get(l.row.key) : null;
      if (!l.row || !d) continue;
      add('', d);
      const parts = l.path ? l.path.split(LEVEL) : [];
      for (let i = 1; i <= parts.length; i++) add(parts.slice(0, i).join(LEVEL), d);
    }
    return m;
  }, [tree, baseOf]);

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
  const names = tree.filter((l) => !l.row && l.level === 1).map((l) => l.path), allClosed = names.every((n) => closed.has(n));
  const th = 'sticky top-0 z-10 border-b border-r border-dark-600 bg-dark-800 px-1.5 py-0 text-left text-xs font-semibold leading-4 text-slate-300';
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
      {edit && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Edit the schedule" data-testid="grid-tools">
          {([
            ['Undo', Undo2, () => edit.undo?.(), !edit.undo], ['Redo', Redo2, () => edit.redo?.(), !edit.redo],
            ['Insert above', ListPlus, () => sel && edit.insert(sel, 'above'), !sel], ['Insert below', Plus, () => sel && edit.insert(sel, 'below'), !sel],
            ['Delete', Trash2, () => { if (sel) { edit.remove(sel); setSel(null); } }, !sel],
            ['Move up', ArrowUp, () => sel && edit.move(sel, -1), !sel], ['Move down', ArrowDown, () => sel && edit.move(sel, 1), !sel],
            ['Outdent', IndentDecrease, () => sel && 'key' in sel && edit.indent(sel.key, -1), !sel || !('key' in sel)], ['Indent', IndentIncrease, () => sel && 'key' in sel && edit.indent(sel.key, 1), !sel || !('key' in sel)],
            ['New section', FolderPlus, () => edit.addSection(), false],
          ] as const).map(([t, Icon, on, off]) => <button key={t} type="button" disabled={off} onClick={on} className="flex items-center gap-1.5 rounded-lg border border-dark-600 bg-dark-900 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-dark-500 hover:bg-dark-800 disabled:opacity-35"><Icon className="h-3.5 w-3.5" />{t}</button>)}
          <span className="text-xs text-slate-400">{sel ? '' : 'Click a row to select it.'}</span>
        </div>
      )}
      <div ref={box} className="flex h-[68vh] min-h-[360px] overflow-hidden rounded-lg border border-dark-600 bg-dark-950">
        <div ref={left} onScroll={() => sync(left.current, right.current)} className="shrink-0 overflow-auto" style={{ width: `${split}%` }}>
          <table className="table-fixed border-separate border-spacing-0 text-slate-200" style={{ width: COLS.reduce((a, c) => a + c[1], 0) }}>
            <colgroup>{COLS.map(([h, w]) => <col key={h} style={{ width: w }} />)}</colgroup>
            <thead><tr style={{ height: HEAD }}>{COLS.map(([h, , t]) => <th key={h} className={th} title={t}>{h === 'i' ? <Info className="mx-auto h-4 w-4 text-sky-400" aria-label="Information" /> : h}</th>)}</tr></thead>
            <tbody>
              {lines.map((l) => (l.kind === 'task'
                ? <tr key={l.row!.key} style={{ height: H }} data-testid="review-row" data-task="1" aria-selected={isSel(l)} className={isSel(l) ? 'bg-brand-emerald/20' : undefined} onClick={() => edit && setSel({ key: l.row!.key })} onFocus={() => edit && setSel({ key: l.row!.key })}><TaskCells l={l} noText={linksText(l.row!.links, (k) => noOf.get(k) ?? 0)} sucText={sucOf.get(l.row!.key)?.join(', ') ?? ''} base={baseOf.get(l.row!.key)} edit={edit} bad={!!marked?.has(l.row!.key)} /></tr>
                : (
                  <tr key={`${l.kind}-${l.path}`} style={{ height: H }} aria-selected={isSel(l)} className={clsx('sec-row font-bold', l.kind === 'project' ? 'bg-brand-emerald/15' : isSel(l) ? 'bg-brand-emerald/25' : 'bg-dark-800')} onClick={() => edit && l.kind === 'section' && setSel({ section: l.path })}>
                    <td className="border-b border-r border-dark-700 px-1 text-right font-mono text-xs">{l.id}</td><td className="border-b border-r border-dark-700" /><td className="border-b border-r border-dark-700" />
                    <td className="border-b border-r border-dark-700 px-1 text-[13px] text-white" style={{ paddingLeft: 2 + l.level * 10 }}>
                      {l.kind === 'section'
                        ? <span className="flex items-center gap-0.5"><button type="button" aria-label={closed.has(l.path) ? `Open ${l.name}` : `Close ${l.name}`} aria-expanded={!closed.has(l.path)} onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(l.path)) n.delete(l.path); else n.add(l.path); return n; })}>{closed.has(l.path) ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</button>
                          {edit ? <Cell className="!block !h-[26px] !py-0 !text-[13px] font-bold" value={l.name} label={`Name of section ${l.wbs}`} onSave={(v) => edit.renameSection(l.path, v)} /> : <span className="truncate" title={l.name}>{l.name}</span>}</span>
                        : edit ? <Cell className="!block !h-[26px] !py-0 !text-[13px] font-bold" value={l.name} label="Project name in the schedule" onSave={edit.project.name} /> : <span className="block truncate" title={l.name}>{l.name}</span>}
                    </td>
                    {l.kind === 'project' && edit ? (<>
                      <td className="border-b border-r border-dark-700 px-1 py-0"><Cell type="number" className="!block !h-[26px] !py-0 !text-[13px] text-right font-mono font-bold" value={String(plan.calendarDays)} label="Total duration in the schedule" title="Total days: a new number stretches or shortens all activities" onSave={(v) => { if (v !== '') edit.project.days(Number(v)); }} /></td>
                      <td className="border-b border-r border-dark-700 px-1 py-0"><Cell type="date" className="!block !h-[26px] !py-0 !text-[13px] font-mono font-bold" value={plan.start} label="Project start in the schedule" title="Project start: all activities move with it" onSave={edit.project.start} /></td>
                      <td className="border-b border-r border-dark-700 px-1 py-0"><Cell type="date" className="!block !h-[26px] !py-0 !text-[13px] font-mono font-bold" value={plan.finish} label="Project finish in the schedule" title="Project finish: all activities are stretched or shortened to it" onSave={edit.project.finish} /></td>
                    </>) : (<>
                    <td className="border-b border-r border-dark-700 px-2 text-right font-mono text-xs">{l.days}</td>
                    <td className="border-b border-r border-dark-700 px-2 font-mono text-xs">{l.d ? fmt(l.d.start) : '—'}</td><td className="border-b border-r border-dark-700 px-2 font-mono text-xs">{l.d ? fmt(l.d.end) : '—'}</td>
                    </>)}
                    <td className="border-b border-r border-dark-700 px-1 text-right font-mono text-xs">0%</td>
                    <td colSpan={3} className="border-b border-r border-dark-700" />
                    <td className="border-b border-r border-dark-700 px-1 font-mono text-xs">{baseSpan.has(l.path) ? fmt(baseSpan.get(l.path)!.start) : 'NA'}</td>
                    <td className="border-b border-r border-dark-700 px-1 font-mono text-xs">{baseSpan.has(l.path) ? fmt(baseSpan.get(l.path)!.end) : 'NA'}</td>
                    <td className="border-b border-r border-dark-700" /><td className="border-b border-r border-dark-700 px-1 font-mono text-xs">{l.wbs}</td>
                    <td colSpan={2} className="border-b border-dark-700" />
                  </tr>
                )))}
            </tbody>
          </table>
        </div>
        <div role="separator" aria-label="Drag to change the widths" aria-orientation="vertical" className="w-1.5 shrink-0 cursor-col-resize touch-none bg-dark-500 hover:bg-brand-emerald"
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => { const b = box.current?.getBoundingClientRect(); if (b && e.currentTarget.hasPointerCapture(e.pointerId)) setSplit(Math.min(90, Math.max(20, ((e.clientX - b.left) / b.width) * 100))); }} />
        <div ref={right} onScroll={() => sync(right.current, left.current)} className="min-w-0 flex-1 overflow-auto">
          <div style={{ width: W }}>
            <div className="sticky top-0 z-10 border-b border-dark-600 bg-dark-800" style={{ height: HEAD, width: W }}>
              {months.map((m) => <span key={m.x} className="absolute top-0 overflow-hidden whitespace-nowrap border-r border-dark-600 px-1 text-center text-[11px] font-semibold leading-[22px] text-slate-200" style={{ left: m.x, width: m.w, height: every ? 27 : HEAD }}>{m.w > 34 ? m.t : m.w > 20 ? m.t.slice(0, 3) : ''}</span>)}
              {ticks.map((t) => <span key={t.x} className="absolute top-[27px] border-l border-dark-700 pl-0.5 font-mono text-[10px] leading-[22px] text-slate-400" style={{ left: t.x, height: 22 }}>{t.t}</span>)}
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
