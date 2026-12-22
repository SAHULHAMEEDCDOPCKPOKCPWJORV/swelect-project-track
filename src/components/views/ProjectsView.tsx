'use client';
import { useMemo, useState } from 'react';
import { groupProgress } from '@/lib/groupTotals';
import { Plus, MapPin, Zap, Pencil, Trash2, Copy, ExternalLink, Search, CalendarDays, Clock, Layers, TrendingUp, FolderOpen, X, Zap as Bolt, Lock, Tag, KeyRound, LayoutGrid, FileSpreadsheet } from 'lucide-react';
import clsx from 'clsx';
import { useApp, statusPill } from '../AppShell';
import { Button, C, Modal, Input, SecretInput, Select, Empty, SERIES, Field } from '../ui';
import { PageHeader } from '../Brand';
import { ProjectTypeBuilder, ProjectTypePicker } from './ProjectTypeBuilder';
import { api } from '@/lib/api';
import type { Project } from '@/lib/types';
import { PROJECT_STATUSES, PROJECT_TYPES, bypassesProjectLock, isActualsOnly, isViewOnly } from '@/lib/types';
import { STATES, UNION_TERRITORIES, DISTRICTS } from '@/lib/locations';
import { fmt, diffDays, todayIso, isValidIso } from '@/lib/calendar';
import { generateFromMaster } from '@/lib/schedule';
import { PO_COUNT, PO_SECTION, SECTIONS, STANDARD_COUNT, templateActivities } from '@/lib/master';

const STATUS_COL: Record<string, string> = { Planning: C.violet, 'In Progress': C.blue, 'On Hold': C.amber, Completed: C.emerald };
const TYPE_LABEL: Record<string, string> = { 'Solar EPC': 'Solar EPC (Engineering, Procurement & Construction)', 'Solar IPP': 'Solar IPP (Independent Power Producer)', BESS: 'BESS (Battery Energy Storage System)', Rooftop: 'Rooftop (Rooftop Solar)' };

export default function ProjectsView({ notice }: { notice?: string } = {}) {
  const { projects, groupOrder, groupSeq, groupTotals, summaries, user, openProject, reloadProjects, toast, project: current, cal, setView } = useApp();
  const [editing, setEditing] = useState<Project | null | 'new'>(null);
  const [q, setQ] = useState('');
  const [st, setSt] = useState('');
  const [ty, setTy] = useState('');
  const [busyId, setBusyId] = useState('');
  const [pwFor, setPwFor] = useState<Project | null>(null);
  const [unlockFor, setUnlockFor] = useState<Project | null>(null);
  // The password is asked every time a project is opened (unless it is the one already open right now).
  const direct = bypassesProjectLock(user); // admin@ (view only) and plan@ (full edit) open every project without its password
  const viewOnly = isViewOnly(user); // admin@: Dashboard and Master Schedule buttons on every project
  const canSetup = user.canEdit && !isActualsOnly(user); // user@ never edits a project or its password
  const canCreate = canSetup;
  const needsPw = (p: Project) => p.locked && !direct && current?.id !== p.id;
  const open = (p: Project) => (needsPw(p) ? setUnlockFor(p) : openProject(p.id));

  const shown = projects.filter((p) => (!st || p.status === st) && (!ty || p.projectType === ty) && (!q || `${p.name} ${p.state} ${p.district} ${p.village}`.toLowerCase().includes(q.toLowerCase())));
  const byState = Object.entries(projects.reduce<Record<string, number>>((m, p) => ({ ...m, [p.state || '—']: (m[p.state || '—'] ?? 0) + p.capacityMw }), {})).map(([state, mw]) => ({ state, MW: mw }));
  const tlMin = projects.length ? projects.map((p) => p.plannedStartDate).reduce((a, b) => (a < b ? a : b)) : todayIso();
  const tlMax = projects.length ? projects.map((p) => p.plannedEndDate).reduce((a, b) => (a > b ? a : b)) : todayIso();
  const span = Math.max(1, diffDays(tlMin, tlMax));

  const [delFor, setDelFor] = useState<Project | null>(null);
  const [dupFor, setDupFor] = useState<Project | null>(null);
  const duplicate = async (p: Project, projectPassword: string) => {
    setBusyId(p.id);
    try {
      const src = await api.project(p.id);
      const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = p;
      void _id; void _c; void _u;
      const r = await api.createProject({ ...fields, name: `${p.name} (Copy)`, projectPassword });
      await api.updateActivities(r.project.id, {
        action: 'import',
        activities: src.activities.map((a) => ({
          activityId: a.activityId, activityName: a.activityName, section: a.section, department: a.department, plannedDuration: a.plannedDuration,
          plannedStartDate: a.plannedStartDate, plannedEndDate: a.plannedEndDate, actualStartDate: a.actualStartDate, actualEndDate: a.actualEndDate,
          progressPercent: a.progressPercent, status: a.status === 'On Hold' ? 'On Hold' : 'Active', remarks: a.remarks,
        })),
      });
      toast(`Copied to "${p.name} (Copy)"`);
      await reloadProjects();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusyId('');
    }
  };

  const totalMw = Math.round(projects.reduce((t, p) => t + Number(p.capacityMw || 0), 0) * 100) / 100;
  const openSums = projects.filter((p) => !(p.locked && !p.unlocked)).map((p) => summaries[p.id]?.progress ?? 0);
  const avgProg = openSums.length ? Math.round(openSums.reduce((a, b) => a + b, 0) / openSums.length) : 0; // whole %, like the cards
  const active = projects.filter((p) => p.status === 'In Progress').length;
  const WHITE = { color: '#fff' } as const;


  // Saved order inside a column (projects not in the saved order keep their place after it).
  const seqRank = (group: string, id: string) => { const i = (groupSeq[group] ?? []).indexOf(id); return i < 0 ? 1e6 : i; };
  // Site-group columns side by side (e.g. Sirungattur | Naranapuram | MMD | U-SOLAR), in the saved order; projects with no group go last.
  const GROUP_COLS = ['#10b981', '#3b82f6', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#6366f1'];
  const groupCols = projects.some((p) => p.siteGroup)
    ? [...groupOrder.map((name, gi) => ({ name, color: GROUP_COLS[gi % GROUP_COLS.length], items: shown.filter((p) => p.siteGroup === name).sort((a, b) => (groupTotals[name] ? a.name.localeCompare(b.name, undefined, { numeric: true }) : seqRank(name, a.id) - seqRank(name, b.id))) })),
       { name: '', color: '#64748b', items: shown.filter((p) => !p.siteGroup || !groupOrder.includes(p.siteGroup)) }].filter((c) => c.items.length)
    : null;
  // Combined groups (Rajasthan Station 1 + 2 + 3): total progress and each station's progress.
  const gpOf = (name?: string) => (name && groupTotals[name] ? groupProgress(name, groupTotals[name], projects, (id) => summaries[id]?.progress ?? 0) : null);
  const pctTxt = (v: number | null) => (v == null ? '🔒' : `${Math.round(v * 10) / 10}%`);
  // Every project card has the same size (photo strip, details and buttons at fixed heights), so rows line up.
  // One size for every card on every page (fits a 2-line name, the ID badge and the Rajasthan station box).
  // admin@ (view only) cards are a little taller: room for the two large Dashboard / Master Schedule buttons.
  const PHOTO_H = 216, CARD_H = PHOTO_H + 196 + (viewOnly ? 20 : 0);
  // One project card (used by the plain grid and by the site-group columns).
  // narrow = inside a site-group column: the name gets 3 lines and the footer buttons wrap below the date.
  const card = (p: Project, narrow = false) => {
        const s = summaries[p.id];
        const sel = current?.id === p.id;
        const hidden = p.locked && !p.unlocked;
        const prog = s?.progress ?? 0; // the project dashboard's figure, shown rounded to a whole %
        const statusColor = STATUS_COL[p.status] ?? C.emerald;
        return (
          <div key={p.id} data-testid="project-card" style={{ height: CARD_H }} className={clsx('group flex shrink-0 flex-col overflow-hidden rounded-2xl border bg-dark-900/90 shadow-xl shadow-black/30 backdrop-blur-md transition duration-200 hover:-translate-y-1', sel ? 'border-brand-emerald shadow-[0_0_28px_-6px_rgba(16,185,129,0.55)]' : 'border-dark-700 hover:border-brand-emerald/50')}>
            {/* photo strip */}
            <div className="login-hero relative shrink-0 overflow-hidden" style={{ height: PHOTO_H }}>
              <img src="/solar-farm.jpg" alt="" className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105" />
              {/* strong dark wash so the text always reads clearly over the photo */}
              <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, rgba(2,12,20,0.35) 0%, rgba(2,12,20,0.7) 45%, rgba(2,12,20,0.94) 100%), linear-gradient(90deg, ${statusColor}40, transparent 65%)` }} />
              <div className="relative flex h-full flex-col justify-between gap-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md px-2.5 py-1 font-mono text-xs font-bold shadow-md" style={{ background: '#0b1220', color: '#f8fafc', border: '1px solid rgba(255,255,255,0.28)' }}>{p.projectType}</span>
                    {p.projectCode && <span className="flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-xs font-extrabold tracking-wide shadow-md" style={{ background: '#059669', color: '#ffffff', border: '1px solid #6ee7b7', boxShadow: '0 0 12px rgba(16,185,129,0.55)' }} title="Project ID"><Tag className="h-3.5 w-3.5" />ID {p.projectCode}</span>}
                  </span>
                  <span className="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold shadow-md" style={{ background: statusColor, color: '#ffffff', border: '1px solid rgba(255,255,255,0.45)', boxShadow: `0 0 12px ${statusColor}88` }}><span className="h-2 w-2 rounded-full" style={{ background: '#ffffff' }} />{p.status}</span>
                </div>
                {/* highlighted name panel */}
                <div className="flex items-center gap-3 rounded-xl p-2 backdrop-blur-sm" style={{ background: 'rgba(2,12,20,0.78)', border: `1px solid ${statusColor}66`, boxShadow: `inset 3px 0 0 ${statusColor}` }}>
                  <ProgressRing value={hidden ? null : prog} color={statusColor} />
                  <div className="min-w-0 flex-1">
                    <h3 className={clsx('flex items-start gap-1.5 font-extrabold leading-snug', narrow ? 'text-[16px]' : 'text-[18px]')} style={{ ...WHITE, textShadow: '0 1px 3px rgba(0,0,0,0.9)' }} title={p.name}>{p.locked && <Lock className="mt-1 h-4 w-4 shrink-0" style={{ color: '#fcd34d' }} aria-label="Password protected" />}<span className="line-clamp-2 break-words">{p.name}</span></h3>
                    <p className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={{ background: 'rgba(16,185,129,0.16)', color: '#ecfdf5', border: '1px solid rgba(110,231,183,0.45)' }}><MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: '#6ee7b7' }} /><span className="truncate">{[p.village, p.district, p.state].filter(Boolean).join(', ') || '—'}</span></p>
                    {(() => {
                      const gp = gpOf(p.siteGroup);
                      if (!gp) return null;
                      return (
                        <div className="mt-1.5 rounded-lg px-2 py-1" style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(252,211,77,0.45)' }} data-testid="group-total">
                          <div className="truncate text-[12px] font-bold" style={{ color: '#fde68a' }}>{gp.name} · {gp.totalMw} MW</div>
                          <div className="mt-1 flex flex-nowrap gap-1 overflow-hidden">
                            {gp.stations.map((st) => (
                              <span key={st.id} className="shrink-0 whitespace-nowrap rounded px-1 py-0.5 font-mono text-[10px] font-semibold" style={st.id === p.id ? { background: '#f59e0b', color: '#111827' } : { background: 'rgba(255,255,255,0.1)', color: '#e2e8f0' }}>{st.label} {pctTxt(st.progress)}</span>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
            <div className="flex flex-1 flex-col px-3.5 pb-3 pt-3">
              {hidden ? (
                <div className="mb-2 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-dark-600 bg-dark-950/50 p-3 text-center">
                  <Lock className="h-7 w-7 text-solar-gold" />
                  <div className="mt-2 text-sm font-semibold text-white">Password protected</div>
                  <div className="mt-1 text-xs text-slate-400">Unlock the project with its password to see the schedule and progress.</div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-dark-700 bg-dark-950/60 px-3 py-1.5 text-xs">
                    <span className="flex items-center gap-1.5 whitespace-nowrap text-slate-400"><Zap className="h-3.5 w-3.5 text-solar-amber" /><b className="font-mono text-solar-gold">{p.capacityMw} MWp</b></span>
                    <span className="flex items-center gap-1.5 whitespace-nowrap text-slate-400"><Clock className="h-3.5 w-3.5 text-brand-emerald" /><b className="font-mono text-slate-100">{cal.countWorking(p.plannedStartDate, p.plannedEndDate)} days</b></span>
                  </div>
                  <div className={clsx('mt-2 flex flex-nowrap items-center gap-1 overflow-hidden whitespace-nowrap', narrow ? 'text-[11px]' : 'text-xs')}>
                    <span className="flex shrink-0 items-center gap-1 rounded-md border border-violet-400/30 bg-violet-500/10 px-1.5 py-1 font-semibold text-violet-300"><Layers className="h-3.5 w-3.5" />{s?.activities ?? 0} {narrow ? 'Act.' : 'Activities'}</span>
                    <span className="shrink-0 rounded-md border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-1 font-semibold text-emerald-300">{s?.completed ?? 0} Done</span>
                    <span className="shrink-0 rounded-md border border-rose-400/30 bg-rose-500/10 px-1.5 py-1 font-semibold text-rose-300">{s?.delayed ?? 0} Delayed</span>
                  </div>
                  <div className="mb-2 mt-2">
                    <div className="flex items-center justify-between text-xs"><span className="flex items-center gap-1.5 font-semibold text-slate-300"><TrendingUp className="h-3.5 w-3.5 text-brand-emerald" />Physical Progress</span><span className="font-mono font-bold text-emerald-300">{Math.round(prog)}%</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-dark-700"><div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400" style={{ width: `${Math.min(100, prog)}%` }} /></div>
                    <div className="mt-1 text-right font-mono text-[10px] text-slate-500">Modified {fmt((p.updatedAt ?? p.createdAt ?? todayIso()).slice(0, 10))}</div>
                  </div>
                </>
              )}
              <div className="mt-auto flex items-center gap-1 border-t border-dark-700 pt-2">
                {viewOnly ? (
                  <div className="grid w-full grid-cols-2 gap-2">
                    <button onClick={() => openProject(p.id, 'dashboard')} className={clsx('flex min-w-0 items-center justify-center rounded-xl font-bold leading-tight text-white whitespace-nowrap hover:brightness-110', 'h-[60px] flex-col gap-1 px-1.5', narrow ? 'text-[12.5px]' : 'text-[13.5px]', 'bg-gradient-to-r from-emerald-500 to-teal-500 shadow-lg shadow-emerald-500/25')}><LayoutGrid className="h-[18px] w-[18px] shrink-0" /><span className="max-w-full overflow-hidden text-ellipsis">Dashboard</span></button>
                    <button onClick={() => openProject(p.id, 'schedule')} className={clsx('flex min-w-0 items-center justify-center rounded-xl font-bold leading-tight text-white whitespace-nowrap hover:brightness-110', 'h-[60px] flex-col gap-1 px-1.5', narrow ? 'text-[12.5px]' : 'text-[13.5px]', 'bg-gradient-to-r from-blue-500 to-cyan-500 shadow-lg shadow-blue-500/25')}><FileSpreadsheet className="h-[18px] w-[18px] shrink-0" /><span className="max-w-full overflow-hidden text-ellipsis">Master Schedule</span></button>
                  </div>
                ) : (
                  <>
                    <span className="flex-1" />
                    {canSetup && <button title="Edit project setup" onClick={() => setEditing(p)} className={clsx('rounded-lg text-slate-400 hover:bg-dark-800 hover:text-white', narrow ? 'p-1.5' : 'p-2')}><Pencil className="h-4 w-4" /></button>}
                    {canSetup && <button title={p.locked ? 'Change project password' : 'Set a project password'} aria-label="Project password" onClick={() => setPwFor(p)} className={clsx('rounded-lg text-slate-400 hover:bg-dark-800 hover:text-white', narrow ? 'p-1.5' : 'p-2')}><KeyRound className="h-4 w-4" /></button>}
                    {canSetup && <button title="Duplicate project" disabled={busyId === p.id} onClick={() => (hidden ? toast('Open this project with its password before copying it', 'err') : setDupFor(p))} className={clsx('rounded-lg text-slate-400 hover:bg-dark-800 hover:text-white', narrow ? 'p-1.5' : 'p-2')}><Copy className="h-4 w-4" /></button>}
                    {user.role === 'Admin' && <button title="Delete project" onClick={() => setDelFor(p)} className={clsx('rounded-lg text-slate-400 hover:bg-dark-800 hover:text-brand-rose', narrow ? 'p-1.5' : 'p-2')}><Trash2 className="h-4 w-4" /></button>}
                    <button onClick={() => open(p)} className={clsx('ml-auto flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 py-1.5 text-sm font-bold', narrow ? 'px-3' : 'px-4', 'text-white shadow-lg shadow-emerald-500/25 hover:brightness-110')}>{needsPw(p) ? 'Unlock' : 'Open'}{needsPw(p) ? <Lock className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}</button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
  };

  return (
    <div className="relative space-y-6">
      <div className="storage-bg pointer-events-none fixed inset-0 bg-cover bg-center lg:left-72" aria-hidden />
      <div className="relative space-y-6">
      {/* Heading: title, key figures and a compact portfolio overview */}
      <section className="login-hero relative overflow-hidden rounded-2xl border border-white/10 shadow-xl shadow-black/40">
        <img src="/solar-farm.jpg" alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0" style={{ background: 'linear-gradient(100deg, rgba(2,12,20,0.96) 0%, rgba(2,12,20,0.88) 55%, rgba(2,12,20,0.7) 100%)' }} />
        <div className="relative space-y-3 p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight md:text-2xl" style={WHITE}><FolderOpen className="h-5 w-5 shrink-0" style={{ color: '#6ee7b7' }} />Project Storage &amp; Workspace</h1>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[
                  { l: 'Projects', v: String(projects.length), c: '#6ee7b7' },
                  { l: 'Capacity', v: `${totalMw} MW`, c: '#fcd34d' },
                  { l: 'Avg progress', v: `${avgProg}%`, c: '#67e8f9' },
                  { l: 'Ongoing', v: String(active), c: '#93c5fd' },
                ].map((t) => (
                  <span key={t.l} className="inline-flex items-baseline gap-1.5 rounded-full border border-white/15 px-2.5 py-1 text-[11px]" style={{ background: 'rgba(255,255,255,0.07)', color: '#d6dee8' }}>{t.l}<b className="font-mono text-[13px]" style={{ color: t.c }}>{t.v}</b></span>
                ))}
              </div>
            </div>
            {canCreate && <Button onClick={() => setView('setup')} className="shadow-lg shadow-emerald-500/30"><Plus className="h-4 w-4" />Create New Project</Button>}
          </div>

          {projects.length > 0 && (
            <div className="grid gap-2.5 md:grid-cols-2">
              {/* Capacity by state */}
              <div className="rounded-xl border border-white/15 p-3" style={{ background: 'rgba(2,12,20,0.62)' }}>
                <div className="mb-2 flex items-baseline justify-between text-xs"><b style={WHITE}>Capacity by State</b><span className="font-mono" style={{ color: '#fcd34d' }}>{totalMw} MW</span></div>
                <div className="max-h-[76px] space-y-1.5 overflow-y-auto pr-1">
                  {[...byState].sort((x, y) => y.MW - x.MW).map((r) => (
                    <div key={r.state} className="flex items-center gap-2 text-[11px]">
                      <span className="w-24 shrink-0 truncate" style={{ color: '#d6dee8' }} title={r.state}>{r.state}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full" style={{ background: 'rgba(255,255,255,0.1)' }}><span className="block h-full rounded-full" style={{ width: `${totalMw ? (r.MW / totalMw) * 100 : 0}%`, background: '#f59e0b' }} /></span>
                      <span className="w-12 shrink-0 text-right font-mono" style={{ color: '#fde68a' }}>{Math.round(r.MW * 100) / 100}</span>
                    </div>
                  ))}
                </div>
              </div>
              {/* Portfolio timeline */}
              <div className="rounded-xl border border-white/15 p-3" style={{ background: 'rgba(2,12,20,0.62)' }}>
                <div className="mb-2 flex items-baseline justify-between gap-2 text-xs"><b style={WHITE}>Portfolio Timeline</b><span className="truncate font-mono text-[10px]" style={{ color: '#a9b6c6' }}>{fmt(tlMin)} → {fmt(tlMax)}</span></div>
                <div className="max-h-[76px] space-y-1.5 overflow-y-auto pr-1">
                  {projects.map((p, i) => {
                    const prog = summaries[p.id]?.progress ?? 0;
                    const lockedP = p.locked && !p.unlocked;
                    const col = SERIES[i % SERIES.length];
                    return (
                      <div key={p.id} className="flex items-center gap-2 text-[11px]">
                        <span className="w-24 shrink-0 truncate" style={{ color: '#d6dee8' }} title={p.name}>{p.name}</span>
                        <span className="relative h-2 flex-1 rounded-full" style={{ background: 'rgba(255,255,255,0.08)' }}>
                          <span className="absolute h-full overflow-hidden rounded-full" style={{ left: `${(diffDays(tlMin, p.plannedStartDate) / span) * 100}%`, width: `${Math.max(3, (diffDays(p.plannedStartDate, p.plannedEndDate) / span) * 100)}%`, background: `${col}55` }}>
                            <span className="block h-full" style={{ width: `${lockedP ? 0 : prog}%`, background: col }} />
                          </span>
                        </span>
                        <span className="w-10 shrink-0 text-right font-mono" style={{ color: '#eef2f6' }}>{lockedP ? <Lock className="ml-auto h-3 w-3" style={{ color: '#fcd34d' }} /> : `${Math.round(prog)}%`}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {notice && <div className="flex items-center gap-2 rounded-xl border border-solar-amber/40 bg-solar-amber/10 px-4 py-3 text-sm text-solar-gold"><Lock className="h-4 w-4 shrink-0" />{notice}</div>}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dark-700 bg-dark-900/75 p-3 shadow-lg backdrop-blur-md">
        <div className="relative min-w-[220px] flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects by name, state, district..." className="w-full pl-9" /></div>
        <Select value={st} onChange={(e) => setSt(e.target.value)} className="w-auto"><option value="">All Statuses</option>{PROJECT_STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>
        <Select value={ty} onChange={(e) => setTy(e.target.value)} className="w-auto"><option value="">All Types</option>{PROJECT_TYPES.map((s) => <option key={s}>{s}</option>)}</Select>
        <span className="rounded-lg border border-dark-600 px-3 py-2 font-mono text-xs text-slate-400">{shown.length} of {projects.length} shown</span>
      </div>

      {projects.length === 0 ? (
        <Empty icon={<FolderOpen className="h-10 w-10" />} title="No projects yet" text={`Create a project and SWELECT generates the full ${STANDARD_COUNT}-activity schedule on the working calendar.`} action={canCreate && <Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Create New Project</Button>} />
      ) : (
        <>
          {groupCols ? (
            // Columns side by side from tablet width up (each at least 265 px; a narrow screen scrolls sideways), stacked on a phone.
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:overflow-x-auto md:pb-2">
              {groupCols.map((col) => (
                <section key={col.name || '_other'} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-dark-700 bg-dark-900/40 p-3 md:min-w-[265px] md:flex-1 md:basis-0">
                  <header className="shrink-0 overflow-hidden rounded-xl border px-3 py-2.5" style={{ height: 92, borderColor: `${col.color}66`, background: `linear-gradient(90deg, ${col.color}33, transparent)` }}>
                    <h3 className="flex items-center gap-2 break-words text-base font-extrabold uppercase tracking-wide text-white"><MapPin className="h-4 w-4 shrink-0" style={{ color: col.color }} />{col.name || 'Other projects'}</h3>
                    <span className="mt-1.5 inline-block whitespace-nowrap rounded-md bg-dark-950/70 px-2 py-0.5 font-mono text-xs font-bold text-slate-200">{col.items.length} {col.items.length === 1 ? 'project' : 'projects'} · {+col.items.reduce((m, x) => m + (Number(x.capacityMw) || 0), 0).toFixed(2)} MW</span>
                    {(() => { const gp = gpOf(col.name); return gp ? <span className="ml-1.5 mt-1.5 inline-block whitespace-nowrap rounded-md px-2 py-0.5 font-mono text-xs font-bold" style={{ background: '#f59e0b', color: '#111827' }} title="Capacity-weighted progress of all stations">Total {gp.totalMw} MW · {pctTxt(gp.total)}</span> : null; })()}
                  </header>
                  {col.items.map((p) => card(p, true))}
                </section>
              ))}
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 2xl:grid-cols-3">{shown.map((p) => card(p))}</div>
          )}
          {!shown.length && <p className="py-6 text-center text-sm text-slate-500">No projects match these filters.</p>}

        </>
      )}
      </div>
      {editing && (
        <Modal open onClose={() => setEditing(null)} title={<SetupTitle edit={editing !== 'new'} />} wide>
          <SetupForm project={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
        </Modal>
      )}
      {delFor && <DeleteProjectModal project={delFor} activities={summaries[delFor.id]?.activities} onClose={() => setDelFor(null)} />}
      {dupFor && <NewPasswordModal title={`Copy ${dupFor.name}`} text="The copy is a new project and needs its own password." onClose={() => setDupFor(null)} onSubmit={async (pw) => { const p = dupFor; setDupFor(null); await duplicate(p, pw); }} />}
      {pwFor && <ProjectPasswordModal project={pwFor} onClose={() => setPwFor(null)} />}
      {unlockFor && <UnlockModal project={unlockFor} onClose={() => setUnlockFor(null)} onOpened={() => { setUnlockFor(null); openProject(unlockFor.id); }} />}
    </div>
  );
}

/** Deleting a project needs its password and a signed declaration. */
function DeleteProjectModal({ project, activities, onClose }: { project: Project; activities?: number; onClose: () => void }) {
  const { user, toast, reloadProjects, project: current, closeProject } = useApp();
  const [pw, setPw] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!pw) return setErr('Enter the project password');
    if (!agreed) return setErr('Tick the declaration to confirm');
    setErr('');
    setBusy(true);
    try {
      await api.deleteProject(project.id, pw, true);
      if (current?.id === project.id) closeProject();
      toast(`Project "${project.name}" deleted`);
      await reloadProjects();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={<span className="flex items-center gap-2 text-brand-rose"><Trash2 className="h-4 w-4" />Delete {project.name}</span>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="rounded-lg border border-brand-rose/40 bg-brand-rose/10 p-3 text-sm text-rose-200">This permanently deletes the project{activities ? ` and its ${activities} activities` : ''}, including all progress. It cannot be undone.</p>
        <Field label="Project password *"><SecretInput autoFocus value={pw} onValue={setPw} placeholder="Enter this project's password" /></Field>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-dark-600 bg-dark-900 p-3 text-sm text-slate-200">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-rose-500" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span><b>Declaration:</b> I, {user.name || user.email}, confirm that I am authorised to delete the project &quot;{project.name}&quot; and understand that its schedule, progress and data will be permanently deleted and cannot be recovered.</span>
        </label>
        {err && <p className="text-sm text-brand-rose">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="danger" loading={busy} disabled={!agreed || !pw}>Delete project permanently</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Asks for a new project password (used when copying a project). */
function NewPasswordModal({ title, text, onClose, onSubmit }: { title: string; text: string; onClose: () => void; onSubmit: (pw: string) => Promise<void> }) {
  const [np, setNp] = useState('');
  const [np2, setNp2] = useState('');
  const [err, setErr] = useState('');
  const go = () => {
    if (!np) return setErr('Enter a project password');
    if (np !== np2) return setErr('The two passwords do not match');
    void onSubmit(np);
  };
  return (
    <Modal open onClose={onClose} title={title}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <p className="text-sm text-slate-400">{text}</p>
        <Field label="Project password *" hint="Any password you choose"><SecretInput autoFocus value={np} onValue={setNp} /></Field>
        <Field label="Confirm project password *"><SecretInput value={np2} onValue={setNp2} /></Field>
        {err && <p className="text-sm text-brand-rose">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit">Create copy</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Password prompt shown on Project Storage before a protected project opens. */
function UnlockModal({ project, onClose, onOpened }: { project: Project; onClose: () => void; onOpened: () => void }) {
  const { reloadProjects } = useApp();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!pw) return setErr('Enter the project password');
    setErr('');
    setBusy(true);
    try {
      await api.unlockProject(project.id, pw);
      setPw('');
      await reloadProjects();
      onOpened();
    } catch (e) {
      setPw(''); // wrong password: the box is emptied, nothing is kept
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={<span className="flex items-center gap-2"><Lock className="h-4 w-4 text-solar-gold" />Open {project.name}</span>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="text-sm text-slate-400">This project is password protected. Enter its password to open it.</p>
        <Field label="Project password"><SecretInput autoFocus value={pw} onValue={setPw} placeholder="Enter project password" /></Field>
        {err && <p className="text-sm text-brand-rose">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Open project</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Set, change or remove the password of one project. */
export function ProjectPasswordModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const { user, toast, reloadProjects, reloadProject, project: current } = useApp();
  const [cur, setCur] = useState('');
  const [np, setNp] = useState('');
  const [np2, setNp2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<'' | 'save'>('');
  const has = !!project.locked;
  const needCurrent = has && user.role !== 'Admin'; // an Admin account can reset a forgotten password
  const refresh = async () => { await Promise.all([reloadProjects(), current?.id === project.id ? reloadProject() : Promise.resolve()]); };
  const save = async () => {
    setErr('');
    if (!np) return setErr('Enter a project password');
    if (np !== np2) return setErr('The two new passwords do not match');
    setBusy('save');
    try {
      await api.setProjectPassword(project.id, { newPassword: np, currentPassword: needCurrent ? cur : undefined });
      toast(has ? 'Project password changed' : 'Project password set');
      await refresh();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  return (
    <Modal open onClose={onClose} title={has ? `Project password · ${project.name}` : `Set a project password · ${project.name}`}>
      <div className="space-y-3">
        <p className="rounded-lg bg-solar-amber/10 p-3 text-sm text-solar-gold">{has
          ? 'Every project must have a password. Enter a new one to change it.'
          : 'Once a password is set, anyone opening this project is asked for it first. Its schedule, progress and history stay hidden until it is entered.'}</p>
        {needCurrent && <Field label="Current project password"><SecretInput value={cur} onValue={setCur} /></Field>}
        <Field label={has ? 'New project password' : 'Project password'} hint="Any password you choose"><SecretInput value={np} onValue={setNp} /></Field>
        <Field label="Confirm project password"><SecretInput value={np2} onValue={setNp2} /></Field>
        {err && <p className="text-sm text-brand-rose">{err}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy === 'save'}>{has ? 'Change password' : 'Set password'}</Button>
        </div>
      </div>
    </Modal>
  );
}

function SetupTitle({ edit }: { edit: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <div><div className="text-lg font-bold text-white">{edit ? 'Edit Project Setup' : 'New Project Setup'}</div><div className="text-xs font-normal text-slate-400">SWELECT Project Control • Master Parameters &amp; Working Calendar</div></div>
    </div>
  );
}

/** Project Setup page (sidebar). Edits the active project, or creates a new one. */
export function ProjectSetupPage() {
  const { project, user } = useApp();
  const [mode, setMode] = useState<'edit' | 'new'>('new');
  const target = mode === 'edit' ? project : null;
  const [pwOpen, setPwOpen] = useState(false);
  // New project: first the type (one of the uploaded schedules, or the standard schedule), then its details.
  const [typeId, setTypeId] = useState<string | null>(null);
  const canPick = user.canEdit && !isActualsOnly(user);
  const step = target ? 'form' : !canPick || typeId === 'standard' ? 'form' : typeId ? 'builder' : 'pick';
  const back = () => { setTypeId(null); window.scrollTo({ top: 0 }); };
  return (
    <div className={clsx('mx-auto space-y-4', step === 'form' ? 'max-w-4xl' : 'max-w-7xl')}>
      <PageHeader title={target ? 'Project Setup' : 'Create New Project'} badge={target ? `${target.capacityMw} MW` : undefined} subtitle={target ? 'Master parameters, location hierarchy and working calendar' : 'Choose a project type, change its details, then add it to Project Storage'}
        right={project && user.canEdit && (mode === 'edit'
          ? <div className="flex gap-2"><Button variant="outline" onClick={() => setPwOpen(true)}><KeyRound className="h-4 w-4" />{project.locked ? 'Project password' : 'Set project password'}</Button><Button variant="outline" onClick={() => setMode('new')}><Plus className="h-4 w-4" />New project</Button></div>
          : <Button variant="outline" onClick={() => setMode('edit')}><Pencil className="h-4 w-4" />Edit {project.name}</Button>)} />
      <div className="rounded-2xl border border-dark-700 bg-[#0b111c] p-4 sm:p-6">
        {step === 'pick' && <ProjectTypePicker onPick={(t) => { setTypeId(t); window.scrollTo({ top: 0 }); }} onStandard={() => setTypeId('standard')} standardCount={STANDARD_COUNT} />}
        {step === 'builder' && <ProjectTypeBuilder key={typeId} id={typeId!} onBack={back} />}
        {step === 'form' && !target && canPick && <Button variant="outline" className="mb-4" onClick={back}>← Project types</Button>}
        {step === 'form' && <SetupForm key={`${mode}-${target?.id ?? 'new'}`} project={target} onDone={() => (target || !canPick ? setMode('edit') : back())} />}
      </div>
      {pwOpen && project && <ProjectPasswordModal project={project} onClose={() => setPwOpen(false)} />}
    </div>
  );
}

function Lbl({ n, children, accent }: { n?: number; children: React.ReactNode; accent?: string }) {
  return <span className={clsx('mb-1.5 block text-sm font-medium', accent ?? 'text-slate-300')}>{n != null && `${n}. `}{children}</span>;
}

/** The standard sections of every project, numbered, with the optional PO section switch. */
function SectionPlan({ poOn, busy, existing, counts, onToggle }: { poOn: boolean; busy: boolean; existing: boolean; counts: { section: string }[] | null; onToggle: (on: boolean) => void }) {
  const tpl = templateActivities(poOn);
  const rows = SECTIONS.filter((s) => poOn || s.name !== PO_SECTION).map((s) => ({
    name: s.name,
    po: s.name === PO_SECTION,
    n: counts ? counts.filter((a) => a.section === s.name).length : tpl.filter((a) => a.section === s.name).length,
  }));
  return (
    <div className="rounded-xl border border-dark-700 bg-dark-950/50 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><Layers className="h-4 w-4" />Schedule Sections</span>
        <span className="text-xs text-slate-400">{existing ? 'Sections of this project' : `Every new project gets these ${STANDARD_COUNT} standard activities${poOn ? ` + ${PO_COUNT} PO section activities` : ''}`}</span>
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm font-semibold text-white">
          <span title={`PO section = ${PO_SECTION} (${PO_COUNT} activities)`}>PO section</span>
          <button type="button" role="switch" aria-checked={poOn} aria-label="PO section on or off" disabled={busy} onClick={() => onToggle(!poOn)}
            className={clsx('relative h-6 w-11 rounded-full transition-colors disabled:opacity-50', poOn ? 'bg-brand-emerald' : 'bg-slate-500')}>
            <span className={clsx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', poOn ? 'left-[22px]' : 'left-0.5')} />
          </button>
          <span className={clsx('w-8 font-mono text-xs', poOn ? 'text-emerald-300' : 'text-slate-400')}>{poOn ? 'ON' : 'OFF'}</span>
        </label>
      </div>
      <ol className="grid gap-1.5 md:grid-flow-col md:grid-cols-2" style={{ gridTemplateRows: `repeat(${Math.ceil(rows.length / 2)}, minmax(0, auto))` }}>
        {rows.map((r, i) => (
          <li key={r.name} className={clsx('flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm', r.po ? 'border-brand-emerald/50 bg-brand-emerald/10' : 'border-dark-700 bg-dark-900')}>
            <span className="w-[74px] shrink-0 whitespace-nowrap font-mono text-xs text-slate-400">Section {i + 1}</span>
            <span className="flex-1 font-semibold text-white">{r.name}</span>
            <span className="whitespace-nowrap font-mono text-xs text-slate-300">{r.n} activities</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] text-slate-500">PO section OFF: section 1 is Land and Site Development. ON: the PO section ({PO_SECTION}, {PO_COUNT} activities) becomes section 1, it is planned first, and all S.No and section numbers move down. It counts in the dashboard progress and S-curves.</p>
    </div>
  );
}

function SetupForm({ project, onDone }: { project: Project | null; onDone: () => void }) {
  const { cal, holidays, projects, groupOrder, reloadProjects, openProject, toast, reloadProject, user, activities } = useApp();
  const [f, setF] = useState({
    name: project?.name ?? '',
    projectCode: project?.projectCode ?? '',
    siteGroup: project?.siteGroup ?? '',
    capacityMw: project?.capacityMw ?? 50,
    projectType: project?.projectType ?? 'Solar EPC',
    status: project?.status ?? 'In Progress',
    state: project?.state ?? 'Tamil Nadu',
    district: project?.district ?? '',
    village: project?.village ?? '',
    plannedStartDate: project?.plannedStartDate ?? todayIso(),
    actualStartDate: project?.actualStartDate ?? '',
    actualEndDate: project?.actualEndDate ?? '',
    description: project?.description ?? '',
  });
  const [busy, setBusy] = useState(false);
  // Optional PO section (section 1 when on). New project: chosen here. Existing project: switched at once.
  const hasPo = !!project && activities.some((a) => a.section === PO_SECTION);
  const [includePo, setIncludePo] = useState(false);
  const poOn = project ? hasPo : includePo;
  const togglePo = async (on: boolean) => {
    if (!project) { setIncludePo(on); return; }
    if (!confirm(on
      ? `Add the PO section (${PO_SECTION}) as section 1? Its ${PO_COUNT} activities become S.No 1–${PO_COUNT} and every other S.No moves down by ${PO_COUNT}. They are planned just before the current start, so no existing date changes.`
      : `Remove the PO section (${PO_SECTION})? Its activities are deleted and S.No closes up. This is refused if any of them has progress or actual dates.`)) return;
    setBusy(true);
    try {
      await api.setPoSection(project.id, on);
      toast(on ? 'PO section added as section 1' : 'PO section removed');
      await reloadProject();
      await reloadProjects();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const [projectPassword, setProjectPassword] = useState('');
  const [projectPassword2, setProjectPassword2] = useState('');
  const districts = DISTRICTS[f.state];
  const villages = [...new Set(projects.filter((p) => p.district === f.district && p.village).map((p) => p.village))];
  const readOnly = !user.canEdit;

  // Planned duration: blank = standard schedule duration; type a number (or pick an end date) to fit the schedule to it.
  const masterEnd = useMemo(() => {
    if (!isValidIso(f.plannedStartDate)) return '';
    return generateFromMaster('PREVIEW', f.plannedStartDate, cal, 'system', includePo).map((a) => a.plannedEndDate).reduce((a, b) => (a > b ? a : b));
  }, [f.plannedStartDate, cal, includePo]);
  const start = f.plannedStartDate;
  const currentWd = project ? cal.countWorking(project.plannedStartDate, project.plannedEndDate) : 0;
  const [dur, setDur] = useState<number | ''>(project ? currentWd : '');
  const masterWd = masterEnd ? cal.countWorking(start, masterEnd) : 0;
  const plannedWd = dur === '' ? masterWd : Math.max(0, Number(dur));
  const plannedEnd = isValidIso(start) && plannedWd > 0 ? cal.finishFrom(start, plannedWd) : '';
  const durTooShort = dur !== '' && plannedWd < 5;
  // Actual dates: start, duration and end stay in step while the user types (Sundays count, holidays do not).
  const wdBetween = (a: string, b: string) => (isValidIso(a) && isValidIso(b) && b >= a ? String(cal.countWorking(a, b)) : '');
  const [actDur, setActDur] = useState(() => wdBetween(project?.actualStartDate ?? '', project?.actualEndDate ?? ''));
  const actualBad = isValidIso(f.actualStartDate) && isValidIso(f.actualEndDate) && f.actualEndDate < f.actualStartDate;
  const onActualStart = (v: string) => {
    setF((x) => {
      const n = Math.round(Number(actDur));
      if (isValidIso(v) && n > 0 && !isValidIso(x.actualEndDate)) return { ...x, actualStartDate: v, actualEndDate: cal.finishFrom(v, n) };
      return { ...x, actualStartDate: v };
    });
    if (isValidIso(v) && isValidIso(f.actualEndDate)) setActDur(wdBetween(v, f.actualEndDate));
  };
  const onActualDur = (v: string) => {
    setActDur(v);
    const n = Math.round(Number(v));
    if (v !== '' && n > 0 && isValidIso(f.actualStartDate)) setF((x) => ({ ...x, actualEndDate: cal.finishFrom(x.actualStartDate, n) }));
  };
  const onActualEnd = (v: string) => {
    setF((x) => ({ ...x, actualEndDate: v }));
    if (v === '') setActDur('');
    else if (isValidIso(v) && isValidIso(f.actualStartDate)) setActDur(wdBetween(f.actualStartDate, v));
  };
  // Planned end: typed freely; the duration follows once a full date is entered.
  const [endDraft, setEndDraft] = useState<string | null>(null);
  // A project that has no Project ID is saved with the box ticked (the ID is then left empty).
  const [noCode, setNoCode] = useState(!!project && !project.projectCode);
  // Other projects that already carry the typed Project ID. Using it again needs "Same Project ID as another project".
  const sameId = noCode || !f.projectCode.trim() ? [] : projects.filter((x) => x.id !== project?.id && (x.projectCode ?? '').toUpperCase() === f.projectCode.trim().toUpperCase());
  const codeChanged = (project?.projectCode ?? '').toUpperCase() !== f.projectCode.trim().toUpperCase();
  const [shareCode, setShareCode] = useState(!!project?.projectCode && projects.some((x) => x.id !== project.id && (x.projectCode ?? '').toUpperCase() === (project.projectCode ?? '').toUpperCase()));
  const holsInRange = plannedEnd ? holidays.filter((h) => h.date >= start && h.date <= plannedEnd).length : 0;

  const save = async () => {
    setBusy(true);
    try {
      if (!noCode && !f.projectCode.trim()) throw new Error('Enter the Project ID (e.g. S001PR0210), or tick "No Project ID" if this project has none');
      if (sameId.length && codeChanged && !shareCode) throw new Error(`Project ID ${f.projectCode} is already used by "${sameId[0].name}". Tick "Same Project ID as another project" to use it for this project too.`);
      if (durTooShort) throw new Error('Planned duration must be at least 5 working days');
      if (actualBad) throw new Error('Actual end date is before the actual start date');
      const payload: Record<string, unknown> = { ...f, projectCode: noCode ? '' : f.projectCode, shareCode: !noCode && shareCode, actualStartDate: f.actualStartDate || null, actualEndDate: f.actualEndDate || null };
      if (project) {
        const refit = start !== project.plannedStartDate || plannedWd !== currentWd;
        if (refit && !confirm(`Re-plan all planned dates to start ${fmt(start)} and finish in ${plannedWd} working days (${fmt(plannedEnd)})? Actual dates and progress are kept.`)) return;
        if (refit) Object.assign(payload, { refit: true, plannedDuration: plannedWd });
        await api.updateProject(project.id, payload as Partial<Project>);
        toast(refit ? `Schedule re-planned: finish ${fmt(plannedEnd)}` : 'Project setup updated');
        await reloadProject();
        await reloadProjects();
        onDone();
      } else {
        if (dur !== '') payload.plannedDuration = plannedWd;
        payload.includePo = includePo;
        if (!projectPassword) throw new Error('Project password is required');
                if (projectPassword !== projectPassword2) throw new Error('The two project passwords do not match');
        payload.projectPassword = projectPassword;
        const r = await api.createProject(payload as Partial<Project>);
        toast(`Project created with ${r.activities.length} scheduled activities`);
        await reloadProjects();
        openProject(r.project.id);
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof f, v: string | number) => setF((x) => ({ ...x, [k]: v }));

  return (
    <fieldset disabled={readOnly} className="space-y-5">
      <div className="grid gap-4 md:grid-cols-3">
        <label className="md:col-span-2"><Lbl n={1}>Project Name *</Lbl><Input className="w-full" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Kamuthi 50 MW Solar Park" /></label>
        <div>
          <label><Lbl>Project ID {noCode ? '' : '*'}</Lbl><Input className="w-full font-mono uppercase" value={noCode ? '' : f.projectCode} maxLength={30} disabled={noCode} onChange={(e) => set('projectCode', e.target.value.toUpperCase().replace(/\s+/g, ''))} placeholder={noCode ? 'No Project ID' : 'e.g. S001PR0210'} /></label>
          <label className="mt-1.5 flex w-fit cursor-pointer items-center gap-1.5 text-xs text-gray-400"><input type="checkbox" className="h-3.5 w-3.5 accent-emerald-500" checked={noCode} onChange={(e) => setNoCode(e.target.checked)} />No Project ID for this project</label>
          {!noCode && <label className="mt-1 flex w-fit cursor-pointer items-center gap-1.5 text-xs text-gray-400"><input type="checkbox" className="h-3.5 w-3.5 accent-emerald-500" checked={shareCode} onChange={(e) => setShareCode(e.target.checked)} />Same Project ID as another project</label>}
          {sameId.length > 0 && <p className={clsx('mt-1 text-[11px]', shareCode ? 'text-emerald-300' : 'text-amber-300')}>{shareCode ? 'Shared with' : 'Already used by'}: {sameId.map((x) => x.name).join(', ')}{shareCode ? '' : '. Tick the box above to use it here too.'}</p>}
        </div>
        <label><Lbl n={2}>Capacity (MW/MWp) *</Lbl><Input className="w-full" type="number" min={0} step="0.1" value={f.capacityMw} onChange={(e) => set('capacityMw', Number(e.target.value))} /></label>
        <label><Lbl n={3}>Project Type *</Lbl><Select value={f.projectType} onChange={(e) => set('projectType', e.target.value)}>{PROJECT_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t] ?? t}</option>)}</Select></label>
        <label><Lbl n={12}>Project Status *</Lbl><Select value={f.status} onChange={(e) => set('status', e.target.value)}>{PROJECT_STATUSES.map((s) => <option key={s}>{s}</option>)}</Select></label>
        <label className="md:col-span-3"><Lbl>Site group (column on Project Storage)</Lbl>
          <Input className="w-full md:w-1/3" list="site-groups" maxLength={60} value={f.siteGroup} onChange={(e) => set('siteGroup', e.target.value)} placeholder="e.g. Sirungattur, Naranapuram, MMD (empty = Other projects)" />
          <datalist id="site-groups">{groupOrder.map((g) => <option key={g} value={g} />)}</datalist>
          <span className="mt-1 block text-[11px] text-slate-500">Projects with the same site group are shown together in one column. Pick an existing group or type a new one.</span>
        </label>
      </div>

      <div className="rounded-xl border border-dark-700 bg-dark-950/50 p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><MapPin className="h-4 w-4" />Indian Location Hierarchy (State → District → Village)</div>
        <div className="grid gap-3 md:grid-cols-3">
          <label><Lbl n={4}>State / UT *</Lbl>
            <Select value={f.state} onChange={(e) => setF((x) => ({ ...x, state: e.target.value, district: '', village: '' }))}>
              <optgroup label={`States (${STATES.length})`}>{STATES.map((s) => <option key={s}>{s}</option>)}</optgroup>
              <optgroup label={`Union Territories (${UNION_TERRITORIES.length})`}>{UNION_TERRITORIES.map((s) => <option key={s}>{s}</option>)}</optgroup>
            </Select>
          </label>
          <label><Lbl n={5}>District *</Lbl>
            {districts ? <Select value={f.district} onChange={(e) => setF((x) => ({ ...x, district: e.target.value, village: '' }))}><option value="">Select district</option>{districts.map((d) => <option key={d}>{d}</option>)}</Select>
              : <Input className="w-full" value={f.district} onChange={(e) => set('district', e.target.value)} placeholder="Type district" />}
          </label>
          <label><Lbl n={6}>Village / Site *</Lbl>
            <Input className="w-full" list="village-list" value={f.village} onChange={(e) => set('village', e.target.value)} placeholder="Village, town or survey no." />
            <datalist id="village-list">{villages.map((v) => <option key={v} value={v} />)}</datalist>
          </label>
        </div>
      </div>

      <div className="rounded-xl border border-dark-700 bg-dark-950/50 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-solar-gold"><Bolt className="h-4 w-4" />Working Calendar Engine (Sundays Working · Indian Holidays Excluded)</span>
          <span className="ml-auto rounded-md border border-brand-emerald/40 bg-brand-emerald/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">⚡ Auto-Calculated</span>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <label><Lbl n={7}>Planned Start Date *</Lbl><Input className="w-full font-mono" type="date" value={f.plannedStartDate} onChange={(e) => set('plannedStartDate', e.target.value)} /></label>
          <label><span className="mb-1.5 flex justify-between text-sm font-medium text-solar-gold"><span>Planned Duration *</span><span className="text-xs text-slate-500">Working Days</span></span>
            <div className="relative"><Input className={clsx('w-full font-mono text-solar-gold', durTooShort ? 'border-brand-rose' : 'border-solar-amber/50')} type="number" min={5} placeholder={String(masterWd || '')} value={dur === '' ? '' : dur}
              onChange={(e) => setDur(e.target.value === '' ? '' : Number(e.target.value))} /><span className="absolute right-3 top-2 text-xs text-slate-500">d</span></div>
            <span className="mt-1 block text-[11px] text-slate-500">{dur === '' ? `Standard master schedule: ${masterWd} d` : <button type="button" className="text-cyan-400 hover:underline" onClick={() => setDur('')}>Reset to standard ({masterWd} d)</button>}</span></label>
          <label><Lbl n={8}>Planned End Date *</Lbl><Input className="w-full font-mono" type="date" value={endDraft ?? plannedEnd} min={start}
              onChange={(e) => { const v = e.target.value; setEndDraft(v); if (isValidIso(v) && v >= start) { setDur(cal.countWorking(start, v)); setEndDraft(null); } }}
              onBlur={() => setEndDraft(null)} /></label>
        </div>
        <div className="mt-3 grid gap-3 border-t border-dark-700 pt-3 md:grid-cols-3">
          <label><Lbl n={9}>Actual Start Date</Lbl><Input className="w-full font-mono" type="date" value={f.actualStartDate} onChange={(e) => onActualStart(e.target.value)} /></label>
          <label><span className="mb-1.5 flex justify-between text-sm font-medium text-brand-cyan"><span>Actual Duration</span><span className="text-xs text-slate-500">Working Days</span></span>
            <div className="relative"><Input className="w-full font-mono" type="number" min={1} inputMode="numeric" placeholder="Auto or Days" value={actDur}
              onChange={(e) => onActualDur(e.target.value)} /><span className="absolute right-3 top-2 text-xs text-slate-500">d</span></div></label>
          <label><Lbl n={10}>Actual End Date</Lbl><Input className={clsx('w-full font-mono', actualBad && 'border-brand-rose')} type="date" value={f.actualEndDate} min={f.actualStartDate || undefined} onChange={(e) => onActualEnd(e.target.value)} />
            {actualBad && <span className="mt-1 block text-[11px] text-rose-300">Actual end is before the actual start</span>}</label>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 rounded-lg border border-dark-700 bg-dark-900 px-3 py-2 font-mono text-xs">
          <span className="text-solar-gold">Working Days: <b className="text-white">{plannedWd} d</b></span>
          <span className="text-slate-400">Sundays: <b className="text-brand-emerald">Working</b> • Saturdays: <b className="text-brand-emerald">Working</b></span>
          <span className="ml-auto text-slate-400">Indian Holidays: <b className="text-solar-gold">{holsInRange} Active</b></span>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">{project
          ? 'Changing the start date, duration or end date re-plans all planned activity dates to fit (actual dates and progress are kept).'
          : `${templateActivities(includePo).length} standard activities will be scheduled from the start date${dur !== '' ? `, fitted to ${plannedWd} working days` : ''}.`}</p>
      </div>

      <SectionPlan poOn={poOn} busy={busy} existing={!!project} counts={project ? activities : null} onToggle={togglePo} />

      <label className="block"><Lbl n={11}>Project Description</Lbl>
        <textarea className="w-full rounded-lg border border-dark-600 bg-dark-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-solar-amber focus:outline-none" rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="e.g. Ground Mounted Solar PV project with central inverter station, 110kV bay evacuation..." />
      </label>
      {!project && (
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block"><Lbl>Project Password *</Lbl>
            <SecretInput className="w-full" required value={projectPassword} onValue={setProjectPassword} placeholder="Any password you choose" />
          </label>
          <label className="block"><Lbl>Confirm Project Password *</Lbl>
            <SecretInput className="w-full" required value={projectPassword2} onValue={setProjectPassword2} placeholder="Type it again" />
          </label>
          <span className="block text-[11px] text-slate-500 md:col-span-2">Required. Anyone opening this project must enter this password first. You can change it later with the key button on the project card.</span>
        </div>
      )}
      <div className="flex justify-end gap-3 border-t border-dark-700 pt-4">
        <Button variant="ghost" onClick={onDone} type="button">Cancel</Button>
        {!readOnly && <Button onClick={save} loading={busy} className="px-6">{project ? 'Update Project Setup' : 'Create Project & Generate Schedule'}</Button>}
      </div>
    </fieldset>
  );
}


/** Small progress ring on the project card photo strip. */
function ProgressRing({ value, color }: { value: number | null; color: string }) {
  const r = 26, c = 2 * Math.PI * r, v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="relative h-14 w-14 shrink-0 rounded-full" style={{ background: '#050b14', boxShadow: `0 0 14px ${color}77` }}>
      <svg viewBox="0 0 64 64" className="h-14 w-14 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(c * v) / 100} ${c}`} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-mono text-sm font-extrabold" style={{ color: '#fff' }}>{value == null ? <Lock className="h-4 w-4" style={{ color: '#fcd34d' }} /> : `${Math.round(v)}%`}</span>
    </div>
  );
}
