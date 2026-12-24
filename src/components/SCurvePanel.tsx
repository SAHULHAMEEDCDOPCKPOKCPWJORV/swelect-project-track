'use client';
import { useMemo, useState, type ReactNode } from 'react';
import { CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { TrendingUp } from 'lucide-react';
import clsx from 'clsx';
import type { SPoint } from '@/lib/schedule';
import { fmt, toDate } from '@/lib/calendar';
import { tooltipStyle } from './ui';
import { chartPoints } from '@/lib/scurveView';
import { useReducedMotion } from './motion';

const BLUE = '#3b82f6', GREEN = '#10b981', ORANGE = '#10b981', COD = '#c084fc';

/** A COD date that can be changed: double-click, double-tap, or Enter. */
function CodText({ label, date, color, onEdit }: { label: string; date: string; color: string; onEdit: () => void }) {
  return (
    <span role="button" tabIndex={0} title="Double-click to change" aria-label={`${label} ${date ? fmt(date) : 'not set'}. Double-click to change`} onDoubleClick={onEdit} onKeyDown={(e) => { if (e.key === 'Enter') onEdit(); }}
      className="cursor-pointer touch-manipulation select-none rounded px-1 py-0.5 hover:bg-dark-700">{label}: <b className="underline decoration-dotted underline-offset-2" style={{ color }}>{date ? fmt(date) : '—'}</b></span>
  );
}

/** Overall S-curve with weekly / monthly checkpoints and summary tiles. */
export function SCurvePanel({ curve, today, baseline, forecast, actualPct, height = 320, title = 'Overall Project S-Curve Progression', accent, badge, mode: forcedMode, compact, plannedPct, expectedCod, plannedCod, onEditCod }: {
  curve: SPoint[]; today: string; baseline: string; forecast: string; actualPct: number; height?: number;
  /** Section / department panels reuse the overall design with their own title and colour. */
  title?: ReactNode; accent?: string; badge?: ReactNode; mode?: 'week' | 'month'; compact?: boolean;
  /** Planned % at the reporting date from the KPI engine, so the tile always equals the dashboard KPI. */
  plannedPct?: number;
  /** Expected COD: actual end date of the last Master Schedule activity of this curve (drawn like Planned COD). */
  expectedCod?: string | null;
  /** Planned COD fixed by hand; otherwise the baseline target. */
  plannedCod?: string;
  /** Double-click on Planned or Expected COD (only for who may change them). */
  onEditCod?: (kind: 'planned' | 'expected') => void;
}) {
  const anim = !useReducedMotion();
  const [ownMode, setMode] = useState<'week' | 'month'>('week'); // weekly first; Monthly is one click away
  const mode = forcedMode ?? ownMode;
  const data = useMemo(() => chartPoints(curve, { mode, today, baseline, expectedCod, plannedCod }), [curve, mode, today, baseline, expectedCod, plannedCod]);
  const pcod = plannedCod ?? baseline;
  const editProps = (kind: 'planned' | 'expected') => (onEditCod ? { onDoubleClick: () => onEditCod(kind), style: { cursor: 'pointer', touchAction: 'manipulation' as const } } : {});
  const plannedNow = plannedPct ?? [...curve].reverse().find((p) => p.date <= today)?.planned ?? 0;
  const todayLabel = data.find((p) => p.date && p.date >= today)?.label;
  const late = forecast > baseline;
  const plannedEndLabel = pcod ? data.find((p) => p.date === pcod)?.label ?? data.find((p) => p.date && p.date >= pcod)?.label : undefined;
  const expectedCodLabel = expectedCod ? data.find((p) => p.date === expectedCod)?.label ?? data.find((p) => p.date && p.date >= expectedCod)?.label : undefined;

  return (
    <div className="sw-lift overflow-hidden rounded-2xl border border-dark-700 bg-[#0b111c]" style={accent ? { borderColor: `${accent}66`, boxShadow: `inset 0 3px 0 ${accent}` } : undefined}>
      <div className={clsx('flex flex-wrap items-start justify-between gap-3 border-b border-dark-700', compact ? 'px-4 py-3' : 'px-5 py-4')} style={accent ? { background: `linear-gradient(180deg, ${accent}22, transparent)` } : undefined}>
        <div className={clsx('min-w-0', forcedMode && 'w-full')}>
          <h3 className={clsx('flex items-center gap-2 font-bold text-white', compact && 'text-sm')}><TrendingUp className="h-5 w-5 shrink-0" style={{ color: accent ?? 'rgb(var(--ac-500))' }} /><span className="flex min-w-0 flex-1 items-center gap-2 truncate">{title}</span>{badge}</h3>
          <p className="mt-1 font-mono text-xs text-slate-400">Baseline Target: <b className="text-solar-gold">{fmt(baseline)}</b> <span className="mx-1 text-slate-600">|</span> Forecast: <b className={late ? 'text-rose-300' : 'text-emerald-300'}>{fmt(forecast)}</b>{onEditCod ? <> <span className="mx-1 text-slate-600">|</span> <CodText label="Planned COD" date={pcod} color="#f59e0b" onEdit={() => onEditCod('planned')} /></> : plannedCod ? <> <span className="mx-1 text-slate-600">|</span> Planned COD: <b style={{ color: '#f59e0b' }}>{fmt(plannedCod)}</b></> : null}{onEditCod ? <> <span className="mx-1 text-slate-600">|</span> <CodText label="Expected COD" date={expectedCod ?? ''} color={COD} onEdit={() => onEditCod('expected')} /></> : expectedCod ? <> <span className="mx-1 text-slate-600">|</span> Expected COD: <b style={{ color: COD }}>{fmt(expectedCod)}</b></> : null}</p>
        </div>
        {!forcedMode && <div className="flex rounded-lg border border-dark-600 bg-dark-900 p-1">
          {(['week', 'month'] as const).map((k) => (
            <button key={k} onClick={() => setMode(k)} className={clsx('rounded-md px-3 py-1.5 text-sm font-semibold', mode === k ? 'bg-brand-blue text-white' : 'text-slate-400 hover:text-white')}>{k === 'week' ? 'Weekly S-Curve' : 'Monthly S-Curve'}</button>
          ))}
        </div>}
      </div>
      <div className={compact ? 'px-1 pt-3' : 'px-3 pt-4'}>
        <ResponsiveContainer width="100%" height={height}>
          <ComposedChart data={data} margin={{ top: expectedCodLabel ? 40 : plannedEndLabel ? 24 : 8, right: 20, left: -6, bottom: 0 }}>
            <CartesianGrid stroke="#1e283b" strokeDasharray="3 3" />
            <XAxis dataKey="label" stroke="#64748b" fontSize={11} tickLine={false} minTickGap={36} />
            <YAxis stroke="#64748b" fontSize={11} domain={[0, 100]} tickFormatter={(v) => `${v}%`} tickLine={false} width={46} />
            <Tooltip {...tooltipStyle} formatter={(v) => (v == null ? '—' : `${Number(v).toFixed(1)}%`)} />
            <Legend wrapperStyle={{ fontSize: compact ? 11 : 12 }} />
            <Line type="monotone" dataKey="planned" name="Planned Baseline %" stroke={BLUE} strokeWidth={2.5} dot={{ r: mode === 'month' ? 4 : 3, fill: BLUE }} isAnimationActive={anim} animationDuration={1200} animationEasing="ease-out" />
            <Line type="monotone" dataKey="actual" name="Actual Earned %" stroke={GREEN} strokeWidth={2.5} dot={{ r: mode === 'month' ? 4 : 3, fill: GREEN }} connectNulls={false} isAnimationActive={anim} animationDuration={1200} animationEasing="ease-out" />
            <Line type="monotone" dataKey="forecast" name="Forecast %" stroke={ORANGE} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={anim} animationDuration={1200} animationEasing="ease-out" />
            {plannedEndLabel && <ReferenceLine x={plannedEndLabel} stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="6 3" label={(lp: { viewBox?: { x?: number; y?: number } }) => {
              // Text sits beside the line, on the side with room, so it is never cut off at the chart edge.
              const right = data.findIndex((p) => p.label === plannedEndLabel) / Math.max(1, data.length - 1) > 0.5;
              const x = (lp.viewBox?.x ?? 0) + (right ? -6 : 6), y = (lp.viewBox?.y ?? 0) - 8;
              return <text x={x} y={y} textAnchor={right ? 'end' : 'start'} fill="#f59e0b" fontSize={11} fontWeight={700} data-testid="cod-planned" {...editProps('planned')}>{onEditCod && <title>Double-click to change</title>}{`Planned COD ${fmt(pcod)}`}</text>;
            }} />}
            {expectedCodLabel && <ReferenceLine x={expectedCodLabel} stroke={COD} strokeWidth={1.5} strokeDasharray="6 3" label={(lp: { viewBox?: { x?: number; y?: number } }) => {
              // one row above the Planned COD text, so the two labels never sit on each other
              const right = data.findIndex((p) => p.label === expectedCodLabel) / Math.max(1, data.length - 1) > 0.5;
              const x = (lp.viewBox?.x ?? 0) + (right ? -6 : 6), y = (lp.viewBox?.y ?? 0) - 24;
              return <text x={x} y={y} textAnchor={right ? 'end' : 'start'} fill={COD} fontSize={11} fontWeight={700} data-testid="cod-expected" {...editProps('expected')}>{onEditCod && <title>Double-click to change</title>}{`Expected COD ${fmt(expectedCod!)}`}</text>;
            }} />}
            {todayLabel && <ReferenceLine x={todayLabel} stroke="#34d399" strokeDasharray="2 3" label={{ value: 'Today', fill: '#34d399', fontSize: 11, position: 'insideTopRight' }} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className={clsx('grid border-t border-dark-700', compact ? 'grid-cols-4 gap-2 p-3' : 'gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4')}>
        {(compact
          ? [
              { l: 'Planned', v: `${plannedNow.toFixed(2)}%`, c: 'text-blue-300' },
              { l: 'Actual', v: `${actualPct.toFixed(2)}%`, c: 'text-emerald-300' },
              { l: 'Variance', v: `${actualPct - plannedNow > 0 ? '+' : ''}${(actualPct - plannedNow).toFixed(2)}`, c: actualPct - plannedNow < -0.005 ? 'text-rose-300' : 'text-emerald-300' },
              { l: 'Forecast', v: fmt(forecast), c: late ? 'text-rose-300' : 'text-emerald-300' },
            ]
          : [
              { l: 'Interval Precision', v: mode === 'week' ? 'Weekly Tracking' : 'Monthly Tracking', c: 'text-white' },
              { l: 'Checkpoint Periods', v: `${mode === 'week' ? data.filter((p) => p.date && toDate(p.date).getUTCDay() === 0).length : new Set(data.filter((p) => p.date).map((p) => p.date.slice(0, 7))).size} ${mode === 'week' ? 'Weeks' : 'Months'}`, c: 'text-solar-gold' },
              { l: 'Approved Planned (today)', v: `${plannedNow.toFixed(2)}%`, c: 'text-blue-300' },
              { l: 'Verified Actual', v: `${actualPct.toFixed(2)}%`, c: 'text-emerald-300' },
            ]
        ).map((t) => (
          <div key={t.l} className={clsx('rounded-lg border border-dark-700 bg-dark-950/60', compact ? 'px-2 py-1.5 text-center' : 'px-3 py-2.5')}>
            <div className={clsx('text-slate-400', compact ? 'text-[10px] uppercase tracking-wide' : 'text-[11px]')}>{t.l}{compact ? '' : ':'}</div>
            <div className={clsx('font-mono font-bold', compact ? 'text-xs' : 'text-sm', t.c)}>{t.v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
