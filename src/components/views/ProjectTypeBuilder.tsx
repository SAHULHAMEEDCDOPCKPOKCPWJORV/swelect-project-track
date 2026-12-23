'use client';
// Create New Project: 1 template → 2 edit → 3 Master Schedule check → 4 approve. Dates follow the links only here;
// the approved schedule is stored with fixed dates.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, ArrowLeft, ArrowRight, BatteryCharging, Building2, CalendarDays, Check, CheckCircle2, FileSpreadsheet, FolderPlus, Layers, RotateCcw, Ruler, Search, ShieldCheck, Sun, Upload, XCircle } from 'lucide-react';
import { useApp } from '../AppShell';
import { Button, Input, SecretInput, Select, Spinner } from '../ui';
import ScheduleReview, { type RowEdit } from './ScheduleReview';
import { api } from '@/lib/api';
import { diffDays, fmt, isValidIso, todayIso } from '@/lib/calendar';
import { DISTRICTS, STATES, UNION_TERRITORIES } from '@/lib/locations';
import { PROJECT_STATUSES, PROJECT_TYPES, type Project } from '@/lib/types';
import { isStandardType, standardType } from '@/lib/standardType';
import { LEVEL, PLAIN_DAYS, baselineOf, changesFrom, checkSchedule, floatOf, indentRow, moveRow, moveSection, moveStart, outdentRow, outline, parseLinks, planDates, quantityFor, removeRows, renameSection, scaleToDuration, setSuccessors, type ProjectTypeDetail, type ProjectTypeInfo, type TypeRow } from '@/lib/projectTypes';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const months = (days: number) => (days / 30.4375).toFixed(1);
const card = 'rounded-xl border border-dark-700 bg-dark-950/50 p-4';
const label = 'mb-1.5 block text-sm font-medium text-slate-300';

/** Unfinished work, kept in this browser tab only (a refresh does not lose it). The project password is never kept. */
const DRAFT = 'swelect.newProject';
interface Draft { id: string; typeName: string; f: Record<string, string | boolean>; date: { y: number; m: number; d: number }; rows: TypeRow[]; step: number }
const readDraft = (): Draft | null => { try { return JSON.parse(sessionStorage.getItem(DRAFT) ?? 'null') as Draft | null; } catch { return null; } };
const writeDraft = (d: Draft | null) => { try { if (d) sessionStorage.setItem(DRAFT, JSON.stringify(d)); else sessionStorage.removeItem(DRAFT); } catch { /* storage full or blocked: only the refresh protection is lost */ } };

const STEPS = ['Template', 'Edit schedule', 'Check Master Schedule', 'Approve'];
function Steps({ now, go }: { now: number; go?: (n: number) => void }) {
  return (
    <ol className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="steps">
      {STEPS.map((t, i) => {
        const done = i < now;
        return (
          <li key={t}>
            <button type="button" disabled={!done || !go} onClick={() => go?.(i)} aria-current={i === now ? 'step' : undefined}
              className={clsx('flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-semibold', i === now ? 'border-brand-emerald bg-brand-emerald/15 text-white' : done ? 'border-dark-600 text-emerald-300 enabled:hover:bg-dark-800' : 'border-dark-700 text-slate-500')}>
              <span className={clsx('grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs', i === now ? 'bg-brand-emerald text-white' : 'bg-dark-700')}>{done ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>{t}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Step 1: choose the template by name, kind of project or duration. */
export function ProjectTypePicker({ onPick }: { onPick: (id: string) => void }) {
  const { toast } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const loadFile = async (x?: File) => {
    if (!x) return;
    if (/\.pdf$/i.test(x.name)) { toast('Please choose the file SWELECT_PDF_templates.json, not a PDF', 'err'); return; }
    setLoading(true);
    try {
      let data: unknown;
      try { data = JSON.parse(await x.text()); } catch { throw new Error('This is not a templates file'); }
      const r = await api.loadProjectTypes(data);
      setTypes(r.types); setErr('');
      toast(`${r.types.length} templates loaded`);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setLoading(false); if (file.current) file.current.value = ''; }
  };
  const [types, setTypes] = useState<ProjectTypeInfo[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [len, setLen] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => { setDraft(readDraft()); api.projectTypes().then((r) => setTypes(r.types)).catch((e) => { setErr((e as Error).message); setTypes([]); }); }, []);
  const icon = (t: string) => (t === 'BESS' ? <BatteryCharging className="h-5 w-5" /> : t === 'Rooftop' ? <Building2 className="h-5 w-5" /> : <Sun className="h-5 w-5" />);
  const all = useMemo(() => (types ?? []).map((t) => ({ ...t, days: diffDays(t.start, t.finish) + 1 })), [types]);
  const [lo, hi] = len ? len.split('-').map(Number) : [0, 1e9];
  const shown = all.filter((t) => (!kind || t.projectType === kind) && t.days >= lo && t.days <= hi && (!q || `${t.name} ${t.capacityMw} MW`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <section data-testid="project-types">
      <Steps now={0} />
      {draft && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-brand-emerald/50 bg-brand-emerald/10 p-3 text-sm" data-testid="draft">
          <span className="mr-auto text-slate-200">Not finished yet: <b className="text-white">{String(draft.f.name || draft.typeName)}</b> ({draft.typeName})</span>
          <Button size="sm" onClick={() => onPick(`draft:${draft.id}`)}>Continue</Button>
          <Button size="sm" variant="ghost" onClick={() => { if (confirm('Remove this unfinished project?')) { writeDraft(null); setDraft(null); } }}>Remove</Button>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="mr-auto"><h2 className="text-lg font-bold text-white">Choose the project template</h2><p className="mt-1 text-sm text-slate-400">Click one: its whole schedule opens for editing.</p></div>
        <span className="relative w-full sm:w-56"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input className="w-full pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Project name or MW" aria-label="Search templates" /></span>
        <Select className="w-40" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Project model"><option value="">All models</option>{[...new Set(all.map((t) => t.projectType))].map((k) => <option key={k}>{k}</option>)}</Select>
        <Select className="w-44" value={len} onChange={(e) => setLen(e.target.value)} aria-label="Duration"><option value="">Any duration</option><option value="0-150">Up to 150 days</option><option value="151-300">151 to 300 days</option><option value="301-9999">More than 300 days</option></Select>
      </div>
      <input ref={file} type="file" className="hidden" aria-label="Templates file" onChange={(e) => loadFile(e.target.files?.[0])} />
      {types && !types.length && !err && (
        <button type="button" disabled={loading} onClick={() => file.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); }}
          className="flex w-full flex-col items-center gap-3 rounded-xl border-2 border-dashed border-brand-emerald bg-brand-emerald/10 px-6 py-14 text-center hover:bg-brand-emerald/20" data-testid="load-templates">
          <Upload className="h-10 w-10 text-emerald-300" />
          <b className="text-lg text-white">{loading ? 'Loading…' : 'Load your PDF templates'}</b>
          <span className="text-sm text-slate-300">Click here, or drop the file <b className="text-white">SWELECT_PDF_templates.json</b> here. Needed only once.</span>
        </button>
      )}
      {err && <p className="mb-3 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{err}</p>}
      {!types && <Spinner label="Loading project types…" />}
      {types && [['Your PDF templates', shown] as const].map(([head, list]) => list.length > 0 && (
        <div key={head} className="mb-5">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">{head} ({list.length})</h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((t) => (
          <button key={t.id} type="button" onClick={() => onPick(t.id)} data-testid="project-type"
            className={clsx('flex flex-col justify-between rounded-xl border bg-dark-900 p-4 text-left transition hover:border-brand-emerald hover:bg-dark-800 focus-visible:border-brand-emerald focus-visible:outline-none', isStandardType(t.id) ? 'border-dashed border-dark-500' : 'border-dark-600')}>
            <span className="flex items-start gap-3">
              <span className="rounded-lg bg-brand-emerald/15 p-2 text-emerald-300">{isStandardType(t.id) ? <FileSpreadsheet className="h-5 w-5" /> : icon(t.projectType)}</span>
              <span className="min-w-0"><span className="block font-bold leading-snug text-white">{t.name}</span><span className="text-xs text-slate-400">{isStandardType(t.id) ? 'The standard activities of SWELECT' : `${t.projectType} · ${t.capacityMw} MW`}</span></span>
            </span>
            <span className="mt-3 grid grid-cols-3 gap-2 text-center text-xs text-slate-400">
              <span><b className="block font-mono text-base text-solar-gold">{t.days}</b>days</span>
              <span><b className="block font-mono text-base text-white">{t.activities}</b>activities</span>
              <span><b className="block font-mono text-base text-white">{t.sections.length}</b>sections</span>
            </span>
          </button>
        ))}
        </div>
        </div>
      ))}
        {types && types.length > 0 && <button type="button" className="text-xs font-semibold text-slate-400 underline hover:text-white" onClick={() => file.current?.click()}>Load a newer templates file</button>}
        {types && types.length > 0 && !shown.length && <p className="text-sm text-slate-400">No template fits. Change the search.</p>}
    </section>
  );
}

/** Steps 2 to 4 for the chosen template (`draft:<id>` = go on with the unfinished one). */
export function ProjectTypeBuilder({ id, onBack }: { id: string; onBack: () => void }) {
  const [draft] = useState(() => (id.startsWith('draft:') ? readDraft() : null));
  const tid = draft ? draft.id : id.replace(/^draft:/, '');
  const [type, setType] = useState<ProjectTypeDetail | null>(() => (isStandardType(tid) ? standardType(tid) : null));
  const [err, setErr] = useState('');
  useEffect(() => { if (!isStandardType(tid)) api.projectType(tid).then((r) => setType(r.type)).catch((e) => setErr((e as Error).message)); }, [tid]);
  if (err) return <div className={card}><p className="text-rose-200">{err}</p><Button variant="outline" className="mt-3" onClick={onBack}>Back</Button></div>;
  if (!type) return <Spinner label="Loading the schedule…" />;
  return <Builder type={type} draft={draft} onBack={onBack} />;
}

const CONFIRM = ['Project details, start date and total duration are correct', 'Durations, start and finish dates are correct', 'Predecessors, milestones and the critical path are correct', 'I have read the warnings and checked the whole Master Schedule'];

function Builder({ type, draft, onBack }: { type: ProjectTypeDetail; draft: Draft | null; onBack: () => void }) {
  const { cal: appCal, projects, groupOrder, reloadProjects, setView, toast } = useApp();
  // PDF templates count every day, so their dates are exactly the printed ones.
  const pdf = !isStandardType(type.id), cal = pdf ? PLAIN_DAYS : appCal;
  const now = todayIso(), first = pdf ? type.start : now;
  const [f, setF] = useState({ name: '', projectCode: '', noCode: false, shareCode: false, siteGroup: '', capacityMw: String(type.capacityMw), projectType: type.projectType, status: 'Planning', state: 'Tamil Nadu', district: '', village: '', description: '', ...(draft?.f ?? {}) });
  const set = (k: keyof typeof f, v: string | boolean) => { setTicks([]); setF((x) => ({ ...x, [k]: v })); };
  const [pw, setPw] = useState(''), [pw2, setPw2] = useState('');
  const [date, setDate0] = useState(draft?.date ?? { y: Number(first.slice(0, 4)), m: Number(first.slice(5, 7)), d: Number(first.slice(8, 10)) });
  const [rows, setRows0] = useState<TypeRow[]>(draft?.rows ?? type.rows);
  const [step, setStep] = useState(draft?.step && draft.step < 3 ? draft.step : 1);
  const [ticks, setTicks] = useState<number[]>([]);
  // Undo and redo, and every change takes the approval ticks away: what is approved is always what was looked at last.
  type Moment = { rows: TypeRow[]; date: typeof date };
  const [past, setPast] = useState<Moment[]>([]), [future, setFuture] = useState<Moment[]>([]);
  const live = useRef({ rows, date, start: '' }); live.current.rows = rows; live.current.date = date;
  const setRows = useCallback((fn: (l: TypeRow[]) => TypeRow[]) => {
    const now = live.current.rows, next = fn(now);
    if (next === now) return;
    setTicks([]); setPast((p) => [...p.slice(-49), { rows: now, date: live.current.date }]); setFuture([]);
    live.current.rows = next; setRows0(next);
  }, []);
  const go2 = (m: Moment) => { setTicks([]); setRows0(m.rows); setDate0(m.date); };
  const back = () => { const p = past[past.length - 1]; if (!p) return; setPast(past.slice(0, -1)); setFuture([{ rows, date }, ...future]); go2(p); };
  const again = () => { const n = future[0]; if (!n) return; setFuture(future.slice(1)); setPast([...past, { rows, date }]); go2(n); };
  const setDate = (fn: (x: typeof date) => typeof date) => { setTicks([]); setPast((p) => [...p.slice(-49), { rows, date }]); setFuture([]); setDate0(fn(date)); };
  const [marked, setMarked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const details = useRef<HTMLDivElement>(null);
  const nextKey = useRef(Math.max(0, ...rows.map((r) => r.key), ...type.rows.map((r) => r.key)) + 1);
  useEffect(() => { const t = setTimeout(() => writeDraft({ id: type.id, typeName: type.name, f, date, rows, step }), 500); return () => clearTimeout(t); }, [type, f, date, rows, step]);

  const inMonth = new Date(Date.UTC(date.y, date.m, 0)).getUTCDate();
  const start = `${date.y}-${String(date.m).padStart(2, '0')}-${String(Math.min(date.d, inMonth)).padStart(2, '0')}`;
  const plan = useMemo(() => planDates(rows, start, cal), [rows, start, cal]);
  const base = useMemo(() => baselineOf(type, cal), [type, cal]);
  const floats = useMemo(() => floatOf(rows, plan, cal), [rows, plan, cal]);
  const diff = useMemo(() => changesFrom(type.rows, rows), [type.rows, rows]);
  const checks = useMemo(() => checkSchedule(rows, plan), [rows, plan]);
  live.current.start = start;

  /** Text like "5, 8SS+2" → links; the numbers are the IDs of the table. */
  const read = useCallback((text: string) => {
    const no = new Map(outline(live.current.rows).filter((l) => l.row).map((l) => [l.id, l.row!.key]));
    const parsed = parseLinks(text, (n) => no.get(n));
    if ('error' in parsed) { toast(parsed.error, 'err'); return null; }
    return parsed.links;
  }, [toast]);
  const noLoop = useCallback((next: TypeRow[]) => {
    const loop = planDates(next, live.current.start, cal).loop;
    if (!loop) return true;
    const no = new Map(outline(next).filter((l) => l.row).map((l) => [l.row!.key, l.id]));
    toast(`Not possible: the links go round in a circle (${loop.map((k) => no.get(k)).join(' → ')})`, 'err');
    return false;
  }, [cal, toast]);
  const clean = (v: string) => v.replace(/[\s›]+/g, ' ').trim().slice(0, 100);

  const basic: Omit<RowEdit, 'project'> = useMemo(() => {
    const blank = (section: string, dep: string, to?: number): TypeRow => ({ key: nextKey.current++, name: 'New activity', section, department: dep, days: 5, offset: 0, links: to === undefined ? [] : [{ to, type: 'FS', lag: 0 }], source: 'dates', quantity: null, uom: '', on: true });
    const under = (r: TypeRow, path: string) => !r.top && (r.section === path || r.section.startsWith(path + LEVEL));
    const taken = (path: string) => live.current.rows.some((r) => under(r, path));
    return {
      patch: (key, p) => {
        if (p.name !== undefined && !p.name.trim()) { toast('An activity needs a name', 'err'); return; }
        setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p, ...(p.name !== undefined && r.top ? { section: p.name } : {}) } : r)));
      },
      start: (key, iso) => {
        if (!isValidIso(iso)) return false;
        const r = moveStart(live.current.rows, key, iso, live.current.start, cal);
        if ('error' in r) { toast(r.error, 'err'); return false; }
        setRows(() => r);
        return true;
      },
      finish: (key, iso) => {
        const d = planDates(live.current.rows, live.current.start, cal).dates.get(key);
        if (!isValidIso(iso) || !d) return false;
        if (iso < d.start) { toast('The finish date is before the start date', 'err'); return false; }
        // the start stays, so links to the finish (FF, SF) get the same change in their gap
        const days = Math.max(1, cal.countWorking(d.start, iso));
        const r = moveStart(live.current.rows.map((x) => (x.key === key ? { ...x, days } : x)), key, d.start, live.current.start, cal);
        if (!('error' in r)) setRows(() => r);
        return true;
      },
      links: (key, text) => {
        const links = read(text);
        if (!links) return false;
        const { rows: list, start: s } = live.current;
        const next = list.map((r) => (r.key === key ? { ...r, links, source: 'dates' as const } : r));
        if (!noLoop(next)) return false;
        const d = planDates(list, s, cal).dates.get(key);
        // cleared: keep the start day it has now
        setRows(() => (links.length || !d ? next : next.map((r) => (r.key === key ? { ...r, offset: diffDays(s, d.start) } : r))));
        return true;
      },
      successors: (key, text) => {
        const links = read(text);
        if (!links) return false;
        const next = setSuccessors(live.current.rows, key, links, live.current.start, cal);
        if (!noLoop(next)) return false;
        setRows(() => next);
        return true;
      },
      insert: (at, where) => setRows((l) => {
        const idx = 'key' in at ? [l.findIndex((r) => r.key === at.key)] : l.flatMap((r, i) => (under(r, at.section) ? [i] : []));
        const i = where === 'above' ? idx[0] : idx[idx.length - 1], near = l[i];
        if (!near) return l;
        const row = { ...blank(near.top ? 'New activity' : near.section, near.department, where === 'above' ? l[i - 1]?.key : near.key), top: near.top };
        return [...l.slice(0, where === 'above' ? i : i + 1), row, ...l.slice(where === 'above' ? i : i + 1)];
      }),
      remove: (at) => {
        const list = live.current.rows, keys = 'key' in at ? [at.key] : list.filter((r) => under(r, at.section)).map((r) => r.key);
        if (keys.length >= list.length) { toast('A project needs at least one activity', 'err'); return; }
        if ('section' in at && !confirm(`Delete the section "${at.section}" with its ${keys.length} activities?`)) return;
        setRows((l) => removeRows(l, new Set(keys), live.current.start, cal));
      },
      move: (at, by) => setRows((l) => ('key' in at ? moveRow(l, at.key, by) : moveSection(l, at.section, by))),
      indent: (key, by) => setRows((l) => {
        if (by < 0) return outdentRow(l, key);
        const n = indentRow(l, key);
        if (n) return n;
        const name = clean(prompt('Name of the new sub-section') ?? '');
        return name ? indentRow(l, key, name) ?? l : l;
      }),
      renameSection: (path, v) => {
        const name = clean(v), to = [...path.split(LEVEL).slice(0, -1), name].join(LEVEL);
        if (!name) return;
        if (taken(to)) { toast('There is already a section with this name', 'err'); return; }
        setRows((l) => renameSection(l, path, name));
      },
      addSection: () => {
        const name = clean(prompt('Name of the new section') ?? '');
        if (!name) return;
        if (taken(name)) { toast('There is already a section with this name', 'err'); return; }
        setRows((l) => [...l, blank(name, 'SITE', l[l.length - 1]?.key)]);
      },
    };
  }, [cal, setRows, toast, read, noLoop]);

  const used = rows.filter((r) => r.on);
  const withQty = used.filter((r) => r.quantity != null).length;
  const critical = used.filter((r) => (floats.get(r.key) ?? 1) <= 0).length;
  const milestones = used.filter((r) => r.days === 0).length;
  const cap = Number(f.capacityMw);

  const applyTotal = (v: string) => {
    const n = Math.round(Number(v));
    if (!(n >= 5 && n <= 5000)) { toast('The total duration must be 5 to 5,000 days', 'err'); return; }
    if (n !== plan.calendarDays) setRows((l) => scaleToDuration(l, start, cal, n));
  };
  const edit: RowEdit = {
    ...basic, undo: past.length ? back : undefined, redo: future.length ? again : undefined,
    project: {
      name: (v) => { if (v.trim()) set('name', v.trim().slice(0, 200)); },
      days: (n) => applyTotal(String(n)),
      start: (iso) => { if (isValidIso(iso) && iso >= '2000-01-01') setDate(() => ({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) })); },
      finish: (iso) => { if (!isValidIso(iso)) return; if (iso < start) { toast('The finish date is before the project start', 'err'); return; } applyTotal(String(diffDays(start, iso) + 1)); },
    },
  };
  const fillQuantities = () => {
    if (!(cap > 0)) { toast('Enter the capacity first', 'err'); return; }
    const by = new Map(type.rows.map((r) => [r.key, r]));
    const done = new Map<number, { quantity: number | null; uom: string }>();
    for (const r of rows) { const o = by.get(r.key); const q = o && quantityFor(o, cap, type.capacityMw, type.refCapacity); if (q?.quantity != null) done.set(r.key, q); }
    setRows((l) => l.map((r) => (done.has(r.key) ? { ...r, ...done.get(r.key)! } : r)));
    toast(done.size ? `${done.size} quantities worked out for ${cap} MW. Please check them.` : 'This template has no quantities to work from. Please type them.', done.size ? 'ok' : 'err');
  };
  const reset = () => { if (confirm('Put all activities, durations, links and quantities back to the template?')) setRows(() => type.rows); };

  const same = f.noCode || !f.projectCode.trim() ? [] : projects.filter((p) => (p.projectCode ?? '').toUpperCase() === f.projectCode.trim().toUpperCase());
  const detailsError = () => (!f.name.trim() ? 'Enter the project name' : !f.noCode && !f.projectCode.trim() ? 'Enter the Project ID (e.g. S001PR0210), or tick "No Project ID"'
    : same.length && !f.shareCode ? `Project ID ${f.projectCode} is already used by "${same[0].name}". Tick "Same Project ID as another project" to use it here too.` : !(cap > 0) ? 'Enter the capacity in MW' : '');
  const go = (n: number) => {
    if (n <= 0) { onBack(); return; }
    if (n > 1) { const e = detailsError(); if (e) { toast(e, 'err'); details.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; } }
    if (n > 2 && checks.some((c) => c.level === 'error')) { toast('Correct the errors in the checks first', 'err'); return; }
    if (n < 3) setTicks([]);
    setStep(n); window.scrollTo({ top: 0 });
  };
  const save = async () => {
    try {
      const e = detailsError();
      if (e) throw new Error(e);
      if (!pw) throw new Error('Project password is required');
      if (pw !== pw2) throw new Error('The two project passwords do not match');
      if (ticks.length < CONFIRM.length) throw new Error('Tick all four confirmations first');
      setBusy(true);
      const { noCode, capacityMw: _c, ...rest } = f;
      const r = await api.createProject({
        ...rest, capacityMw: cap, projectCode: noCode ? '' : f.projectCode, plannedStartDate: start, projectPassword: pw, scheduleName: type.name, plainDays: pdf,
        approved: true, approvedDates: used.map((x) => { const d = plan.dates.get(x.key)!; return [x.key, d.start, d.end]; }),
        schedule: rows.map(({ key, name, section, department, days, offset, links, quantity, uom, on, activityId, scheduleDays, top }) => ({ top, key, name, section, department, days, offset, links, quantity, uom, on, activityId, scheduleDays })),
      } as unknown as Partial<Project>);
      writeDraft(null);
      await reloadProjects();
      toast(`${r.project.name} approved and added to Project Storage with ${r.activities.length} activities`);
      setView('projects');
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };

  const districts = DISTRICTS[f.state];
  const years = [...new Set([...Array.from({ length: 12 }, (_, i) => Number(now.slice(0, 4)) - 2 + i), date.y])].sort();
  const summary = (
    <dl className="grid grid-cols-2 gap-3 rounded-lg border border-dark-700 bg-dark-900 p-3 sm:grid-cols-3 xl:grid-cols-6" data-testid="type-summary">
      {[['Starts', fmt(start)], ['Finishes', fmt(plan.finish)], ['Total duration', `${plan.calendarDays} days (${months(plan.calendarDays)} months)`], ['Working days', `${appCal.countWorking(start, plan.finish)} (no holidays)`], ['Activities', `${used.length}${used.length !== rows.length ? ` of ${rows.length}` : ''} · ${withQty} with qty`], ['Critical · milestones', `${critical} · ${milestones}`]].map(([k, v]) => (
        <div key={k}><dt className="text-xs text-slate-400">{k}</dt><dd className="font-mono text-sm font-bold text-white">{v}</dd></div>
      ))}
    </dl>
  );
  const nav = (back: string, next?: string) => (
    <div className="flex flex-wrap items-center gap-3 border-t border-dark-700 pt-4">
      <Button variant="outline" onClick={() => go(step - 1)}><ArrowLeft className="h-4 w-4" />{back}</Button>
      <span className="mr-auto text-sm text-slate-300">{fmt(start)} to {fmt(plan.finish)} · <b className="text-white">{plan.calendarDays} days</b> · {used.length} activities</span>
      {next && <Button onClick={() => go(step + 1)} data-testid="next">{next}<ArrowRight className="h-4 w-4" /></Button>}
    </div>
  );
  return (
    <div className="space-y-5" data-testid="type-builder">
      <Steps now={step} go={go} />
      {type.note && step < 3 && <p className="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-200" data-testid="note"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{type.note}</p>}
      {step === 1 && (<>
      <div><h2 className="text-lg font-bold text-white">{type.name}</h2><p className="text-xs text-slate-400">{isStandardType(type.id) ? 'The standard activities of SWELECT' : `From the PDF, with its baseline dates: ${type.activities} activities, ${fmt(type.start)} to ${fmt(type.finish)}, ${type.capacityMw} MW.${type.hasLinks ? '' : ' This PDF prints no predecessors; the links were worked out so that they give its dates.'}`}</p></div>

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="mr-auto flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><Layers className="h-4 w-4" />Schedule</h3>
          <Button variant="outline" size="sm" onClick={fillQuantities}><Ruler className="h-4 w-4" />Work out quantities for {cap > 0 ? cap : '…'} MW</Button>
          <Button variant="outline" size="sm" onClick={reset}><RotateCcw className="h-4 w-4" />Back to the template</Button>
        </div>
        <p className="mb-3 text-xs text-slate-400">All cells except % Complete, Baseline, WBS and float can be changed, also the project line at the top: a new start moves all activities, a new duration or finish stretches or shortens them. Enter goes to the next row, Esc cancels. Predecessors and Successors: <b className="text-slate-200">5</b> = starts when 5 finishes · <b className="text-slate-200">5+3</b> = 3 days later · <b className="text-slate-200">8SS+2</b> = 2 days after 8 starts · also FF and SF. A typed start date is written into the gap. Duration 0 = milestone.</p>
        <ScheduleReview title={f.name || type.name} rows={rows} plan={plan} floats={floats} base={base} edit={edit} />
      </div>

      <div className={card}>
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><CalendarDays className="h-4 w-4" />Start and total duration</h3>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <label><span className={label}>Start year</span><Select value={date.y} onChange={(e) => setDate((x) => ({ ...x, y: Number(e.target.value) }))} aria-label="Start year">{years.map((y) => <option key={y}>{y}</option>)}</Select></label>
          <label><span className={label}>Start month</span><Select value={date.m} onChange={(e) => setDate((x) => ({ ...x, m: Number(e.target.value) }))} aria-label="Start month">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></label>
          <label><span className={label}>Start day</span><Select value={Math.min(date.d, inMonth)} onChange={(e) => setDate((x) => ({ ...x, d: Number(e.target.value) }))} aria-label="Start day">{Array.from({ length: inMonth }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</Select></label>
          <label><span className={label}>Total duration (days)</span><Input className="w-full font-mono text-solar-gold" type="number" min={5} aria-label="Total duration in days" key={`d${plan.calendarDays}`} defaultValue={plan.calendarDays} onBlur={(e) => { if (Number(e.target.value) !== plan.calendarDays) applyTotal(e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
          <label><span className={label}>or in months</span><Input key={plan.calendarDays} className="w-full font-mono text-solar-gold" type="number" min={0.2} step="any" aria-label="Total duration in months" defaultValue={months(plan.calendarDays)} onBlur={(e) => { if (e.target.value !== months(plan.calendarDays)) applyTotal(String(Number(e.target.value) * 30.4375)); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
        </div>
        <div className="mt-4">{summary}</div>
        <p className="mt-2 text-xs text-slate-400">Changing the total duration stretches or shortens all activities together. Changing one activity moves every activity that depends on it. Dates move by themselves only here; after the approval they stay fixed.</p>
      </div>

      <div className={card} ref={details}>
        <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-solar-gold">Project details</h3>
        <div className="grid gap-4 md:grid-cols-3">
          <label className="md:col-span-2"><span className={label}>Project name *</span><Input className="w-full" value={f.name} maxLength={200} onChange={(e) => set('name', e.target.value)} placeholder={`e.g. ${type.capacityMw} MW Solar – Site name`} /></label>
          <div>
            <label><span className={label}>Project ID {f.noCode ? '' : '*'}</span><Input className="w-full font-mono uppercase" disabled={f.noCode} maxLength={30} value={f.noCode ? '' : f.projectCode} onChange={(e) => set('projectCode', e.target.value.toUpperCase().replace(/\s+/g, ''))} placeholder="e.g. S001PR0210" /></label>
            <label className="mt-1.5 flex w-fit items-center gap-1.5 text-xs text-slate-400"><input type="checkbox" className="h-3.5 w-3.5 accent-emerald-500" checked={f.noCode} onChange={(e) => set('noCode', e.target.checked)} />No Project ID</label>
            {same.length > 0 && <label className="mt-1 flex w-fit items-center gap-1.5 text-xs text-amber-300"><input type="checkbox" className="h-3.5 w-3.5 accent-emerald-500" checked={f.shareCode} onChange={(e) => set('shareCode', e.target.checked)} />Same Project ID as another project ({same[0].name})</label>}
          </div>
          <label><span className={label}>Capacity (MW) *</span><Input className="w-full" type="number" min={0} step="any" value={f.capacityMw} onChange={(e) => set('capacityMw', e.target.value)} /></label>
          <label><span className={label}>Project type</span><Select value={f.projectType} onChange={(e) => set('projectType', e.target.value)}>{PROJECT_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></label>
          <label><span className={label}>Status</span><Select value={f.status} onChange={(e) => set('status', e.target.value)}>{PROJECT_STATUSES.map((t) => <option key={t}>{t}</option>)}</Select></label>
          <label><span className={label}>State / UT</span><Select value={f.state} onChange={(e) => setF((x) => ({ ...x, state: e.target.value, district: '' }))}>{[...STATES, ...UNION_TERRITORIES].map((s) => <option key={s}>{s}</option>)}</Select></label>
          <label><span className={label}>District</span>{districts ? <Select value={f.district} onChange={(e) => set('district', e.target.value)}><option value="">Select district</option>{districts.map((d) => <option key={d}>{d}</option>)}</Select> : <Input className="w-full" value={f.district} onChange={(e) => set('district', e.target.value)} />}</label>
          <label><span className={label}>Village / site</span><Input className="w-full" value={f.village} onChange={(e) => set('village', e.target.value)} /></label>
          <label><span className={label}>Site group (column on Project Storage)</span><Input className="w-full" list="type-groups" maxLength={60} value={f.siteGroup} onChange={(e) => set('siteGroup', e.target.value)} placeholder="Empty = Other projects" /><datalist id="type-groups">{groupOrder.map((g) => <option key={g} value={g} />)}</datalist></label>
          <label className="md:col-span-2"><span className={label}>Description</span><Input className="w-full" value={f.description} maxLength={2000} onChange={(e) => set('description', e.target.value)} /></label>
        </div>
      </div>

      {nav('Templates', 'Check the Master Schedule')}
      </>)}

      {step === 2 && (<>
        <div className={card}>
          <h2 className="mb-1 text-lg font-bold text-white">Master Schedule: {f.name}</h2>
          <p className="mb-3 text-sm text-slate-400">From {type.name}. Not in Project Storage yet. You can still change the names, durations, dates, predecessors and quantities here; everything that depends on them moves at once.</p>
          {summary}
        </div>
        <ScheduleReview title={f.name} rows={rows} plan={plan} floats={floats} base={base} edit={edit} marked={marked} />
        <div className={card}>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><ShieldCheck className="h-4 w-4" />Automatic checks</h3>
          <ul className="grid gap-2 lg:grid-cols-2" data-testid="checks">
            {checks.map((c) => (
              <li key={c.title} data-level={c.level} className={clsx('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', c.level === 'ok' ? 'border-dark-700 text-slate-300' : c.level === 'warn' ? 'border-amber-400/40 bg-amber-400/10 text-amber-200' : 'border-rose-400/50 bg-rose-500/10 text-rose-200')}>
                {c.level === 'ok' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : c.level === 'warn' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                <span className="min-w-0 flex-1"><b>{c.title}</b>{c.detail && <span className="block text-xs opacity-90">{c.detail}</span>}</span>
                {c.keys.length > 0 && c.keys.length < used.length && <button type="button" className="shrink-0 text-xs font-semibold underline" onClick={() => setMarked((m) => (m.size === c.keys.length && c.keys.every((k) => m.has(k)) ? new Set() : new Set(c.keys)))}>{marked.size === c.keys.length && c.keys.every((k) => marked.has(k)) ? 'Hide' : 'Mark in table'}</button>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-400">Red must be corrected. Yellow is only to read; it does not stop the approval.</p>
        </div>
        {pdf && <div className={card} data-testid="compare">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><FileSpreadsheet className="h-4 w-4" />Compared with the PDF</h3>
          <p className="text-sm text-slate-300">{diff.length ? 'Everything is as in the PDF, except what you changed:' : `Exactly as in the PDF: all ${rows.length} activities, names, order, WBS, durations, predecessors and quantities.`}{start !== type.start && ` The project starts on ${fmt(start)} instead of ${fmt(type.start)}, so the dates have moved with it.`}</p>
          {diff.map((d) => <details key={d.title} className="mt-2 text-sm text-slate-300"><summary className="cursor-pointer font-semibold text-white">{d.title}: {d.names.length}</summary><ul className="ml-5 mt-1 list-disc text-xs">{d.names.slice(0, 200).map((n, i) => <li key={i}>{n}</li>)}</ul></details>)}
        </div>}
        {nav('Edit schedule', 'Go to approval')}
      </>)}

      {step === 3 && (<>
        <div className={card}>
          <h2 className="mb-3 text-lg font-bold text-white">Approve: {f.name}</h2>
          {summary}
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">{[['Project ID', f.noCode ? 'None' : f.projectCode], ['Capacity', `${cap} MW`], ['Type', f.projectType], ['Place', [f.village, f.district, f.state].filter(Boolean).join(', ')]].map(([k, v]) => <div key={k}><dt className="text-xs text-slate-400">{k}</dt><dd className="text-white">{v}</dd></div>)}</dl>
          {checks.some((c) => c.level === 'warn') && <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{checks.filter((c) => c.level === 'warn').map((c) => c.title).join(' · ')}</p>}
        </div>
        <div className={card}>
          <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-solar-gold">Confirm</h3>
          <div className="space-y-2">{CONFIRM.map((t, i) => <label key={t} className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-200"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-emerald-500" checked={ticks.includes(i)} onChange={(e) => setTicks((x) => (e.target.checked ? [...x, i] : x.filter((n) => n !== i)))} />{t}</label>)}</div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label><span className={label}>Project password *</span><SecretInput className="w-full" value={pw} onValue={setPw} placeholder="Any password you choose" /></label>
            <label><span className={label}>Confirm project password *</span><SecretInput className="w-full" value={pw2} onValue={setPw2} placeholder="Type it again" /></label>
          </div>
          <p className="mt-3 text-xs text-slate-400">Exactly this schedule goes to Project Storage. From then on no date moves by itself; only a change that you type yourself changes that one activity.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-dark-700 pt-4">
          <Button variant="outline" className="mr-auto" onClick={() => go(2)}><ArrowLeft className="h-4 w-4" />Master Schedule</Button>
          <Button onClick={save} loading={busy} disabled={ticks.length < CONFIRM.length} className="px-6" data-testid="type-add"><FolderPlus className="h-4 w-4" />Approve and add to Project Storage</Button>
        </div>
      </>)}
    </div>
  );
}
