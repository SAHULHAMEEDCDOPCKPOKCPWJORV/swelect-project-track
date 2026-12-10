'use client';
// Backup & Restore Management: complete application backups (every table, files, configuration, reports),
// encrypted downloads, verification, restore with preview, and the automatic schedule.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import {
  AlertTriangle, ArchiveRestore, CalendarClock, CheckCircle2, CloudDownload, Database, Download, FileArchive, FileUp,
  FolderKanban, HardDrive, History, Info, KeyRound, Layers, Loader2, RotateCcw, Save, ShieldCheck, Table2, XCircle,
} from 'lucide-react';
import { useApp } from '../AppShell';
import { Button, Card, Modal } from '../ui';
import { api } from '@/lib/api';
import {
  SCOPES, type BackupDashboard, type BackupJob, type BackupSchedule, type BackupScope, type FullBackupMeta,
  type RestoreMode, type RestorePreview,
} from '@/lib/fullBackupTypes';

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : '—');
const size = (b: number) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const n = (v: number) => v.toLocaleString('en-IN');
const TRIGGER: Record<string, { label: string; cls: string }> = {
  manual: { label: 'Manual', cls: 'border-blue-400/40 bg-blue-500/10 text-blue-300' },
  daily: { label: 'Daily', cls: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' },
  weekly: { label: 'Weekly', cls: 'border-teal-400/40 bg-teal-500/10 text-teal-300' },
  monthly: { label: 'Monthly', cls: 'border-cyan-400/40 bg-cyan-500/10 text-cyan-300' },
  'pre-restore': { label: 'Before restore', cls: 'border-amber-400/40 bg-amber-500/10 text-amber-300' },
  uploaded: { label: 'Uploaded file', cls: 'border-violet-400/40 bg-violet-500/10 text-violet-300' },
};
const MODE_LABEL: Record<RestoreMode, { t: string; d: string }> = {
  complete: { t: 'Complete application', d: 'Every table back to the backup. Accounts are never removed and passwords never changed; history is only added to.' },
  project: { t: 'One project', d: 'The project, its activities, manpower, contracts, POs and payments. Other projects are not touched.' },
  tables: { t: 'Selected tables', d: 'Only the tables you tick.' },
  configuration: { t: 'Configuration', d: 'Settings, roles & permissions, holiday calendars.' },
  documents: { t: 'Documents & attachments', d: 'Uploaded files that are missing now. Existing files are never overwritten.' },
};
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function download(id: string) {
  const a = document.createElement('a');
  a.href = `/api/backups/full/${encodeURIComponent(id)}`;
  a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
}

function Tile({ icon, label, value, sub, tone = '#3b82f6', status }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; tone?: string; status?: 'ok' | 'bad' | 'none' }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-dark-700 bg-dark-850 p-3.5" style={{ boxShadow: `inset 0 3px 0 ${tone}` }}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: `${tone}22`, color: tone }}>{icon}</span>
      <div className="min-w-0">
        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
        <div className={clsx('truncate font-mono text-[17px] font-bold', status === 'bad' ? 'text-red-300' : status === 'ok' ? 'text-emerald-300' : 'text-white')}>{value}</div>
        {sub && <div className="truncate text-[11px] text-slate-400">{sub}</div>}
      </div>
    </div>
  );
}

function ProgressBar({ job }: { job: BackupJob }) {
  const failed = job.status === 'failed';
  return (
    <div className={clsx('rounded-xl border p-3', failed ? 'border-red-400/40 bg-red-500/10' : job.status === 'done' ? 'border-emerald-400/40 bg-emerald-500/10' : 'border-blue-400/30 bg-blue-500/5')}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex min-w-0 items-center gap-2 font-semibold text-slate-100">
          {job.status === 'running' ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-300" /> : failed ? <XCircle className="h-4 w-4 shrink-0 text-red-300" /> : <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />}
          <span className="truncate">{job.kind === 'restore' ? 'Restore' : 'Backup'}: {job.stage}</span>
        </span>
        <span className="font-mono font-bold text-slate-100">{job.pct}%</span>
      </div>
      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-dark-700">
        <div className={clsx('h-full rounded-full transition-all duration-500', failed ? 'bg-red-400' : job.status === 'done' ? 'bg-emerald-400' : 'bg-blue-400')} style={{ width: `${Math.max(2, job.pct)}%` }} />
      </div>
      {failed && job.error && <p className="mt-2 text-xs text-red-200">{job.error}</p>}
    </div>
  );
}

export default function BackupManagement() {
  const { toast, reloadProjects, reloadProject } = useApp();
  const [d, setD] = useState<BackupDashboard | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [job, setJob] = useState<BackupJob | null>(null);
  const [scope, setScope] = useState<BackupScope>('full');
  const [projectId, setProjectId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [details, setDetails] = useState<FullBackupMeta | null>(null);
  const [restoreOf, setRestoreOf] = useState<FullBackupMeta | null>(null);
  const [sched, setSched] = useState<BackupSchedule | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try { const r = await api.fullBackups(); setD(r); setSched(r.schedule); setErr(''); if (r.job?.status === 'running') setJob(r.job); } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { void load(); return () => { if (poll.current) clearInterval(poll.current); }; }, [load]);

  const startPolling = () => {
    if (poll.current) clearInterval(poll.current);
    poll.current = setInterval(async () => { try { const r = await api.fullBackupJob(); if (r.job) setJob(r.job); } catch { /* keep the last state */ } }, 1000);
  };
  const stopPolling = () => { if (poll.current) clearInterval(poll.current); poll.current = null; };

  const create = async (thenDownload: boolean) => {
    if (scope === 'project' && !projectId) { toast('Choose the project to back up', 'err'); return; }
    setBusy(thenDownload ? 'download' : 'create');
    setJob({ id: '', kind: 'backup', status: 'running', pct: 0, stage: 'Starting', startedAt: new Date().toISOString(), by: '' });
    startPolling();
    try {
      const sc = SCOPES.find((s) => s.id === scope)!;
      const r = await api.createFullBackup({ scope, projectId: scope === 'project' ? projectId : undefined, from: sc.dateRange && from ? from : undefined, to: sc.dateRange && to ? to : undefined });
      stopPolling();
      const okay = r.backup.summary.status === 'verified';
      setJob({ id: '', kind: 'backup', status: okay ? 'done' : 'failed', pct: 100, stage: okay ? `Verified · ${n(r.backup.summary.records)} records · ${size(r.backup.sizeBytes)}` : 'Finished with problems — see Details', startedAt: '', by: '', error: okay ? undefined : r.backup.summary.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('; ') });
      toast(okay ? 'Backup made and verified' : 'Backup made, but a check failed — do not rely on it', okay ? undefined : 'err');
      if (thenDownload) download(r.backup.id);
      await load();
    } catch (e) {
      stopPolling();
      setJob((j) => ({ ...(j ?? { id: '', kind: 'backup', startedAt: '', by: '' }), status: 'failed', pct: j?.pct ?? 0, stage: 'Failed', error: (e as Error).message }));
      toast((e as Error).message, 'err');
    } finally { setBusy(''); }
  };

  const upload = async (f: File) => {
    if (f.size > 4 * 1048576) { toast('Files over 4 MB cannot be uploaded here; restore it from the backup history instead.', 'err'); return; }
    setBusy('upload');
    try {
      const r = await api.uploadFullBackup(f);
      toast(r.backup.summary.status === 'verified' ? 'Backup file checked: every file present and unchanged. You can restore from it now.' : 'Backup file added, but some checks failed — see Details', r.backup.summary.status === 'verified' ? undefined : 'err');
      await load();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };

  const saveSchedule = async () => {
    if (!sched) return;
    setBusy('schedule');
    try { const r = await api.saveBackupSchedule(sched); setSched(r.schedule); toast('Backup schedule saved'); await load(); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };

  if (err) return <Card title="Backup & Restore Management"><p className="text-sm text-red-300">{err}</p></Card>;
  if (!d) return <div className="flex items-center justify-center gap-2 rounded-2xl border border-dark-700 bg-dark-850 p-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" />Reading the database…</div>;

  const last = d.backups[0];
  const lastOk = d.lastSuccess;
  const lastFailed = last && last.summary.status === 'failed';
  const sc = SCOPES.find((s) => s.id === scope)!;
  const canBackup = d.available && d.keyConfigured && !busy && job?.status !== 'running';

  return (
    <div className="space-y-5">
      <input ref={file} type="file" accept=".enc,.swbk,application/octet-stream" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />

      {!d.available && <div className="flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"><Info className="mt-0.5 h-4 w-4 shrink-0" />Complete backups work with the live database only (this is the demo copy).</div>}
      {d.available && !d.keyConfigured && <div className="flex items-start gap-2 rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"><KeyRound className="mt-0.5 h-4 w-4 shrink-0" />The backup encryption key is not set up on the server (BACKUP_ENCRYPTION_KEY), so complete backups cannot be made yet.</div>}

      {/* status */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <Tile icon={<Table2 className="h-5 w-5" />} label="Database tables" value={n(d.live.tables)} sub="found automatically" tone="#3b82f6" />
        <Tile icon={<Database className="h-5 w-5" />} label="Database records" value={n(d.live.records)} sub={`${size(d.live.databaseBytes)} on disk`} tone="#6366f1" />
        <Tile icon={<FolderKanban className="h-5 w-5" />} label="Projects" value={n(d.live.projects)} sub={lastOk ? `${lastOk.summary.projects} in last good backup` : 'not backed up yet'} tone="#10b981" />
        <Tile icon={<FileArchive className="h-5 w-5" />} label="Uploaded files" value={n(d.live.files)} sub={d.live.files ? size(d.live.fileBytes) : 'reports are generated, not stored'} tone="#a78bfa" />
        <Tile icon={<HardDrive className="h-5 w-5" />} label="Total backup size" value={size(d.totalBackupBytes)} sub={`${d.backups.length} complete backups kept`} tone="#f59e0b" />
        <Tile icon={<History className="h-5 w-5" />} label="Last successful backup" value={lastOk ? when(lastOk.createdAt) : 'None yet'} sub={lastOk ? `${TRIGGER[lastOk.summary.trigger]?.label ?? lastOk.summary.trigger} · ${size(lastOk.sizeBytes)}` : 'make the first one below'} tone="#14b8a6" />
        <Tile icon={job?.status === 'running' ? <Loader2 className="h-5 w-5 animate-spin" /> : lastFailed ? <AlertTriangle className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />} label="Backup status"
          value={job?.status === 'running' ? `Running ${job.pct}%` : !last ? 'No backups' : lastFailed ? 'Last backup failed' : 'Healthy'} status={job?.status === 'running' ? 'none' : !last ? 'none' : lastFailed ? 'bad' : 'ok'}
          sub={job?.status === 'running' ? job.stage : last ? `last run ${when(last.createdAt)}` : ''} tone={lastFailed ? '#ef4444' : '#22c55e'} />
        <Tile icon={<CheckCircle2 className="h-5 w-5" />} label="Verification" value={last ? `${last.summary.checks.filter((c) => c.ok).length} / ${last.summary.checks.length} checks` : '—'} status={!last ? 'none' : last.summary.status === 'verified' ? 'ok' : 'bad'} sub={last ? (last.summary.status === 'verified' ? 'counts, files and checksums match' : 'see Details') : ''} tone="#22c55e" />
        <Tile icon={<CalendarClock className="h-5 w-5" />} label="Automatic backups" value={[d.schedule.daily && 'Daily', d.schedule.weekly && 'Weekly', d.schedule.monthly && 'Monthly'].filter(Boolean).join(' · ') || 'Off'} sub="06:00 IST, encrypted, verified" tone="#0ea5e9" />
        <Tile icon={<KeyRound className="h-5 w-5" />} label="Encryption" value={d.keyConfigured ? 'AES-256' : 'Not set up'} status={d.keyConfigured ? 'ok' : 'bad'} sub="files open only with the server key" tone={d.keyConfigured ? '#22c55e' : '#ef4444'} />
      </div>

      {/* create / download */}
      <Card title="Create a backup" subtitle="Every table is found automatically and checked record-for-record. Passwords and secrets are never included. The file is an encrypted ZIP."
        right={<Button variant="outline" disabled={!d.available || !!busy} onClick={() => file.current?.click()}>{busy === 'upload' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}Upload backup file</Button>}>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {SCOPES.map((s) => (
            <button key={s.id} type="button" onClick={() => setScope(s.id)} className={clsx('rounded-xl border px-3 py-2.5 text-left transition', scope === s.id ? 'border-brand-400/60 bg-brand-500/10 ring-1 ring-brand-400/40' : 'border-dark-700 bg-dark-900/40 hover:border-dark-500')}>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Layers className={clsx('h-4 w-4', scope === s.id ? 'text-brand-300' : 'text-slate-500')} />{s.label}</div>
              <div className="mt-0.5 text-xs text-slate-400">{s.note}</div>
            </button>
          ))}
        </div>
        {(scope === 'project' || sc.dateRange) && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            {scope === 'project' && (
              <label className="text-xs text-slate-400">Project
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="mt-1 block w-72 rounded-lg border border-dark-600 bg-dark-900 px-2.5 py-2 text-sm text-slate-100">
                  <option value="">Choose…</option>
                  {d.projects.map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} · ` : ''}{p.name}</option>)}
                </select>
              </label>
            )}
            {sc.dateRange && (<>
              <label className="text-xs text-slate-400">From (optional)<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block rounded-lg border border-dark-600 bg-dark-900 px-2.5 py-1.5 text-sm text-slate-100" /></label>
              <label className="text-xs text-slate-400">To (optional)<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 block rounded-lg border border-dark-600 bg-dark-900 px-2.5 py-1.5 text-sm text-slate-100" /></label>
              <span className="pb-2 text-[11px] text-slate-500">Dates limit dated records (history, manpower days, payments, news). A date-limited backup cannot be used for a complete restore.</span>
            </>)}
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" disabled={!canBackup} onClick={() => void create(true)}
            className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-5 py-3 text-sm font-extrabold uppercase tracking-wide text-white shadow-lg shadow-emerald-900/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
            {busy === 'download' ? <Loader2 className="h-5 w-5 animate-spin" /> : <CloudDownload className="h-5 w-5" />}
            {scope === 'full' ? 'Download complete backup' : `Download ${sc.label.toLowerCase()}`}
          </button>
          <Button variant="outline" disabled={!canBackup} onClick={() => void create(false)}>{busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Make backup only (keep in history)</Button>
        </div>
        {job && <div className="mt-4"><ProgressBar job={job} />{job.status === 'failed' && <Button className="mt-2" variant="outline" disabled={!canBackup} onClick={() => void create(false)}><RotateCcw className="h-4 w-4" />Try again</Button>}</div>}
      </Card>

      {/* history */}
      <Card title="Backup history" subtitle="Complete backups kept inside the app. Download them to keep a copy somewhere else (another drive or cloud folder)." bodyClass="p-0">
        {!d.backups.length ? <div className="p-10 text-center text-slate-400">No complete backups yet.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="bg-dark-900/60 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3">Date &amp; time (IST)</th><th className="px-3">Type</th><th className="px-3">Contents</th><th className="px-3">Verification</th><th className="px-3 text-right">Size</th><th className="px-3">By</th><th className="px-4 text-right">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-dark-800">
                {d.backups.map((b) => {
                  const t = TRIGGER[b.summary.trigger] ?? { label: b.summary.trigger, cls: 'border-dark-600 text-slate-300' };
                  const good = b.summary.status === 'verified';
                  return (
                    <tr key={b.id} className="hover:bg-dark-800/40">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-slate-100">{when(b.createdAt)}</td>
                      <td className="px-3"><span className={clsx('whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-bold', t.cls)}>{t.label}</span></td>
                      <td className="px-3 py-2">
                        <div className="text-xs font-semibold text-slate-200">{SCOPES.find((s) => s.id === b.summary.scope)?.label ?? b.summary.scope}{b.summary.options.projectName ? ` · ${b.summary.options.projectName}` : ''}{b.summary.options.from || b.summary.options.to ? ` · ${b.summary.options.from ?? '…'} → ${b.summary.options.to ?? '…'}` : ''}</div>
                        <div className="font-mono text-[11px] text-slate-400">{b.summary.tables} tables · {n(b.summary.records)} records{b.summary.documents ? ` · ${b.summary.documents} files` : ''}</div>
                      </td>
                      <td className="px-3"><button onClick={() => setDetails(b)} className={clsx('flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-bold', good ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' : 'border-red-400/40 bg-red-500/10 text-red-300')}>{good ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}{good ? 'Verified' : 'Failed'}</button></td>
                      <td className="whitespace-nowrap px-3 text-right font-mono text-slate-400">{size(b.sizeBytes)}</td>
                      <td className="max-w-[130px] truncate px-3 text-xs text-slate-400" title={b.createdBy}>{b.createdBy}</td>
                      <td className="px-4">
                        <div className="flex justify-end gap-2">
                          <button onClick={() => download(b.id)} className="flex items-center gap-1.5 rounded-lg border border-dark-600 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-dark-800"><Download className="h-3.5 w-3.5" />Download</button>
                          <button disabled={!good || !!busy} onClick={() => setRestoreOf(b)} className="flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"><ArchiveRestore className="h-3.5 w-3.5" />Restore…</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* schedule */}
      {sched && (
        <Card title="Automatic backups" subtitle="Complete, encrypted and verified, made by the daily job at about 06:00 IST. On the 1st of the month the monthly one is made; on the chosen weekday the weekly one; on other days the daily one.">
          <div className="grid gap-3 md:grid-cols-4">
            {([['daily', 'Daily', 'keepDaily'], ['weekly', 'Weekly', 'keepWeekly'], ['monthly', 'Monthly', 'keepMonthly']] as const).map(([k, label, keep]) => (
              <div key={k} className="rounded-xl border border-dark-700 bg-dark-900/40 p-3">
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-100"><input type="checkbox" checked={sched[k]} onChange={(e) => setSched({ ...sched, [k]: e.target.checked })} className="h-4 w-4 accent-emerald-500" />{label}</label>
                {k === 'weekly' && <select value={sched.weekday} onChange={(e) => setSched({ ...sched, weekday: Number(e.target.value) })} className="mt-2 w-full rounded-lg border border-dark-600 bg-dark-900 px-2 py-1.5 text-xs text-slate-100">{WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}</select>}
                <label className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-400">Keep newest<input type="number" min={1} max={60} value={sched[keep]} onChange={(e) => setSched({ ...sched, [keep]: Number(e.target.value) })} className="w-16 rounded-lg border border-dark-600 bg-dark-900 px-2 py-1 text-right font-mono text-slate-100" /></label>
              </div>
            ))}
            <div className="rounded-xl border border-dark-700 bg-dark-900/40 p-3">
              <div className="text-sm font-semibold text-slate-100">Manual backups</div>
              <label className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-400">Keep newest<input type="number" min={1} max={50} value={sched.keepManual} onChange={(e) => setSched({ ...sched, keepManual: Number(e.target.value) })} className="w-16 rounded-lg border border-dark-600 bg-dark-900 px-2 py-1 text-right font-mono text-slate-100" /></label>
              <p className="mt-2 text-[11px] text-slate-500">Before-restore and uploaded backups: newest 5 kept.</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-1.5 text-xs text-slate-400"><Info className="h-3.5 w-3.5" />Backups are kept in the app&apos;s database. For a copy outside it, download a backup regularly and keep it on another drive or cloud folder.</p>
            <Button disabled={!!busy || !d.available} onClick={() => void saveSchedule()}>{busy === 'schedule' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save schedule</Button>
          </div>
        </Card>
      )}

      <DetailsModal b={details} onClose={() => setDetails(null)} />
      {restoreOf && <RestoreModal b={restoreOf} projects={d.projects} onClose={() => setRestoreOf(null)} onDone={async () => { await load(); await reloadProjects(); await reloadProject().catch(() => undefined); }} />}
    </div>
  );
}

function DetailsModal({ b, onClose }: { b: FullBackupMeta | null; onClose: () => void }) {
  return (
    <Modal open={!!b} onClose={onClose} title={b ? `Backup ${b.id}` : ''} wide>
      {b && (
        <div className="space-y-3 text-sm">
          <div className="grid gap-2 sm:grid-cols-3">
            {[['Made', when(b.createdAt)], ['By', b.createdBy], ['Took', b.summary.seconds ? `${b.summary.seconds} s` : '—'], ['Tables', `${b.summary.tables} (${b.summary.tablesWithRows} with rows)`], ['Records', n(b.summary.records)], ['Files in archive', n(b.summary.files)], ['Projects', String(b.summary.projects)], ['Uploaded files', String(b.summary.documents)], ['Size', `${size(b.sizeBytes)} encrypted`]].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-dark-700 bg-dark-900/40 px-3 py-2"><div className="text-[10.5px] uppercase tracking-wider text-slate-500">{k}</div><div className="truncate font-mono text-slate-100" title={v}>{v}</div></div>
            ))}
          </div>
          <div className="rounded-xl border border-dark-700">
            {b.summary.checks.map((c) => (
              <div key={c.name} className="flex items-start gap-2 border-b border-dark-800 px-3 py-2 last:border-0">
                {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />}
                <div><div className="font-semibold text-slate-100">{c.name}</div><div className="text-xs text-slate-400">{c.detail}</div></div>
              </div>
            ))}
          </div>
          <p className="break-all font-mono text-[11px] text-slate-500">SHA-256 {b.summary.sha256}</p>
          <p className="text-xs text-slate-400">Can be used for: {b.summary.restorable.map((m) => MODE_LABEL[m].t).join(', ')}.</p>
        </div>
      )}
    </Modal>
  );
}

function RestoreModal({ b, projects, onClose, onDone }: { b: FullBackupMeta; projects: { id: string; name: string; code: string }[]; onClose: () => void; onDone: () => Promise<void> }) {
  const { toast } = useApp();
  const [mode, setMode] = useState<RestoreMode>(b.summary.restorable[0]);
  const [projectId, setProjectId] = useState(b.summary.options.projectId ?? '');
  const [tables, setTables] = useState<string[]>([]);
  const allTables = (b.summary.tableNames ?? []).filter((t) => !['swelect_backups', 'swelect_restore_stage', 'swelect_rate_limits'].includes(t));
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState('');
  const [job, setJob] = useState<BackupJob | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => { setPreview(null); setConfirm(''); }, [mode, projectId, tables]);

  const projectChoices = useMemo(() => projects, [projects]);
  const sel = { id: b.id, mode, projectId: mode === 'project' ? projectId : undefined, tables: mode === 'tables' ? tables : undefined };
  const check = async () => {
    setBusy('preview');
    try { setPreview((await api.restorePreview(sel)).preview); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };
  const apply = async () => {
    setBusy('apply');
    setJob({ id: '', kind: 'restore', status: 'running', pct: 0, stage: 'Starting', startedAt: '', by: '' });
    const t = setInterval(async () => { try { const r = await api.fullBackupJob(); if (r.job?.kind === 'restore') setJob(r.job); } catch { /* ignore */ } }, 1000);
    try {
      const r = await api.restoreApply({ ...sel, confirm });
      clearInterval(t);
      const w = r.result.tables.reduce((s, x) => s + Number(x.written), 0), del = r.result.tables.reduce((s, x) => s + Number(x.deleted), 0);
      setJob({ id: '', kind: 'restore', status: 'done', pct: 100, stage: 'Restore complete', startedAt: '', by: '' });
      setDone(`Restored ${r.result.tables.length} tables: ${n(w)} rows written, ${n(del)} removed${r.result.documents.uploaded ? `, ${r.result.documents.uploaded} files` : ''}. Safety backup ${r.result.safety.id} was made first.`);
      toast('Restore complete');
      await onDone();
    } catch (e) {
      clearInterval(t);
      setJob({ id: '', kind: 'restore', status: 'failed', pct: 100, stage: 'Restore failed — nothing was changed', startedAt: '', by: '', error: (e as Error).message });
      toast((e as Error).message, 'err');
    } finally { setBusy(''); }
  };

  return (
    <Modal open onClose={() => (busy === 'apply' ? undefined : onClose())} title={`Restore from backup of ${when(b.createdAt)}`} wide>
      <div className="space-y-4 text-sm">
        {done ? (
          <div className="space-y-3"><ProgressBar job={job!} /><p className="text-slate-200">{done}</p><div className="flex justify-end"><Button onClick={onClose}>Close</Button></div></div>
        ) : (<>
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">1 · What to restore</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {b.summary.restorable.map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} className={clsx('rounded-xl border px-3 py-2 text-left', mode === m ? 'border-amber-400/60 bg-amber-500/10' : 'border-dark-700 hover:border-dark-500')}>
                  <div className="font-semibold text-slate-100">{MODE_LABEL[m].t}</div><div className="text-xs text-slate-400">{MODE_LABEL[m].d}</div>
                </button>
              ))}
            </div>
            {mode === 'project' && (
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="mt-2 w-full rounded-lg border border-dark-600 bg-dark-900 px-2.5 py-2 text-sm text-slate-100">
                <option value="">Choose the project…</option>
                {projectChoices.map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} · ` : ''}{p.name}</option>)}
                {b.summary.options.projectId && !projectChoices.some((p) => p.id === b.summary.options.projectId) && <option value={b.summary.options.projectId}>{b.summary.options.projectName} (deleted since)</option>}
              </select>
            )}
            {mode === 'tables' && (
              <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-dark-700 p-2">
                {!allTables.length ? <div className="p-2 text-xs text-slate-400">No tables in this backup.</div> :
                  <div className="grid gap-1 sm:grid-cols-2">{allTables.map((t) => (
                    <label key={t} className="flex items-center gap-2 font-mono text-xs text-slate-300"><input type="checkbox" checked={tables.includes(t)} onChange={(e) => setTables(e.target.checked ? [...tables, t] : tables.filter((x) => x !== t))} className="accent-amber-500" />{t}</label>
                  ))}</div>}
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">2 · Check the backup and preview the changes</div>
            <Button variant="outline" disabled={!!busy || (mode === 'project' && !projectId) || (mode === 'tables' && !tables.length)} onClick={() => void check()}>{busy === 'preview' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}Check &amp; preview (nothing is changed)</Button>
          </div>

          {preview && (
            <div className="space-y-3">
              <div className="rounded-xl border border-dark-700">
                {preview.checks.map((c) => (
                  <div key={c.name} className="flex items-start gap-2 border-b border-dark-800 px-3 py-1.5 last:border-0">
                    {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />}
                    <div className="min-w-0"><span className="font-semibold text-slate-100">{c.name}</span> <span className="text-xs text-slate-400">{c.detail}</span></div>
                  </div>
                ))}
              </div>
              {mode === 'documents' ? (
                <p className="text-slate-300">{preview.documents.inBackup} files in the backup: {preview.documents.willUpload} will be put back, {preview.documents.alreadyThere} already exist and are left alone.</p>
              ) : (
                <div className="max-h-64 overflow-auto rounded-xl border border-dark-700">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-dark-900 text-left uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Table</th><th className="px-2">How</th><th className="px-2 text-right">Now</th><th className="px-2 text-right">Backup</th><th className="px-2 text-right text-emerald-400">Add</th><th className="px-2 text-right text-blue-300">Update</th><th className="px-2 text-right text-red-300">Remove</th><th className="px-2 text-right">Same</th></tr></thead>
                    <tbody className="divide-y divide-dark-800">
                      {preview.tables.map((t) => (
                        <tr key={t.table} className={t.mode === 'skip' ? 'opacity-50' : ''} title={t.note}>
                          <td className="px-3 py-1.5 font-mono text-slate-200">{t.table}</td><td className="px-2 text-slate-400">{t.mode === 'insert_missing' ? 'add missing' : t.mode}</td>
                          <td className="px-2 text-right font-mono">{n(t.liveRows)}</td><td className="px-2 text-right font-mono">{n(t.backupRows)}</td>
                          <td className="px-2 text-right font-mono text-emerald-300">{t.willAdd || ''}</td><td className="px-2 text-right font-mono text-blue-300">{t.willUpdate || ''}</td><td className="px-2 text-right font-mono text-red-300">{t.willDelete || ''}</td><td className="px-2 text-right font-mono text-slate-500">{t.unchanged || ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!!preview.warnings.length && <ul className="space-y-1 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{preview.warnings.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}</li>)}</ul>}

              {preview.ok ? (
                <div className="rounded-xl border border-red-400/30 bg-red-500/5 p-3">
                  <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">3 · Confirm</div>
                  <p className="text-slate-300">This will add <b className="text-emerald-300">{n(preview.totals.add)}</b>, update <b className="text-blue-300">{n(preview.totals.update)}</b> and remove <b className="text-red-300">{n(preview.totals.delete)}</b> records{mode === 'documents' ? '' : ''}. A complete backup of the current data is made first; if it does not verify, nothing is restored. All database changes happen in one transaction: if anything fails, nothing changes.</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type RESTORE" className="w-40 rounded-lg border border-dark-600 bg-dark-900 px-2.5 py-2 font-mono text-sm text-slate-100" />
                    <Button variant="danger" disabled={confirm !== 'RESTORE' || !!busy} onClick={() => void apply()}>{busy === 'apply' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}Restore now</Button>
                  </div>
                </div>
              ) : <p className="rounded-xl border border-red-400/40 bg-red-500/10 px-3 py-2 text-red-200">This restore cannot go ahead until the failed checks above are fixed.</p>}
            </div>
          )}
          {job && <ProgressBar job={job} />}
        </>)}
      </div>
    </Modal>
  );
}
