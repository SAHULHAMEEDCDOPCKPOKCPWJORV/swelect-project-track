'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText, RefreshCw, Search, History } from 'lucide-react';
import { useApp } from '../AppShell';
import { Card, Button, C, DEPT_COLORS, Select, Input, Badge, Spinner, Segmented } from '../ui';
import { api } from '@/lib/api';
import type { AuditLog } from '@/lib/types';
import { isHistoryOwner } from '@/lib/types';
import { todayIso } from '@/lib/calendar';
import { downloadBlob } from '@/lib/excelImport';
import TodayActivity from './TodayActivity';

const ACTION_COLORS: Record<string, string> = {
  ACTIVITY_UPDATED: C.cyan, SCHEDULE_IMPORTED: C.violet, ACTIVITY_ADDED: C.emerald, ACTIVITY_DELETED: C.rose, HOLD_APPLIED: C.amber, HOLD_RELEASED: C.emerald,
  PROJECT_CREATED: C.gold, PROJECT_UPDATED: C.blue, PROJECT_DELETED: C.rose, RESCHEDULED: C.orange, REBASELINED: C.orange, LOGIN: C.slate,
  LOGIN_FAILED: C.rose, PROJECT_OPENED: C.blue, PROJECT_UNLOCKED: C.emerald, PROJECT_UNLOCK_FAILED: C.rose,
};

/** Plain words for each recorded action. */
const ACTION_LABEL: Record<string, string> = {
  LOGIN: 'Signed in', LOGIN_FAILED: 'Sign-in failed', LOGOUT: 'Signed out', SESSION_EXPIRED: 'Session expired', PROJECT_CLOSED: 'Closed project', AUDIT_VIEWED: 'Viewed audit log', AUDIT_EXPORTED: 'Exported audit log', PHOTO_UPLOADED: 'Uploaded site photo', PHOTO_DELETED: 'Deleted site photo', PROJECT_OPENED: 'Opened project', PROJECT_UNLOCKED: 'Unlocked project', PROJECT_UNLOCK_FAILED: 'Wrong project password',
  ACTIVITY_UPDATED: 'Changed activity', ACTIVITY_ADDED: 'Added activity', ACTIVITY_DELETED: 'Deleted activity', ACTIVITIES_UPDATED: 'Changed activities', SCHEDULE_IMPORTED: 'Imported schedule',
  HOLD_APPLIED: 'Put activity on hold', HOLD_RELEASED: 'Released hold', PROJECT_CREATED: 'Created project', PROJECT_UPDATED: 'Changed project details', PROJECT_DELETED: 'Deleted project',
  PROJECT_DELETE_REFUSED: 'Project delete refused', PROJECT_PASSWORD_SET: 'Set project password', PROJECT_PASSWORD_CHANGED: 'Changed project password', PASSWORD_CHANGED: 'Changed account password',
  RESCHEDULED: 'Re-planned schedule', REBASELINED: 'Re-baselined', MANPOWER_UPDATED: 'Entered daily manpower', MANPOWER_PLANNED_SET: 'Set planned manpower', MANPOWER_INCHARGE_SET: 'Set site incharge',
  MANPOWER_SECTIONS_SET: 'Chose manpower sections', PROJECT_VISIBILITY_CHANGED: 'Changed who sees project', USER_UPDATED: 'Changed user', USER_CREATED: 'Created user', ACCESS_CHANGED: 'Changed access',
  CONTRACT_PACKAGE_ADDED: 'Added contractor package', CONTRACT_PACKAGE_CHANGED: 'Changed contractor package', CONTRACT_PACKAGE_DELETED: 'Deleted contractor package',
  CONTRACT_PAYMENT_ADDED: 'Entered contractor payment', CONTRACT_VALUE_SET: 'Entered contractor amount', CONTRACT_PAYMENT_CHANGED: 'Changed contractor payment', CONTRACT_PAYMENT_DELETED: 'Deleted contractor payment',
  CONTRACT_PO_IMPORTED: 'Imported PO report', CONTRACT_PO_LINKED: 'Linked PO to progress', CONTRACT_PO_EDITED: 'Changed PO / invoice', CONTRACT_PO_ADDED: 'Added contract', MANPOWER_DAY_TOTAL: 'Entered day manpower', CONTRACT_PO_DELETED: 'Removed contract',
  BACKUP_CREATED: 'Project backup made', BACKUP_UPLOADED: 'Project backup uploaded', BACKUP_FULL_CREATED: 'Complete backup made', BACKUP_FULL_FAILED: 'Complete backup failed', BACKUP_FULL_DOWNLOADED: 'Complete backup downloaded', BACKUP_FULL_UPLOADED: 'Complete backup uploaded', BACKUP_RESTORED: 'Restored from backup', BACKUP_RESTORE_FAILED: 'Restore failed (rolled back)', BACKUP_SCHEDULE_CHANGED: 'Backup schedule changed',
};
const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

/** Department shown for an entry: user@ → USER, admin@ → ADMIN, everyone else their department. */
function deptOf(l: AuditLog): string {
  const local = (l.userEmail ?? '').split('@')[0].trim().toLowerCase();
  if (local === 'user') return 'USER';
  if (local === 'admin') return 'ADMIN';
  return l.department ?? '—';
}
const deptColor = (d: string) => (d === 'USER' ? C.cyan : d === 'ADMIN' ? C.gold : DEPT_COLORS[d] ?? C.slate);

/** Which password was used, and whether it was right. The password itself is never stored or shown. */
function passwordUsed(l: AuditLog): { text: string; ok: boolean | null } | null {
  switch (l.action) {
    case 'LOGIN': return /google/i.test(l.newValue ?? '') ? { text: 'None – Google sign-in', ok: true } : { text: 'Account password', ok: true };
    case 'LOGIN_FAILED': return { text: l.newValue === 'Wrong account password' ? 'Account password – wrong' : l.newValue || 'Sign-in refused', ok: false };
    case 'PROJECT_UNLOCKED': return { text: 'Project password', ok: true };
    case 'PROJECT_UNLOCK_FAILED': return { text: 'Project password – wrong', ok: false };
    case 'PROJECT_OPENED': return { text: l.newValue || 'Opened', ok: null };
    case 'PASSWORD_CHANGED': return { text: 'Account password changed', ok: null };
    case 'PROJECT_PASSWORD_SET': case 'PROJECT_PASSWORD_CHANGED': return { text: 'Project password set', ok: null };
    default: return null;
  }
}
const ACCESS_FIELDS = new Set(['signIn', 'projectPassword', 'opened', 'closed', 'session', 'monitor', 'history', 'export', 'photo']);

export default function AuditView() {
  const { project, toast, user } = useApp();
  const [scope, setScope] = useState<'project' | 'all'>(project ? 'project' : 'all');
  const firstLoad = useRef(true); // the first load records the visit (for accounts other than the history owner)
  const [logs, setLogs] = useState<AuditLog[] | null>(null);
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [dept, setDept] = useState('');
  const [proj, setProj] = useState('');
  const [who, setWho] = useState('');
  const [sec, setSec] = useState('');

  const load = () => {
    setLogs(null);
    api.history(scope === 'project' ? project?.id : undefined, firstLoad.current).then((r) => { firstLoad.current = false; setLogs(r.logs); }).catch((e) => { toast(e.message, 'err'); setLogs([]); });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [scope, project?.id]);

  const view = useMemo(() => (logs ?? []).filter((l) => (!action || l.action === action) && (!dept || deptOf(l) === dept) && (!proj || l.projectName === proj) && (!who || l.userEmail === who) && (!sec || l.section === sec)
    && (!q || `${l.activityId} ${l.activityName} ${l.section} ${l.userEmail} ${actionLabel(l.action)} ${l.fieldName} ${l.oldValue} ${l.newValue} ${l.projectName}`.toLowerCase().includes(q.toLowerCase()))), [logs, action, dept, proj, who, sec, q]);
  const opts = useMemo(() => {
    const uniq = (f: (l: AuditLog) => string | null | undefined) => [...new Set((logs ?? []).map(f).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
    return { projects: uniq((l) => l.projectName), users: uniq((l) => l.userEmail), sections: uniq((l) => l.section) };
  }, [logs]);

  // choices for the Action and Department filters (most frequent first)
  const filterLists = useMemo(() => {
    const count = (key: (l: AuditLog) => string) => {
      const m: Record<string, number> = {};
      for (const l of logs ?? []) { const k = key(l); m[k] = (m[k] ?? 0) + 1; }
      return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([name]) => ({ name }));
    };
    return { actions: count((l) => l.action), dept: count(deptOf) };
  }, [logs]);

  const exportCsv = () => {
    const head = ['Timestamp', 'Email used', 'Department', 'What happened', 'Password used', 'Project', 'Section', 'Activity ID', 'Activity', 'Field', 'Old value', 'New value'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = view.map((l) => { const pw = passwordUsed(l); const acc = ACCESS_FIELDS.has(l.fieldName ?? ''); return [new Date(l.timestamp).toLocaleString('en-IN'), l.userEmail, deptOf(l), actionLabel(l.action), pw ? `${pw.text}${pw.ok === true ? ' (correct)' : ''}` : '', l.projectName, l.section, l.activityId, l.activityName, acc ? '' : l.fieldName, acc ? '' : l.oldValue, acc ? '' : l.newValue].map(esc).join(','); });
    downloadBlob([head.join(','), ...rows].join('\n'), `swelect_audit_${todayIso()}.csv`, 'text/csv');
    void api.monitorExported('csv', view.length, 'history').catch(() => undefined);
  };

  const [busyX, setBusyX] = useState<'' | 'xlsx' | 'pdf'>('');
  /** Excel / PDF of the entries shown (filters applied). */
  const exportView = async (kind: 'xlsx' | 'pdf') => {
    setBusyX(kind);
    try {
      const pr = await import('@/lib/pageReports');
      const file = `SWELECT_Activity_History_${todayIso()}.${kind}`;
      if (kind === 'xlsx') {
        const { newWorkbook, finishWorkbook } = await import('@/lib/exportExcel');
        const wb = await newWorkbook();
        pr.addAuditSheet(wb, view, actionLabel);
        await finishWorkbook(wb, file);
      } else {
        const { newPdf, finishPdf } = await import('@/lib/pdfKit');
        const s = await newPdf();
        await pr.drawAuditPdf(s, view.slice(0, 3000), actionLabel, todayIso(), scope === 'project' && project ? project.name : 'All activity');
        finishPdf(s, file);
      }
      await api.monitorExported(kind, view.length, 'history').catch(() => undefined);
      toast(`Activity History downloaded as ${kind === 'pdf' ? 'PDF' : 'Excel'}`);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusyX(''); }
  };

  if (!logs) return <Spinner label="Loading audit trail…" />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={scope} onChange={setScope} options={[...(project ? [{ value: 'project' as const, label: `This project` }] : []), { value: 'all' as const, label: 'All activity' }]} />
        <span className="text-sm text-slate-400">{logs.length} audit entries</span>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="h-3.5 w-3.5" />Refresh</Button>
          <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-3.5 w-3.5" />CSV</Button>
          <Button variant="outline" size="sm" loading={busyX === 'xlsx'} onClick={() => void exportView('xlsx')}><FileSpreadsheet className="h-3.5 w-3.5" />Excel</Button>
          <Button variant="outline" size="sm" loading={busyX === 'pdf'} onClick={() => void exportView('pdf')}><FileText className="h-3.5 w-3.5" />PDF</Button>
        </div>
      </div>

      <TodayActivity />

      <Card bodyClass="p-0" title={<span className="flex items-center gap-1.5"><History className="h-4 w-4 text-solar-amber" />Permanent Audit Trail</span>} subtitle={`Who signed in (email), which password was used, which project was opened, and every section and activity change with old and new value${isHistoryOwner(user) ? ` – your own (${user.email}) sign-ins and project opens are not listed; every change you make is` : ''}`}>
        <div className="flex flex-wrap gap-2 border-b border-dark-700 px-4 py-3">
          <div className="relative w-56"><Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="py-1.5 pl-8 text-xs" /></div>
          <Select value={who} onChange={(e) => setWho(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All emails</option>{opts.users.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select value={proj} onChange={(e) => setProj(e.target.value)} className="w-auto max-w-[220px] py-1.5 text-xs"><option value="">All projects</option>{opts.projects.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select value={sec} onChange={(e) => setSec(e.target.value)} className="w-auto max-w-[220px] py-1.5 text-xs"><option value="">All sections</option>{opts.sections.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select value={action} onChange={(e) => setAction(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All actions</option>{filterLists.actions.map((a) => <option key={a.name} value={a.name}>{actionLabel(a.name)}</option>)}</Select>
          <Select value={dept} onChange={(e) => setDept(e.target.value)} className="w-auto py-1.5 text-xs"><option value="">All departments</option>{filterLists.dept.map((d) => <option key={d.name}>{d.name}</option>)}</Select>
          <span className="self-center text-xs text-slate-500">{view.length} shown</span>
        </div>
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full min-w-[1600px] text-xs">
            <thead className="sticky top-0 z-10 bg-dark-800 text-left text-slate-300">
              <tr>{['Date & time', 'Email used', 'Dept', 'What happened', 'Password used', 'Project', 'Section', 'Activity', 'Field', 'Old value', 'New value'].map((h) => <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {view.slice(0, 1000).map((l) => {
                const pw = passwordUsed(l);
                const acc = ACCESS_FIELDS.has(l.fieldName ?? '');
                const d = deptOf(l);
                return (
                  <tr key={l.id} className="border-t border-dark-800 align-top hover:bg-dark-800/50">
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-slate-400">{new Date(l.timestamp).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-semibold text-white">{l.userEmail ?? 'system'}</td>
                    <td className="px-3 py-1.5 font-bold" style={{ color: deptColor(d) }}>{d}</td>
                    <td className="whitespace-nowrap px-3 py-1"><Badge color={ACTION_COLORS[l.action] ?? C.slate}>{actionLabel(l.action)}</Badge></td>
                    <td className="whitespace-nowrap px-3 py-1.5">{pw ? <span className={pw.ok === false ? 'font-semibold text-rose-300' : pw.ok ? 'text-emerald-300' : 'text-slate-300'}>{pw.ok === true ? '✓ ' : pw.ok === false ? '✗ ' : ''}{pw.text}</span> : <span className="text-slate-600">—</span>}</td>
                    <td className="min-w-[170px] max-w-[230px] px-3 py-1.5 text-slate-200" title={l.projectName ?? ''}><span className="line-clamp-2">{l.projectName ?? (l.projectId === 'GLOBAL' ? '—' : l.projectId)}</span></td>
                    <td className="min-w-[170px] max-w-[230px] px-3 py-1.5 text-amber-200/90" title={l.section ?? ''}><span className="line-clamp-2">{l.section || (l.activityId ? '—' : '')}</span></td>
                    <td className="min-w-[200px] max-w-[260px] px-3 py-1.5 text-slate-200" title={l.activityName ?? ''}><span className="line-clamp-2">{l.activityId && <span className="mr-1 font-mono text-slate-500">{l.activityId}</span>}{l.activityName}</span></td>
                    <td className="px-3 py-1.5 font-mono text-slate-400">{acc ? '' : l.fieldName}</td>
                    {l.valuesHidden ? (
                      <td colSpan={2} className="whitespace-nowrap px-3 py-1.5 text-slate-500" title="Unlock this project with its project password to see the old and new values">🔒 Unlock the project to see values</td>
                    ) : (<>
                      <td className="max-w-[180px] truncate px-3 py-1.5 text-rose-300/80" title={l.oldValue ?? ''}>{acc ? '' : l.oldValue}</td>
                      <td className="max-w-[220px] truncate px-3 py-1.5 text-emerald-300" title={l.newValue ?? ''}>{acc ? '' : l.newValue}</td>
                    </>)}
                  </tr>
                );
              })}
              {!view.length && <tr><td colSpan={11} className="px-3 py-8 text-center text-slate-500">No audit entries yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
