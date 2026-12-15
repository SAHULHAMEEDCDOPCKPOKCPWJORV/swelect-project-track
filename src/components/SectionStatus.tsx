'use client';
// Section-wise status on the Project Dashboard: for every section the completed / ongoing / not-started activities
// (count and share), the section's weighted progress %, a pie chart, and the ongoing activities with their own %.
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Card, C } from './ui';
import { Donut } from './charts';
import { weightsFor } from '@/lib/schedule';
import type { Activity } from '@/lib/types';

const DONE = '#10b981', ON = '#f59e0b', NOT = '#64748b';
const pct = (n: number, t: number) => (t ? Math.round((n / t) * 1000) / 10 : 0);
const fmtP = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`;

interface Row { key: string; total: number; done: Activity[]; ongoing: Activity[]; notStarted: Activity[]; progress: number }

function summarise(key: string, list: Activity[]): Row {
  const w = weightsFor(list);
  const progress = list.length ? list.reduce((x, a, i) => x + (w[i] * Math.min(100, Math.max(0, Number(a.progressPercent) || 0))) / 100, 0) : 0;
  return {
    key, total: list.length, progress: Math.round(progress * 100) / 100,
    done: list.filter((a) => Number(a.progressPercent) >= 100),
    ongoing: list.filter((a) => Number(a.progressPercent) > 0 && Number(a.progressPercent) < 100).sort((a, b) => Number(b.progressPercent) - Number(a.progressPercent)),
    notStarted: list.filter((a) => !(Number(a.progressPercent) > 0)),
  };
}

function Counts({ r }: { r: Row }) {
  const items = [
    { l: 'Completed', n: r.done.length, c: DONE },
    { l: 'Ongoing', n: r.ongoing.length, c: ON },
    { l: 'Not started', n: r.notStarted.length, c: NOT },
  ];
  return (
    <div className="space-y-1.5">
      {items.map((x) => (
        <div key={x.l} data-testid={`count-${x.l}`}>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 text-slate-300"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: x.c }} />{x.l}</span>
            <span className="font-mono"><b className="text-white">{x.n}</b><span className="text-slate-500">/{r.total}</span> <b style={{ color: x.c }}>{fmtP(pct(x.n, r.total))}</b></span>
          </div>
          <div className="mt-0.5 h-1.5 overflow-hidden rounded bg-dark-700"><div className="h-full rounded" style={{ width: `${pct(x.n, r.total)}%`, background: x.c }} /></div>
        </div>
      ))}
    </div>
  );
}

export default function SectionStatus({ activities, sections, colors }: { activities: Activity[]; sections: string[]; colors: Map<string, string> }) {
  const rows = useMemo(() => sections.map((s) => summarise(s, activities.filter((a) => a.section === s))).filter((r) => r.total > 0), [activities, sections]);
  const all = useMemo(() => summarise('All sections', activities), [activities]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const pie = (r: Row) => [
    { name: 'Completed', value: r.done.length, color: DONE },
    { name: 'Ongoing', value: r.ongoing.length, color: ON },
    { name: 'Not started', value: r.notStarted.length, color: NOT },
  ];

  return (
    <Card title="Section Status — Completed / Ongoing / Not Started" subtitle="Activity counts and share per section; the centre of each chart is the section's weighted progress"
      right={<div className="flex items-center gap-3 text-xs text-slate-300">{[['Completed', DONE], ['Ongoing', ON], ['Not started', NOT]].map(([l, c]) => <span key={l} className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm" style={{ background: c }} />{l}</span>)}</div>}>
      <div data-testid="section-status">
        {/* Whole project */}
        <div className="mb-4 grid items-center gap-4 rounded-2xl border border-dark-700 bg-dark-900/60 p-4 md:grid-cols-[220px_1fr]">
          <Donut data={pie(all)} height={190} center={fmtP(all.progress)} sub="progress" />
          <div>
            <div className="mb-2 text-sm font-bold text-white">All sections · {all.total} activities</div>
            <div className="grid gap-3 sm:grid-cols-3">
              {[{ l: 'Completed', n: all.done.length, c: DONE }, { l: 'Ongoing', n: all.ongoing.length, c: ON }, { l: 'Not started', n: all.notStarted.length, c: NOT }].map((x) => (
                <div key={x.l} className="rounded-xl border border-dark-700 bg-dark-850 p-3" style={{ boxShadow: `inset 0 3px 0 ${x.c}` }}>
                  <div className="text-[11px] uppercase tracking-wide text-slate-400">{x.l}</div>
                  <div className="font-mono text-2xl font-extrabold" style={{ color: x.c }}>{x.n}</div>
                  <div className="font-mono text-xs text-slate-300">{fmtP(pct(x.n, all.total))} of activities</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Each section */}
        <div className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((r, i) => {
            const color = colors.get(r.key) ?? C.emerald;
            const isOpen = open.has(r.key);
            return (
              <div key={r.key} data-testid="section-status-card" className="rounded-2xl border p-3" style={{ borderColor: `${color}55`, background: `${color}12` }}>
                <div className="mb-2 flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold text-slate-950" style={{ background: color }}>{i + 1}</span>
                  <span className="truncate text-sm font-bold" style={{ color }} title={r.key}>{r.key}</span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] text-slate-400">{r.total} act.</span>
                </div>
                <div className="grid grid-cols-[130px_1fr] items-center gap-3">
                  <Donut data={pie(r)} height={130} center={fmtP(r.progress)} sub="done" />
                  <Counts r={r} />
                </div>
                <button onClick={() => toggle(r.key)} disabled={!r.ongoing.length} className="mt-2 flex w-full items-center gap-1.5 rounded-lg border border-dark-700 bg-dark-900/60 px-2 py-1.5 text-xs font-semibold text-slate-200 hover:border-solar-amber/50 disabled:opacity-50">
                  {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  Ongoing activities ({r.ongoing.length}){r.ongoing.length ? ` · average ${fmtP(Math.round((r.ongoing.reduce((s, a) => s + Number(a.progressPercent), 0) / r.ongoing.length) * 10) / 10)}` : ''}
                </button>
                {isOpen && (
                  <div className="mt-2 max-h-56 space-y-1.5 overflow-auto pr-1" data-testid="ongoing-list">
                    {r.ongoing.map((a) => (
                      <div key={a.activityId} className="text-xs">
                        <div className="flex items-baseline justify-between gap-2"><span className="truncate text-slate-200" title={a.activityName}>{a.sNo}. {a.activityName}</span><b className="font-mono" style={{ color: ON }}>{fmtP(Number(a.progressPercent))}</b></div>
                        <div className="mt-0.5 h-1.5 overflow-hidden rounded bg-dark-700"><div className="h-full rounded" style={{ width: `${Math.min(100, Number(a.progressPercent))}%`, background: ON }} /></div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
