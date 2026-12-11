'use client';
// Backup & Restore Management: complete application backups (BackupManagement) plus the quick project backups
// (automatic nightly, newest 30 kept; Backup now, download, upload and restore a project), unchanged.
import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ArchiveRestore, CloudDownload, DatabaseBackup, Download, FileUp, History, Loader2, RotateCcw, ShieldCheck } from 'lucide-react';
import { useApp } from '../AppShell';
import { PageHeader } from '../Brand';
import { Button, Card, Modal } from '../ui';
import { api, type BackupMeta } from '@/lib/api';
import BackupManagement from './BackupManagement';
import { canView } from '@/lib/access';
import { isActualsOnly } from '@/lib/types';

const KIND: Record<BackupMeta['kind'], { label: string; cls: string }> = {
  auto: { label: 'Automatic', cls: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' },
  manual: { label: 'Manual', cls: 'border-blue-400/40 bg-blue-500/10 text-blue-300' },
  uploaded: { label: 'Uploaded file', cls: 'border-violet-400/40 bg-violet-500/10 text-violet-300' },
  'pre-restore': { label: 'Before restore', cls: 'border-amber-400/40 bg-amber-500/10 text-amber-300' },
};
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default function BackupView() {
  const { toast, reloadProjects, reloadProject, user } = useApp();
  // complete backups hold contracts & payments: never for accounts that cannot see them (user@swelectes.com)
  const canSeeContracts = !isActualsOnly(user) && canView(user, 'contracts');
  const [rows, setRows] = useState<BackupMeta[] | null>(null);
  const [keep, setKeep] = useState(30);
  const [busy, setBusy] = useState('');
  const [restoreFrom, setRestoreFrom] = useState<BackupMeta | null>(null);
  const [confirm, setConfirm] = useState<{ b: BackupMeta; p: BackupMeta['summary']['projects'][number] } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { const r = await api.backups(); setRows(r.backups); setKeep(r.keep); } catch (e) { toast((e as Error).message, 'err'); setRows([]); }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };
  const backupNow = () => run('now', async () => { const r = await api.backupNow(); toast(`Backup saved: ${plural(r.backup.summary.projects.length, 'project')}, ${plural(r.backup.summary.activities, 'activity').replace('activitys', 'activities')}`); await load(); });
  const upload = (f: File) => run('upload', async () => {
    let data: unknown;
    try { data = JSON.parse(await f.text()); } catch { throw new Error('This file is not a backup file (.json)'); }
    const r = await api.importBackup(data);
    toast(`Backup file added (${plural(r.backup.summary.projects.length, 'project')}). Choose Restore on it to bring a project back.`);
    await load();
  });
  const doRestore = () => run('restore', async () => {
    const { b, p } = confirm!;
    const r = await api.restoreProject(b.id, p.id);
    setConfirm(null); setRestoreFrom(null);
    toast(`${r.restored.name} restored (${r.restored.activities} activities). A "Before restore" backup was saved first.`);
    await load();
    await reloadProjects(); await reloadProject().catch(() => undefined);
  });

  const latest = rows?.[0];
  const lastAuto = rows?.find((r) => r.kind === 'auto');
  return (
    <div className="space-y-5">
      <PageHeader title="Backup & Restore Management" subtitle="Complete application backups with verification, encrypted downloads and restore" />
      {canSeeContracts && <BackupManagement />}

      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-dark-700 pt-5">
        <div>
          <h2 className="text-base font-bold text-white">Quick project backups</h2>
          <p className="text-xs text-slate-400">Small daily copies of every project (details, activities, manpower) to put one project back quickly.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
          <Button variant="outline" disabled={!!busy} onClick={() => file.current?.click()}>{busy === 'upload' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}Upload project backup (.json)</Button>
          <Button disabled={!!busy} onClick={backupNow}>{busy === 'now' ? <Loader2 className="h-4 w-4 animate-spin" /> : <DatabaseBackup className="h-4 w-4" />}Backup projects now</Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {[
          { icon: <ShieldCheck className="h-6 w-6" />, c: '#10b981', t: 'Automatic backup', v: 'Every day, 06:00 IST', s: lastAuto ? `Last: ${when(lastAuto.createdAt)}` : 'First one runs tomorrow morning' },
          { icon: <History className="h-6 w-6" />, c: '#3b82f6', t: 'Backups kept', v: `${rows?.length ?? '…'} of ${keep}`, s: 'Oldest ones are removed automatically' },
          { icon: <CloudDownload className="h-6 w-6" />, c: '#a78bfa', t: 'Latest backup', v: latest ? when(latest.createdAt) : '—', s: latest ? `${plural(latest.summary.projects.length, 'project')} · ${latest.summary.activities} activities · ${size(latest.sizeBytes)}` : 'Press Backup now to make the first one' },
        ].map((k) => (
          <div key={k.t} className="flex items-center gap-4 rounded-2xl border border-dark-700 bg-dark-850 p-4" style={{ boxShadow: `inset 0 3px 0 ${k.c}` }}>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl" style={{ background: `${k.c}22`, color: k.c }}>{k.icon}</span>
            <div className="min-w-0"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{k.t}</div><div className="font-mono text-lg font-bold text-white">{k.v}</div><div className="truncate text-xs text-slate-400">{k.s}</div></div>
          </div>
        ))}
      </div>

      <Card title="Project backups" subtitle="Each backup has every project (details, activities, manpower) and the holiday calendars. Passwords are never included." bodyClass="p-0">
        {!rows ? <div className="flex items-center justify-center gap-2 p-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" />Loading backups…</div>
          : !rows.length ? <div className="p-10 text-center text-slate-400">No backups yet. Press <b className="text-white">Backup now</b> to make the first one.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-dark-900/60 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3">Date & time (IST)</th><th className="px-3">Type</th><th className="px-3">Projects</th><th className="px-3 text-right">Activities</th><th className="px-3 text-right">Size</th><th className="px-3">Made by</th><th className="px-4 text-right">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-dark-800">
                {rows.map((b) => (
                  <tr key={b.id} className="hover:bg-dark-800/40">
                    <td className="px-4 py-3 font-mono text-slate-100">{when(b.createdAt)}</td>
                    <td className="px-3"><span className={clsx('rounded-md border px-2 py-0.5 text-[11px] font-bold', KIND[b.kind]?.cls)}>{KIND[b.kind]?.label ?? b.kind}</span></td>
                    <td className="px-3"><div className="flex flex-wrap gap-1">{b.summary.projects.map((p) => <span key={p.id} title={p.name} className="max-w-[220px] truncate rounded-md border border-dark-600 bg-dark-800 px-1.5 py-0.5 text-[11px] text-slate-300">{p.projectCode ? <b className="font-mono text-emerald-300">{p.projectCode} </b> : null}{p.name}</span>)}</div></td>
                    <td className="px-3 text-right font-mono text-slate-200">{b.summary.activities}</td>
                    <td className="whitespace-nowrap px-3 text-right font-mono text-slate-400">{size(b.sizeBytes)}</td>
                    <td className="px-3 text-xs text-slate-400">{b.createdBy}</td>
                    <td className="px-4">
                      <div className="flex justify-end gap-2">
                        <a href={`/api/backups/${encodeURIComponent(b.id)}`} className="flex items-center gap-1.5 rounded-lg border border-dark-600 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-dark-800"><Download className="h-3.5 w-3.5" />Download</a>
                        <button onClick={() => setRestoreFrom(b)} className="flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"><ArchiveRestore className="h-3.5 w-3.5" />Restore…</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!restoreFrom && !confirm} onClose={() => setRestoreFrom(null)} title={`Restore from backup of ${restoreFrom ? when(restoreFrom.createdAt) : ''}`}>
        <p className="text-sm text-slate-300">Choose the project to bring back to how it was in this backup.</p>
        <div className="mt-3 space-y-2">
          {restoreFrom?.summary.projects.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-dark-700 bg-dark-850 px-3 py-2.5">
              <div className="min-w-0"><div className="truncate font-semibold text-white">{p.name}</div><div className="font-mono text-xs text-slate-400">{p.projectCode || p.id} · {p.activities} activities</div></div>
              <Button variant="outline" onClick={() => setConfirm({ b: restoreFrom, p })}><RotateCcw className="h-4 w-4" />Restore this project</Button>
            </div>
          ))}
        </div>
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title="Confirm restore">
        {confirm && (
          <div className="space-y-3 text-sm text-slate-300">
            <p><b className="text-white">{confirm.p.name}</b> will be put back exactly as it was on <b className="text-white">{when(confirm.b.createdAt)}</b>:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>project details and all {confirm.p.activities} activities (dates, progress, status, reasons) are replaced; activities added after that time are removed;</li>
              <li>the backup&apos;s manpower entries, settings and site incharges are put back (newer manpower days are kept).</li>
            </ul>
            <p className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-emerald-300">A &quot;Before restore&quot; backup of everything is saved first, so you can undo this.</p>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button disabled={busy === 'restore'} onClick={doRestore}>{busy === 'restore' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}Restore project</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
