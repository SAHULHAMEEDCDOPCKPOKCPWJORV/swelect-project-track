'use client';
// Master Schedule heading → "Today's updates": every activity user@ changed today in the open project, with the old
// and new values. Loaded again whenever the schedule changes (own save or another user's, live).
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, History, RefreshCw } from 'lucide-react';
import { useApp } from '../AppShell';
import { Button } from '../ui';
import { api } from '@/lib/api';
import { fmt } from '@/lib/calendar';
import type { UserUpdates } from '@/lib/userUpdates';
import { fieldText, val } from './TodayActivity';

const KEY = 'swelect.userUpdates';
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).toUpperCase();
const shown = (f: string, v: string | null) => (f === 'notApplicable' ? (v === 'true' ? 'NA' : 'Applicable') : val(f, v));

export function useUserUpdates() {
  const { project, activities } = useApp();
  const id = project?.id;
  const [d, setD] = useState<(UserUpdates & { id: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(true);
  const run = useRef(0);
  useEffect(() => { try { setOpen(localStorage.getItem(KEY) !== 'closed'); } catch { /* storage unavailable */ } }, []);
  const toggle = () => setOpen((o) => { try { localStorage.setItem(KEY, o ? 'closed' : 'open'); } catch { /* ignore */ } return !o; });
  const load = () => {
    if (!id) return;
    const n = ++run.current;
    api.userUpdates(id).then((r) => { if (n === run.current) { setD({ ...r, id }); setFailed(false); } }).catch(() => { if (n === run.current) setFailed(true); });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); return () => { run.current++; }; }, [id, activities]);
  return { d: d && d.id === id ? d : null, failed, open, toggle, load };
}
type State = ReturnType<typeof useUserUpdates>;

export function UserUpdatesButton({ s }: { s: State }) {
  const n = s.d?.updates.length;
  return (
    <Button variant="outline" onClick={s.toggle} aria-expanded={s.open} data-testid="updates-button">
      <History className="h-4 w-4" />Today&apos;s Updates
      {n != null && <span className={`rounded-full px-1.5 text-xs font-bold ${n ? 'bg-solar-amber text-white' : 'bg-dark-700 text-slate-300'}`}>{n}</span>}
      {s.open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
    </Button>
  );
}

export function UserUpdatesPanel({ s }: { s: State }) {
  const { d, failed } = s;
  if (!s.open || (!d && !failed)) return null;
  const diff = d?.overall ? Math.round((d.overall.now - d.overall.before) * 100) / 100 : 0;
  return (
    <section className="overflow-hidden rounded-xl border border-dark-700 bg-dark-900" data-testid="updates-panel" aria-label="Today's updates">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-dark-700 px-3 py-2 text-xs">
        <span className="text-sm font-semibold text-white">Updated today by {d?.email ?? 'user@swelectes.com'}</span>
        {d && <span className="font-mono text-slate-400">{fmt(d.date)}</span>}
        {d?.overall && <span className="text-slate-300 sm:ml-auto">Overall progress <b className="ml-1 font-mono text-slate-200">{d.overall.before.toFixed(2)}%</b><ArrowRight className="mx-1 inline h-3 w-3 text-slate-500" /><b className="font-mono text-emerald-300">{d.overall.now.toFixed(2)}%</b> <span className="font-mono text-slate-400">({diff > 0 ? '+' : ''}{diff.toFixed(2)})</span></span>}
      </div>
      {failed ? (
        <p className="flex items-center gap-3 px-3 py-3 text-sm text-slate-300">Today&apos;s updates could not be loaded.<Button size="sm" variant="outline" onClick={s.load}><RefreshCw className="h-3.5 w-3.5" />Try again</Button></p>
      ) : !d!.updates.length ? (
        <p className="px-3 py-3 text-sm text-slate-400">No updates today in this project.</p>
      ) : (
        <div className="max-h-64 overflow-auto">
          <table className="w-full min-w-[720px] text-xs">
            <thead className="sticky top-0 z-10 bg-dark-800 text-left text-slate-300">
              <tr>{['S.No', 'Activity', 'Progress %', 'Other changes', 'Time'].map((h) => <th key={h} className="whitespace-nowrap px-3 py-1.5 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {d!.updates.map((u) => {
                const p = u.fields.find((f) => f.field === 'progressPercent');
                const rest = u.fields.filter((f) => f !== p);
                const step = p ? Math.round(((Number(p.after) || 0) - (Number(p.before) || 0)) * 100) / 100 : 0;
                return (
                  <tr key={u.activityId} className="border-t border-dark-800 align-top" data-testid="updates-row">
                    <td className="px-3 py-1.5 font-mono text-slate-400">{u.sNo}</td>
                    <td className="px-3 py-1.5"><span className="font-semibold text-slate-100">{u.activityName}</span><span className="block text-[11px] text-slate-400">{u.section}</span></td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono">{p ? <><span className="text-slate-300">{shown(p.field, p.before ?? '0')}</span><ArrowRight className="mx-1 inline h-3 w-3 text-slate-500" /><b className="text-emerald-300">{shown(p.field, p.after ?? '0')}</b> <span className={step < 0 ? 'text-rose-300' : 'text-slate-400'}>({step > 0 ? '+' : ''}{step})</span></> : <span className="text-slate-500">—</span>}</td>
                    <td className="px-3 py-1.5 text-slate-300">{rest.length ? <span className="flex flex-wrap gap-x-4 gap-y-0.5">{rest.map((f) => <span key={f.field}><span className="text-slate-400">{fieldText(f.field)}:</span> {shown(f.field, f.before)}<ArrowRight className="mx-1 inline h-3 w-3 text-slate-500" /><b className="text-slate-100">{shown(f.field, f.after)}</b></span>)}</span> : <span className="text-slate-500">—</span>}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-slate-400">{clock(u.at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
