'use client';
// MANPOWER MANAGEMENT – Daily Manpower Planning & Actual Deployment – Civil, Site Execution & Construction (or the project's chosen sections).
// Activities come live from the Master Schedule (the manpower sections only); only manpower numbers
// are stored here. Every change is saved automatically.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, CalendarDays, Check, ListChecks, Lock, FileDown, FileSpreadsheet, HardHat, Layers, Plus, RefreshCw, Search, ShieldCheck, Trash2, UserRound, X } from 'lucide-react';
import { useApp } from '../AppShell';
import { PageHeader } from '../Brand';
import { Button, Card, Empty, Field, Input, Modal, Select, Spinner, tooltipStyle } from '../ui';
import { api, type ManpowerData, type ManpowerEntry } from '@/lib/api';
import { todayIso } from '@/lib/calendar';
import {
  activityViews, actualPerDay, approvedHolidayMap, dailyTotals, dayKind, runningOn, splitTotal, isManpowerSection, DEFAULT_MANPOWER_LABEL, BAND_BADGE, BAND_HEX, bandOf, dashboardOf, deploymentOf, dmy, fmtCount, fmtPct, manpowerActivities, orphanRecords, periodReport, weekdayOf,
  type ActivityView, type DayRow, type MPDaily,
} from '@/lib/manpower';
import { TN_YEARS } from '@/lib/tnHolidays';

type Tab = 'summary' | 'reports' | 'holidays';
type DayTypes = { work: boolean; holiday: boolean };

function PctBadge({ p }: { p: number | null }) {
  const b = bandOf(p);
  if (!b) return <span className="font-mono text-slate-500">—</span>;
  return <span className="inline-block min-w-[58px] mp-badge rounded-md px-2 py-0.5 text-center font-mono text-xs font-bold" style={{ background: BAND_BADGE[b] }}>{fmtPct(p)}</span>;
}

/** Whole-number input that saves when you leave the field or press Enter. */
function NumCell({ value, disabled, onCommit, label, className, placeholder }: { value: number | null; disabled?: boolean; onCommit: (v: number | null) => void; label: string; className?: string; placeholder?: string }) {
  const [v, setV] = useState(value == null ? '' : String(value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setV(value == null ? '' : String(value)); setBad(false); }, [value]);
  const commit = () => {
    const t = v.trim();
    if (t === '' ? value == null : Number(t) === value) return;
    if (t !== '' && (!/^\d+$/.test(t) || Number(t) > 10000)) { setBad(true); return; }
    setBad(false);
    onCommit(t === '' ? null : Number(t));
  };
  return (
    <input aria-label={label} inputMode="numeric" disabled={disabled} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setV(value == null ? '' : String(value)); }}
      className={clsx('w-full rounded border bg-dark-950 px-1 py-1 text-center font-mono text-xs text-white placeholder:text-slate-600 focus:border-brand-blue focus:outline-none disabled:cursor-not-allowed disabled:opacity-40', bad ? 'border-rose-500' : 'border-dark-600', className)} />
  );
}

function TextCell({ value, disabled, onCommit, placeholder, list, label }: { value: string | null; disabled?: boolean; onCommit: (v: string | null) => void; placeholder?: string; list?: string; label: string }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  return (
    <input aria-label={label} list={list} disabled={disabled} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)}
      onBlur={() => { const t = v.trim(); if (t !== (value ?? '')) onCommit(t || null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      className="w-full rounded border border-dark-600 bg-dark-950 px-2 py-1 text-xs text-white placeholder:text-slate-600 focus:border-brand-blue focus:outline-none disabled:opacity-50" />
  );
}

export default function ManpowerView() {
  const { project, activities, user, toast, setView } = useApp();
  const [data, setData] = useState<ManpowerData | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [daily, setDaily] = useState<MPDaily[]>([]);
  const [tab, setTab] = useState<Tab>('summary');
  const [search, setSearch] = useState('');
  const [actFilter, setActFilter] = useState('');
  const [incFilter, setIncFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [types, setTypes] = useState<DayTypes>({ work: true, holiday: true });
  const [detail, setDetail] = useState<string | null>(null);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const pending = useRef(new Map<string, ManpowerEntry>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pid = project?.id ?? '';

  const load = useCallback(async () => {
    if (!pid) return;
    setLoadErr('');
    try {
      const d = await api.manpower(pid);
      setData(d);
      setDaily(d.daily);
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  }, [pid]);
  useEffect(() => { setData(null); void load(); }, [load]);

  const today = data?.today ?? todayIso();
  const canEdit = !!data?.canEdit && user.canEdit;
  const holidays = data?.holidays ?? [];
  // Live from the Master Schedule open in the app (falls back to the server copy): renames and new actual dates show at once.
  const mpSections = data?.sections ?? null;
  const civil = useMemo(() => manpowerActivities(activities.length ? activities : data?.activities ?? [], mpSections), [activities, data?.activities, mpSections]);
  const views = useMemo(() => (data ? activityViews(civil, daily, data.settings, holidays, today, mpSections) : []), [civil, daily, data, holidays, today, mpSections]);
  const orphans = useMemo(() => (data ? orphanRecords(civil, daily, mpSections) : []), [civil, daily, data, mpSections]);
  // Section picker: which Master Schedule sections get Manpower Management in this project.
  const secLabel = mpSections?.length ? mpSections.join(' · ') : DEFAULT_MANPOWER_LABEL;
  const [secOpen, setSecOpen] = useState(false);
  const [secPick, setSecPick] = useState<string[]>([]);
  const [secBusy, setSecBusy] = useState(false);
  const saveSections = async (list: string[]) => {
    setSecBusy(true);
    try { await api.setManpowerSections(pid, list); setSecOpen(false); await load(); toast(list.length ? `Manpower sections: ${list.join(', ')}` : `Manpower back to the ${DEFAULT_MANPOWER_LABEL} sections`); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setSecBusy(false); }
  };
  const incharges = useMemo(() => {
    const s = new Set<string>();
    for (const i of data?.incharges ?? []) if (i.active) s.add(i.name);
    for (const v of views) { if (v.siteIncharge) s.add(v.siteIncharge); for (const d of v.days) if (d.record?.siteIncharge) s.add(d.record.siteIncharge); }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [data?.incharges, views]);

  // Filters: activity, search, site incharge, date range and day type.
  const filtered: ActivityView[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    const inc = incFilter.toLowerCase();
    return views
      .filter((v) => (!actFilter || v.activity.activityId === actFilter) && (!q || v.activity.activityName.toLowerCase().includes(q) || String(v.activity.sNo) === q))
      .filter((v) => !inc || (v.siteIncharge ?? '').toLowerCase() === inc || v.days.some((d) => (d.record?.siteIncharge ?? '').toLowerCase() === inc))
      .map((v) => {
        const days = v.days.filter((d) => (!from || d.date >= from) && (!to || d.date <= to) && types[d.kind]
          && (!inc || (v.siteIncharge ?? '').toLowerCase() === inc || (d.record?.siteIncharge ?? '').toLowerCase() === inc));
        return { ...v, days, totals: deploymentOf(days, today) };
      });
  }, [views, search, actFilter, incFilter, from, to, types, today]);
  const dash = useMemo(() => dashboardOf(filtered, data?.incharges ?? [], today), [filtered, data?.incharges, today]);
  const filtering = !!(search || actFilter || incFilter || from || to || !types.work || !types.holiday);
  const flagged = views.reduce((n, v) => n + v.flagged, 0);

  // ── autosave ──
  const flush = useCallback(async () => {
    if (!pid || !pending.current.size) return;
    const entries = [...pending.current.values()];
    pending.current.clear();
    setSaving('saving');
    try {
      const r = await api.saveManpower(pid, entries);
      setDaily((cur) => { const m = new Map(cur.map((x) => [`${x.activityId}|${x.date}`, x])); for (const s of r.saved) m.set(`${s.activityId}|${s.date}`, s); return [...m.values()]; });
      setSaving('saved');
    } catch (e) {
      setSaving('error');
      toast((e as Error).message, 'err');
      void load(); // put back what is really saved
    }
  }, [pid, toast, load]);
  const queue = useCallback((e: ManpowerEntry) => {
    const k = `${e.activityId}|${e.date}`;
    pending.current.set(k, { ...(pending.current.get(k) ?? {}), ...e });
    // show it immediately
    setDaily((cur) => {
      const i = cur.findIndex((x) => x.activityId === e.activityId && x.date === e.date);
      const base: MPDaily = i >= 0 ? cur[i] : { activityId: e.activityId, date: e.date, planned: null, actual: null, siteIncharge: null, remarks: null, offDayWork: false };
      const next = { ...base, ...Object.fromEntries(Object.entries(e).filter(([kk]) => kk !== 'activityId' && kk !== 'date')) } as MPDaily;
      return i >= 0 ? cur.map((x, j) => (j === i ? next : x)) : [...cur, next];
    });
    setSaving('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 600);
  }, [flush]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); void flush(); }, [flush]);

  /** Site incharge of an activity (saved at once). */
  const setActivity = async (activityId: string, patch: { siteIncharge?: string | null }) => {
    const prev = data;
    setData((d) => {
      if (!d) return d;
      const cur = d.settings.find((x) => x.activityId === activityId) ?? { activityId, siteIncharge: null, plannedManpower: null };
      return { ...d, settings: [...d.settings.filter((x) => x.activityId !== activityId), { ...cur, ...patch }] };
    });
    setSaving('saving');
    try {
      await api.setActivityManpower(pid, activityId, patch);
      setSaving('saved');
    } catch (e) {
      setData(prev);
      setSaving('error');
      toast((e as Error).message, 'err');
    }
  };

  const exportCtx = () => ({
    project: data!.project, today, dashboard: dash, views: filtered, holidays,
    sections: secLabel,
    scope: filtering ? [from || to ? `${from ? dmy(from) : 'start'} to ${to ? dmy(to) : 'end'}` : '', actFilter ? 'one activity' : '', incFilter ? `site incharge ${incFilter}` : '', !types.work || !types.holiday ? `day types: ${(Object.keys(types) as (keyof DayTypes)[]).filter((k) => types[k]).join(', ')}` : '', search ? `search "${search}"` : ''].filter(Boolean).join(' · ') : `All ${secLabel} activities, all dates`,
  });
  const [busyExport, setBusyExport] = useState<'' | 'xlsx' | 'pdf'>('');
  const doExport = async (kind: 'xlsx' | 'pdf') => {
    setBusyExport(kind);
    try {
      const m = await import('@/lib/manpowerExport');
      await (kind === 'xlsx' ? m.exportManpowerExcel(exportCtx()) : m.exportManpowerPdf(exportCtx()));
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusyExport(''); }
  };

  if (!project) return null;
  if (loadErr) return <Empty icon={<AlertTriangle className="h-8 w-8" />} title="Manpower could not be loaded" text={loadErr} action={<Button onClick={() => void load()}><RefreshCw className="h-4 w-4" />Try again</Button>} />;
  if (!data) return <Spinner label="Loading manpower…" />;

  const detailView = detail ? views.find((v) => v.activity.activityId === detail) ?? null : null;

  return (
    <div className="space-y-4">
      <PageHeader title="MANPOWER MANAGEMENT" subtitle={`Daily Manpower Planning & Actual Deployment – ${secLabel}.`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <span className={clsx('text-xs', saving === 'error' ? 'text-rose-400' : 'text-slate-400')}>
              {saving === 'saving' ? 'Saving…' : saving === 'saved' ? <span className="inline-flex items-center gap-1 text-emerald-300"><Check className="h-3.5 w-3.5" />All changes saved</span> : saving === 'error' ? 'Not saved' : canEdit ? 'Changes save automatically' : 'View only'}
            </span>
            {canEdit && <Button variant="outline" size="sm" onClick={() => { setSecPick(mpSections ?? (data.allSections ?? []).filter((x) => isManpowerSection(x))); setSecOpen((o) => !o); }}><Layers className="h-4 w-4" />Sections</Button>}
            {user.canExport && <>
              <Button variant="outline" size="sm" loading={busyExport === 'xlsx'} onClick={() => void doExport('xlsx')}><FileSpreadsheet className="h-4 w-4" />Excel</Button>
              <Button variant="outline" size="sm" loading={busyExport === 'pdf'} onClick={() => void doExport('pdf')}><FileDown className="h-4 w-4" />PDF</Button>
            </>}
          </div>
        } />

      {secOpen && canEdit && (
        <div className="rounded-xl border border-brand-blue/40 bg-dark-900/90 p-4">
          <div className="mb-1 text-sm font-bold text-white">Manpower sections of this project</div>
          <p className="mb-3 text-xs text-slate-400">Activities of the ticked Master Schedule sections get daily manpower planning. Saved manpower of a section you untick is kept.</p>
          <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
            {(data.allSections ?? []).map((sec) => (
              <label key={sec} className="flex cursor-pointer items-center gap-2 rounded-lg border border-dark-700 px-3 py-2 text-sm text-slate-200 hover:border-dark-500">
                <input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={secPick.includes(sec)} onChange={(e) => setSecPick((cur) => (e.target.checked ? [...cur, sec] : cur.filter((x) => x !== sec)))} />{sec}
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" loading={secBusy} disabled={!secPick.length} onClick={() => void saveSections(secPick)}><Check className="h-4 w-4" />Save sections</Button>
            {mpSections && <Button variant="ghost" size="sm" disabled={secBusy} onClick={() => void saveSections([])}>Use Civil, Site Execution &amp; Construction (default)</Button>}
            <Button variant="ghost" size="sm" onClick={() => setSecOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {views.length > 0 && <DayTotalCard civil={civil} daily={daily} data={data} today={today} canEdit={canEdit} pid={pid} reload={load} toast={toast} />}

      {/* Dashboard summary: always from saved records (and the filters below). */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {[
          { l: 'Total Actual Manpower', v: dash.actual.toLocaleString('en-IN'), s: 'man-days on site', c: 'text-emerald-300' },
          { l: 'Days With Manpower', v: `${dash.daysWorked} / ${dash.daysTotal}`, s: 'of the working days so far', c: 'text-sky-300' },
          { l: 'Overall Manpower %', v: fmtPct(dash.pct), s: 'days worked ÷ working days', c: '', color: bandOf(dash.pct) ? BAND_HEX[bandOf(dash.pct)!] : undefined },
          { l: 'Active Activities', v: String(dash.activeActivities), s: 'running today', c: 'text-white' },
          { l: 'Below 100% Manpower', v: String(dash.belowFull), s: 'activities with days missed', c: dash.belowFull ? 'text-rose-300' : 'text-white' },
          { l: 'Total Site Incharges', v: String(dash.siteIncharges), s: 'assigned', c: 'text-violet-300' },
        ].map((t) => (
          <div key={t.l} className="rounded-xl border border-dark-700 bg-[#0b111c] px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t.l}</div>
            <div className={clsx('mt-1 font-mono text-2xl font-bold', t.c)} style={t.color ? { color: t.color } : undefined}>{t.v}</div>
            <div className="text-[11px] text-slate-500">{t.s}{filtering ? ' · filtered' : ''}</div>
          </div>
        ))}
      </div>

      {(flagged > 0 || orphans.length > 0) && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="mr-1.5 inline h-4 w-4" />
          {flagged > 0 && <>{flagged} saved day record{flagged === 1 ? ' is' : 's are'} outside the activity&apos;s current actual dates (the Master Schedule changed). They are kept and marked <b>Review</b> in the daily view. </>}
          {orphans.length > 0 && <>{orphans.length} saved record{orphans.length === 1 ? ' belongs' : 's belong'} to activities no longer in the manpower sections ({[...new Set(orphans.map((o) => o.activityName || o.activityId))].slice(0, 4).join(', ')}). They are kept and included in the Excel export.</>}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-dark-700 bg-dark-900/80 p-3">
        <Field label="Project">
          <div className="flex items-center gap-2"><span className="max-w-[220px] truncate rounded-lg border border-dark-600 bg-dark-950 px-3 py-2 text-sm font-semibold text-white">{data.project.name}</span>
            <Button variant="ghost" size="sm" onClick={() => setView('projects')}>Change</Button></div>
        </Field>
        <Field label="Search"><div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" /><Input className="w-48 pl-8" placeholder="Activity or S.No" value={search} onChange={(e) => setSearch(e.target.value)} /></div></Field>
        <Field label="Activity"><Select value={actFilter} onChange={(e) => setActFilter(e.target.value)} className="w-56"><option value="">All activities ({views.length})</option>{views.map((v) => <option key={v.activity.activityId} value={v.activity.activityId}>{v.activity.sNo}. {v.activity.activityName}</option>)}</Select></Field>
        <Field label="Site Incharge"><Select value={incFilter} onChange={(e) => setIncFilter(e.target.value)} className="w-44"><option value="">All</option>{incharges.map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
        <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Days">
          <div className="flex gap-1">
            {([['work', 'Working days (incl. Sundays)'], ['holiday', 'Holidays']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setTypes((t) => ({ ...t, [k]: !t[k] }))} className={clsx('rounded-md border px-2.5 py-2 text-xs font-semibold', types[k] ? (k === 'work' ? 'border-brand-blue/60 bg-brand-blue/15 text-sky-200' : 'border-rose-400/60 bg-rose-500/15 text-rose-200') : 'border-dark-600 text-slate-500')}>{l}</button>
            ))}
          </div>
        </Field>
        {filtering && <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setActFilter(''); setIncFilter(''); setFrom(''); setTo(''); setTypes({ work: true, holiday: true }); }}><X className="h-4 w-4" />Clear filters</Button>}
      </div>

      <div className="flex flex-wrap gap-1 rounded-xl border border-dark-700 bg-dark-900 p-1">
        {([['summary', 'Manpower Sheet'], ['reports', 'Reports'], ['holidays', 'Holiday Calendar & Site Incharges']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={clsx('rounded-lg px-4 py-2 text-sm font-semibold', tab === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white')}>{l}</button>
        ))}
      </div>

      {!views.length ? (
        <Empty icon={<HardHat className="h-8 w-8" />} title={mpSections ? 'No activities in the manpower sections' : `No ${DEFAULT_MANPOWER_LABEL} activities`} text={mpSections ? `None of the chosen sections (${secLabel}) has an activity yet. Use Sections to choose others.` : "This project's Master Schedule has no activity in a Civil or Site Execution section yet. Activities appear here automatically when they are added there, or use Sections to choose other sections."} />
      ) : tab === 'summary' ? (
        <ManpowerSheet views={filtered} canEdit={canEdit} today={today} queue={queue} onActivity={(id, p) => void setActivity(id, p)} onOpen={setDetail} />
      ) : tab === 'reports' ? (
        <Reports views={filtered} today={today} />
      ) : (
        <HolidaysAndIncharges data={data} reload={load} />
      )}

      <datalist id="mp-incharges">{incharges.map((n) => <option key={n} value={n} />)}</datalist>
      {detailView && <DayDetail view={detailView} canEdit={canEdit} today={today} queue={queue} onClose={() => setDetail(null)} />}
    </div>
  );
}

// ───────────────────────── Manpower Sheet (activity summary + daily grid, type straight in) ─────────────────────────
// S.No, Activity, Actual Start Date and Actual End Date come from the Master Schedule (the manpower sections) and are
// never edited here. The day columns run from the earliest actual start to the latest actual end of the activities.
// Planned manpower, site incharge and each day's actual manpower are typed straight into the grid.

const GRID = 'mp-grid';
/** Move the cursor to another cell of the grid (Enter / arrow keys). */
function focusCell(r: number, c: number) {
  const el = document.querySelector<HTMLInputElement>(`input[data-grid="${GRID}"][data-r="${r}"][data-c="${c}"]`);
  if (el && !el.disabled) el.focus();
}

/** A grid cell you type into directly. Saves on Enter, Tab or leaving the cell; Esc undoes. */
function GridInput({ kind, value, disabled, onCommit, label, r, c, className, placeholder, list, title }: {
  kind: 'number' | 'text'; value: number | string | null; disabled?: boolean; onCommit: (v: number | string | null) => void; label: string;
  r: number; c: number; className?: string; placeholder?: string; list?: string; title?: string;
}) {
  const shown = value == null ? '' : String(value);
  const [v, setV] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => { setV(shown); setBad(false); }, [shown]);
  const commit = (): boolean => {
    const t = v.trim();
    if (kind === 'number') {
      if (t !== '' && (!/^\d+$/.test(t) || Number(t) > 10000)) { setBad(true); return false; }
      const n = t === '' ? null : Number(t);
      if (n !== value) onCommit(n);
    } else {
      const n = t ? t.slice(0, 80) : null;
      if (n !== (value ?? null)) onCommit(n);
    }
    setBad(false);
    return true;
  };
  return (
    <input data-grid={GRID} data-r={r} data-c={c} aria-label={label} title={bad ? 'Whole number from 0 to 10000' : title} list={list}
      inputMode={kind === 'number' ? 'numeric' : undefined} disabled={disabled} value={v} placeholder={placeholder}
      onChange={(e) => { setV(e.target.value); setBad(false); }} onFocus={(e) => e.currentTarget.select()} onBlur={() => { if (!commit()) setV(shown); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { setV(shown); setBad(false); return; }
        const down = e.key === 'Enter' || e.key === 'ArrowDown';
        if (down || e.key === 'ArrowUp') { e.preventDefault(); if (commit()) focusCell(r + (down ? 1 : -1), c); }
      }}
      className={clsx('mp-entry block h-9 w-full bg-transparent px-2 text-[14px] font-semibold text-white outline-none placeholder:text-slate-500',
        'focus:bg-black focus:ring-2 focus:ring-inset focus:ring-brand-blue disabled:cursor-not-allowed disabled:text-slate-400',
        kind === 'number' ? 'text-center font-mono' : 'text-left', bad && 'bg-rose-500/20 ring-2 ring-inset ring-rose-500', className)} />
  );
}

const cellB = 'border-b border-r border-slate-600/70';
/** Cells you can type into: black boxes with white numbers. */
const editBg = 'bg-black';

/** One day of one activity: the date on top, the actual manpower typed in below. Sundays are ordinary working days. */
function DayCell({ activityId, activityName, day, canEdit, today, queue, r, c }: { activityId: string; activityName: string; day: DayRow; canEdit: boolean; today: string; queue: (e: ManpowerEntry) => void; r: number; c: number }) {
  const hol = day.kind === 'holiday';
  const actual = day.record?.actual ?? null;
  const isToday = day.date === today;
  const head = (
    <div title={`${day.weekday} ${dmy(day.date)}${day.holidayName ? ` · ${day.holidayName}` : ''}`}
      className={clsx('whitespace-nowrap border-b px-1 py-0.5 text-center text-[11px] font-bold',
        hol ? 'mp-head-hol border-rose-400/40' : 'mp-head border-[#2d4c84]', isToday && 'outline outline-2 -outline-offset-2 outline-emerald-400')}>
      {hol ? 'HOL' : day.weekday.slice(0, 3)} <span className="font-mono">{day.date.slice(8, 10)}-{day.date.slice(5, 7)}</span>
    </div>
  );
  if (!day.open) {
    return (
      <td data-date={day.date} className={clsx(cellB, 'min-w-[92px] bg-rose-500/20 p-0 align-top')}>
        {head}
        <div className="flex h-9 items-center justify-center gap-1 text-[11px] font-semibold text-rose-200" title={`${day.holidayName}: approved holiday${canEdit && day.date <= today ? '. Click + to open it as a work day.' : ''}`}>
          {actual != null ? <span className="font-mono text-[13px]">{actual}</span> : <span className="max-w-[56px] truncate">{day.holidayName}</span>}
          {canEdit && day.date <= today && (
            <button aria-label={`Open ${day.holidayName} ${dmy(day.date)} as a work day for ${activityName}`} onClick={() => queue({ activityId, date: day.date, offDayWork: true })}
              className="rounded border border-rose-400/60 px-1 leading-4 text-rose-100 hover:bg-rose-500/40"><Plus className="h-3 w-3" /></button>
          )}
        </div>
      </td>
    );
  }
  const future = day.date > today;
  return (
    <td data-date={day.date} className={clsx(cellB, 'min-w-[92px] p-0 align-top', hol ? 'bg-black ring-1 ring-inset ring-rose-500/70' : future || !canEdit ? 'mp-off' : editBg)}>
      {head}
      <GridInput kind="number" r={r} c={c} label={`Actual manpower ${activityName} ${dmy(day.date)}`} value={actual} disabled={!canEdit || future}
        title={future ? 'Future date: manpower is entered on the day' : `${day.weekday} ${dmy(day.date)}: people on site`}
        onCommit={(val) => queue({ activityId, date: day.date, actual: val as number | null })} />
    </td>
  );
}

const W_SNO = 56;
const W_ACT = 250;

function ManpowerSheet({ views, canEdit, today, queue, onActivity, onOpen }: {
  views: ActivityView[]; canEdit: boolean; today: string;
  queue: (e: ManpowerEntry) => void; onActivity: (id: string, patch: { siteIncharge?: string | null }) => void; onOpen: (id: string) => void;
}) {
  // Each row shows only its own days: Actual Start Date → Actual End Date (Master Schedule), both included, Sundays included.
  const rowDays = useMemo(() => views.map((v) => v.days.filter((d) => !d.outOfRange)), [views]);
  const maxDays = Math.max(1, ...rowDays.map((d) => d.length));
  const th = 'mp-head sticky top-0 z-20 border-b border-r border-[#2d4c84] px-2 py-2 text-[12px] font-bold';
  const stickySno = { left: 0, width: W_SNO, minWidth: W_SNO };
  const stickyAct = { left: W_SNO, width: W_ACT, minWidth: W_ACT };
  const lock = <Lock className="ml-1 inline h-3 w-3 opacity-70" aria-label="From Master Schedule" />;
  const lockedTd = clsx(cellB, 'whitespace-nowrap px-3 text-center font-mono text-[13px] text-white');

  return (
    <Card bodyClass="p-0" title="Manpower Sheet"
      subtitle="Each activity shows its own days, from its Actual Start Date to its Actual End Date in the Master Schedule, Sundays included. Type the people on site each day into the black boxes; it saves automatically.">
      <div className="max-h-[72vh] overflow-auto">
        <table className="border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className={clsx(th, 'sticky left-0 z-40 text-center')} style={stickySno}>S.No{lock}</th>
              <th className={clsx(th, 'sticky z-40 text-left')} style={stickyAct}>Activity{lock}</th>
              <th className={clsx(th, 'min-w-[118px] whitespace-nowrap text-center')}>Actual Start Date{lock}</th>
              <th className={clsx(th, 'min-w-[118px] whitespace-nowrap text-center')}>Actual End Date{lock}</th>
              <th className={clsx(th, 'min-w-[86px] text-center')} title="Average people per day, from the daily entries">Actual Manpower / Day</th>
              <th className={clsx(th, 'min-w-[96px] text-center')} title="Days with manpower on site ÷ working days so far (Sundays included)">Days Worked</th>
              <th className={clsx(th, 'min-w-[104px] text-center')} title="Days with manpower ÷ working days so far × 100">Manpower Percentage</th>
              <th className={clsx(th, 'min-w-[170px] whitespace-nowrap text-left')}>Site Incharge Name</th>
              <th colSpan={maxDays} className={clsx(th, 'whitespace-nowrap text-left')}>Daily Manpower View <span className="font-normal opacity-80">— Actual Start Date → Actual End Date of each activity</span></th>
            </tr>
          </thead>
          <tbody>
            {views.map((v, r) => {
              const a = v.activity;
              const days = rowDays[r];
              const pct = v.totals.pct;
              const rowBg = bandOf(pct) === 'red' ? 'mp-cell-warn' : 'mp-cell';
              return (
                <tr key={a.activityId}>
                  <td className={clsx(cellB, rowBg, 'sticky left-0 z-10 text-center font-mono text-xs text-slate-300')} style={stickySno}>{a.sNo}</td>
                  <td className={clsx(cellB, rowBg, 'sticky z-10 px-2 py-1')} style={stickyAct}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="line-clamp-2 text-[13px] font-semibold leading-tight text-white" title={a.activityName}>{a.activityName}</span>
                      <button onClick={() => onOpen(a.activityId)} title="Day-by-day list: remarks and site incharge per day" className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-dark-700 hover:text-sky-300"><ListChecks className="h-4 w-4" /></button>
                    </div>
                    {v.flagged > 0 && <div className="text-[10px] text-amber-300">{v.flagged} day record(s) outside the dates – see the day list</div>}
                  </td>
                  <td className={clsx(lockedTd, rowBg)}>{v.range ? dmy(v.range.start) : '—'}</td>
                  <td className={clsx(lockedTd, rowBg)}>{v.range ? (v.range.open ? <span title={`No actual end date yet: days shown up to today (${dmy(v.range.end)})`}>In progress</span> : dmy(v.range.end)) : '—'}</td>
                  <td className={clsx(cellB, rowBg, 'text-center font-mono text-[13px] text-emerald-200')} title="Average of the daily entries">{fmtCount(actualPerDay(v))}</td>
                  <td className={clsx(cellB, rowBg, 'whitespace-nowrap text-center font-mono text-[13px] text-white')} title="Days with manpower ÷ working days so far">{v.totals.daysTotal ? `${v.totals.daysWorked} / ${v.totals.daysTotal}` : '—'}</td>
                  <td className={clsx(cellB, rowBg, 'px-1 text-center')} title={v.totals.daysTotal ? `${v.totals.daysWorked} ÷ ${v.totals.daysTotal} × 100` : undefined}><PctBadge p={pct} /></td>
                  <td onClick={(e) => e.currentTarget.querySelector('input')?.focus()} className={clsx(cellB, canEdit ? editBg : 'mp-off', 'cursor-text p-0 align-middle')}>
                    <GridInput kind="text" r={r} c={0} list="mp-incharges" label={`Site incharge ${a.activityName}`} value={v.siteIncharge} disabled={!canEdit} placeholder={canEdit ? 'Type name' : ''}
                      onCommit={(val) => onActivity(a.activityId, { siteIncharge: val as string | null })} />
                  </td>
                  {days.length ? days.map((d, i) => <DayCell key={d.date} r={r} c={1 + i} activityId={a.activityId} activityName={a.activityName} day={d} canEdit={canEdit} today={today} queue={queue} />)
                    : <td colSpan={maxDays} className="border-b border-dark-700 px-3 text-xs text-slate-500">{v.range ? 'No days match the filters above.' : 'Not started – enter the Actual Start Date in the Master Schedule to open daily entry.'}</td>}
                  {days.length > 0 && days.length < maxDays && <td colSpan={maxDays - days.length} className="border-b border-dark-800" />}
                </tr>
              );
            })}
            {!views.length && <tr><td colSpan={8 + maxDays} className="px-3 py-6 text-center text-slate-500">No activity matches the filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="border-t border-dark-700 px-4 py-2 text-[11px] leading-relaxed text-slate-500">
        <Lock className="mr-1 inline h-3 w-3" />Synced from the Master Schedule. Each row runs from that activity&apos;s Actual Start Date to its Actual End Date (in progress: up to today), Sundays included. Enter or ↓ moves down, Tab moves right.
        Manpower % = days with manpower on site ÷ working days so far × 100 (future days are not counted).
        <span className="ml-2" style={{ color: BAND_HEX.green }}>■ 100%</span><span className="ml-2" style={{ color: BAND_HEX.orange }}>■ 75% to below 100%</span><span className="ml-2" style={{ color: BAND_HEX.red }}>■ below 75%</span>
        <span className="ml-2">Pink = approved holiday (closed; + opens it as a work day).</span>
      </div>
    </Card>
  );
}

// ───────────────────────── Daily rows of one activity ─────────────────────────
function DayDetail({ view, canEdit, today, queue, onClose }: { view: ActivityView; canEdit: boolean; today: string; queue: (e: ManpowerEntry) => void; onClose: () => void }) {
  const a = view.activity;
  const th = 'sticky top-0 z-10 border-b border-dark-600 mp-subhead px-2 py-2 text-left text-[11px] font-bold uppercase text-slate-200';
  const t = view.totals;
  return (
    <Modal open wide onClose={onClose} title={<span className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-sky-300" />{a.sNo}. {a.activityName}</span>}>
      <div className="mb-3 grid grid-cols-2 gap-2 text-sm md:grid-cols-5">
        <div className="rounded-lg bg-dark-900 px-3 py-2"><div className="text-[11px] text-slate-400">Actual dates (Master Schedule)</div><div className="whitespace-nowrap font-mono text-white">{view.range ? `${dmy(view.range.start)} → ${dmy(view.range.end)}${view.range.open ? ' (open)' : ''}` : 'Not started'}</div></div>
        <div className="rounded-lg bg-dark-900 px-3 py-2"><div className="text-[11px] text-slate-400">Total manpower (man-days)</div><div className="font-mono text-emerald-200">{t.actual}</div></div>
        <div className="rounded-lg bg-dark-900 px-3 py-2"><div className="text-[11px] text-slate-400">Days worked</div><div className="font-mono text-white">{t.daysWorked} / {t.daysTotal}</div></div>
        <div className="rounded-lg bg-dark-900 px-3 py-2"><div className="text-[11px] text-slate-400">Manpower %</div><div className="mt-0.5"><PctBadge p={t.pct} /></div></div>
        <div className="rounded-lg bg-dark-900 px-3 py-2"><div className="text-[11px] text-slate-400">Site incharge (activity)</div><div className="truncate text-violet-200">{view.siteIncharge ?? '—'}</div></div>
      </div>
      {!view.days.length ? (
        <p className="text-sm text-slate-400">No days to show. Daily rows are generated from the actual start and end dates in the Master Schedule{view.range ? ', and the filters may be hiding them' : ''}.</p>
      ) : (
        <div className="max-h-[60vh] overflow-auto rounded-lg border border-dark-700">
          <table className="w-full min-w-[820px] border-collapse text-sm">
            <thead><tr>
              <th className={clsx(th, 'min-w-[104px]')}>Date</th><th className={clsx(th, 'min-w-[96px]')}>Day</th><th className={th}>Type</th>
              <th className={clsx(th, 'w-28 text-center')}>Actual Daily Manpower</th>
              <th className={clsx(th, 'w-44')}>Site Incharge</th><th className={clsx(th, 'w-52')}>Remarks</th>
            </tr></thead>
            <tbody>
              {view.days.map((d) => <DayLine key={d.date} a={a.activityId} d={d} canEdit={canEdit} today={today} queue={queue} defaultIncharge={view.siteIncharge} />)}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-500">Sundays are working days. Approved holidays are shown in pink and closed; an authorised user can mark one as a work day. Each day saves automatically; manpower cannot be entered for future dates.</p>
    </Modal>
  );
}

function DayLine({ a, d, canEdit, today, queue, defaultIncharge }: { a: string; d: DayRow; canEdit: boolean; today: string; queue: (e: ManpowerEntry) => void; defaultIncharge: string | null }) {
  const r = d.record;
  const hol = d.kind === 'holiday';
  const editable = canEdit && d.open;
  return (
    <tr className={clsx('border-b border-dark-800', hol && 'bg-rose-500/10', d.outOfRange && 'outline outline-1 outline-amber-500/50')}>
      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-[13px] text-white">{dmy(d.date)}</td>
      <td className={clsx('whitespace-nowrap px-2 py-1.5 text-[13px]', hol ? 'font-semibold text-rose-300' : 'text-slate-300')}>{d.weekday}</td>
      <td className="px-2 py-1.5 text-xs">
        {hol ? <span className="font-semibold text-rose-300">HOLIDAY – {d.holidayName}</span> : <span className="text-slate-400">Working day</span>}
        {hol && !r?.offDayWork && r?.actual != null && <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-amber-200" title="Entered before this holiday was approved. Mark it as a work day to keep and edit it.">Entered before closure</span>}
        {d.outOfRange && <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-200" title="This date is no longer inside the activity's actual dates in the Master Schedule">Review</span>}
        {hol && canEdit && (
          <button onClick={() => queue({ activityId: a, date: d.date, offDayWork: !r?.offDayWork })} disabled={!!r?.offDayWork && r.actual != null}
            title={r?.offDayWork && r.actual != null ? 'Clear the number first' : undefined}
            className="ml-2 rounded border border-rose-400/50 px-1.5 py-0.5 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-40">{r?.offDayWork ? 'Work day ✓ (undo)' : 'Mark as work day'}</button>
        )}
      </td>
      <td className="px-2 py-1"><NumCell label={`Actual ${dmy(d.date)}`} disabled={!editable || d.date > today} value={r?.actual ?? null} onCommit={(v) => queue({ activityId: a, date: d.date, actual: v })} /></td>
      <td className="px-2 py-1"><TextCell label={`Site incharge ${dmy(d.date)}`} list="mp-incharges" disabled={!editable} value={r?.siteIncharge ?? null} placeholder={defaultIncharge ?? ''} onCommit={(v) => queue({ activityId: a, date: d.date, siteIncharge: v })} /></td>
      <td className="px-2 py-1"><TextCell label={`Remarks ${dmy(d.date)}`} disabled={!canEdit} value={r?.remarks ?? null} placeholder="Optional" onCommit={(v) => queue({ activityId: a, date: d.date, remarks: v })} /></td>
    </tr>
  );
}

// ───────────────────────── Reports ─────────────────────────
function Reports({ views, today }: { views: ActivityView[]; today: string }) {
  const [kind, setKind] = useState<'day' | 'activity' | 'week' | 'month'>('week');
  const rows = useMemo(() => kind === 'activity'
    ? views.map((v) => ({ key: v.activity.activityId, label: `${v.activity.sNo}. ${v.activity.activityName}`, ...v.totals }))
    : periodReport(views, kind, today), [kind, views, today]);
  const total = deploymentOf(views.flatMap((v) => v.days), today);
  const chart = rows.filter((r) => r.daysTotal || r.actual).map((r) => ({ name: r.label.length > 26 ? `${r.label.slice(0, 24)}…` : r.label, 'Manpower (man-days)': r.actual, pct: r.pct == null ? null : Math.round(r.pct * 10) / 10 }));
  const th = 'sticky top-0 z-10 border-b border-dark-600 mp-subhead px-3 py-2 text-left text-[11px] font-bold uppercase text-slate-200';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 rounded-lg border border-dark-700 bg-dark-900 p-1 text-sm">
        {([['day', 'Daily manpower report'], ['activity', 'Activity-wise'], ['week', 'Weekly'], ['month', 'Monthly']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setKind(k)} className={clsx('rounded-md px-3 py-1.5 font-semibold', kind === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white')}>{l}</button>
        ))}
      </div>
      <Card title="Manpower on site" subtitle="Bars: man-days. Line: manpower % = days with manpower ÷ working days (right axis).">
        {!chart.length ? <p className="text-sm text-slate-400">No manpower recorded yet for the selected filters.</p> : (
          <ResponsiveContainer width="100%" height={300}>
            <ComposedChart data={chart} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#1e283b" strokeDasharray="3 3" />
              <XAxis dataKey="name" stroke="#64748b" fontSize={11} tickLine={false} interval="preserveStartEnd" minTickGap={20} />
              <YAxis yAxisId="l" stroke="#64748b" fontSize={11} tickLine={false} />
              <YAxis yAxisId="r" orientation="right" stroke="#64748b" fontSize={11} tickLine={false} unit="%" domain={[0, 100]} />
              <Tooltip {...tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="l" dataKey="Manpower (man-days)" fill="#10b981" radius={[3, 3, 0, 0]} isAnimationActive={false} />
              <Line yAxisId="r" dataKey="pct" name="Manpower %" stroke="#f59e0b" strokeWidth={2} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </Card>
      <Card bodyClass="p-0">
        <div className="max-h-[55vh] overflow-auto">
          <table className="w-full border-collapse text-sm">
            <thead><tr>
              <th className={th}>{kind === 'day' ? 'Date' : kind === 'week' ? 'Week (Mon–Sun)' : kind === 'month' ? 'Month' : 'Activity'}</th>
              <th className={clsx(th, 'text-right')}>Manpower (man-days)</th><th className={clsx(th, 'text-right')}>Days with manpower</th><th className={clsx(th, 'text-right')}>Working days</th><th className={clsx(th, 'text-center')}>Manpower %</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-dark-800">
                  <td className="px-3 py-1.5 text-white">{r.label}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-emerald-200">{r.actual}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-white">{r.daysWorked}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-slate-400">{r.daysTotal}</td>
                  <td className="px-3 py-1.5 text-center"><PctBadge p={r.pct} /></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">No manpower recorded yet.</td></tr>}
            </tbody>
            {rows.length > 0 && <tfoot><tr className="bg-dark-900 font-bold">
              <td className="px-3 py-2 text-white">Total</td><td className="px-3 py-2 text-right font-mono text-emerald-200">{total.actual}</td>
              <td className="px-3 py-2 text-right font-mono text-white">{total.daysWorked}</td><td className="px-3 py-2 text-right font-mono text-slate-400">{total.daysTotal}</td>
              <td className="px-3 py-2 text-center"><PctBadge p={total.pct} /></td>
            </tr></tfoot>}
          </table>
        </div>
      </Card>
    </div>
  );
}

// ───────────────────────── Holiday calendar & site incharges ─────────────────────────
function HolidaysAndIncharges({ data, reload }: { data: ManpowerData; reload: () => Promise<void> }) {
  const { toast, project } = useApp();
  const [year, setYear] = useState(Number(data.today.slice(0, 4)));
  const [nd, setNd] = useState({ date: '', name: '', reference: '' });
  const [busy, setBusy] = useState('');
  const [inc, setInc] = useState({ name: '', phone: '' });
  const list = data.holidays.filter((h) => h.date.startsWith(String(year)));
  const years = [...new Set([...data.holidays.map((h) => Number(h.date.slice(0, 4))), ...TN_YEARS, Number(data.today.slice(0, 4))])].sort();
  const run = async (key: string, f: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try { await f(); toast(msg); await reload(); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };
  const pendingN = list.filter((h) => h.status === 'pending').length;
  const th = 'sticky top-0 border-b border-dark-600 mp-subhead px-3 py-2 text-left text-[11px] font-bold uppercase text-slate-200';
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card className="xl:col-span-2" title="Company Holiday Calendar (Manpower)" subtitle="Only APPROVED holidays close days for site manpower. Public holidays are loaded as pending: a public holiday is not automatically a company holiday."
        right={<Select value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</Select>}>
        {data.isAdmin && (
          <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg border border-dark-700 bg-dark-900 p-3">
            <Field label="Date"><Input type="date" value={nd.date} onChange={(e) => setNd({ ...nd, date: e.target.value })} /></Field>
            <Field label="Holiday name"><Input className="w-56" value={nd.name} onChange={(e) => setNd({ ...nd, name: e.target.value })} placeholder="e.g. Company foundation day" /></Field>
            <Field label="Reference (optional)"><Input className="w-48" value={nd.reference} onChange={(e) => setNd({ ...nd, reference: e.target.value })} placeholder="Circular no." /></Field>
            <Button size="sm" loading={busy === 'add'} disabled={!nd.date || !nd.name.trim()} onClick={() => void run('add', () => api.addCompanyHoliday({ ...nd, approve: true }), 'Company holiday added and approved').then(() => setNd({ date: '', name: '', reference: '' }))}><Plus className="h-4 w-4" />Add company holiday</Button>
            {TN_YEARS.includes(year) && <Button size="sm" variant="outline" loading={busy === 'tn'} onClick={() => void run('tn', () => api.loadTnHolidays(year), `Tamil Nadu ${year} holidays checked`)}>Load Tamil Nadu {year} list</Button>}
            {pendingN > 0 && <span className="text-xs text-amber-300">{pendingN} pending: check each date against the Government Order, then approve or reject.</span>}
          </div>
        )}
        <div className="max-h-[56vh] overflow-auto rounded-lg border border-dark-700">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead><tr><th className={th}>Date</th><th className={th}>Day</th><th className={th}>Holiday</th><th className={th}>Source / reference</th><th className={th}>Status</th>{data.isAdmin && <th className={th}>Action</th>}</tr></thead>
            <tbody>
              {list.map((h) => (
                <tr key={h.date} className={clsx('border-b border-dark-800', h.status === 'approved' && 'bg-rose-500/10')}>
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-white">{dmy(h.date)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-slate-300">{weekdayOf(h.date)}</td>
                  <td className="px-3 py-1.5 text-white">{h.name}</td>
                  <td className="min-w-[220px] px-3 py-1.5 text-xs text-slate-400">{h.source}{h.reference ? <div className="text-slate-500">{h.reference}</div> : null}</td>
                  <td className="px-3 py-1.5">
                    <span className={clsx('rounded px-2 py-0.5 text-xs font-semibold', h.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : h.status === 'rejected' ? 'bg-slate-500/20 text-slate-400' : 'bg-amber-500/20 text-amber-300')}>{h.status}</span>
                    {h.approvedBy && h.status === 'approved' && <div className="mt-0.5 text-[10px] text-slate-500">by {h.approvedBy}</div>}
                  </td>
                  {data.isAdmin && <td className="px-3 py-1.5">
                    <div className="flex gap-1">
                      {h.status !== 'approved' && <button title="Approve" onClick={() => void run(`a${h.date}`, () => api.updateCompanyHoliday({ date: h.date, status: 'approved' }), `${h.name} approved`)} className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-emerald-500/50 px-2 py-0.5 text-xs text-emerald-300 hover:bg-emerald-500/15"><ShieldCheck className="h-3.5 w-3.5" />Approve</button>}
                      {h.status !== 'rejected' && <button title="Reject" onClick={() => void run(`r${h.date}`, () => api.updateCompanyHoliday({ date: h.date, status: 'rejected' }), `${h.name} rejected`)} className="rounded border border-dark-500 px-2 py-0.5 text-xs text-slate-300 hover:bg-dark-700">Reject</button>}
                      <button title="Rename" onClick={() => { const n = prompt('Holiday name', h.name); if (n && n.trim() && n.trim() !== h.name) void run(`e${h.date}`, () => api.updateCompanyHoliday({ date: h.date, name: n.trim() }), 'Holiday renamed'); }} className="rounded border border-dark-500 px-2 py-0.5 text-xs text-slate-300 hover:bg-dark-700">Edit</button>
                      <button title="Remove" onClick={() => { if (confirm(`Remove ${h.name} (${dmy(h.date)}) from the company calendar?`)) void run(`d${h.date}`, () => api.deleteCompanyHoliday(h.date), 'Holiday removed'); }} className="rounded border border-rose-500/40 px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/15"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>}
                </tr>
              ))}
              {!list.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">No holidays for {year}.{TN_YEARS.includes(year) ? '' : ' Add them from the Government Order.'}</td></tr>}
            </tbody>
          </table>
        </div>
        {!data.isAdmin && <p className="mt-2 text-xs text-slate-500">Only administrators can add, edit or approve holidays.</p>}
      </Card>

      <Card title="Site Incharges" subtitle={`For ${project?.name ?? 'this project'}. Assign them on the Activity Summary or per day.`}>
        {data.canEdit && (
          <div className="mb-3 space-y-2">
            <Input className="w-full" placeholder="Name" value={inc.name} onChange={(e) => setInc({ ...inc, name: e.target.value })} />
            <Input className="w-full" placeholder="Phone (optional)" value={inc.phone} onChange={(e) => setInc({ ...inc, phone: e.target.value })} />
            <Button size="sm" disabled={!inc.name.trim()} loading={busy === 'inc'} onClick={() => void run('inc', () => api.addSiteIncharge(data.project.id, inc.name.trim(), inc.phone.trim() || undefined), 'Site incharge added').then(() => setInc({ name: '', phone: '' }))}><Plus className="h-4 w-4" />Add site incharge</Button>
          </div>
        )}
        <ul className="divide-y divide-dark-800">
          {data.incharges.filter((i) => i.active).map((i) => (
            <li key={i.name} className="flex items-center justify-between py-2 text-sm">
              <span className="flex items-center gap-2 text-white"><UserRound className="h-4 w-4 text-violet-300" />{i.name}{i.phone && <span className="font-mono text-xs text-slate-500">{i.phone}</span>}</span>
              {data.canEdit && <button onClick={() => { if (confirm(`Remove ${i.name} from the list? Past records keep the name.`)) void run(`x${i.name}`, () => api.removeSiteIncharge(data.project.id, i.name), 'Removed from the list'); }} className="text-slate-500 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
          {!data.incharges.some((i) => i.active) && <li className="py-3 text-sm text-slate-500">No site incharges added yet.</li>}
        </ul>
      </Card>
    </div>
  );
}

// ───────────────────────── Today's manpower: one count for the site, shared over the running activities ─────────────────────────
function DayTotalCard({ civil, daily, data, today, canEdit, pid, reload, toast }: {
  civil: import('@/lib/types').Activity[]; daily: MPDaily[]; data: ManpowerData; today: string; canEdit: boolean; pid: string;
  reload: () => Promise<void>; toast: (m: string, k?: 'ok' | 'err') => void;
}) {
  const [date, setDate] = useState(today);
  const [count, setCount] = useState('');
  const [offDay, setOffDay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const ids = useMemo(() => new Set(civil.map((a) => a.activityId)), [civil]);
  const totals = useMemo(() => dailyTotals(daily, ids), [daily, ids]);
  const byDate = useMemo(() => new Map(totals.map((t) => [t.date, t])), [totals]);
  const plan = useMemo(() => new Map(data.settings.map((x) => [x.activityId, x.plannedManpower ?? null])), [data.settings]);
  const name = useMemo(() => new Map(civil.map((a) => [a.activityId, `${a.sNo}. ${a.activityName}`])), [civil]);
  const running = useMemo(() => runningOn(civil, date, today), [civil, date, today]);
  const hol = dayKind(date, approvedHolidayMap(data.holidays));
  const n = count.trim() === '' ? null : Number(count);
  const valid = n == null || (Number.isInteger(n) && n >= 0 && n <= 10000);
  const preview = n != null && valid ? splitTotal(n, running.map((a) => ({ activityId: a.activityId, plannedManpower: plan.get(a.activityId) }))) : null;
  const byPlan = running.length > 0 && running.every((a) => (plan.get(a.activityId) ?? 0) > 0);
  const cur = byDate.get(date);
  useEffect(() => { setCount(cur ? String(cur.total) : ''); setOffDay(false); }, [date, cur]);

  const save = async () => {
    if (!valid) return;
    setBusy(true);
    try { await api.saveManpowerDayTotal(pid, date, n, offDay); await reload(); toast(n == null ? `Manpower of ${dmy(date)} cleared` : `${n} people on ${dmy(date)} saved`); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const shown = all ? totals : totals.slice(0, 10);

  return (
    <Card title="Today's Manpower" subtitle="Enter one number: the people on site that day. It is shared automatically over the activities running that day (inside their Actual Start and End Dates in the Master Schedule) – by each activity's planned manpower when all have one, otherwise equally.">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,26rem)_1fr]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Date"><Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} className="text-base" /></Field>
            <Field label="People on site">
              <Input inputMode="numeric" aria-label="People on site" value={count} disabled={!canEdit} placeholder="e.g. 30" onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, ''))}
                onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} className={clsx('w-32 text-center font-mono text-2xl font-bold', !valid && 'border-rose-500')} />
            </Field>
            {canEdit && <Button loading={busy} disabled={!valid || (n != null && !running.length) || (hol.kind !== 'work' && n != null && !offDay)} onClick={() => void save()}><Check className="h-4 w-4" />Save manpower</Button>}
          </div>
          {date === today ? <p className="text-sm text-slate-300">Today, {weekdayOf(date)} {dmy(date)}{cur ? ` · saved: ${cur.total} people` : ' · not entered yet'}</p>
            : <p className="text-sm text-slate-300">{weekdayOf(date)} {dmy(date)}{cur ? ` · saved: ${cur.total} people` : ' · not entered'}</p>}
          {hol.kind !== 'work' && (
            <label className="flex items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
              <input type="checkbox" checked={offDay} onChange={(e) => setOffDay(e.target.checked)} className="h-4 w-4" />Holiday ({hol.holidayName}): work on this holiday was authorised
            </label>
          )}
          <div className="rounded-lg border border-dark-600 bg-dark-950/60 p-3">
            <div className="mb-1.5 text-sm font-bold text-white">{running.length} activit{running.length === 1 ? 'y' : 'ies'} running on {dmy(date)}{running.length > 0 && <span className="font-normal text-slate-400"> · shared {byPlan ? 'by planned manpower' : 'equally'}</span>}</div>
            {running.length ? (
              <ul className="max-h-56 space-y-1 overflow-y-auto pr-1 text-sm">
                {running.map((a) => (
                  <li key={a.activityId} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate text-slate-200">{a.sNo}. {a.activityName}</span>
                    <span className="shrink-0 font-mono font-bold text-emerald-300">{preview ? preview.get(a.activityId) : '—'}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-amber-200">No activity has actual dates covering this day. Enter Actual Start Dates in the Master Schedule first.</p>}
          </div>
        </div>
        <div className="min-w-0">
          <div className="mb-1.5 flex items-center justify-between"><span className="text-sm font-bold uppercase tracking-wide text-slate-200">Daily manpower on site</span><span className="text-xs text-slate-400">{totals.length} day{totals.length === 1 ? '' : 's'} entered · click a day to change it</span></div>
          <div className="overflow-x-auto rounded-lg border border-dark-600">
            <table className="w-full border-collapse text-sm">
              <thead><tr className="bg-dark-800 text-left text-xs uppercase tracking-wide text-slate-200">
                <th className="border border-dark-600 px-3 py-2">Date</th><th className="border border-dark-600 px-3 py-2">Day</th>
                <th className="border border-dark-600 px-3 py-2 text-right">People on site</th><th className="border border-dark-600 px-3 py-2">Shared over activities</th>
              </tr></thead>
              <tbody>
                {!byDate.has(today) && (
                  <tr className="cursor-pointer bg-amber-500/5 hover:bg-dark-800/60" onClick={() => setDate(today)}>
                    <td className="border border-dark-700 px-3 py-2 font-mono">{dmy(today)}</td><td className="border border-dark-700 px-3 py-2">{weekdayOf(today)}</td>
                    <td className="border border-dark-700 px-3 py-2 text-right italic text-amber-300">not entered</td><td className="border border-dark-700 px-3 py-2 text-slate-400">—</td>
                  </tr>
                )}
                {shown.map((t) => (
                  <tr key={t.date} onClick={() => setDate(t.date)} className={clsx('cursor-pointer hover:bg-dark-800/60', t.date === date && 'bg-brand-blue/10')}>
                    <td className="border border-dark-700 px-3 py-2 font-mono">{dmy(t.date)}</td>
                    <td className="border border-dark-700 px-3 py-2">{weekdayOf(t.date)}</td>
                    <td className="border border-dark-700 px-3 py-2 text-right font-mono text-base font-bold text-emerald-300">{t.total}</td>
                    <td className="border border-dark-700 px-3 py-2 text-slate-300">{[...t.parts].sort((a, b) => (name.get(a.activityId) ?? '').localeCompare(name.get(b.activityId) ?? '', undefined, { numeric: true })).map((p) => `${(name.get(p.activityId) ?? p.activityId).split('.')[0]}: ${p.actual}`).join(' · ')}</td>
                  </tr>
                ))}
                {!totals.length && <tr><td colSpan={4} className="border border-dark-700 px-3 py-3 italic text-slate-400">No manpower entered yet.</td></tr>}
              </tbody>
            </table>
          </div>
          {totals.length > 10 && <button onClick={() => setAll((x) => !x)} className="mt-1.5 text-sm font-semibold text-sky-300 hover:underline">{all ? 'Show the last 10 days' : `Show all ${totals.length} days`}</button>}
          <p className="mt-1 text-xs text-slate-400">“Shared over activities” shows S.No: people. Days entered earlier per activity are shown as their total; per-activity numbers can still be changed in the Manpower Sheet below.</p>
        </div>
      </div>
    </Card>
  );
}
