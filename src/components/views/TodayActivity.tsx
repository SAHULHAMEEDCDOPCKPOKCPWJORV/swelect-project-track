'use client';
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarClock, FolderOpen, LogIn, PencilLine, RefreshCw } from 'lucide-react';
import { useApp } from '../AppShell';
import { Badge, Button, C, Card, Input, Segmented, Spinner } from '../ui';
import { api } from '@/lib/api';
import type { AuditLog } from '@/lib/types';
import { fmt, todayIso } from '@/lib/calendar';

type Today = Awaited<ReturnType<typeof api.historyToday>>;
type Kind = 'all' | 'signin' | 'open' | 'change';

const SIGN_IN = new Set(['LOGIN', 'LOGIN_FAILED']);
const OPEN = new Set(['PROJECT_OPENED', 'PROJECT_UNLOCKED', 'PROJECT_UNLOCK_FAILED']);
const kindOf = (l: AuditLog): Exclude<Kind, 'all'> => (SIGN_IN.has(l.action) ? 'signin' : OPEN.has(l.action) ? 'open' : 'change');

const ACTION: Record<string, string> = {
  LOGIN: 'Signed in', LOGIN_FAILED: 'Sign-in failed', PROJECT_OPENED: 'Opened project', PROJECT_UNLOCKED: 'Unlocked project', PROJECT_UNLOCK_FAILED: 'Wrong project password',
  ACTIVITY_UPDATED: 'Changed activity', ACTIVITY_ADDED: 'Added activity', ACTIVITY_DELETED: 'Deleted activity', SCHEDULE_IMPORTED: 'Imported schedule', HOLD_APPLIED: 'Put on hold', HOLD_RELEASED: 'Released hold',
  MANPOWER_UPDATED: 'Entered manpower', MANPOWER_DAY_TOTAL: 'Entered day manpower', PROJECT_UPDATED: 'Changed project details',
};
const actionText = (a: string) => ACTION[a] ?? a.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const actionColor = (l: AuditLog) => (l.action === 'LOGIN_FAILED' || l.action === 'PROJECT_UNLOCK_FAILED' || l.action.endsWith('DELETED') ? C.rose : SIGN_IN.has(l.action) ? C.slate : OPEN.has(l.action) ? C.blue : l.action.endsWith('ADDED') ? C.emerald : C.cyan);

/** Plain names for the recorded fields. */
const FIELD: Record<string, string> = {
  progressPercent: 'Progress %', actualStartDate: 'Actual start', actualEndDate: 'Actual end', actualDuration: 'Actual duration', plannedStartDate: 'Planned start', plannedEndDate: 'Planned end',
  plannedDuration: 'Planned duration', completedQty: 'Completed qty', quantity: 'Total qty', uom: 'UOM', status: 'Status', remarks: 'Remarks', incharge: 'Incharge', delayReason: 'Delay reason',
  approvedOn: 'Approved on', notApplicable: 'Not applicable (NA)', activityName: 'Activity name', section: 'Section', department: 'Department', progressMode: 'Progress mode', weightage: 'Weightage',
};
export const fieldText = (f?: string | null) => (f ? FIELD[f] ?? f : '');
const isDate = (v?: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const val = (f: string | null | undefined, v: string | null | undefined) => (v == null || v === '' ? '—' : isDate(v) ? fmt(v) : f === 'progressPercent' ? `${v}%` : v);
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const who = (email?: string | null) => (email ?? '').split('@')[0].toUpperCase();
const pct = (n: number | null) => (n == null ? '—' : `${n.toFixed(2)}%`);

export default function TodayActivity() {
  const { toast } = useApp();
  const [d, setD] = useState<Today | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [email, setEmail] = useState('');
  const [day, setDay] = useState(todayIso());
  const isToday = day === todayIso();
  const load = () => { setD(null); api.historyToday(day).then(setD).catch((e) => { toast(e.message, 'err'); setD({ date: '', emails: [], logs: [], progress: [] }); }); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [day]);

  const rows = useMemo(() => (d?.logs ?? []).filter((l) => (kind === 'all' || kindOf(l) === kind) && (!email || l.userEmail === email)), [d, kind, email]);
  if (!d) return <Card title={isToday ? 'Today' : fmt(day)}><Spinner label="Loading today's activity…" /></Card>;

  const per = d.emails.map((e) => {
    const mine = d.logs.filter((l) => l.userEmail === e);
    return {
      email: e,
      signIns: mine.filter((l) => SIGN_IN.has(l.action)),
      opens: mine.filter((l) => OPEN.has(l.action)),
      changes: mine.filter((l) => kindOf(l) === 'change').length,
      progress: d.progress.filter((p) => p.userEmail === e),
    };
  });

  return (
    <Card bodyClass="p-0" title={<span className="flex items-center gap-1.5"><CalendarClock className="h-4 w-4 text-solar-amber" />{isToday ? 'Today' : 'Day'} · {d.date ? fmt(d.date) : ''}</span>}
      subtitle={`Sign-ins, projects opened and every change ${isToday ? 'today' : 'that day'} by ${d.emails.join(' and ')} (India time)`}
      right={<div className="flex items-center gap-2">
        <Input type="date" aria-label="Day" value={day} max={todayIso()} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-auto py-1 text-xs" />
        {!isToday && <Button variant="ghost" size="sm" onClick={() => setDay(todayIso())}>Today</Button>}
        <Button variant="outline" size="sm" onClick={load}><RefreshCw className="h-3.5 w-3.5" />Refresh</Button>
      </div>}>
      {/* One summary per account */}
      <div className="grid grid-cols-1 gap-3 border-b border-dark-700 p-4 lg:grid-cols-2" data-testid="today-summary">
        {per.map((p) => (
          <div key={p.email} className="rounded-xl border border-dark-700 bg-dark-950/40 p-3">
            <div className="mb-2 flex items-center gap-2">
              <Badge color={who(p.email) === 'ADMIN' ? C.gold : C.cyan}>{who(p.email)}</Badge>
              <span className="font-semibold text-white">{p.email}</span>
              <span className="ml-auto text-xs text-slate-400">{p.changes} change{p.changes === 1 ? '' : 's'}</span>
            </div>
            <dl className="grid grid-cols-1 gap-x-3 sm:grid-cols-[7.5rem_minmax(0,1fr)] gap-y-2 text-xs">
              <dt className="flex items-center gap-1 text-slate-400"><LogIn className="h-3.5 w-3.5" />Signed in</dt>
              <dd className="flex flex-wrap gap-1.5">{p.signIns.length ? p.signIns.map((l) => (
                <span key={l.id} className={l.action === 'LOGIN' ? 'rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-emerald-300' : 'rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-rose-300'} title={l.action === 'LOGIN' ? 'Signed in' : 'Sign-in failed'}>{l.action === 'LOGIN' ? '✓' : '✗'} {time(l.timestamp)}</span>
              )) : <span className="text-slate-500">Not signed in {isToday ? 'today' : 'that day'}</span>}</dd>
              <dt className="flex items-center gap-1 text-slate-400"><FolderOpen className="h-3.5 w-3.5" />Projects opened</dt>
              <dd className="space-y-0.5">{p.opens.length ? p.opens.map((l) => (
                <div key={l.id} className="flex gap-2"><span className="w-24 shrink-0 font-mono text-slate-400">{time(l.timestamp)}</span><span className={l.action === 'PROJECT_UNLOCK_FAILED' ? 'text-rose-300' : 'text-slate-200'}>{l.projectName ?? l.projectId}{l.action !== 'PROJECT_OPENED' && <span className="text-slate-500"> · {actionText(l.action).toLowerCase()}</span>}</span></div>
              )) : <span className="text-slate-500">No project opened</span>}</dd>
              <dt className="flex items-center gap-1 text-slate-400"><PencilLine className="h-3.5 w-3.5" />Overall progress</dt>
              <dd>{p.progress.length ? (
                <table className="w-full"><tbody>{p.progress.map((x) => {
                  const delta = x.before != null && x.now != null ? Math.round((x.now - x.before) * 100) / 100 : null;
                  return (
                    <tr key={x.projectId} className="align-top">
                      <td className="py-0.5 pr-2 text-slate-200">{x.projectName}</td>
                      {x.hidden ? <td colSpan={2} className="py-0.5 text-right text-slate-500">🔒 unlock to see</td> : <>
                        <td className="whitespace-nowrap py-0.5 text-right font-mono"><span className="text-rose-300/80">{pct(x.before)}</span><ArrowRight className="mx-1 inline h-3 w-3 text-slate-500" /><span className="text-emerald-300">{pct(x.now)}</span></td>
                        <td className={`w-16 whitespace-nowrap py-0.5 text-right font-mono ${delta == null || delta === 0 ? 'text-slate-500' : delta > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{delta == null ? '' : `${delta > 0 ? '+' : ''}${delta.toFixed(2)}`}</td>
                      </>}
                    </tr>
                  );
                })}</tbody></table>
              ) : <span className="text-slate-500">{isToday ? 'No project changed' : 'Shown for today only'}</span>}</dd>
            </dl>
          </div>
        ))}
      </div>

      {/* Every entry of today, oldest first */}
      <div className="flex flex-wrap items-center gap-2 border-b border-dark-700 px-4 py-3">
        <Segmented value={kind} onChange={setKind} options={[{ value: 'all', label: 'All' }, { value: 'signin', label: 'Sign-ins' }, { value: 'open', label: 'Projects opened' }, { value: 'change', label: 'Changes' }]} />
        <Segmented value={email} onChange={setEmail} options={[{ value: '', label: 'Both' }, ...d.emails.map((e) => ({ value: e, label: who(e) }))]} />
        <span className="ml-auto text-xs text-slate-500">{rows.length} entr{rows.length === 1 ? 'y' : 'ies'}</span>
      </div>
      <div className="max-h-[55vh] overflow-auto">
        <table className="w-full min-w-[1340px] table-fixed text-xs" data-testid="today-table">
          <colgroup><col className="w-[105px]" /><col className="w-[75px]" /><col className="w-[160px]" /><col className="w-[160px]" /><col className="w-[160px]" /><col className="w-[230px]" /><col className="w-[110px]" /><col className="w-[150px]" /><col className="w-[26px]" /><col className="w-[150px]" /></colgroup>
          <thead className="sticky top-0 z-10 bg-dark-800 text-left text-slate-300">
            <tr>{['Time', 'Account', 'What happened', 'Project', 'Section', 'Activity', 'Field', 'Old value', '', 'New value'].map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id} className="border-t border-dark-800 align-top hover:bg-dark-800/50">
                <td className="whitespace-nowrap px-3 py-1.5 font-mono text-slate-400">{time(l.timestamp)}</td>
                <td className="px-3 py-1.5 font-bold" style={{ color: who(l.userEmail) === 'ADMIN' ? C.gold : C.cyan }}>{who(l.userEmail)}</td>
                <td className="px-3 py-1"><Badge color={actionColor(l)}>{actionText(l.action)}</Badge></td>
                <td className="px-3 py-1.5 text-slate-200"><span className="line-clamp-2" title={l.projectName ?? ''}>{l.projectId === 'GLOBAL' ? '—' : l.projectName ?? '—'}</span></td>
                <td className="px-3 py-1.5 text-amber-200/90"><span className="line-clamp-2" title={l.section ?? ''}>{l.section || '—'}</span></td>
                <td className="px-3 py-1.5 text-slate-200"><span className="line-clamp-2" title={l.activityName ?? ''}>{l.activityId && <span className="mr-1 font-mono text-slate-500">{l.activityId}</span>}{l.activityName ?? (kindOf(l) === 'change' ? '' : '—')}</span></td>
                <td className="px-3 py-1.5 text-slate-300">{kindOf(l) === 'change' ? fieldText(l.fieldName) : ''}</td>
                {kindOf(l) !== 'change' ? <td colSpan={3} className="px-3 py-1.5 text-slate-500">{l.action === 'LOGIN_FAILED' ? l.newValue : ''}</td>
                  : l.valuesHidden ? <td colSpan={3} className="px-3 py-1.5 text-slate-500">🔒 Unlock the project to see values</td>
                    : <>
                      <td className="px-3 py-1.5 font-mono text-rose-300/80"><span className="line-clamp-2 break-words" title={l.oldValue ?? ''}>{val(l.fieldName, l.oldValue)}</span></td>
                      <td className="py-1.5 text-center text-slate-500"><ArrowRight className="inline h-3 w-3" /></td>
                      <td className="px-3 py-1.5 font-mono text-emerald-300"><span className="line-clamp-2 break-words" title={l.newValue ?? ''}>{val(l.fieldName, l.newValue)}</span></td>
                    </>}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-500">{isToday ? 'Nothing yet today.' : 'Nothing that day.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
