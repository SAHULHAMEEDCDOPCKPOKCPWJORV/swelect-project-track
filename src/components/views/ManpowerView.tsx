'use client';
// MANPOWER MANAGEMENT – Daily Manpower Planning & Actual Deployment – Civil, Site Execution & Construction (or the project's chosen sections).
// Activities come live from the Master Schedule (the manpower sections only); only manpower numbers
// are stored here. Every change is saved automatically.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, CalendarDays, Check, ListChecks, Lock, FileDown, FileSpreadsheet, HardHat, Layers, Plus, RefreshCw, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { useApp } from '../AppShell';
import { PageHeader } from '../Brand';
import { Button, Card, Empty, Field, Input, Modal, Select, Spinner, tooltipStyle } from '../ui';
import { api, type ManpowerData, type ManpowerEntry } from '@/lib/api';
import { addDays, todayIso } from '@/lib/calendar';
import {
  activityViews, actualPerDay, approvedHolidayMap, dailyTotals, dayKind, runningOn, isManpowerSection, DEFAULT_MANPOWER_LABEL, BAND_BADGE, BAND_HEX, bandOf, dashboardOf, deploymentOf, dmy, fmtCount, fmtPct, manpowerActivities, orphanRecords, periodReport, weekdayOf,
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
  // The filter bar was removed (10-12-2026): the sheet, reports and exports show every activity and date.
  const search: string = '', actFilter: string = '', incFilter: string = '', from: string = '', to: string = '';
  const types: DayTypes = { work: true, holiday: true };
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
  const [entryDate, setEntryDate] = useState(todayIso());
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

      {views.length > 0 && <DayTotalCard civil={civil} daily={daily} data={data} today={today} canEdit={canEdit} pid={pid} reload={load} toast={toast} date={entryDate > today ? today : entryDate} setDate={setEntryDate} />}

      {(flagged > 0 || orphans.length > 0) && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="mr-1.5 inline h-4 w-4" />
          {flagged > 0 && <>{flagged} saved day record{flagged === 1 ? ' is' : 's are'} outside the activity&apos;s current actual dates (the Master Schedule changed). They are kept and marked <b>Review</b> in the daily view. </>}
          {orphans.length > 0 && <>{orphans.length} saved record{orphans.length === 1 ? ' belongs' : 's belong'} to activities no longer in the manpower sections ({[...new Set(orphans.map((o) => o.activityName || o.activityId))].slice(0, 4).join(', ')}). They are kept and included in the Excel export.</>}
        </div>
      )}

      <div className="flex flex-wrap gap-1 rounded-xl border border-dark-700 bg-dark-900 p-1">
        {([['summary', 'Activity Summary'], ['reports', 'Reports'], ['holidays', 'Holiday Calendar & Site Incharges']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={clsx('rounded-lg px-4 py-2 text-sm font-semibold', tab === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white')}>{l}</button>
        ))}
      </div>

      {!views.length ? (
        <Empty icon={<HardHat className="h-8 w-8" />} title={mpSections ? 'No activities in the manpower sections' : `No ${DEFAULT_MANPOWER_LABEL} activities`} text={mpSections ? `None of the chosen sections (${secLabel}) has an activity yet. Use Sections to choose others.` : "This project's Master Schedule has no activity in a Civil or Site Execution section yet. Activities appear here automatically when they are added there, or use Sections to choose other sections."} />
      ) : tab === 'summary' ? (
        <ManpowerSheet views={filtered} canEdit={canEdit} today={today} date={entryDate > today ? today : entryDate} queue={queue} onActivity={(id, p) => void setActivity(id, p)} onOpen={setDetail} />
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

// ───────────────────────── Activity Summary (manpower entered by date on Today's Manpower) ─────────────────────────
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
const W_SNO = 56;
const W_ACT = 250;

function ManpowerSheet({ views, canEdit, today, date, queue, onActivity, onOpen }: {
  views: ActivityView[]; canEdit: boolean; today: string; date: string;
  queue: (e: ManpowerEntry) => void; onActivity: (id: string, patch: { siteIncharge?: string | null }) => void; onOpen: (id: string) => void;
}) {
  // Each row shows only its own days: Actual Start Date → Actual End Date (Master Schedule), both included, Sundays included.
  const sheetMon = addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  const th = 'mp-head sticky top-0 z-20 border-b border-r border-[#2d4c84] px-2 py-2 text-[12px] font-bold';
  const stickySno = { left: 0, width: W_SNO, minWidth: W_SNO };
  const stickyAct = { left: W_SNO, width: W_ACT, minWidth: W_ACT };
  const lock = <Lock className="ml-1 inline h-3 w-3 opacity-70" aria-label="From Master Schedule" />;
  const lockedTd = clsx(cellB, 'whitespace-nowrap px-3 text-center font-mono text-[13px] text-white');

  return (
    <Card bodyClass="p-0" title="Activity Summary"
      subtitle="Each manpower activity with its actual dates from the Master Schedule and the manpower entered on Daily Manpower Entry above (by date). The list icon opens an activity's day-by-day list.">
      <div className="max-h-[72vh] overflow-auto">
        <table className="border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className={clsx(th, 'sticky left-0 z-40 text-center')} style={stickySno}>S.No{lock}</th>
              <th className={clsx(th, 'sticky z-40 text-left')} style={stickyAct}>Activity{lock}</th>
              <th className={clsx(th, 'min-w-[118px] whitespace-nowrap text-center')}>Actual Start Date{lock}</th>
              <th className={clsx(th, 'min-w-[118px] whitespace-nowrap text-center')}>Actual End Date{lock}</th>
              <th className={clsx(th, 'min-w-[86px] bg-emerald-900/60 text-center')} title="People entered for this activity on the date chosen in Daily Manpower Entry">{weekdayOf(date).slice(0, 3)} {dmy(date).slice(0, 5)}</th>
              <th className={clsx(th, 'min-w-[86px] text-center')} title={`Man-days this week (${dmy(sheetMon)} – ${dmy(addDays(sheetMon, 6))})`}>This Week</th>
              <th className={clsx(th, 'min-w-[86px] text-center')} title="All man-days entered for this activity">Total Man-days</th>
              <th className={clsx(th, 'min-w-[86px] text-center')} title="Average people per day, from the daily entries">Actual Manpower / Day</th>
              <th className={clsx(th, 'min-w-[96px] text-center')} title="Days with manpower on site ÷ working days so far (Sundays included)">Days Worked</th>
              <th className={clsx(th, 'min-w-[104px] text-center')} title="Days with manpower ÷ working days so far × 100">Manpower Percentage</th>
              <th className={clsx(th, 'min-w-[170px] whitespace-nowrap text-left')}>Site Incharge Name</th>
            </tr>
          </thead>
          <tbody>
            {views.map((v, r) => {
              const a = v.activity;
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
                  {(() => {
                    const recs = v.days.filter((d) => d.record?.actual != null);
                    const day = recs.find((d) => d.date === date)?.record?.actual ?? null;
                    const week = recs.filter((d) => d.date >= sheetMon && d.date <= addDays(sheetMon, 6)).reduce((s2, d) => s2 + (d.record!.actual ?? 0), 0);
                    return (<>
                      <td className={clsx(cellB, rowBg, 'text-center font-mono text-[15px] font-bold', day ? 'text-emerald-300' : 'text-slate-500')}>{day ?? '—'}</td>
                      <td className={clsx(cellB, rowBg, 'text-center font-mono text-[13px] text-white')}>{week || '—'}</td>
                      <td className={clsx(cellB, rowBg, 'text-center font-mono text-[13px] font-bold text-white')}>{v.totals.actual || '—'}</td>
                    </>);
                  })()}
                  <td className={clsx(cellB, rowBg, 'text-center font-mono text-[13px] text-emerald-200')} title="Average of the daily entries">{fmtCount(actualPerDay(v))}</td>
                  <td className={clsx(cellB, rowBg, 'whitespace-nowrap text-center font-mono text-[13px] text-white')} title="Days with manpower ÷ working days so far">{v.totals.daysTotal ? `${v.totals.daysWorked} / ${v.totals.daysTotal}` : '—'}</td>
                  <td className={clsx(cellB, rowBg, 'px-1 text-center')} title={v.totals.daysTotal ? `${v.totals.daysWorked} ÷ ${v.totals.daysTotal} × 100` : undefined}><PctBadge p={pct} /></td>
                  <td onClick={(e) => e.currentTarget.querySelector('input')?.focus()} className={clsx(cellB, canEdit ? editBg : 'mp-off', 'cursor-text p-0 align-middle')}>
                    <GridInput kind="text" r={r} c={0} list="mp-incharges" label={`Site incharge ${a.activityName}`} value={v.siteIncharge} disabled={!canEdit} placeholder={canEdit ? 'Type name' : ''}
                      onCommit={(val) => onActivity(a.activityId, { siteIncharge: val as string | null })} />
                  </td>
                </tr>
              );
            })}
            {!views.length && <tr><td colSpan={11} className="px-3 py-6 text-center text-slate-500">No activity matches the filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="border-t border-dark-700 px-4 py-2 text-[11px] leading-relaxed text-slate-500">
        <Lock className="mr-1 inline h-3 w-3" />Activities and actual dates come from the Master Schedule (in progress: up to today), Sundays included. Manpower is entered by date on Daily Manpower Entry above.
        Manpower % = days with manpower on site ÷ working days so far × 100 (future days are not counted).
        <span className="ml-2" style={{ color: BAND_HEX.green }}>■ 100%</span><span className="ml-2" style={{ color: BAND_HEX.orange }}>■ 75% to below 100%</span><span className="ml-2" style={{ color: BAND_HEX.red }}>■ below 75%</span>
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
      <td className="px-2 py-1 text-center font-mono text-[14px] font-bold text-emerald-200" aria-label={`Actual ${dmy(d.date)}`} title="Entered on Today's Manpower">{r?.actual ?? <span className="text-slate-600">—</span>}</td>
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

// ───────────────────────── Daily manpower entry: pick a date, its running activities appear, enter each one's count ─────────────────────────
function DayTotalCard({ civil, daily, data, today, canEdit, pid, reload, toast, date, setDate }: {
  civil: import('@/lib/types').Activity[]; daily: MPDaily[]; data: ManpowerData; today: string; canEdit: boolean; pid: string;
  reload: () => Promise<void>; toast: (m: string, k?: 'ok' | 'err') => void; date: string; setDate: (d: string) => void;
}) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [offDay, setOffDay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [view, setView] = useState<'day' | 'week' | 'activity'>('day');
  const ids = useMemo(() => new Set(civil.map((a) => a.activityId)), [civil]);
  const totals = useMemo(() => dailyTotals(daily, ids), [daily, ids]);
  const byDate = useMemo(() => new Map(totals.map((t) => [t.date, t])), [totals]);
  const name = useMemo(() => new Map(civil.map((a) => [a.activityId, a])), [civil]);
  const saved = useMemo(() => new Map(daily.filter((r) => r.date === date).map((r) => [r.activityId, r])), [daily, date]);
  // activities running that day, plus any activity that already has a number that day
  const rows = useMemo(() => {
    const run = runningOn(civil, date, today);
    const extra = civil.filter((a) => !run.includes(a) && saved.get(a.activityId)?.actual != null);
    return [...run, ...extra].sort((a, b) => a.sNo - b.sNo);
  }, [civil, date, today, saved]);
  const hol = dayKind(date, approvedHolidayMap(data.holidays));
  useEffect(() => {
    setVals(Object.fromEntries(rows.map((a) => [a.activityId, saved.get(a.activityId)?.actual == null ? '' : String(saved.get(a.activityId)!.actual)])));
    setOffDay(rows.some((a) => saved.get(a.activityId)?.offDayWork));
  }, [rows, saved]);
  const num = (v: string | undefined) => (v == null || v.trim() === '' ? null : Number(v));
  const bad = rows.some((a) => { const n = num(vals[a.activityId]); return n != null && (!Number.isInteger(n) || n < 0 || n > 10000); });
  const changed = rows.filter((a) => num(vals[a.activityId]) !== (saved.get(a.activityId)?.actual ?? null));
  const dayTotal = rows.reduce((s, a) => s + (num(vals[a.activityId]) ?? 0), 0);
  const withMp = rows.filter((a) => (num(vals[a.activityId]) ?? 0) > 0).length;
  const needOff = hol.kind !== 'work' && changed.some((a) => num(vals[a.activityId]) != null) && !offDay;

  const save = async () => {
    if (bad || !changed.length || needOff) return;
    setBusy(true);
    try {
      await api.saveManpower(pid, changed.map((a) => ({ activityId: a.activityId, date, actual: num(vals[a.activityId]), ...(hol.kind !== 'work' ? { offDayWork: offDay } : {}) })));
      await reload();
      toast(`Manpower of ${dmy(date)} saved: ${dayTotal} people on site`);
    } catch (e) { toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const shown = all ? totals : totals.slice(0, 10);
  const inputCls = 'w-24 rounded-lg border border-dark-500 bg-dark-950 px-2 py-1.5 text-center font-mono text-lg font-bold text-white focus:border-solar-amber focus:outline-none disabled:opacity-60';

  return (
    <Card title="Daily Manpower Entry" subtitle="Pick a date: the activities in progress that day appear (started in the Master Schedule and not yet 100%, up to today; completed ones only between their Actual Start and End Dates). Enter each activity's people on site and press Save. The day summary and the daily list add them up.">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,34rem)_1fr]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Date"><Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} className="text-base" /></Field>
            <div className="pb-2 text-sm text-slate-300">{weekdayOf(date)}{date === today ? ' · today' : ''}</div>
          </div>
          {hol.kind !== 'work' && (
            <label className="flex items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
              <input type="checkbox" checked={offDay} disabled={!canEdit} onChange={(e) => setOffDay(e.target.checked)} className="h-4 w-4" />Holiday ({hol.holidayName}): work on this holiday was authorised
            </label>
          )}
          <div className="overflow-hidden rounded-lg border border-dark-600">
            <table className="w-full border-collapse text-sm">
              <thead><tr className="bg-dark-800 text-left text-xs uppercase tracking-wide text-slate-200">
                <th className="border-b border-dark-600 px-3 py-2">S.No</th><th className="border-b border-dark-600 px-3 py-2">Activity running on {dmy(date)}</th><th className="border-b border-dark-600 px-3 py-2 text-center">People</th>
              </tr></thead>
              <tbody>
                {rows.map((a, i) => {
                  const n = num(vals[a.activityId]);
                  const badOne = n != null && (!Number.isInteger(n) || n < 0 || n > 10000);
                  return (
                    <tr key={a.activityId} className="border-b border-dark-700 hover:bg-dark-800/50">
                      <td className="px-3 py-1.5 font-mono text-slate-300">{a.sNo}</td>
                      <td className="px-3 py-1.5 text-slate-100">{a.activityName}{!runningOn([a], date, today).length && <span className="ml-2 rounded bg-amber-500/20 px-1.5 text-[11px] font-semibold text-amber-200" title="On this date the activity was not in progress (not started yet, or already completed)">not in progress</span>}</td>
                      <td className="px-3 py-1 text-center">
                        <input aria-label={`People on site ${a.activityName} ${dmy(date)}`} inputMode="numeric" disabled={!canEdit} value={vals[a.activityId] ?? ''} placeholder="0"
                          onChange={(e) => setVals((v) => ({ ...v, [a.activityId]: e.target.value.replace(/[^\d]/g, '') }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') { const next = document.querySelector<HTMLInputElement>(`[data-mp-row="${i + 1}"]`); if (next) next.focus(); else void save(); } }}
                          data-mp-row={i} className={clsx(inputCls, badOne && 'border-rose-500')} />
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={3} className="px-3 py-3 text-sm text-amber-200">No activity is in progress on {dmy(date)}. Enter Actual Start Dates (and progress) in the Master Schedule first.</td></tr>}
              </tbody>
              {rows.length > 0 && (
                <tfoot><tr className="bg-dark-800/70">
                  <td className="px-3 py-2" /><td className="px-3 py-2 font-bold text-white">Total people on site</td>
                  <td className="px-3 py-2 text-center font-mono text-xl font-bold text-emerald-300">{dayTotal}</td>
                </tr></tfoot>
              )}
            </table>
          </div>
          {canEdit && rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <Button loading={busy} disabled={bad || !changed.length || needOff} onClick={() => void save()}><Check className="h-4 w-4" />Save manpower</Button>
              <span className="text-sm text-slate-300">{changed.length ? `${changed.length} change${changed.length === 1 ? '' : 's'} not saved yet` : byDate.has(date) ? 'Saved' : 'Not entered yet'}</span>
              {needOff && <span className="text-sm text-rose-300">Tick “work on this holiday” first</span>}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-1 rounded-lg border border-dark-600 bg-dark-900 p-1">
            {([['day', 'Day summary'], ['week', 'Weekly summary'], ['activity', 'Activity-wise summary']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setView(k)} className={clsx('rounded-md px-3 py-1.5 text-sm font-semibold', view === k ? 'bg-brand-blue text-white' : 'text-slate-300 hover:text-white')}>{l}</button>
            ))}
          </div>
          {view === 'day' ? (
            <DaySummary date={date} dayTotal={dayTotal} withMp={withMp} rowsCount={rows.length} totals={totals} shown={shown} byDate={byDate} today={today} name={name} all={all} setAll={setAll} setDate={setDate} />
          ) : view === 'week' ? (
            <WeekSummary date={date} today={today} byDate={byDate} totals={totals} setDate={setDate} />
          ) : (
            <ActivitySummary date={date} civil={civil} daily={daily} today={today} />
          )}
        </div>
      </div>
    </Card>
  );
}

type Totals = ReturnType<typeof dailyTotals>;
function DaySummary({ date, dayTotal, withMp, rowsCount, totals, shown, byDate, today, name, all, setAll, setDate }: {
  date: string; dayTotal: number; withMp: number; rowsCount: number; totals: Totals; shown: Totals; byDate: Map<string, Totals[number]>; today: string;
  name: Map<string, { sNo: number; activityName: string }>; all: boolean; setAll: (f: (x: boolean) => boolean) => void; setDate: (d: string) => void;
}) {
  const rows = { length: rowsCount };
  return (
    <>
<div className="text-sm font-bold uppercase tracking-wide text-slate-200">Day summary · {weekdayOf(date)} {dmy(date)}</div>
          <div className="grid grid-cols-3 gap-2">
            {[
              ['People on site', String(dayTotal), 'text-emerald-300'],
              ['Activities with manpower', `${withMp} / ${rows.length}`, 'text-sky-300'],
              ['Average per activity', withMp ? (Math.round((dayTotal / withMp) * 10) / 10).toString() : '—', 'text-white'],
            ].map(([l, v, c]) => (
              <div key={l} className="rounded-lg border border-dark-600 bg-dark-900/60 px-3 py-2">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-300">{l}</div>
                <div className={clsx('font-mono text-2xl font-bold', c)}>{v}</div>
              </div>
            ))}
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between"><span className="text-sm font-bold uppercase tracking-wide text-slate-200">Daily manpower on site</span><span className="text-xs text-slate-400">{totals.length} day{totals.length === 1 ? '' : 's'} entered · click a day to open it</span></div>
            <div className="overflow-x-auto rounded-lg border border-dark-600">
              <table className="w-full border-collapse text-sm">
                <thead><tr className="bg-dark-800 text-left text-xs uppercase tracking-wide text-slate-200">
                  <th className="border border-dark-600 px-3 py-2">Date</th><th className="border border-dark-600 px-3 py-2">Day</th>
                  <th className="border border-dark-600 px-3 py-2 text-right">People on site</th><th className="border border-dark-600 px-3 py-2">Activities (people)</th>
                </tr></thead>
                <tbody>
                  {!byDate.has(today) && (
                    <tr className="cursor-pointer bg-amber-500/5 hover:bg-dark-800/60" onClick={() => setDate(today)}>
                      <td className="whitespace-nowrap border border-dark-700 px-3 py-2 font-mono">{dmy(today)}</td><td className="whitespace-nowrap border border-dark-700 px-3 py-2">{weekdayOf(today).slice(0, 3)}</td>
                      <td className="border border-dark-700 px-3 py-2 text-right italic text-amber-300">not entered</td><td className="border border-dark-700 px-3 py-2 text-slate-400">—</td>
                    </tr>
                  )}
                  {shown.map((t) => (
                    <tr key={t.date} onClick={() => setDate(t.date)} className={clsx('cursor-pointer hover:bg-dark-800/60', t.date === date && 'bg-brand-blue/10')}>
                      <td className="whitespace-nowrap border border-dark-700 px-3 py-2 font-mono">{dmy(t.date)}</td>
                      <td className="whitespace-nowrap border border-dark-700 px-3 py-2">{weekdayOf(t.date).slice(0, 3)}</td>
                      <td className="border border-dark-700 px-3 py-2 text-right font-mono text-base font-bold text-emerald-300">{t.total}</td>
                      <td className="border border-dark-700 px-3 py-1.5">
                        <div className="flex flex-wrap gap-1">
                          {[...t.parts].sort((x, y) => (name.get(x.activityId)?.sNo ?? 0) - (name.get(y.activityId)?.sNo ?? 0)).map((p) => (
                            <span key={p.activityId} className="inline-flex items-center gap-1.5 rounded-md bg-dark-800 px-2 py-0.5 text-[13px] text-slate-200" title={`S.No ${name.get(p.activityId)?.sNo ?? ''}`}>
                              {name.get(p.activityId)?.activityName ?? p.activityId}<b className="font-mono text-emerald-300">{p.actual}</b>
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!totals.length && <tr><td colSpan={4} className="border border-dark-700 px-3 py-3 italic text-slate-400">No manpower entered yet.</td></tr>}
                </tbody>
              </table>
            </div>
            {totals.length > 10 && <button onClick={() => setAll((x) => !x)} className="mt-1.5 text-sm font-semibold text-sky-300 hover:underline">{all ? 'Show the last 10 days' : `Show all ${totals.length} days`}</button>}
          </div>
        
    </>
  );
}

const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
const sumTh = 'border border-dark-600 px-3 py-2';
const sumTd = 'border border-dark-700 px-3 py-2';

/** The Monday–Sunday week of the chosen date, day by day, and the recent weeks. */
function WeekSummary({ date, today, byDate, totals, setDate }: { date: string; today: string; byDate: Map<string, Totals[number]>; totals: Totals; setDate: (d: string) => void }) {
  const mon = mondayOf(date);
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  const vals = days.map((d) => byDate.get(d)?.total ?? null);
  const manDays = vals.reduce<number>((s, v) => s + (v ?? 0), 0);
  const worked = vals.filter((v) => (v ?? 0) > 0).length;
  const weeks = useMemo(() => {
    const m = new Map<string, { md: number; days: number }>();
    for (const t of totals) { const w = mondayOf(t.date); const x = m.get(w) ?? { md: 0, days: 0 }; x.md += t.total; if (t.total > 0) x.days++; m.set(w, x); }
    return [...m].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 8);
  }, [totals]);
  return (
    <>
      <div className="text-sm font-bold uppercase tracking-wide text-slate-200">Week {dmy(mon)} – {dmy(addDays(mon, 6))}</div>
      <div className="grid grid-cols-3 gap-2">
        {[['Man-days this week', String(manDays), 'text-emerald-300'], ['Days with manpower', `${worked} / 7`, 'text-sky-300'], ['Average per day worked', worked ? String(Math.round((manDays / worked) * 10) / 10) : '—', 'text-white']].map(([l, v, c]) => (
          <div key={l} className="rounded-lg border border-dark-600 bg-dark-900/60 px-3 py-2"><div className="text-xs font-bold uppercase tracking-wide text-slate-300">{l}</div><div className={clsx('font-mono text-2xl font-bold', c)}>{v}</div></div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-lg border border-dark-600">
        <table className="w-full border-collapse text-sm">
          <thead><tr className="bg-dark-800 text-left text-xs uppercase tracking-wide text-slate-200">{days.map((d) => <th key={d} className={clsx(sumTh, 'text-center', d === date && 'bg-brand-blue/30')}>{weekdayOf(d).slice(0, 3)}<div className="font-mono font-normal normal-case">{dmy(d).slice(0, 5)}</div></th>)}<th className={clsx(sumTh, 'text-center')}>Week</th></tr></thead>
          <tbody><tr>
            {days.map((d, i) => (
              <td key={d} onClick={() => d <= today && setDate(d)} className={clsx(sumTd, 'cursor-pointer text-center font-mono text-lg font-bold', d > today ? 'text-slate-600' : vals[i] ? 'text-emerald-300' : 'text-slate-500', d === date && 'bg-brand-blue/10')}>{d > today ? '' : vals[i] ?? '—'}</td>
            ))}
            <td className={clsx(sumTd, 'text-center font-mono text-lg font-bold text-white')}>{manDays}</td>
          </tr></tbody>
        </table>
      </div>
      <div className="text-sm font-bold uppercase tracking-wide text-slate-200">Recent weeks</div>
      <div className="overflow-x-auto rounded-lg border border-dark-600">
        <table className="w-full border-collapse text-sm">
          <thead><tr className="bg-dark-800 text-left text-xs uppercase tracking-wide text-slate-200"><th className={sumTh}>Week (Mon – Sun)</th><th className={clsx(sumTh, 'text-right')}>Man-days</th><th className={clsx(sumTh, 'text-right')}>Days with manpower</th><th className={clsx(sumTh, 'text-right')}>Average per day</th></tr></thead>
          <tbody>
            {weeks.map(([w, x]) => (
              <tr key={w} onClick={() => setDate(w > today ? today : w)} className={clsx('cursor-pointer hover:bg-dark-800/60', w === mon && 'bg-brand-blue/10')}>
                <td className={clsx(sumTd, 'font-mono')}>{dmy(w)} – {dmy(addDays(w, 6))}</td>
                <td className={clsx(sumTd, 'text-right font-mono font-bold text-emerald-300')}>{x.md}</td>
                <td className={clsx(sumTd, 'text-right font-mono')}>{x.days} / 7</td>
                <td className={clsx(sumTd, 'text-right font-mono')}>{x.days ? Math.round((x.md / x.days) * 10) / 10 : '—'}</td>
              </tr>
            ))}
            {!weeks.length && <tr><td colSpan={4} className={clsx(sumTd, 'italic text-slate-400')}>No manpower entered yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Per activity: people on the chosen day, man-days in its week, man-days to date. */
function ActivitySummary({ date, civil, daily, today }: { date: string; civil: import('@/lib/types').Activity[]; daily: MPDaily[]; today: string }) {
  const mon = mondayOf(date);
  const sun = addDays(mon, 6);
  const rows = useMemo(() => civil.map((a) => {
    const recs = daily.filter((r) => r.activityId === a.activityId && r.actual != null && r.date <= today);
    const day = recs.find((r) => r.date === date)?.actual ?? null;
    const week = recs.filter((r) => r.date >= mon && r.date <= sun);
    const toDate = recs.reduce((s, r) => s + (r.actual ?? 0), 0);
    const daysWorked = recs.filter((r) => (r.actual ?? 0) > 0).length;
    return { a, day, week: week.reduce((s, r) => s + (r.actual ?? 0), 0), weekDays: week.filter((r) => (r.actual ?? 0) > 0).length, toDate, daysWorked };
  }).filter((x) => x.toDate > 0 || runningOn([x.a], date, today).length), [civil, daily, date, mon, sun, today]);
  const t = rows.reduce((s, x) => ({ day: s.day + (x.day ?? 0), week: s.week + x.week, toDate: s.toDate + x.toDate }), { day: 0, week: 0, toDate: 0 });
  return (
    <>
      <div className="text-sm font-bold uppercase tracking-wide text-slate-200">Activity-wise · {dmy(date)} · week {dmy(mon)} – {dmy(sun)}</div>
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-dark-600">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0"><tr className="bg-dark-800 text-left text-xs uppercase tracking-wide text-slate-200">
            <th className={sumTh}>S.No</th><th className={sumTh}>Activity</th><th className={clsx(sumTh, 'text-right')}>{dmy(date).slice(0, 5)}</th>
            <th className={clsx(sumTh, 'text-right')}>This week</th><th className={clsx(sumTh, 'text-right')}>To date</th><th className={clsx(sumTh, 'text-right')}>Days worked</th><th className={clsx(sumTh, 'text-right')}>Avg / day</th>
          </tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.a.activityId} className="hover:bg-dark-800/60">
                <td className={clsx(sumTd, 'font-mono text-slate-300')}>{x.a.sNo}</td>
                <td className={clsx(sumTd, 'text-slate-100')}>{x.a.activityName}</td>
                <td className={clsx(sumTd, 'text-right font-mono font-bold', x.day ? 'text-emerald-300' : 'text-slate-500')}>{x.day ?? '—'}</td>
                <td className={clsx(sumTd, 'text-right font-mono')}>{x.week || '—'}{x.weekDays ? <span className="ml-1 text-xs text-slate-400">({x.weekDays}d)</span> : null}</td>
                <td className={clsx(sumTd, 'text-right font-mono font-bold text-white')}>{x.toDate || '—'}</td>
                <td className={clsx(sumTd, 'text-right font-mono')}>{x.daysWorked || '—'}</td>
                <td className={clsx(sumTd, 'text-right font-mono')}>{x.daysWorked ? Math.round((x.toDate / x.daysWorked) * 10) / 10 : '—'}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className={clsx(sumTd, 'italic text-slate-400')}>No activity running and no manpower entered yet.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot><tr className="bg-dark-800/70 font-bold">
              <td className={sumTd} /><td className={clsx(sumTd, 'text-white')}>Total (man-days)</td>
              <td className={clsx(sumTd, 'text-right font-mono text-emerald-300')}>{t.day}</td><td className={clsx(sumTd, 'text-right font-mono')}>{t.week}</td>
              <td className={clsx(sumTd, 'text-right font-mono text-white')}>{t.toDate}</td><td className={sumTd} /><td className={sumTd} />
            </tr></tfoot>
          )}
        </table>
      </div>
    </>
  );
}
