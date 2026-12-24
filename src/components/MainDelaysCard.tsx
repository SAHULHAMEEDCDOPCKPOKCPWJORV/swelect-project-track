'use client';
// Main activity delays: the 8-10 main works of the project that are running late, longest delay first.
import { Card, C } from './ui';
import { fmt } from '@/lib/calendar';
import type { MainDelays } from '@/lib/mainDelays';

export default function MainDelaysCard({ d, scope }: { d: MainDelays; scope?: string }) {
  const max = Math.max(1, d.items[0]?.delayDays ?? 1);
  const colorOf = (days: number) => (days > 30 ? C.rose : days > 10 ? '#f97316' : '#f59e0b');
  return (
    <Card
      title="Main Activity Delays"
      subtitle={`Main works only, from the Master Schedule${scope ? ` · ${scope}` : ''} · delay in working days`}
      right={
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold" data-testid="main-delay-count">
          <span className="rounded-lg px-2.5 py-1 tabular-nums" style={{ background: `${d.delayed ? C.rose : C.emerald}22`, color: d.delayed ? C.rose : C.emerald }}><b className="text-sm">{d.delayed}</b> of {d.total} main activities delayed</span>
          {d.items.length > 0 && d.items.length < d.delayed && <span className="text-slate-400">{d.items.length} main ones shown</span>}
        </div>
      }
    >
      {!d.items.length ? (
        <p className="py-4 text-center text-sm font-semibold text-emerald-300">{d.total ? 'No main activity is delayed.' : 'This schedule has no main activities to show.'}</p>
      ) : (
        <ol className="grid gap-x-8 gap-y-3.5 lg:grid-flow-col lg:grid-cols-2 lg:grid-rows-[repeat(var(--rows),auto)]" style={{ ['--rows' as string]: Math.ceil(d.items.length / 2) }} data-testid="main-delays">
          {d.items.map((x, i) => {
            const color = colorOf(x.delayDays);
            return (
              <li key={x.key} className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-dark-700 text-xs font-bold tabular-nums text-slate-200">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-[13px] font-semibold text-slate-100" title={`${x.name} (${x.section})`}>{x.station && <span className="text-slate-400">{x.station} · </span>}{x.name}</span>
                    <span className="shrink-0 whitespace-nowrap text-sm font-extrabold tabular-nums" style={{ color }}>+{x.delayDays} days</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-dark-700"><div className="sw-grow h-full rounded-full" style={{ width: `${Math.max(3, (x.delayDays / max) * 100)}%`, background: color }} /></div>
                  <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-[11px] tabular-nums text-slate-400">
                    <span>Planned finish {fmt(x.plannedEnd)} · Forecast {fmt(x.forecastEnd)}</span>
                    <span className="font-semibold text-slate-300">{x.started ? `${Math.round(x.progress * 10) / 10}% done` : 'Not started'}{x.critical ? ' · Critical path' : ''}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
