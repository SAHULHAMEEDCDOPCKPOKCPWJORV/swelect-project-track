'use client';
import { useMemo, useState } from 'react';
import { CheckCircle2, TrendingUp, TrendingDown, CalendarClock, Hourglass, ListChecks } from 'lucide-react';
import { useApp } from '../AppShell';
import { Card, C, STATUS_COLORS, DEPT_COLORS, Badge } from '../ui';
import { Donut, Legendish, Gauge, Ring, Sparkline } from '../charts';
import { fmt } from '@/lib/calendar';
import { fmtSpi } from '@/lib/schedule';
import { CountUp } from '../motion';
import { ShieldCheck, TriangleAlert, XCircle as XIcon } from 'lucide-react';
import { projectHealth } from '@/lib/report';
import { SCurvePanel } from '../SCurvePanel';
import CodEditor, { type CodKind } from '../CodEditor';
import { isActualsOnly } from '@/lib/types';
import { CriticalPanel, LastTwoWeeks, SectionColumns, type ColumnRow } from '../DashboardExtras';
import { weekWork } from '@/lib/weekWork';
import { criticalView } from '@/lib/critical';
import { PageHeader, ProjectInfoBar } from '../Brand';
import { sectionColorMap, trimCurve } from '@/lib/sectionColors';
import { expectedCod as lastFinish, buildProjectSCurve, buildTimePhasedSCurve, type SCurveOptions } from '@/lib/scurve';
import SectionProgress from './SectionProgress';
import SectionStatus from '../SectionStatus';

export default function Dashboard() {
const { model, activities, project, user } = useApp();
const canCod = user.canEdit && !isActualsOnly(user);
const [codEdit, setCodEdit] = useState<CodKind | null>(null);
const m = model!;
const k = m.kpis;
const health = projectHealth(k);
const healthColor = health === 'On Track' ? C.emerald : health === 'At Risk' ? C.amber : C.rose;
// Overall S-curve, KPI tiles and section curves all come from the same time-phased engine and the active project's activities.
const scOpts = useMemo<SCurveOptions>(() => ({ cal: m.cal, today: m.today, hint: (a) => m.an.byId.get(a.activityId) }), [m]);
const sc = useMemo(() => buildProjectSCurve(project, activities, scOpts), [project, activities, scOpts]);
const fcDelay = sc.forecastDate > sc.baselineTarget ? m.cal.workingDiff(sc.baselineTarget, sc.forecastDate) : 0;

// Department-wise curves are shown only when the Excel / master schedule departments line up exactly with its sections
// (every department sits inside one section and every section inside one department). Otherwise a department such as LAND
// mixes activities from different sections, so only the section-wise curves are shown. The overall S-curve is always shown.
const deptMatchesSection = useMemo(() => {
const secOfDept = new Map<string, Set<string>>();
const deptOfSec = new Map<string, Set<string>>();
for (const a of activities) {
const d = String(a.department);
const s = String(a.section);
secOfDept.set(d, (secOfDept.get(d) ?? new Set<string>()).add(s));
deptOfSec.set(s, (deptOfSec.get(s) ?? new Set<string>()).add(d));
}
if (!secOfDept.size) return false;
return [...secOfDept.values()].every((x) => x.size === 1) && [...deptOfSec.values()].every((x) => x.size === 1);
}, [activities]);
const groupBy: 'department' | 'section' = deptMatchesSection ? 'department' : 'section';
const [curveMode, setCurveMode] = useState<'week' | 'month'>('week'); // section S-curves open weekly too
const sectionCurves = useMemo(
() => {
const groups = groupBy === 'department' ? m.depts : m.sections;
const colors = sectionColorMap(groups.map((s) => s.key));
return groups.map((s) => {
const r = buildTimePhasedSCurve(activities.filter((a) => a[groupBy] === s.key), scOpts);
return { s, r, color: groupBy === 'department' ? DEPT_COLORS[s.key] ?? C.amber : colors.get(s.key) ?? C.amber, curve: trimCurve(r.points) };
});
},
[m, activities, groupBy, scOpts],
);
const overdue = activities.filter((a) => a.progressPercent === 0 && a.plannedStartDate < m.today && a.status !== 'On Hold').length;
// Same figures as PDF pages 2, 4 and 5 (shared calculations).
const secKeys = useMemo(() => m.sections.map((s) => s.key), [m]);
const secColors = useMemo(() => sectionColorMap(secKeys), [secKeys]);
const ww = useMemo(() => weekWork(activities, scOpts, secKeys, m.hist), [activities, scOpts, secKeys, m]);
const cv = useMemo(() => criticalView(activities, m.an, secKeys, m.cal), [activities, m, secKeys]);
const columnRows: ColumnRow[] = [
...ww.sections.map((w, i) => { const g = m.sections.find((s) => s.key === w.key); return { no: String(i + 1), name: w.key, color: secColors.get(w.key) ?? C.emerald, planned: w.planned, actual: w.actual, done: `${g?.completed ?? 0}/${g?.total ?? 0}`, forecast: w.forecast, late: w.forecast > w.baseline }; }),
{ no: '', name: 'OVERALL PROJECT', color: C.emerald, planned: sc.plannedToday, actual: sc.actualToday, done: `${k.completed}/${k.total}`, forecast: sc.forecastDate, late: sc.forecastDate > sc.baselineTarget, overall: true },
];
const spark = sc.points.filter((p) => p.actual != null).map((p) => p.actual as number);

const tiles = [
{ label: 'Overall Progress', value: `${sc.actualToday.toFixed(2)}%`, num: sc.actualToday, dec: 2, suf: '%', icon: <TrendingUp className="h-4 w-4" />, color: C.amber, ring: sc.actualToday },
{ label: 'Planned Progress', value: `${sc.plannedToday.toFixed(2)}%`, num: sc.plannedToday, dec: 2, suf: '%', icon: <ListChecks className="h-4 w-4" />, color: C.cyan, ring: sc.plannedToday },
{ label: 'Schedule Variance', value: `${sc.variance > 0 ? '+' : ''}${sc.variance.toFixed(2)} pp`, num: sc.variance, dec: 2, suf: ' pp', plus: true, icon: sc.variance >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />, color: sc.variance >= 0 ? C.emerald : C.rose },
{ label: 'Activities Completed', value: `${k.completed} / ${k.total}`, icon: <CheckCircle2 className="h-4 w-4" />, color: STATUS_COLORS.Completed, ring: (k.completed / (k.total || 1)) * 100 },
{ label: 'Forecast Finish', value: fmt(sc.forecastDate), sub: fcDelay > 0 ? `+${fcDelay} wd · ${overdue} overdue not started` : 'On / ahead of plan', hint: `Latest forecast / actual finish in the schedule. Baseline target ${fmt(sc.baselineTarget)}.`, icon: <CalendarClock className="h-4 w-4" />, color: fcDelay > 0 ? C.rose : C.emerald },
{ label: 'Working Days Left', value: k.workingDaysRemaining, num: k.workingDaysRemaining, dec: 0, sub: `Planned finish ${fmt(sc.baselineTarget)}`, icon: <Hourglass className="h-4 w-4" />, color: C.gold },
];
const PROGRESS_TILES = ['Overall Progress', 'Planned Progress', 'Schedule Variance', 'Forecast Finish', 'Working Days Left', 'Activities Completed'];
const byLabel = (l: string) => tiles.find((t) => t.label === l)!;
const tileRows = [PROGRESS_TILES.map(byLabel)];

return (
<div className="space-y-3">
<PageHeader title="Project Dashboard" />
<ProjectInfoBar project={project!} days={m.cal.countWorking(project!.plannedStartDate, project!.plannedEndDate)} packages={k.total} fmtDate={fmt} />
{/* Health: one slim row (health full width on phones, the two gauges side by side) */}
<div className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_1fr_1fr]" data-testid="health-row">
<div className="col-span-2 flex min-h-[56px] items-center gap-3 rounded-xl border border-dark-700 bg-dark-850/80 px-3 py-1.5 md:col-span-1">
<div className="shrink-0">
<p className="text-[10px] uppercase leading-tight tracking-wide text-slate-400">Project health</p>
<p className="text-base font-bold leading-tight" style={{ color: healthColor }}>{health}</p>
</div>
<div className="shrink-0 text-[11px] leading-tight text-slate-300">
<p>{project!.capacityMw} MW · {project!.projectType}</p>
<p className="text-slate-400">Data date {fmt(m.today)}</p>
</div>
<div className="min-w-0 flex-1" title="Actual progress trend"><Sparkline values={spark} color={healthColor} height={24} /></div>
</div>
{[
{ label: 'Physical progress', text: `${sc.actualToday.toFixed(1)}%`, value: sc.actualToday, color: C.amber },
{ label: 'Activities complete', text: `${k.completed}/${k.total}`, value: (k.completed / (k.total || 1)) * 100, color: C.emerald },
].map((g) => (
<div key={g.label} className="flex min-h-[56px] items-center gap-2.5 rounded-xl border border-dark-700 bg-dark-850/80 px-3 py-1.5">
<div className="w-14 shrink-0"><Gauge maxWidth={56} value={g.value} display="" color={g.color} /></div>
<div className="min-w-0">
<p className="text-[10px] uppercase leading-tight tracking-wide text-slate-400">{g.label}</p>
<p className="text-base font-bold leading-tight tabular-nums text-white">{g.text}</p>
</div>
</div>
))}
</div>

{project?.progressModel && <SectionProgress pm={project.progressModel} />}
{/* KPI tiles: six tiles, so rows are always full (2, 3 or 6 across), kept small */}
{tileRows.map((row, ri) => (
<div key={ri} className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
{row.map((t, ti) => (
<div key={t.label} style={{ ['--i' as string]: ti + ri * 6 }} title={'hint' in t ? (t as { hint?: string }).hint : undefined} className="sw-rise sw-lift flex min-h-[56px] items-center gap-2.5 rounded-xl border border-dark-700 bg-dark-850/80 px-3 py-1.5">
{t.ring != null ? (
<div className="relative">
<Ring value={t.ring} color={t.color} size={34} />
<span className="absolute inset-0 flex items-center justify-center" style={{ color: t.color }}>{t.icon}</span>
</div>
) : (
<div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full" style={{ background: `${t.color}22`, color: t.color }}>{t.icon}</div>
)}
<div className="min-w-0">
<div className="text-[10px] uppercase leading-tight tracking-wide text-slate-400">{t.label}</div>
<div className={`whitespace-nowrap font-bold leading-tight text-white ${String(t.value).length > 8 ? 'text-sm' : 'text-base'}`}>{'num' in t && t.num !== undefined ? <CountUp value={t.num} decimals={t.dec ?? 0} prefix={'plus' in t && t.num > 0 ? '+' : ''} suffix={'suf' in t ? t.suf : ''} /> : t.value}</div>
{t.sub && <div className="text-[10px] leading-tight" style={{ color: t.color }}>{t.sub.replace(/-/g, '\u2011')}</div>}
</div>
</div>
))}
</div>
))}

<AccuracyPanel v={m.validation} />

{fcDelay > 0 && (
<div className="rounded-xl border border-brand-rose/40 bg-brand-rose/10 px-3 py-2 text-xs leading-snug text-rose-100">
<b>Why is the forecast finish {fmt(sc.forecastDate)}?</b> Baseline target is {fmt(sc.baselineTarget)}. The forecast is the latest actual / forecast finish in the schedule; {overdue} activities should already have started but still show 0% progress, so their remaining work is re-planned from today: +{fcDelay} working days.
{' '}Enter actual start/end dates and progress % in <b>Master Schedule</b> and the forecast will update automatically.
</div>
)}
{/* Overall S-curve */}
<div className="grid gap-4 xl:grid-cols-3">
<div className="xl:col-span-2">
<SCurvePanel plannedPct={sc.plannedToday} curve={sc.points} today={m.today} baseline={sc.baselineTarget} forecast={sc.forecastDate} expectedCod={sc.expectedCod} plannedCod={sc.plannedCod} onEditCod={canCod ? setCodEdit : undefined} actualPct={sc.actualToday} height={300} />
{codEdit && <CodEditor kind={codEdit} value={(codEdit === 'planned' ? sc.plannedCod ?? sc.baselineTarget : sc.expectedCod) ?? ''} auto={(codEdit === 'planned' ? sc.baselineTarget : lastFinish(activities)) ?? ''} fixed={!!(codEdit === 'planned' ? project?.plannedCod : project?.expectedCod)} onClose={() => setCodEdit(null)} />}
</div>
<Card title="Activity Status Distribution" subtitle={`${k.total} activities`}>
<Donut
height={220}
center={`${sc.actualToday.toFixed(2)}%`}
sub="complete"
data={(['Completed', 'In Progress', 'Not Started', 'Delayed', 'On Hold'] as const).map((s) => ({ name: s, value: { Completed: k.completed, 'In Progress': k.inProgress, 'Not Started': k.notStarted, Delayed: k.delayed, 'On Hold': k.onHold }[s], color: STATUS_COLORS[s] }))}
/>
<div className="mt-3">
<Legendish items={[
{ name: 'Completed', value: k.completed, color: STATUS_COLORS.Completed },
{ name: 'In Progress', value: k.inProgress, color: STATUS_COLORS['In Progress'] },
{ name: 'Not Started', value: k.notStarted, color: STATUS_COLORS['Not Started'] },
{ name: 'Delayed', value: k.delayed, color: STATUS_COLORS.Delayed },
{ name: 'On Hold', value: k.onHold, color: STATUS_COLORS['On Hold'] },
]} />
</div>
</Card>
</div>

{/* Section-wise S-curves */}
<div>
<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
<h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-300">{groupBy === 'department' ? 'Department-wise' : 'Section-wise'} Individual S-Curves <span className="rounded bg-dark-700 px-2 py-0.5 font-mono text-[10px] normal-case text-slate-400">{sectionCurves.length} curves · {activities.length} activities · planned vs actual vs forecast</span></h2>
<div className="flex flex-wrap gap-2">
<div className="flex rounded-lg border border-dark-600 bg-dark-900 p-1 text-xs">
{(['week', 'month'] as const).map((k) => (
<button key={k} onClick={() => setCurveMode(k)} className={`rounded-md px-3 py-1 font-semibold ${curveMode === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white'}`}>{k === 'month' ? 'Monthly' : 'Weekly'}</button>
))}
</div>
</div>
</div>
<div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
{sectionCurves.map(({ s, r, curve, color }, i) => {
const rs = { spi: r.spi ?? 1, spiValid: r.spi != null };
return (
<div key={s.key} className="sw-rise" style={{ ['--i' as string]: i }}>
<SCurvePanel compact mode={curveMode} curve={curve} today={m.today} baseline={r.baselineTarget} forecast={r.forecastDate} expectedCod={r.expectedCod} actualPct={r.actualToday} plannedPct={r.plannedToday} height={210} accent={color}
title={<><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold !text-slate-950" style={{ background: color }}>{i + 1}</span><span className="truncate" style={{ color }} title={s.key}>{s.key}</span></>}
badge={<span className="ml-1 shrink-0"><Badge color={!rs.spiValid ? C.slate : rs.spi >= 0.95 ? C.emerald : rs.spi >= 0.85 ? C.amber : C.rose}>SPI {fmtSpi(rs)}</Badge></span>} />
</div>
);
})}
</div>
</div>

{/* Section progress */}
<Card title="Section Progress" subtitle="Actual vs planned to date, with white tick at planned">
<div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
{m.sections.map((s) => {
const color = !s.spiValid ? C.slate : s.spi >= 0.95 ? C.emerald : s.spi >= 0.85 ? C.amber : C.rose;
return (
<div key={s.key}>
<div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 text-xs">
<span className="min-w-0 truncate text-slate-200">{s.key}</span>
<span className="shrink-0 whitespace-nowrap font-mono text-slate-400"><span style={{ color }}>{s.actual.toFixed(2)}%</span> / {s.planned.toFixed(2)}% · SPI {fmtSpi(s)}</span>
</div>
<div className="relative h-3 overflow-hidden rounded-full bg-dark-700">
<div className="sw-grow absolute h-full rounded-full bg-brand-cyan/30" style={{ width: `${s.planned}%` }} />
<div className="sw-grow absolute h-full rounded-full" style={{ width: `${s.actual}%`, background: color, ['--i' as string]: 2 }} />
</div>
</div>
);
})}
</div>
</Card>

{/* Section-wise planned vs actual columns (as PDF page 2) */}
<SectionColumns rows={columnRows} />

{/* Last two weeks work (as PDF page 4) */}
<LastTwoWeeks ww={ww} colors={secColors} />

{/* Critical activities (as PDF page 5) */}
<CriticalPanel cv={cv} colors={secColors} bySection={<SectionStatus activities={activities} sections={secKeys} colors={secColors} />} />

</div>
);
}

function AccuracyPanel({ v }: { v: import('@/lib/schedule').ValidationReport }) {
const [open, setOpen] = useState(false);
const color = v.verdict === 'Verified' ? C.emerald : v.verdict === 'Failed' ? C.rose : C.amber;
const Icon = v.verdict === 'Verified' ? ShieldCheck : v.verdict === 'Failed' ? XIcon : TriangleAlert;
const pass = v.checks.filter((c) => c.status === 'pass').length;
return (
<div className="sw-rise rounded-xl border bg-dark-850/80 px-3 py-1.5" style={{ borderColor: `${color}55` }}>
<button onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-3 text-left">
<span className="flex h-7 w-7 items-center justify-center rounded-full" style={{ background: `${color}22`, color }}><Icon className="h-4 w-4" /></span>
<span className="min-w-0 flex-1 leading-tight">
<span className="mr-3 text-xs font-semibold text-white">Calculation check: <span style={{ color }}>{v.verdict}</span></span>
<span className="text-[11px] text-slate-400">{pass} of {v.checks.length} checks passed · history coverage {v.historyCoverage.toFixed(0)}% · weights: {v.weightSource === 'approved' ? 'stored per activity' : 'fallback from duration'}</span>
</span>
<span className="text-xs text-slate-400">{open ? 'Hide details' : 'Show details'}</span>
</button>
{open && (
<ul className="mt-3 space-y-1.5 border-t border-dark-700 pt-3 text-xs">
{v.checks.map((c) => (
<li key={c.id} className="flex gap-2">
<span className="mt-0.5 h-2 w-2 shrink-0 rounded-full" style={{ background: c.status === 'pass' ? C.emerald : c.status === 'warn' ? C.amber : C.rose }} />
<span><b className="text-slate-100">{c.label}.</b> <span className="text-slate-400">{c.detail}</span></span>
</li>
))}
</ul>
)}
</div>
);
}
