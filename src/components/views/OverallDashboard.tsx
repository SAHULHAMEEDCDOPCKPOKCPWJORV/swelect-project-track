'use client';
// Overall Dashboard of a combined group (e.g. Rajasthan 52.5 MW = Station 1 + Station 2 + Station 3).
// Every station is its own project; here their activities are put together, each station weighted by its
// capacity share, and run through the same time-phased S-curve engine as the Project Dashboard.
import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Layers3, ListChecks, Lock, TrendingDown, TrendingUp, Zap } from 'lucide-react';
import { useApp } from '../AppShell';
import { Badge, C, Card, Progress, Spinner } from '../ui';
import { PageHeader } from '../Brand';
import { SCurvePanel } from '../SCurvePanel';
import { api } from '@/lib/api';
import { canSeeActivity } from '@/lib/access';
import { fmt, todayIso } from '@/lib/calendar';
import { analyzeProject } from '@/lib/schedule';
import { buildTimePhasedSCurve, type ForecastHint, type SCurveOptions, type SCurveResult } from '@/lib/scurve';
import { sectionColorMap, trimCurve } from '@/lib/sectionColors';
import { groupProgress, stationLabel } from '@/lib/groupTotals';
import MainDelaysCard from '../MainDelaysCard';
import { mainDelays } from '@/lib/mainDelays';
import type { Activity } from '@/lib/types';

interface Station { id: string; label: string; name: string; cap: number; acts: Activity[] | null; error: string }

const STATION_COLORS = [C.amber, C.cyan, C.violet, C.emerald, C.rose, C.blue];
const r2 = (n: number) => n.toFixed(2);

export default function OverallDashboard() {
  const { project, projects, groupTotals, summaries, cal, user } = useApp();
  const group = projects.find((p) => p.id === project?.id)?.siteGroup ?? '';
  const info = groupTotals[group];
  const members = useMemo(() => groupProgress(group, info ?? { totalMw: 0, stations: 0 }, projects, (id) => summaries[id]?.progress ?? 0), [group, info, projects, summaries]);
  const memberKey = members.stations.map((s) => s.id).join(',');
  const [stations, setStations] = useState<Station[] | null>(null);
  const [mode, setMode] = useState<'week' | 'month'>('week');

  useEffect(() => {
    let live = true;
    const list = projects.filter((p) => p.siteGroup === group);
    setStations(null);
    Promise.all(members.stations.map(async (s) => {
      const p = list.find((x) => x.id === s.id)!;
      const base = { id: s.id, label: s.label, name: p.name, cap: Number(p.capacityMw) || 0 };
      if (p.locked && !p.unlocked) return { ...base, acts: null, error: 'Locked: open it once with its password to include it' };
      try {
        const r = await api.project(s.id);
        return { ...base, acts: r.activities.filter((a) => canSeeActivity(user, a)), error: '' };
      } catch (e) {
        return { ...base, acts: null, error: (e as Error).message };
      }
    })).then((x) => { if (live) setStations(x); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group, memberKey, user.id]);

  const data = useMemo(() => {
    if (!stations) return null;
    const today = todayIso();
    const ok = stations.filter((s) => s.acts && s.acts.length);
    const capSum = ok.reduce((t, s) => t + s.cap, 0) || ok.length;
    const hints = new Map<string, ForecastHint | undefined>();
    const combined: Activity[] = [];
    const mainRows: Parameters<typeof mainDelays>[0] = [];
    const perStation: { s: Station; r: SCurveResult; acts: Activity[]; hint: (a: Activity) => ForecastHint | undefined }[] = [];
    for (const s of ok) {
      const acts = s.acts!;
      const an = analyzeProject(acts, cal, today);
      const hint = (a: Activity) => an.byId.get(a.activityId);
      for (const a of acts) mainRows.push({ a, m: an.byId.get(a.activityId), station: s.label });
      perStation.push({ s, acts, hint, r: buildTimePhasedSCurve(acts, { cal, today, hint }) });
      const share = (s.cap || 1) / capSum;
      for (const a of acts) {
        const key = `${s.label} · ${a.activityId}`;
        hints.set(key, an.byId.get(a.activityId));
        combined.push({ ...a, id: `${s.id}__${a.activityId}`, activityId: key, weightage: (Number(a.weightage) || 0) * share });
      }
    }
    const opts: SCurveOptions = { cal, today, hint: (a) => hints.get(a.activityId) };
    const overall = buildTimePhasedSCurve(combined, opts);
    // Sections in schedule order (S.No of the first station).
    const sections = [...new Set([...(ok[0]?.acts ?? [])].sort((a, b) => a.sNo - b.sNo).map((a) => a.section))];
    const colors = sectionColorMap(sections);
    const secCurves = sections.map((sec) => {
      const r = buildTimePhasedSCurve(combined.filter((a) => a.section === sec), opts);
      const byStation = perStation.map((x) => buildTimePhasedSCurve(x.acts.filter((a) => a.section === sec), { cal, today, hint: x.hint }).actualToday);
      return { sec, r, color: colors.get(sec) ?? C.amber, curve: trimCurve(r.points), byStation };
    });
    return { today, overall, perStation, secCurves, combinedCount: combined.length, mainLate: mainDelays(mainRows) };
  }, [stations, cal]);

  if (!info) return <div className="rounded-xl border border-dark-700 bg-dark-900 p-6 text-slate-300">This project is not part of a combined group.</div>;
  if (!stations || !data) return <Spinner label={`Loading all ${group} stations…`} />;
  const missing = stations.filter((s) => !s.acts);
  const o = data.overall;
  const tiles = [
    { label: 'Overall Progress', value: `${r2(o.actualToday)}%`, sub: `${group} total · ${info.totalMw} MW`, color: C.amber, icon: <TrendingUp className="h-4 w-4" /> },
    { label: 'Planned Progress', value: `${r2(o.plannedToday)}%`, color: C.cyan, icon: <ListChecks className="h-4 w-4" /> },
    { label: 'Schedule Variance', value: `${o.variance > 0 ? '+' : ''}${r2(o.variance)} pp`, color: o.variance >= 0 ? C.emerald : C.rose, icon: o.variance >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" /> },
    { label: 'Forecast Finish', value: fmt(o.forecastDate), sub: `Baseline ${fmt(o.baselineTarget)}`, color: o.forecastDate > o.baselineTarget ? C.rose : C.emerald, icon: <CalendarClock className="h-4 w-4" /> },
    { label: 'Stations', value: `${stations.length} × ${stations.map((s) => s.cap).filter((v, i, a) => a.indexOf(v) === i).join(' / ')} MW`, sub: `${data.combinedCount} activities in total`, color: C.violet, icon: <Zap className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-5" data-testid="overall-dashboard">
      <PageHeader title="Overall Dashboard" badge={`${group} · ${info.totalMw} MW · ${stations.map((s) => s.label).join(' + ')}`}
        subtitle={<span className="text-sm text-slate-400">All stations together. Each station counts by its capacity share; data date {fmt(data.today)}.</span>} />
      {missing.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-solar-amber/40 bg-solar-amber/10 px-4 py-3 text-sm text-solar-gold">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Not included: {missing.map((s) => `${s.label} (${s.error})`).join('; ')}. The totals below cover the other stations only.</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-xl border border-dark-700 bg-dark-850 p-3">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-400"><span style={{ color: t.color }}>{t.icon}</span>{t.label}</div>
            <div className="mt-1 font-mono text-xl font-extrabold" style={{ color: t.color }}>{t.value}</div>
            {t.sub && <div className="text-[11px] text-slate-500">{t.sub}</div>}
          </div>
        ))}
      </div>

      {/* Each station */}
      <div className="grid gap-3 md:grid-cols-3">
        {data.perStation.map(({ s, r }, i) => {
          const col = STATION_COLORS[i % STATION_COLORS.length];
          return (
            <div key={s.id} data-testid="station-card" className="rounded-xl border bg-dark-850 p-3" style={{ borderColor: s.id === project?.id ? col : '#1f2937' }}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-bold" style={{ color: col }}>{s.label}{s.id === project?.id && <span className="ml-2 rounded bg-dark-700 px-1.5 text-[10px] font-semibold uppercase text-slate-300">open</span>}</span>
                <span className="font-mono text-xs text-slate-400">{s.cap} MW</span>
              </div>
              <div className="mt-1 flex items-baseline gap-3">
                <span className="font-mono text-2xl font-extrabold text-white">{r2(r.actualToday)}%</span>
                <span className="font-mono text-xs text-slate-400">planned {r2(r.plannedToday)}%</span>
                <Badge color={r.variance >= 0 ? C.emerald : C.rose}>{r.variance > 0 ? '+' : ''}{r2(r.variance)} pp</Badge>
              </div>
              <div className="mt-2"><Progress value={r.actualToday} planned={r.plannedToday} color={col} /></div>
              <div className="mt-1 text-[11px] text-slate-500">Forecast finish {fmt(r.forecastDate)} · {s.name}</div>
            </div>
          );
        })}
      </div>

      {/* Overall S-curve */}
      <SCurvePanel title={`${group} ${info.totalMw} MW — Overall S-Curve (all stations)`} plannedPct={o.plannedToday} curve={o.points} today={data.today} baseline={o.baselineTarget} forecast={o.forecastDate} expectedCod={o.expectedCod} actualPct={o.actualToday} height={320} />

      {/* Section-wise S-curves */}
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-300"><Layers3 className="h-4 w-4" />Section-wise Overall S-Curves <span className="rounded bg-dark-700 px-2 py-0.5 font-mono text-[10px] normal-case text-slate-400">{data.secCurves.length} sections · all stations</span></h2>
          <div className="flex rounded-lg border border-dark-600 bg-dark-900 p-1 text-xs">
            {(['week', 'month'] as const).map((k) => (
              <button key={k} onClick={() => setMode(k)} className={`rounded-md px-3 py-1 font-semibold ${mode === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white'}`}>{k === 'month' ? 'Monthly' : 'Weekly'}</button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.secCurves.map(({ sec, r, curve, color }, i) => (
            <div key={sec} data-testid="section-curve">
              <SCurvePanel compact mode={mode} curve={curve} today={data.today} baseline={r.baselineTarget} forecast={r.forecastDate} expectedCod={r.expectedCod} actualPct={r.actualToday} plannedPct={r.plannedToday} height={210} accent={color}
                title={<><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold !text-slate-950" style={{ background: color }}>{i + 1}</span><span className="truncate" style={{ color }} title={sec}>{sec}</span></>}
                badge={<span className="ml-1 shrink-0"><Badge color={r.spi == null ? C.slate : r.spi >= 0.95 ? C.emerald : r.spi >= 0.85 ? C.amber : C.rose}>SPI {r.spi == null ? '—' : r.spi.toFixed(2)}</Badge></span>} />
            </div>
          ))}
        </div>
      </div>

      {/* Main activity delays of all stations */}
      <MainDelaysCard d={data.mainLate} scope="all stations" />

      {/* Section × station table */}
      <Card title="Section progress by station" subtitle="Actual progress % to date (planned in brackets for the total)">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-dark-600 text-left text-xs uppercase tracking-wide text-slate-400">
                <th className="px-3 py-2">#</th><th className="px-3 py-2">Section</th>
                {data.perStation.map(({ s }, i) => <th key={s.id} className="px-3 py-2 text-right" style={{ color: STATION_COLORS[i % STATION_COLORS.length] }}>{stationLabel(s.name)}</th>)}
                <th className="px-3 py-2 text-right text-white">Total</th>
              </tr>
            </thead>
            <tbody>
              {data.secCurves.map(({ sec, r, color, byStation }, i) => (
                <tr key={sec} className="border-b border-dark-800">
                  <td className="px-3 py-2 font-mono text-slate-500">{i + 1}</td>
                  <td className="px-3 py-2 font-semibold" style={{ color }}>{sec}</td>
                  {byStation.map((v, j) => <td key={j} className="px-3 py-2 text-right font-mono text-slate-200">{r2(v)}%</td>)}
                  <td className="px-3 py-2 text-right font-mono font-bold text-white">{r2(r.actualToday)}% <span className="text-xs font-normal text-slate-500">({r2(r.plannedToday)}%)</span></td>
                </tr>
              ))}
              <tr className="bg-dark-900/60">
                <td /><td className="px-3 py-2 font-extrabold text-white">OVERALL</td>
                {data.perStation.map(({ s, r }) => <td key={s.id} className="px-3 py-2 text-right font-mono font-bold text-white">{r2(r.actualToday)}%</td>)}
                <td className="px-3 py-2 text-right font-mono font-extrabold text-solar-gold">{r2(o.actualToday)}% <span className="text-xs font-normal text-slate-500">({r2(o.plannedToday)}%)</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
