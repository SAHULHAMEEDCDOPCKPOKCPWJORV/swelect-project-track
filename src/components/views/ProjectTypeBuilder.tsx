'use client';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { ArrowLeft, BatteryCharging, Building2, CalendarDays, ChevronDown, ChevronRight, FileSpreadsheet, FolderPlus, Layers, Plus, RotateCcw, Ruler, Sun } from 'lucide-react';
import { useApp } from '../AppShell';
import { Button, Input, SecretInput, Select, Spinner } from '../ui';
import { api } from '@/lib/api';
import { fmt, isValidIso, todayIso } from '@/lib/calendar';
import { DISTRICTS, STATES, UNION_TERRITORIES } from '@/lib/locations';
import { PROJECT_STATUSES, PROJECT_TYPES, type Project } from '@/lib/types';
import { linksText, parseLinks, planDates, quantityFor, scaleToDuration, type ProjectTypeDetail, type ProjectTypeInfo, type TypeDates, type TypeRow } from '@/lib/projectTypes';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const months = (days: number) => (days / 30.4375).toFixed(1);
const card = 'rounded-xl border border-dark-700 bg-dark-950/50 p-4';
const label = 'mb-1.5 block text-sm font-medium text-slate-300';

/** Step 1 of Create New Project: choose what kind of project it is. */
export function ProjectTypePicker({ onPick, onStandard, standardCount }: { onPick: (id: string) => void; onStandard: () => void; standardCount: number }) {
  const [types, setTypes] = useState<ProjectTypeInfo[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.projectTypes().then((r) => setTypes(r.types)).catch((e) => setErr((e as Error).message)); }, []);
  const icon = (t: string) => (t === 'BESS' ? <BatteryCharging className="h-5 w-5" /> : t === 'Rooftop' ? <Building2 className="h-5 w-5" /> : <Sun className="h-5 w-5" />);
  return (
    <section data-testid="project-types">
      <h2 className="text-lg font-bold text-white">1. Choose the project type</h2>
      <p className="mb-4 mt-1 text-sm text-slate-400">Start from one of your own schedules. Next you can change its details, start month and year, durations and quantities before it is added.</p>
      {err && <p className="mb-3 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{err}</p>}
      {!types && !err && <Spinner label="Loading project types…" />}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {types?.map((t) => {
          const days = Math.round((Date.parse(t.finish) - Date.parse(t.start)) / 864e5) + 1;
          return (
            <button key={t.id} type="button" onClick={() => onPick(t.id)} data-testid="project-type"
              className="group rounded-xl border border-dark-600 bg-dark-900 p-4 text-left transition hover:border-brand-emerald hover:bg-dark-800 focus-visible:border-brand-emerald focus-visible:outline-none">
              <span className="flex items-start gap-3">
                <span className="rounded-lg bg-brand-emerald/15 p-2 text-emerald-300">{icon(t.projectType)}</span>
                <span className="min-w-0"><span className="block font-bold leading-snug text-white">{t.name}</span><span className="text-xs text-slate-400">{t.projectType} · {t.capacityMw} MW</span></span>
              </span>
              <span className="mt-3 grid grid-cols-3 gap-2 text-center text-xs text-slate-400">
                <span><b className="block font-mono text-base text-solar-gold">{days}</b>days</span>
                <span><b className="block font-mono text-base text-white">{t.activities}</b>activities</span>
                <span><b className="block font-mono text-base text-white">{t.sections.length}</b>sections</span>
              </span>
            </button>
          );
        })}
        <button type="button" onClick={onStandard} data-testid="project-type-standard" className="rounded-xl border border-dashed border-dark-500 bg-dark-950/40 p-4 text-left transition hover:border-solar-amber hover:bg-dark-800">
          <span className="flex items-start gap-3"><span className="rounded-lg bg-solar-amber/15 p-2 text-solar-gold"><FileSpreadsheet className="h-5 w-5" /></span>
            <span><span className="block font-bold text-white">SWELECT standard schedule</span><span className="text-xs text-slate-400">The {standardCount} standard activities, as before</span></span></span>
        </button>
      </div>
    </section>
  );
}

type Dep = { text: string; error: string };
type RowProps = {
  r: TypeRow; no: number; d: TypeDates | undefined; moved: boolean; dep: Dep | undefined; depText: string; filled: boolean;
  onPatch: (key: number, p: Partial<TypeRow>) => void; onDep: (key: number, text: string, done: boolean) => void;
};
const cell = 'border-b border-dark-800 px-2 py-1.5 align-middle';
const small = 'w-full rounded-md border border-dark-600 bg-dark-900 px-2 py-1 text-sm text-slate-100 hover:border-dark-500 focus:border-solar-amber focus:outline-none disabled:opacity-40';

const Row = memo(function Row({ r, no, d, moved, dep, depText, filled, onPatch, onDep }: RowProps) {
  const [days, setDays] = useState<string | null>(null);
  return (
    <tr className={clsx(!r.on && 'opacity-45')} data-testid="type-row">
      <td className={clsx(cell, 'w-9 text-center')}><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={r.on} onChange={(e) => onPatch(r.key, { on: e.target.checked })} aria-label={`Include ${r.name}`} /></td>
      <td className={clsx(cell, 'w-10 text-right font-mono text-xs text-slate-400')}>{no}</td>
      <td className={clsx(cell, 'min-w-[230px]')}><input className={small} value={r.name} maxLength={300} title={r.name} onChange={(e) => onPatch(r.key, { name: e.target.value })} aria-label={`Name of activity ${no}`} /></td>
      <td className={clsx(cell, 'w-[84px]')}>
        <input type="number" min={0} max={3000} className={clsx(small, 'text-right font-mono text-solar-gold')} value={days ?? r.days} aria-label={`Duration of activity ${no}`}
          title={r.scheduleDays != null ? `Written as ${r.scheduleDays} days in the uploaded schedule. Here the days are counted from start to finish, both included, without holidays.` : undefined}
          onChange={(e) => { setDays(e.target.value); const n = Math.round(Number(e.target.value)); if (e.target.value !== '' && n >= 0 && n <= 3000) onPatch(r.key, { days: n }); }} onBlur={() => setDays(null)} />
      </td>
      <td className={clsx(cell, 'whitespace-nowrap font-mono text-xs', moved ? 'text-cyan-300' : 'text-slate-200')} data-testid="type-start">{d ? fmt(d.start) : '—'}</td>
      <td className={clsx(cell, 'whitespace-nowrap font-mono text-xs', moved ? 'text-cyan-300' : 'text-slate-200')} data-testid="type-end">{d ? fmt(d.end) : '—'}</td>
      <td className={clsx(cell, 'min-w-[120px]')}>
        <input className={clsx(small, 'font-mono', dep?.error && 'border-brand-rose')} value={dep?.text ?? depText} placeholder={`day ${r.offset + 1}`} aria-label={`Activity ${no} starts after`} aria-invalid={!!dep?.error}
          title={{ pdf: 'Link from the uploaded schedule', match: 'Link taken from the same activity in the 4.4 MW schedule', dates: 'The uploaded schedule has no link here; worked out from its dates', start: 'Starts on a fixed day of the project' }[r.source]}
          onChange={(e) => onDep(r.key, e.target.value, false)} onBlur={(e) => onDep(r.key, e.target.value, true)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        {dep?.error && <span className="mt-0.5 block text-[11px] leading-tight text-rose-300" role="alert">{dep.error}</span>}
      </td>
      <td className={clsx(cell, 'w-[110px]')}><input type="number" min={0} step="any" className={clsx(small, 'text-right font-mono', filled && 'text-emerald-300')} value={r.quantity ?? ''} placeholder="—" onChange={(e) => onPatch(r.key, { quantity: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })} aria-label={`Total quantity of activity ${no}`} /></td>
      <td className={clsx(cell, 'w-[84px]')}><input className={small} list="type-uoms" value={r.uom} maxLength={20} placeholder="UOM" onChange={(e) => onPatch(r.key, { uom: e.target.value })} aria-label={`Unit of activity ${no}`} /></td>
    </tr>
  );
});

/** Step 2: change the details, dates, durations, links and quantities, then add the project to Project Storage. */
export function ProjectTypeBuilder({ id, onBack }: { id: string; onBack: () => void }) {
  const [type, setType] = useState<ProjectTypeDetail | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { setType(null); api.projectType(id).then((r) => setType(r.type)).catch((e) => setErr((e as Error).message)); }, [id]);
  if (err) return <div className={card}><p className="text-rose-200">{err}</p><Button variant="outline" className="mt-3" onClick={onBack}>Back</Button></div>;
  if (!type) return <Spinner label="Loading the schedule…" />;
  return <Builder type={type} onBack={onBack} />;
}

function Builder({ type, onBack }: { type: ProjectTypeDetail; onBack: () => void }) {
  const { cal, projects, groupOrder, reloadProjects, setView, toast } = useApp();
  const now = todayIso();
  const [f, setF] = useState({ name: '', projectCode: '', noCode: false, shareCode: false, siteGroup: '', capacityMw: String(type.capacityMw), projectType: type.projectType, status: 'Planning', state: 'Tamil Nadu', district: '', village: '', description: '', pw: '', pw2: '' });
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const [date, setDate] = useState({ y: Number(now.slice(0, 4)), m: Number(now.slice(5, 7)), d: Number(now.slice(8, 10)) });
  const [rows, setRows] = useState<TypeRow[]>(type.rows);
  const [deps, setDeps] = useState<Record<number, Dep>>({});
  const [filled, setFilled] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set([type.sections[0]]));
  const [total, setTotal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nextKey = useRef(Math.max(...type.rows.map((r) => r.key)) + 1);

  const inMonth = new Date(Date.UTC(date.y, date.m, 0)).getUTCDate();
  const start = `${date.y}-${String(date.m).padStart(2, '0')}-${String(Math.min(date.d, inMonth)).padStart(2, '0')}`;
  const plan = useMemo(() => planDates(rows, start, cal), [rows, start, cal]);
  const base = useMemo(() => planDates(type.rows, start, cal), [type.rows, start, cal]);
  const noOf = useMemo(() => new Map(rows.map((r, i) => [r.key, i + 1])), [rows]);
  const rowsRef = useRef(rows); rowsRef.current = rows;

  const patch = useCallback((key: number, p: Partial<TypeRow>) => {
    setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p } : r)));
    if ('quantity' in p) setFilled((s) => { if (!s.has(key)) return s; const n = new Set(s); n.delete(key); return n; });
  }, []);
  const onDep = useCallback((key: number, text: string, done: boolean) => {
    if (!done) { setDeps((d) => ({ ...d, [key]: { text, error: '' } })); return; }
    const list = rowsRef.current;
    const parsed = parseLinks(text, (no) => list[no - 1]?.key);
    let error = 'error' in parsed ? parsed.error : '';
    if ('links' in parsed) {
      const next = list.map((r) => (r.key === key ? { ...r, links: parsed.links } : r));
      const loop = planDates(next, start, cal).loop;
      if (loop) error = `Not possible: the links go round in a circle (${loop.map((k) => next.findIndex((r) => r.key === k) + 1).join(' → ')})`;
      else {
        // cleared: keep the start day it has now
        const d = planDates(list, start, cal).dates.get(key);
        const offset = d && !parsed.links.length ? Math.round((Date.parse(d.start) - Date.parse(start)) / 864e5) : undefined;
        setRows((l) => l.map((r) => (r.key === key ? { ...r, links: parsed.links, ...(offset !== undefined ? { offset } : {}) } : r)));
        setDeps(({ [key]: _, ...rest }) => rest);
        return;
      }
    }
    setDeps((d) => ({ ...d, [key]: { text, error } }));
  }, [start, cal]);

  const sections = useMemo(() => {
    const m = new Map<string, TypeRow[]>();
    for (const r of rows) m.set(r.section, [...(m.get(r.section) ?? []), r]);
    return [...m].map(([name, list]) => {
      const on = list.filter((r) => r.on), ds = on.map((r) => plan.dates.get(r.key)).filter(Boolean) as TypeDates[];
      const s = ds.reduce((a, d) => (!a || d.start < a ? d.start : a), ''), e = ds.reduce((a, d) => (d.end > a ? d.end : a), '');
      return { name, list, on: on.length, s, e, days: s ? Math.round((Date.parse(e) - Date.parse(s)) / 864e5) + 1 : 0, qty: on.filter((r) => r.quantity != null).length };
    });
  }, [rows, plan]);
  const used = rows.filter((r) => r.on).length;
  const withQty = rows.filter((r) => r.on && r.quantity != null).length;
  const cap = Number(f.capacityMw);

  const applyTotal = (v: string) => {
    setTotal(null);
    const n = Math.round(Number(v));
    if (!(n >= 5 && n <= 5000) || n === plan.calendarDays) return;
    setRows((l) => scaleToDuration(l, start, cal, n));
    setDeps({});
  };
  const fillQuantities = () => {
    if (!(cap > 0)) { toast('Enter the capacity first', 'err'); return; }
    const by = new Map(type.rows.map((r) => [r.key, r]));
    const done = new Set<number>();
    setRows((l) => l.map((r) => {
      const o = by.get(r.key);
      if (!o) return r;
      const q = quantityFor(o, cap, type.capacityMw, type.refCapacity);
      if (q.quantity == null) return r;
      done.add(r.key);
      return { ...r, ...q };
    }));
    setFilled(done);
    toast(`Quantities worked out for ${cap} MW. Please check them.`);
  };
  const addActivity = (section: string) => {
    const key = nextKey.current++;
    setRows((l) => {
      const last = l.map((r) => r.section).lastIndexOf(section), prev = l[last];
      const row: TypeRow = { key, name: 'New activity', section, department: prev.department, days: 5, offset: 0, links: [{ to: prev.key, type: 'FS', lag: 0 }], source: 'dates', quantity: null, uom: '', on: true };
      return [...l.slice(0, last + 1), row, ...l.slice(last + 1)];
    });
  };
  const reset = () => { if (confirm('Put all activities, durations, links and quantities back to the uploaded schedule?')) { setRows(type.rows); setDeps({}); setFilled(new Set()); setTotal(null); } };

  const same = f.noCode || !f.projectCode.trim() ? [] : projects.filter((p) => (p.projectCode ?? '').toUpperCase() === f.projectCode.trim().toUpperCase());
  const save = async () => {
    try {
      if (!f.name.trim()) throw new Error('Enter the project name');
      if (!f.noCode && !f.projectCode.trim()) throw new Error('Enter the Project ID (e.g. S001PR0210), or tick "No Project ID"');
      if (same.length && !f.shareCode) throw new Error(`Project ID ${f.projectCode} is already used by "${same[0].name}". Tick "Same Project ID as another project" to use it here too.`);
      if (!(cap > 0)) throw new Error('Enter the capacity in MW');
      if (Object.values(deps).some((d) => d.error)) throw new Error('Correct the red "Starts after" cells first');
      if (!isValidIso(start)) throw new Error('Choose the start date');
      if (!f.pw) throw new Error('Project password is required');
      if (f.pw !== f.pw2) throw new Error('The two project passwords do not match');
      setBusy(true);
      const { pw, pw2: _pw2, noCode, capacityMw: _c, ...rest } = f;
      const r = await api.createProject({
        ...rest, capacityMw: cap, projectCode: noCode ? '' : f.projectCode, plannedStartDate: start, projectPassword: pw, scheduleName: type.name,
        schedule: rows.map(({ key, name, section, department, days, offset, links, quantity, uom, on }) => ({ key, name, section, department, days, offset, links, quantity, uom, on })),
      } as unknown as Partial<Project>);
      await reloadProjects();
      toast(`${r.project.name} added to Project Storage with ${r.activities.length} activities`);
      setView('projects');
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };

  const districts = DISTRICTS[f.state];
  const years = Array.from({ length: 12 }, (_, i) => Number(now.slice(0, 4)) - 2 + i);
  const allOpen = open.size >= sections.length;
  return (
    <div className="space-y-5" data-testid="type-builder">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={onBack}><ArrowLeft className="h-4 w-4" />Project types</Button>
        <div><h2 className="text-lg font-bold text-white">2. {type.name}</h2><p className="text-xs text-slate-400">The uploaded schedule: {fmt(type.start)} to {fmt(type.finish)}, {type.capacityMw} MW</p></div>
      </div>

      <div className={card}>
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

      <div className={card}>
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><CalendarDays className="h-4 w-4" />Start and total duration</h3>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <label><span className={label}>Start year</span><Select value={date.y} onChange={(e) => setDate((x) => ({ ...x, y: Number(e.target.value) }))} aria-label="Start year">{years.map((y) => <option key={y}>{y}</option>)}</Select></label>
          <label><span className={label}>Start month</span><Select value={date.m} onChange={(e) => setDate((x) => ({ ...x, m: Number(e.target.value) }))} aria-label="Start month">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></label>
          <label><span className={label}>Start day</span><Select value={Math.min(date.d, inMonth)} onChange={(e) => setDate((x) => ({ ...x, d: Number(e.target.value) }))} aria-label="Start day">{Array.from({ length: inMonth }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</Select></label>
          <label><span className={label}>Total duration (days)</span><Input className="w-full font-mono text-solar-gold" type="number" min={5} aria-label="Total duration in days" value={total ?? plan.calendarDays} onChange={(e) => setTotal(e.target.value)} onBlur={(e) => applyTotal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
          <label><span className={label}>or in months</span><Input key={plan.calendarDays} className="w-full font-mono text-solar-gold" type="number" min={0.2} step="any" aria-label="Total duration in months" defaultValue={months(plan.calendarDays)} onBlur={(e) => { if (e.target.value !== months(plan.calendarDays)) applyTotal(String(Number(e.target.value) * 30.4375)); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-dark-700 bg-dark-900 p-3 sm:grid-cols-3 lg:grid-cols-5" data-testid="type-summary">
          {[['Starts', fmt(start)], ['Finishes', fmt(plan.finish)], ['Total duration', `${plan.calendarDays} days (${months(plan.calendarDays)} months)`], ['Working days', `${plan.workingDays} (holidays left out)`], ['Activities', `${used}${used !== rows.length ? ` of ${rows.length}` : ''} · ${withQty} with quantity`]].map(([k, v]) => (
            <div key={k}><dt className="text-xs text-slate-400">{k}</dt><dd className="font-mono text-sm font-bold text-white">{v}</dd></div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-slate-400">Changing the total duration stretches or shortens all activities together. Changing one activity below moves every activity that depends on it. Dates move by themselves only on this page; after the project is added they stay fixed.</p>
      </div>

      <div className={card}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="mr-auto flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><Layers className="h-4 w-4" />Activities, durations and quantities</h3>
          <Button variant="outline" size="sm" onClick={fillQuantities}><Ruler className="h-4 w-4" />Work out quantities for {cap > 0 ? cap : '…'} MW</Button>
          <Button variant="outline" size="sm" onClick={reset}><RotateCcw className="h-4 w-4" />Reset</Button>
          <Button variant="outline" size="sm" onClick={() => setOpen(allOpen ? new Set() : new Set(sections.map((s) => s.name)))}>{allOpen ? 'Close all' : 'Open all'}</Button>
        </div>
        <p className="mb-3 text-xs text-slate-400">Starts after: <b className="text-slate-200">5</b> = when activity 5 finishes · <b className="text-slate-200">5+3</b> = 3 days later · <b className="text-slate-200">8SS+2</b> = 2 days after activity 8 starts · empty = a fixed day of the project. Blue dates have moved from the uploaded schedule. Untick an activity to leave it out.</p>
        <datalist id="type-uoms">{['Nos', 'No', 'Set', 'Meters', 'Acres', 'Pairs', 'LS', 'kWp'].map((u) => <option key={u} value={u} />)}</datalist>
        <div className="space-y-2">
          {sections.map((s, i) => {
            const isOpen = open.has(s.name);
            return (
              <section key={s.name} className="overflow-hidden rounded-lg border border-dark-700" data-testid="type-section">
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(s.name)) n.delete(s.name); else n.add(s.name); return n; })} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 bg-dark-900 px-3 py-2.5 text-left hover:bg-dark-800">
                  {isOpen ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
                  <span className="mr-auto font-bold text-white">{i + 1}. {s.name}</span>
                  <span className="font-mono text-xs text-slate-300">{s.on} activities · {s.qty} with quantity</span>
                  {s.s && <span className="font-mono text-xs text-solar-gold">{fmt(s.s)} – {fmt(s.e)} · {s.days} days</span>}
                </button>
                {isOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[980px] text-sm">
                      <thead><tr className="text-left text-xs text-slate-400">{['', 'No', 'Activity', 'Duration', 'Start', 'Finish', 'Starts after', 'Total qty', 'UOM'].map((h, j) => <th key={j} className="border-b border-dark-700 px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
                      <tbody>
                        {s.list.map((r) => {
                          const d = plan.dates.get(r.key), b = base.dates.get(r.key);
                          return <Row key={r.key} r={r} no={noOf.get(r.key)!} d={d} moved={!b || !d || b.start !== d.start || b.end !== d.end} dep={deps[r.key]} depText={linksText(r.links, (k) => noOf.get(k) ?? 0)} filled={filled.has(r.key)} onPatch={patch} onDep={onDep} />;
                        })}
                      </tbody>
                    </table>
                    <button type="button" onClick={() => addActivity(s.name)} className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-emerald-300 hover:text-emerald-200"><Plus className="h-4 w-4" />Add an activity</button>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>

      <div className={card}>
        <div className="grid gap-4 md:grid-cols-2">
          <label><span className={label}>Project password *</span><SecretInput className="w-full" value={f.pw} onValue={(v) => set('pw', v)} placeholder="Any password you choose" /></label>
          <label><span className={label}>Confirm project password *</span><SecretInput className="w-full" value={f.pw2} onValue={(v) => set('pw2', v)} placeholder="Type it again" /></label>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-dark-700 pt-4">
          <span className="mr-auto text-sm text-slate-300">{fmt(start)} to {fmt(plan.finish)} · <b className="text-white">{plan.calendarDays} days</b> · {used} activities</span>
          <Button variant="ghost" onClick={onBack}>Cancel</Button>
          <Button onClick={save} loading={busy} className="px-6" data-testid="type-add"><FolderPlus className="h-4 w-4" />Add to Project Storage</Button>
        </div>
      </div>
    </div>
  );
}
