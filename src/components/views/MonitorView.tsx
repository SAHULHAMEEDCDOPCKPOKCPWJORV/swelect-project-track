'use client';
// Live Activity Monitor: every recorded event (who, when, which project, what changed), updated live.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity as ActivityIcon, ArrowDown, ArrowUp, Bell, CheckCircle2, FileSpreadsheet, FileText, FolderKanban, LogIn, PencilLine, Radio, Search, Users, UserCheck, X } from 'lucide-react';
import { useApp } from '../AppShell';
import { Badge, Button, C, Card, Empty, Input, Modal, Select, Spinner } from '../ui';
import { PageTitle } from '../mkt';
import { api, type MonitorData } from '@/lib/api';
import type { AuditLog } from '@/lib/types';
import { isHistoryOwner } from '@/lib/types';
import { actionLabel, categoryOf, fieldLabel, fmtDate, fmtTime, fmtValue, NOTIFY_TYPES, type NotifyType } from '@/lib/monitor';
import { useMonitorSignal } from '@/lib/monitorLive';

const TYPE_COLOR: Record<NotifyType, string> = {
  login: C.slate, logout: C.slate, project_open: C.blue, project: C.gold, wbs: C.violet, activity_create: C.emerald, activity_edit: C.cyan,
  activity_delete: C.rose, schedule: C.orange, progress: C.amber, completion: C.emerald, admin: '#94a3b8',
};
const typeLabel = (t: NotifyType) => NOTIFY_TYPES.find((x) => x.key === t)?.label ?? t;
/** Role at the time of the event (entries before 19-12-2026 have no recorded role: derived from the account). */
export function roleOf(l: AuditLog): string {
  if (l.actorRole) return l.actorRole;
  const e = (l.userEmail ?? '').toLowerCase();
  return e === 'admin@swelectes.com' ? 'Management (view only)' : e === 'user@swelectes.com' ? 'Site (actuals only)' : e === 'plan@swelectes.com' ? 'Planning (admin)' : l.department ?? '—';
}
const ACCESS_FIELDS = new Set(['signIn', 'projectPassword', 'opened', 'closed', 'monitor', 'history', 'export', 'session', 'photo']);
function details(l: AuditLog): string {
  if (l.fieldName && !ACCESS_FIELDS.has(l.fieldName)) return l.valuesHidden ? `${fieldLabel(l.fieldName)} changed (values hidden: project locked)` : `${fieldLabel(l.fieldName)}: ${fmtValue(l.oldValue)} → ${fmtValue(l.newValue)}`;
  return l.newValue ?? '';
}
const dayIso = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d); // YYYY-MM-DD in India time
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`).toISOString();
const istEnd = (day: string) => new Date(new Date(`${day}T00:00:00+05:30`).getTime() + 86_400_000).toISOString();

type SortKey = 'time' | 'user' | 'project' | 'action';
const PAGE = 50;

export default function MonitorView() {
  const { user, toast, openProject, projects } = useApp();
  const [from, setFrom] = useState(dayIso());
  const [to, setTo] = useState(dayIso());
  const [data, setData] = useState<MonitorData | null>(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ q: '', email: '', project: '', projectId: '', type: '', section: '', activity: '', role: '' });
  const [sort, setSort] = useState<{ k: SortKey; asc: boolean }>({ k: 'time', asc: false });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<AuditLog | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [busyX, setBusyX] = useState<'' | 'xlsx' | 'pdf'>('');
  const first = useRef(true);
  const known = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const r = await api.monitor({ from: istStart(from), to: istEnd(to), initial: first.current });
      first.current = false;
      const ids = new Set(r.logs.map((l) => l.id));
      if (known.current.size) setFresh(new Set([...ids].filter((id) => !known.current.has(id))));
      known.current = ids;
      setData(r); setErr('');
    } catch (e) { setErr((e as Error).message); }
  }, [from, to]);
  useEffect(() => { void load(); }, [load]);
  const includesToday = to >= dayIso();
  const live = useMonitorSignal(true, () => { if (includesToday) void load(); });

  const logs = useMemo(() => data?.logs ?? [], [data]);
  const lists = useMemo(() => {
    const u = (fn: (l: AuditLog) => string | null | undefined) => [...new Set(logs.map(fn).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
    return { emails: u((l) => l.userEmail), projects: u((l) => (l.projectId === 'GLOBAL' ? null : l.projectName)), ids: u((l) => (l.projectId === 'GLOBAL' ? null : l.projectId)), sections: u((l) => l.section), roles: u(roleOf) };
  }, [logs]);
  const view = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    const rows = logs.filter((l) => (!f.email || l.userEmail === f.email) && (!f.project || l.projectName === f.project) && (!f.projectId || l.projectId === f.projectId)
      && (!f.type || categoryOf(l) === f.type) && (!f.section || l.section === f.section) && (!f.activity || (l.activityId ?? '').toLowerCase().includes(f.activity.trim().toLowerCase()))
      && (!f.role || roleOf(l) === f.role)
      && (!q || [l.userEmail, l.projectName, l.projectId, l.section, l.activityId, l.activityName, actionLabel(l.action), l.fieldName, l.oldValue, l.newValue].some((x) => String(x ?? '').toLowerCase().includes(q))));
    const key = (l: AuditLog) => (sort.k === 'time' ? l.timestamp : sort.k === 'user' ? l.userEmail ?? '' : sort.k === 'project' ? l.projectName ?? '' : actionLabel(l.action));
    return rows.sort((a, b) => key(a).localeCompare(key(b)) * (sort.asc ? 1 : -1) || b.timestamp.localeCompare(a.timestamp));
  }, [logs, f, sort]);
  useEffect(() => setPage(0), [f, sort, from, to]);
  const pages = Math.max(1, Math.ceil(view.length / PAGE));
  const shown = view.slice(page * PAGE, page * PAGE + PAGE);
  const filterText = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k === 'q' ? 'search' : k}=${k === 'type' ? typeLabel(v as NotifyType) : v}`).join(', ');

  const exportView = async (kind: 'xlsx' | 'pdf') => {
    setBusyX(kind);
    try {
      const pr = await import('@/lib/pageReports');
      const meta = { from: fmtDate(istStart(from)), to: fmtDate(istStart(to)), generated: `${fmtDate(new Date().toISOString())} ${fmtTime(new Date().toISOString())}`, filters: filterText,
        roleOf, typeOf: (l: AuditLog) => typeLabel(categoryOf(l)), label: actionLabel, dateOf: fmtDate, timeOf: fmtTime, fieldOf: fieldLabel, valueOf: fmtValue };
      const file = `SWELECT_Activity_Monitor_${from}_to_${to}.${kind}`;
      if (kind === 'xlsx') {
        const { newWorkbook, finishWorkbook } = await import('@/lib/exportExcel');
        const wb = await newWorkbook();
        pr.addMonitorSheet(wb, view, meta);
        await finishWorkbook(wb, file);
      } else {
        const { newPdf, finishPdf } = await import('@/lib/pdfKit');
        const s = await newPdf();
        await pr.drawMonitorPdf(s, view.slice(0, 3000), meta);
        finishPdf(s, file);
      }
      await api.monitorExported(kind, view.length, 'monitor').catch(() => undefined);
      toast(`Activity report downloaded as ${kind === 'pdf' ? 'PDF' : 'Excel'}`);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusyX(''); }
  };

  if (err && !data) return <Card><div className="p-2 text-sm text-rose-300">{err}</div></Card>;
  if (!data) return <Spinner label="Loading live activity…" />;
  const s = data.stats;
  const tiles = [
    { label: 'Registered users', value: s.totalUsers, icon: <Users className="h-4 w-4" />, color: C.blue },
    { label: 'Active now', value: s.activeUsers, icon: <UserCheck className="h-4 w-4" />, color: C.emerald, title: s.active.map((a) => `${a.email} · ${a.device ?? ''} · ${fmtTime(a.lastSeenAt)}`).join('\n') || 'No one in the last 10 minutes' },
    { label: 'Total projects', value: s.totalProjects, icon: <FolderKanban className="h-4 w-4" />, color: C.gold },
    { label: "Today's logins", value: s.todayLogins, icon: <LogIn className="h-4 w-4" />, color: C.slate },
    { label: "Today's project changes", value: s.todayProjectChanges, icon: <PencilLine className="h-4 w-4" />, color: C.violet },
    { label: "Today's activity changes", value: s.todayActivityChanges, icon: <ActivityIcon className="h-4 w-4" />, color: C.cyan },
    { label: 'Completed today', value: s.todayCompleted, icon: <CheckCircle2 className="h-4 w-4" />, color: C.emerald },
    { label: 'Unread notifications', value: s.unread ?? '—', icon: <Bell className="h-4 w-4" />, color: C.amber, title: s.unread == null ? `Notifications go only to ${data.recipient.email}` : undefined },
  ];
  const sortBtn = (k: SortKey, label: string) => (
    <button onClick={() => setSort((x) => ({ k, asc: x.k === k ? !x.asc : k !== 'time' }))} className="inline-flex items-center gap-1 hover:text-white">
      {label}{sort.k === k && (sort.asc ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
    </button>
  );
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  return (
    <div className="space-y-5">
      <PageTitle icon={<Radio className="h-5 w-5" />} title="Live Activity Monitor" subtitle={<>Every sign-in, project and activity change, as it happens. Notifications go only to <b className="text-solar-gold">{data.recipient.email}</b>{!data.recipient.configured && <span className="text-rose-300"> (not set up: ask the administrator)</span>}.</>}
        right={<span title={live === 'live' ? 'Updates appear within seconds' : 'Realtime channel unavailable: checking every 60 seconds'} className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${live === 'live' ? 'border-brand-emerald/40 bg-brand-emerald/10 text-emerald-300' : 'border-solar-amber/40 bg-solar-amber/10 text-solar-gold'}`}>
          <span className={`h-2 w-2 rounded-full ${live === 'live' ? 'animate-pulse bg-brand-emerald' : 'bg-solar-gold'}`} />{live === 'live' ? 'Live' : 'Checking every minute'}</span>} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {tiles.map((t) => (
          <div key={t.label} title={t.title} className="rounded-xl border border-dark-700 bg-dark-900/80 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400"><span style={{ color: t.color }}>{t.icon}</span>{t.label}</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-white">{t.value}</div>
          </div>
        ))}
      </div>

      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-end gap-2 border-b border-dark-700 p-3">
          <label className="text-[11px] text-slate-400">From<Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="mt-0.5 block py-1.5 text-xs" /></label>
          <label className="text-[11px] text-slate-400">To<Input type="date" value={to} min={from} max={dayIso()} onChange={(e) => e.target.value && setTo(e.target.value)} className="mt-0.5 block py-1.5 text-xs" /></label>
          <div className="relative min-w-[180px] flex-1"><Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" /><Input placeholder="Search events…" value={f.q} onChange={(e) => set('q')(e.target.value)} className="w-full py-1.5 pl-8 text-xs" /></div>
          <div className="ml-auto flex gap-2">
            {user.canExport && <>
              <Button variant="outline" size="sm" loading={busyX === 'xlsx'} onClick={() => void exportView('xlsx')}><FileSpreadsheet className="h-3.5 w-3.5" />Excel</Button>
              <Button variant="outline" size="sm" loading={busyX === 'pdf'} onClick={() => void exportView('pdf')}><FileText className="h-3.5 w-3.5" />PDF</Button>
            </>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-dark-700 p-3">
          <Select value={f.email} onChange={(e) => set('email')(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All users</option>{lists.emails.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select value={f.role} onChange={(e) => set('role')(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All roles</option>{lists.roles.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select value={f.project} onChange={(e) => set('project')(e.target.value)} className="w-auto max-w-[220px] py-1.5 text-xs"><option value="">All projects</option>{lists.projects.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select value={f.projectId} onChange={(e) => set('projectId')(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All project IDs</option>{lists.ids.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select value={f.type} onChange={(e) => set('type')(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All event types</option>{NOTIFY_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select>
          <Select value={f.section} onChange={(e) => set('section')(e.target.value)} className="w-auto max-w-[200px] py-1.5 text-xs"><option value="">All WBS sections</option>{lists.sections.map((x) => <option key={x}>{x}</option>)}</Select>
          <Input placeholder="Activity ID" value={f.activity} onChange={(e) => set('activity')(e.target.value)} className="w-28 py-1.5 text-xs" />
          {filterText && <Button variant="ghost" size="sm" onClick={() => setF({ q: '', email: '', project: '', projectId: '', type: '', section: '', activity: '', role: '' })}><X className="h-3.5 w-3.5" />Clear</Button>}
          <span className="ml-auto self-center text-xs text-slate-400">{view.length} of {logs.length} events{data.truncated ? ' (newest 5,000 in this range)' : ''}</span>
        </div>
        {!view.length ? <div className="p-6"><Empty icon={<ActivityIcon className="h-6 w-6" />} title="No events" text={logs.length ? 'Nothing matches these filters.' : 'Nothing was recorded in this date range.'} /></div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b border-dark-700 text-left text-[11px] uppercase tracking-wide text-slate-400">
                <th className="px-3 py-2">{sortBtn('time', 'Time')}</th><th className="px-3 py-2">{sortBtn('user', 'User email')}</th><th className="px-3 py-2">{sortBtn('project', 'Project')}</th><th className="px-3 py-2">{sortBtn('action', 'Action')}</th><th className="px-3 py-2">Details</th>
              </tr></thead>
              <tbody>
                {shown.map((l) => {
                  const t = categoryOf(l);
                  return (
                    <tr key={l.id} onClick={() => setOpen(l)} className={`cursor-pointer border-b border-dark-800 hover:bg-dark-800/60 ${fresh.has(l.id) ? 'bg-solar-amber/10' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-300">{fmtTime(l.timestamp)}<div className="text-[10px] text-slate-500">{fmtDate(l.timestamp)}</div></td>
                      <td className="px-3 py-2 text-xs"><div className="text-slate-200">{l.userEmail ?? 'system'}</div><div className="text-[10px] text-slate-500">{roleOf(l)}</div></td>
                      <td className="max-w-[220px] px-3 py-2 text-xs text-slate-300"><div className="truncate">{l.projectId === 'GLOBAL' ? '—' : l.projectName}</div>{l.section && <div className="truncate text-[10px] text-slate-500">{l.section}</div>}</td>
                      <td className="px-3 py-2"><Badge color={TYPE_COLOR[t]}>{actionLabel(l.action)}</Badge></td>
                      <td className="max-w-[380px] px-3 py-2 text-xs text-slate-300">{l.activityId && <span className="mr-1 font-mono text-solar-gold">{l.activityId}</span>}<span className="line-clamp-2">{details(l)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-dark-700 p-3 text-xs text-slate-400">
            <span>Page {page + 1} of {pages}</span>
            <div className="flex gap-2"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</Button></div>
          </div>
        )}
      </Card>

      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? actionLabel(open.action) : ''}>
        {open && (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5">
              {([['Event ID', open.id], ['Date', fmtDate(open.timestamp)], ['Time', fmtTime(open.timestamp)], ['User', open.userEmail ?? 'system'], ['Name', open.actorName ?? '—'], ['Role', roleOf(open)],
                ['Project', open.projectId === 'GLOBAL' ? '—' : `${open.projectName ?? ''} (${open.projectId})`], ['WBS section', open.section ?? '—'], ['Activity', [open.activityId, open.activityName].filter(Boolean).join(' ') || '—'],
                ['Event type', typeLabel(categoryOf(open))]] as [string, string][]).map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-400">{k}</dt><dd className="break-words text-slate-100">{v}</dd></div>)}
            </dl>
            {open.fieldName && !ACCESS_FIELDS.has(open.fieldName) ? (
              <div className="rounded-lg border border-dark-600 bg-dark-900 p-3">
                <div className="mb-2 text-xs font-semibold uppercase text-slate-400">Changed field: {fieldLabel(open.fieldName)}</div>
                {open.valuesHidden ? <div className="text-slate-400">Values hidden: the project is locked in this browser.</div> : (
                  <div className="grid grid-cols-2 gap-3">
                    <div><div className="text-[11px] text-slate-500">Previous</div><div className="font-mono text-rose-300">{fmtValue(open.oldValue)}</div></div>
                    <div><div className="text-[11px] text-slate-500">Updated</div><div className="font-mono text-emerald-300">{fmtValue(open.newValue)}</div></div>
                  </div>
                )}
              </div>
            ) : open.newValue ? <div className="rounded-lg border border-dark-600 bg-dark-900 p-3 text-slate-200">{open.newValue}</div> : null}
            {open.projectId !== 'GLOBAL' && projects.some((p) => p.id === open.projectId) && (
              <Button size="sm" onClick={() => { const id = open.projectId; setOpen(null); openProject(id, 'schedule'); }}>Open project</Button>
            )}
            {!isHistoryOwner(user) && <p className="text-[11px] text-slate-500">Your viewing of this monitor is recorded in Activity History.</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}
