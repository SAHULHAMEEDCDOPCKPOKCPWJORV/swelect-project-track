'use client';
// Project dashboard: manpower on site (daily / weekly / monthly) and the people of each activity on a chosen day,
// from the numbers entered on Manpower Management. A day without an entry is an empty space, never a 0.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useApp } from './AppShell';
import { Button, Card } from './ui';
import { api, type ManpowerData } from '@/lib/api';
import { dmy, fmtCount, manpowerGraph, weekdayOf, workPlan, type GraphBar, type GraphMode, type WorkPlan, type WorkWeek } from '@/lib/manpower';

const BLUE = '#2f80ed', AVG = '#f59e0b', GREEN = '#10b981';
const MODES: [GraphMode, string][] = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']];
const ACTIVITIES_SHOWN = 8; // coming-up list while nothing is entered
const round1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

export default function ManpowerCard() {
  const { project, activities, setView } = useApp();
  const pid = project?.id ?? '';
  const [got, setGot] = useState<{ pid: string; d: ManpowerData } | null>(null);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<GraphMode>('day');
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!pid) return;
    const n = ++seq.current;
    setErr('');
    try {
      const d = await api.manpower(pid);
      if (n === seq.current) setGot({ pid, d });
    } catch (e) {
      if (n === seq.current) setErr((e as Error).message);
    }
  }, [pid]);
  // `project` is a new object after every save (also other people's), so the graph stays up to date.
  useEffect(() => { void load(); return () => { seq.current++; }; }, [load, project]);

  const data = got?.pid === pid ? got.d : null; // never another project's numbers
  const g = useMemo(() => (data ? manpowerGraph(activities.length ? activities : data.activities, data.daily, data.today, data.sections) : null), [data, activities]);
  const plan = useMemo(() => (data && g && !g.daysEntered ? workPlan(activities.length ? activities : data.activities, data.today, data.sections) : null), [data, g, activities]);
  const bars = g?.bars[mode] ?? [];
  // Activity-wise list: the people of one day. Opens on the latest entry; another date can be chosen.
  const [pick, setPick] = useState<{ pid: string; date: string } | null>(null);
  const day = (pick?.pid === pid ? pick.date : null) ?? g?.latest?.date ?? '';
  const setDay = (date: string) => { if (date) setPick({ pid, date }); };
  const onDay = g?.byDay.get(day);
  const entered = useMemo(() => [...(g?.byDay.keys() ?? [])].sort(), [g]); // days with an entry, oldest first
  const prevDay = entered.filter((d) => d < day).at(-1), nextDay = entered.find((d) => d > day);
  const avg = round1(g?.avgPerDay ?? null);

  return (
    <Card
      title="Manpower on Site"
      subtitle={plan ? 'Civil and site execution work by actual dates (Master Schedule)' : mode === 'day' ? 'People on site each day (last 30 days)' : `Man-days per ${mode} (people on site added up over the days)`}
      right={g?.daysEntered ? (
        <div className="flex rounded-lg border border-dark-600 bg-dark-900 p-1 text-xs">
          {MODES.map(([k, l]) => <button key={k} onClick={() => setMode(k)} aria-pressed={mode === k} className={`rounded-md px-3 py-1 font-semibold ${mode === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white'}`}>{l}</button>)}
        </div>
      ) : undefined}
    >
      <div data-testid="manpower-card">
        {!g ? (
          err ? <p className="py-4 text-center text-sm text-slate-300">Manpower could not be loaded: {err} <button onClick={() => void load()} className="ml-1 font-semibold text-sky-300 hover:underline">Try again</button></p>
            : <p className="py-10 text-center text-sm text-slate-400">Loading manpower…</p>
        ) : !g.daysEntered ? (
          <PlannedWork w={plan!} open={() => setView('manpower')} />
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="manpower-figures">
              {[
                { l: 'Latest day', v: `${g.latest!.total} people`, s: dmy(g.latest!.date), c: BLUE },
                { l: 'Average per day', v: `${fmtCount(avg)} people`, s: `${g.daysEntered} day${g.daysEntered === 1 ? '' : 's'} entered`, c: AVG },
                { l: 'Highest day', v: `${g.peak!.total} people`, s: dmy(g.peak!.date), c: '#f43f5e' },
              ].map((t) => (
                <div key={t.l} className="rounded-lg border border-dark-700 bg-dark-900/60 px-3 py-2 last:max-sm:col-span-2" style={{ borderLeft: `3px solid ${t.c}` }}>
                  <div className="text-[11px] uppercase leading-tight tracking-wide text-slate-400">{t.l}</div>
                  <div className="whitespace-nowrap text-base font-bold leading-snug tabular-nums text-white sm:text-lg">{t.v}</div>
                  <div className="text-[11px] tabular-nums text-slate-400">{t.s}</div>
                </div>
              ))}
            </div>
            <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div className="min-w-0">
                <ResponsiveContainer width="100%" height={270}>
                  <ComposedChart data={bars} margin={{ top: 20, right: 8, left: -18, bottom: 0 }} barCategoryGap="18%">
                    <CartesianGrid stroke="#1e283b" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748b" fontSize={11} tickLine={false} interval="preserveStartEnd" minTickGap={8} />
                    <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
                    <Tooltip cursor={false} content={<Tip mode={mode} />} />
                    <Bar dataKey="people" fill={BLUE} radius={[4, 4, 0, 0]} maxBarSize={46} isAnimationActive={false} cursor={mode === 'day' ? 'pointer' : undefined}
                      onClick={(b) => { const k = (b as { payload?: GraphBar }).payload?.key; if (mode === 'day' && k) setDay(k); }}>
                      {bars.map((b) => <Cell key={b.key} fill={mode === 'day' && b.key === day ? GREEN : BLUE} />)}
                      <LabelList dataKey="people" content={<BarNumber />} />
                    </Bar>
                    {mode === 'day' && avg != null && <ReferenceLine y={avg} stroke={AVG} strokeWidth={1.5} strokeDasharray="6 4" />}
                  </ComposedChart>
                </ResponsiveContainer>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: BLUE }} />{mode === 'day' ? 'People on site' : 'Man-days'}</span>
                  {mode === 'day' && <span className="flex items-center gap-1.5"><i className="w-4 border-t-2 border-dashed" style={{ borderColor: AVG }} />Average {fmtCount(avg)}</span>}
                  <span>Empty space = manpower not entered</span>
                  {mode === 'day' && <span>Click a bar to see that day&apos;s activities</span>}
                </div>
              </div>
              <div className="min-w-0" data-testid="manpower-activities">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-200">Activity-wise manpower (day)</h4>
                  <div className="flex items-center gap-1">
                    <button aria-label="Previous day with an entry" disabled={!prevDay} onClick={() => setDay(prevDay!)} className="rounded-md border border-dark-600 p-1.5 text-slate-300 hover:bg-dark-700 disabled:opacity-35"><ChevronLeft className="h-3.5 w-3.5" /></button>
                    <input type="date" aria-label="Manpower date" value={day} min={g.first ?? undefined} max={data!.today} onChange={(e) => setDay(e.target.value)}
                      className="rounded-md border border-dark-600 bg-dark-900 px-2 py-1 text-xs tabular-nums text-slate-100 focus:border-brand-blue focus:outline-none" />
                    <button aria-label="Next day with an entry" disabled={!nextDay} onClick={() => setDay(nextDay!)} className="rounded-md border border-dark-600 p-1.5 text-slate-300 hover:bg-dark-700 disabled:opacity-35"><ChevronRight className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
                <p className="mb-2.5 text-[13px] text-slate-300"><b className="text-white">{dmy(day)}</b> {weekdayOf(day)}{onDay ? <> · <b className="text-white">{onDay.total}</b> people on site</> : ''}</p>
                {!onDay ? <p className="rounded-lg border border-dark-700 px-3 py-4 text-center text-xs text-slate-400">Manpower not entered on this day.</p>
                  : !onDay.activities.length ? <p className="rounded-lg border border-dark-700 px-3 py-4 text-center text-xs text-slate-400">No people on site this day.</p> : (
                    <ol className="max-h-[300px] space-y-2.5 overflow-y-auto pr-1">
                      {onDay.activities.map((a) => (
                        <li key={a.activityId}>
                          <div className="flex items-baseline justify-between gap-3 text-xs"><span className="min-w-0 truncate text-slate-200" title={`S.No ${a.sNo} · ${a.name}`}>{a.name}</span><b className="shrink-0 tabular-nums text-white">{a.people}</b></div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-dark-700"><div className="h-full rounded-full" style={{ width: `${Math.max(2, (a.people / onDay.activities[0].people) * 100)}%`, background: GREEN }} /></div>
                        </li>
                      ))}
                    </ol>
                  )}
              </div>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

/** The number on top of a bar; left out when the bars are too narrow for it (phones). */
function BarNumber({ x, y, width, value }: { x?: number; y?: number; width?: number; value?: number | null }) {
  const w = Number(width ?? 0);
  if (value == null || w < Math.max(11, String(value).length * 6)) return null;
  return <text x={Number(x) + w / 2} y={Number(y) - 5} textAnchor="middle" fontSize={11} fontWeight={700} fill="#94a3b8">{value}</text>;
}

function Tip({ active, payload, mode }: { active?: boolean; payload?: { payload: GraphBar }[]; mode: GraphMode }) {
  const b = active ? payload?.[0]?.payload : undefined;
  if (!b) return null;
  return (
    <div className="rounded-lg border border-dark-600 bg-dark-900 px-3 py-2 text-xs shadow-pop">
      <div className="font-semibold text-white">{b.full}</div>
      {b.people == null ? <div className="mt-0.5 text-slate-400">Manpower not entered</div>
        : mode === 'day' ? <div className="mt-0.5 text-slate-300"><b className="text-white">{b.people}</b> people on site</div>
        : <div className="mt-0.5 text-slate-300"><b className="text-white">{b.people}</b> man-days · average {fmtCount(round1(b.avg))} people / day · {b.daysEntered} day{b.daysEntered === 1 ? '' : 's'} entered</div>}
    </div>
  );
}

/** No manpower entered yet: the manpower activities week by week, from their actual dates. */
function PlannedWork({ w, open }: { w: WorkPlan; open: () => void }) {
  const shown = w.list.slice(0, ACTIVITIES_SHOWN);
  return (
    <div data-testid="manpower-plan">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dark-700 bg-dark-900/60 px-3 py-2 text-[13px] text-slate-300">
        <span><b className="text-white">No manpower entered yet.</b> The people-on-site graph starts with the first daily entry.</span>
        <Button variant="outline" size="sm" onClick={open}>Open Manpower Management</Button>
      </div>
      {!w.list.length ? <p className="py-2 text-center text-sm text-slate-400">No civil or site execution activity is in progress or coming up.</p> : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <h4 className="mb-1 text-xs font-semibold text-slate-200">Activities on site each week</h4>
            <ResponsiveContainer width="100%" height={250}>
              <ComposedChart data={w.weeks} margin={{ top: 20, right: 8, left: -18, bottom: 0 }} barCategoryGap="22%">
                <CartesianGrid stroke="#1e283b" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" stroke="#64748b" fontSize={11} tickLine={false} interval="preserveStartEnd" minTickGap={8} />
                <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
                <Tooltip cursor={false} content={<PlanTip />} />
                <Bar dataKey="count" fill={GREEN} radius={[4, 4, 0, 0]} maxBarSize={46} isAnimationActive={false}><LabelList dataKey="count" content={<BarNumber />} /></Bar>
              </ComposedChart>
            </ResponsiveContainer>
            <p className="mt-1 text-[11px] text-slate-400">Number of activities (not people), week starting Monday.</p>
          </div>
          <div className="min-w-0">
            <h4 className="mb-2 text-xs font-semibold text-slate-200">{w.running} in progress today · {w.upcoming} coming up</h4>
            <ol className="divide-y divide-dark-700/70">
              {shown.map((a) => (
                <li key={a.activityId} className="flex items-center gap-2.5 py-1.5 text-xs">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: a.running ? GREEN : BLUE }} title={a.running ? 'In progress today' : 'Coming up'} />
                  <span className="min-w-0 flex-1 truncate text-slate-200" title={`S.No ${a.sNo} · ${a.name}`}>{a.name}</span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums text-slate-400">{dmy(a.start)} – {dmy(a.end)}</span>
                </li>
              ))}
            </ol>
            {w.list.length > shown.length && <p className="mt-2 text-[11px] text-slate-400">+ {w.list.length - shown.length} more</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function PlanTip({ active, payload }: { active?: boolean; payload?: { payload: WorkWeek }[] }) {
  const b = active ? payload?.[0]?.payload : undefined;
  return b ? <div className="rounded-lg border border-dark-600 bg-dark-900 px-3 py-2 text-xs shadow-pop"><div className="font-semibold text-white">{b.full}</div><div className="mt-0.5 text-slate-300"><b className="text-white">{b.count}</b> activit{b.count === 1 ? 'y' : 'ies'} on site</div></div> : null;
}
