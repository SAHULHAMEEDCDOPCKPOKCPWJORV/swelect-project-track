'use client';
// Dashboard sections that mirror PDF pages 2, 4 and 5: section-wise planned vs actual columns, the last two
// weeks of work, and the critical activities. Theme colours only, so they read well in dark and light mode.
import { useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, Flame, Route, Timer } from 'lucide-react';
import { Card } from './ui';
import { fmt } from '@/lib/calendar';
import type { WeekWork, WeekKind } from '@/lib/weekWork';
import { SEVERITY_HEX, type CriticalView } from '@/lib/critical';

const PLAN = '#2f80ed', ACT = '#fbbf24', GREEN = '#10b981', PREV = '#818cf8';
const ddmm = (d: string) => fmt(d).slice(0, 5);

export interface ColumnRow { no: string; name: string; color: string; planned: number; actual: number; done: string; forecast: string; late: boolean; overall?: boolean }

/** Planned vs actual columns for every section (and the overall project), each on its own light colour band. */
export function SectionColumns({ rows }: { rows: ColumnRow[] }) {
  return (
    <Card title="Section-wise Progress" subtitle="Planned vs actual % to date for every section"
      right={<div className="flex items-center gap-4 text-xs text-slate-300"><span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm" style={{ background: PLAN }} />Planned %</span><span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm" style={{ background: ACT }} />Actual %</span></div>}>
      <div className="overflow-x-auto">
        <div className="flex min-w-[860px] gap-2">
          <div className="flex w-10 shrink-0 flex-col pt-6">
            <div className="relative h-64">
              {[100, 75, 50, 25, 0].map((t) => <span key={t} className="absolute right-1 -translate-y-1/2 font-mono text-[10px] text-slate-500" style={{ top: `${100 - t}%` }}>{t}%</span>)}
            </div>
          </div>
          {rows.map((r) => {
            const v = r.actual - r.planned, bad = v < -0.005;
            return (
              <div key={r.name} className="flex min-w-0 flex-1 flex-col rounded-xl px-1.5 pb-3 pt-6" style={{ background: `${r.overall ? GREEN : r.color}1f` }}>
                <div className="relative h-64 border-b border-slate-500/50">
                  {[25, 50, 75, 100].map((t) => <div key={t} className="absolute inset-x-0 border-t border-dashed border-slate-500/20" style={{ top: `${100 - t}%` }} />)}
                  <div className="absolute inset-x-0 bottom-0 flex h-full items-end justify-center gap-1.5">
                    {[{ v: r.planned, c: PLAN }, { v: r.actual, c: ACT }].map((b, i) => (
                      <div key={i} className="relative flex h-full w-[34%] max-w-[30px] items-end">
                        <div className="w-full rounded-t-md transition-all duration-700" style={{ height: `${Math.max(0, Math.min(100, b.v))}%`, background: b.c }} />
                        <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[11px] font-bold text-white" style={{ bottom: `calc(${Math.max(0, Math.min(100, b.v))}% + 3px)` }}>{b.v.toFixed(b.v >= 99.995 ? 0 : 1)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="mt-2 flex min-h-[78px] flex-col items-center text-center">
                  {r.no && <span className="rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold" style={{ background: r.color, color: '#fff' }}>{r.no}</span>}
                  <span className={clsx('mt-1 text-[11px] font-bold leading-tight', r.overall ? 'text-emerald-300' : 'text-slate-100')}>{r.name}</span>
                </div>
                <div className="mt-1 flex flex-col items-center gap-1 text-center">
                  <span className={clsx('rounded-full px-2.5 py-0.5 font-mono text-xs font-bold', bad ? 'bg-rose-500/15 text-rose-300' : 'bg-emerald-500/15 text-emerald-300')}>{v > 0 ? '+' : ''}{v.toFixed(1)}</span>
                  <span className="text-[10px] text-slate-400">Done <b className="font-mono text-xs text-slate-100">{r.done}</b></span>
                  <span className={clsx('font-mono text-[11px] font-bold', r.late ? 'text-rose-300' : 'text-emerald-300')}>{fmt(r.forecast)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <p className="mt-3 text-[11px] text-slate-500">Variance = actual minus planned (percentage points) · Done = activities completed / total · red forecast = later than the planned finish.</p>
    </Card>
  );
}

const KIND_CLS: Record<WeekKind, string> = { Completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30', Started: 'bg-blue-500/15 text-blue-300 border-blue-400/30', Updated: 'bg-amber-500/15 text-amber-300 border-amber-400/30' };

/** Previous week, last week and two-week totals, progress gained by section and the activities worked on. */
export function LastTwoWeeks({ ww, colors }: { ww: WeekWork; colors: Map<string, string> }) {
  const [A0, A1, A2] = ww.A, [P0, P1, P2] = ww.P;
  const cards = [
    { t: 'Previous Week', r: `${ddmm(ww.prevFrom)} – ${ddmm(ww.prevTo)}`, a: A1 - A0, p: P1 - P0, from: A0, to: A1, c: PREV, n: (k: WeekKind) => ww.count('prev', k) },
    { t: 'Last Week', r: `${ddmm(ww.lastFrom)} – ${ddmm(ww.today)}`, a: A2 - A1, p: P2 - P1, from: A1, to: A2, c: GREEN, n: (k: WeekKind) => ww.count('last', k) },
    { t: 'Two Weeks Total', r: `${ddmm(ww.prevFrom)} – ${ddmm(ww.today)}`, a: A2 - A0, p: P2 - P0, from: A0, to: A2, c: '#3b82f6', n: (k: WeekKind) => ww.count('prev', k) + ww.count('last', k) },
  ];
  const [show, setShow] = useState({ prev: true, last: true });
  const maxGain = Math.max(5, ...ww.sections.flatMap((s) => [s.prev, s.last]));
  const top = Math.ceil(maxGain / 5) * 5;
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-300">Last Two Weeks Work <span className="ml-2 font-mono text-xs normal-case text-slate-500">previous week {fmt(ww.prevFrom)} to {fmt(ww.prevTo)} · last week {fmt(ww.lastFrom)} to {fmt(ww.today)}</span></h2>
      <div className="grid gap-4 md:grid-cols-3">
        {cards.map((c) => {
          const mx = Math.max(c.p, c.a, 0.01);
          return (
            <div key={c.t} className="rounded-2xl border border-dark-700 bg-dark-850 p-4" style={{ boxShadow: `inset 0 3px 0 ${c.c}` }}>
              <div className="flex items-baseline justify-between"><span className="font-semibold text-white">{c.t}</span><span className="font-mono text-xs text-slate-500">{c.r}</span></div>
              <div className="mt-2 flex items-end justify-between gap-3">
                <div><div className={clsx('font-mono text-3xl font-extrabold', c.a + 0.005 >= c.p ? 'text-emerald-300' : 'text-rose-300')}>{c.a >= 0 ? '+' : ''}{c.a.toFixed(2)}%</div><div className="text-xs text-slate-500">achieved</div></div>
                <div className="text-right text-xs"><div className="font-bold text-blue-300">Planned +{c.p.toFixed(2)}%</div><div className="mt-0.5 font-mono text-slate-300">{c.from.toFixed(2)}% → {c.to.toFixed(2)}%</div></div>
              </div>
              <div className="mt-3 space-y-1.5 text-[10px] text-slate-500">
                <div className="flex items-center gap-2"><span className="w-12">Planned</span><div className="h-2 flex-1 rounded-full bg-dark-700"><div className="h-full rounded-full" style={{ width: `${(c.p / mx) * 100}%`, background: '#60a5fa' }} /></div></div>
                <div className="flex items-center gap-2"><span className="w-12">Achieved</span><div className="h-2 flex-1 rounded-full bg-dark-700"><div className="h-full rounded-full" style={{ width: `${(Math.max(0, c.a) / mx) * 100}%`, background: GREEN }} /></div></div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">{(['Completed', 'Started', 'Updated'] as const).map((k) => <span key={k} className={clsx('rounded-md border px-2 py-0.5 font-semibold', KIND_CLS[k])}>{k} {c.n(k)}</span>)}</div>
            </div>
          );
        })}
      </div>
      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3" title="Progress Gained by Section" subtitle="Percentage points of each section earned in the week"
          right={<div className="flex items-center gap-2 text-xs">
            {([['prev', 'Previous week', PREV], ['last', 'Last week', GREEN]] as const).map(([k, l, c]) => (
              <button key={k} type="button" onClick={() => setShow((x) => ({ ...x, [k]: !x[k] }))} title={show[k] ? 'Click to hide' : 'Click to show'}
                className={clsx('flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 font-semibold transition', show[k] ? 'border-dark-600 bg-dark-800 text-slate-200' : 'border-dark-700 text-slate-500 line-through')}>
                <i className="h-3 w-3 rounded-sm" style={{ background: show[k] ? c : 'transparent', border: `2px solid ${c}` }} />{l}
              </button>
            ))}
          </div>}>
          <div className="space-y-2.5">
            {ww.sections.map((s) => (
              <div key={s.key} className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[minmax(0,210px)_1fr] sm:gap-3">
                <span className="flex items-center gap-2 truncate text-xs font-semibold text-slate-200" title={s.key}><i className="h-4 w-1 shrink-0 rounded" style={{ background: colors.get(s.key) ?? GREEN }} /><span className="truncate">{s.key}</span></span>
                <div className="space-y-1">
                  {[{ v: s.prev, c: PREV, strong: false, on: show.prev }, { v: s.last, c: GREEN, strong: true, on: show.last }].filter((b) => b.on).map((b, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className="h-2.5 rounded-full" style={{ width: `${Math.max(b.v > 0 ? 1 : 0, (b.v / top) * 85)}%`, background: b.c }} />
                      <span className={clsx('font-mono text-[11px] font-bold', b.strong ? 'text-emerald-300' : 'text-indigo-300')}>{b.v.toFixed(2)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card className="xl:col-span-2" title="Work Done in the Last Two Weeks" subtitle={`${ww.items.length} activities completed, started or updated`}>
          <div className="max-h-[420px] space-y-1 overflow-y-auto pr-1">
            {!ww.items.length && <p className="py-6 text-center text-sm text-slate-500">No activity was completed, started or updated in these two weeks.</p>}
            {ww.items.map((it, i) => (
              <div key={`${it.a.activityId}-${i}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs odd:bg-dark-800/60">
                <i className="h-4 w-1 shrink-0 rounded" style={{ background: colors.get(String(it.a.section)) ?? GREEN }} />
                <span className="w-10 shrink-0 font-mono text-slate-500">{ddmm(it.date)}</span>
                <span className="w-14 shrink-0 font-mono font-bold text-slate-100">{it.a.activityId}</span>
                <span className="min-w-0 flex-1 truncate text-slate-300" title={it.a.activityName}>{it.a.activityName}</span>
                <span className={clsx('shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold', KIND_CLS[it.kind])}>{it.kind}</span>
                <span className="hidden w-20 shrink-0 text-right font-mono text-[10px] text-slate-500 sm:inline">{it.note.replace('->', '→')}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Critical activities: totals, stacked severity bars by section and the most severe activities with delay bars. */
export function CriticalPanel({ cv, colors, bySection }: { cv: CriticalView; colors: Map<string, string>; bySection?: React.ReactNode }) {
  const kpis = [
    { l: 'Critical', v: String(cv.totals.Critical), s: 'Critical path, >10 days late or on hold', c: SEVERITY_HEX.Critical, icon: <Flame className="h-5 w-5" /> },
    { l: 'High', v: String(cv.totals.High), s: 'Critical path late, or >15 days late', c: SEVERITY_HEX.High, icon: <AlertTriangle className="h-5 w-5" /> },
    { l: 'On Critical Path', v: String(cv.totals.onPath), s: 'Open activities with zero float', c: '#8b5cf6', icon: <Route className="h-5 w-5" /> },
    { l: 'Longest Delay', v: `${cv.totals.maxDelay}d`, s: `Medium-risk items: ${cv.totals.Medium}`, c: '#f43f5e', icon: <Timer className="h-5 w-5" /> },
  ];
  const maxN = Math.max(1, ...cv.bySection.map((r) => r.Critical + r.High + r.Medium));
  const maxD = Math.max(1, ...cv.items.map((i) => i.delayDays));
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-300">Critical Activities <span className="ml-2 text-xs normal-case text-slate-500">delayed work graded by its threat to the finish</span></h2>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.l} className="flex items-center gap-3 rounded-2xl border border-dark-700 bg-dark-850 p-4" style={{ boxShadow: `inset 0 3px 0 ${k.c}` }}>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full" style={{ background: `${k.c}22`, color: k.c }}>{k.icon}</span>
            <div className="min-w-0"><div className="font-mono text-2xl font-extrabold" style={{ color: k.c }}>{k.v}</div><div className="text-sm font-semibold text-white">{k.l}</div><div className="truncate text-[11px] text-slate-500" title={k.s}>{k.s}</div></div>
          </div>
        ))}
      </div>
      {bySection ?? <div className="grid gap-4">
        <Card title="Critical Activities by Section" right={<div className="flex items-center gap-3 text-xs text-slate-300">{(['Critical', 'High', 'Medium'] as const).map((k) => <span key={k} className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm" style={{ background: SEVERITY_HEX[k] }} />{k}</span>)}</div>}>
          <div className="space-y-2">
            {cv.bySection.map((r) => {
              const tot = r.Critical + r.High + r.Medium, color = colors.get(r.key) ?? GREEN;
              return (
                <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-xl px-3 py-2 sm:grid-cols-[minmax(0,190px)_1fr_auto]" style={{ background: `${color}1a` }}>
                  <span className="flex items-center gap-2 truncate text-xs font-bold text-slate-100" title={r.key}><i className="h-4 w-1 shrink-0 rounded" style={{ background: color }} /><span className="truncate">{r.key}</span></span>
                  <div className="order-last col-span-2 flex items-center gap-2 sm:order-none sm:col-span-1">
                    <div className="flex h-5 overflow-hidden rounded-md" style={{ width: `${(tot / maxN) * 88}%`, minWidth: tot ? 6 : 0 }}>
                      {(['Critical', 'High', 'Medium'] as const).map((k) => r[k] > 0 && <div key={k} className="flex items-center justify-center font-mono text-[10px] font-bold" style={{ width: `${(r[k] / tot) * 100}%`, background: k === 'High' ? '#c2410c' : SEVERITY_HEX[k], color: k === 'Medium' ? '#0f172a' : '#fff' }}>{r[k] / tot > 0.12 ? r[k] : ''}</div>)}
                    </div>
                    <span className={clsx('font-mono text-sm font-bold', tot ? 'text-white' : 'text-slate-500')}>{tot}</span>
                  </div>
                  <span className="font-mono text-[11px] text-rose-300">{r.maxDelay > 0 ? `max +${r.maxDelay}d` : ''}</span>
                </div>
              );
            })}
          </div>
        </Card>
      </div>}
      <Card title="Critical Activity Details" subtitle={`${cv.items.length} critical / high items, most severe first · reasons from the Master Schedule`}
        right={<div className="flex items-center gap-3 text-xs text-slate-300"><span className="flex items-center gap-1.5"><i className="h-2.5 w-3 rounded-sm" style={{ background: PLAN }} />Planned %</span><span className="flex items-center gap-1.5"><i className="h-2.5 w-3 rounded-sm" style={{ background: ACT }} />Actual %</span></div>}>
        {!cv.items.length ? <p className="py-6 text-center text-sm text-emerald-300">No critical or high-risk activities. The schedule is under control.</p> : (
          <div className="max-h-[560px] overflow-auto">
            <table className="w-full min-w-[980px] table-fixed border-separate border-spacing-y-1 text-xs">
              <colgroup><col className="w-[72px]" /><col className="w-[27%]" /><col className="w-[160px]" /><col className="w-[170px]" /><col className="w-[96px]" /><col /></colgroup>
              <thead className="sticky top-0 z-10 bg-dark-850 text-[10px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-2 py-2 text-left">Severity</th><th className="px-2 text-left">Activity</th><th className="px-2 text-left">Planned vs Actual</th><th className="px-2 text-left">Delay</th><th className="px-2 text-center">Forecast</th><th className="px-2 text-left">Reason</th></tr>
              </thead>
              <tbody>
                {cv.items.map((it) => {
                  const sc2 = colors.get(it.section) ?? GREEN;
                  return (
                    <tr key={it.activityId} style={{ background: `${sc2}14` }}>
                      <td className="rounded-l-lg px-2 py-2"><span className="rounded-md px-1.5 py-0.5 text-[10px] font-bold" style={{ background: it.severity === 'High' ? '#c2410c' : SEVERITY_HEX[it.severity as 'Critical' | 'High'], color: '#fff' }}>{it.severity === 'Critical' ? 'CRIT' : 'HIGH'}</span></td>
                      <td className="px-2"><div className="flex items-center gap-2"><i className="h-8 w-1 shrink-0 rounded" style={{ background: sc2 }} /><div className="min-w-0"><div className="truncate"><b className="font-mono text-slate-100">{it.activityId}</b> <span className="text-slate-200">{it.activityName}</span></div><div className="truncate text-[10px]" style={{ color: sc2 }}>{it.section}</div></div></div></td>
                      <td className="px-2">
                        {[{ v: it.plannedPct, c: PLAN }, { v: it.progress, c: ACT }].map((b, i) => (
                          <div key={i} className="flex items-center gap-1.5 py-0.5"><div className="h-2 w-24 rounded-full bg-dark-700"><div className="h-full rounded-full" style={{ width: `${Math.min(100, b.v)}%`, background: b.c }} /></div><span className="font-mono text-[10px] text-slate-300">{b.v.toFixed(0)}%</span></div>
                        ))}
                      </td>
                      <td className="px-2"><div className="flex items-center gap-1.5"><div className="h-3 rounded-full" style={{ width: `${Math.max(6, (it.delayDays / maxD) * 110)}px`, background: sc2 }} /><span className="font-mono text-[11px] font-bold text-rose-300">+{it.delayDays}d</span></div></td>
                      <td className="whitespace-nowrap px-2 text-center font-mono text-[11px] text-slate-300">{fmt(it.forecastEnd)}</td>
                      <td className="rounded-r-lg px-2">{it.reason ? <span className="line-clamp-2 text-slate-200" title={it.reason}>{it.reason}</span> : <span className="flex items-center gap-1 text-[11px] text-rose-400"><AlertTriangle className="h-3.5 w-3.5" />Reason not entered</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
