'use client';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Upload, Download, Save, Lock, Plus, Search, PauseCircle, Trash2, ChevronDown, ChevronRight, Pencil, Columns3, CheckCircle2, Undo2, FileDown, LayoutGrid } from 'lucide-react';
import { useApp } from '../AppShell';
import { Button, SERIES, Select, Input, Modal, Field, StatusBadge } from '../ui';
import { PageHeader, ProjectInfoBar } from '../Brand';
import { api } from '@/lib/api';
import type { Activity } from '@/lib/types';
import { ACTUAL_FIELDS, isActualsOnly } from '@/lib/types';
import { DEPARTMENTS } from '@/lib/types';
import { SECTION_NAMES, CUSTOM_SECTION } from '@/lib/master';
import { downloadTemplate } from '@/lib/excelImport';
import { fmt, isValidIso, todayIso, type WorkCalendar } from '@/lib/calendar';
import { INSERT_AT_START, firstStart, lastEnd, weightsFor, type ActivityMetrics } from '@/lib/schedule';
import { activityPct, isManualPct, isNA, isQtyNA, linkQtyPct, pctFromQty, progressInput, sectionOf, totalQty } from '@/lib/qtyProgress';
import { hasFullAccess } from '@/lib/access';
import ImportModal from './ImportModal';
import ApprovedModal from './ApprovedModal';
import { UserUpdatesButton, UserUpdatesPanel, useUserUpdates } from './UserUpdates';
import { sectionColorMap } from '@/lib/sectionColors';
import { AlertTriangle, UserRound } from 'lucide-react';

type Patch = Partial<Activity> & { actualDuration?: number | null };
const ORDER = [...SECTION_NAMES, CUSTOM_SECTION];
/** The project's own sections in Master Schedule order (as numbered on the sheet), then the custom section. */
export function projectSectionList(activities: { section: string }[]): string[] {
  const own = [...new Set(activities.map((a) => a.section))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
  return own.includes(CUSTOM_SECTION) ? own : [...own, CUSTOM_SECTION];
}

/** Keeps dates and durations consistent on the working calendar when one field changes. */
function derive(cal: WorkCalendar, cur: Activity, k: string, v: unknown): Patch {
  const dur = cur.isMilestone ? 0 : Number(cur.plannedDuration) || 0;
  switch (k) {
    case 'plannedDuration': {
      const n = Math.max(0, Math.ceil((Number(v) || 0) - 1e-9)); // part days count as a full day
      return { plannedDuration: n, plannedEndDate: n <= 0 ? cur.plannedStartDate : cal.finishFrom(cur.plannedStartDate, n) };
    }
    case 'plannedStartDate':
      // Only the start changes: the planned end date stays where it is and the duration is recounted.
      if (!isValidIso(v)) return { plannedStartDate: v as string };
      if (cur.isMilestone) return { plannedStartDate: v as string, plannedEndDate: v as string };
      if (!isValidIso(cur.plannedEndDate) || (v as string) > cur.plannedEndDate) return { plannedStartDate: v as string }; // saving reports start after end
      return { plannedStartDate: v as string, plannedEndDate: cur.plannedEndDate, plannedDuration: cal.countWorking(v as string, cur.plannedEndDate) };
    case 'plannedEndDate':
      // Only the end changes: the planned start stays where it is and the duration is recounted.
      if (!isValidIso(v) || (v as string) < cur.plannedStartDate) return { plannedEndDate: v as string };
      return { plannedEndDate: v as string, plannedDuration: cur.isMilestone ? 0 : cal.countWorking(cur.plannedStartDate, v as string) };
    case 'actualDuration': {
      const n = Math.round(Number(v) || 0);
      return n > 0 && cur.actualStartDate ? { actualEndDate: cal.finishFrom(cur.actualStartDate, n) } : {};
    }
    // Actual dates: only the date that was changed changes; the actual duration is recounted from both dates.
    case 'actualStartDate':
    case 'actualEndDate':
      return { [k]: v ? (v as string) : null };
    case 'progressPercent': {
      // NA <-> %: on an NA activity any change to "NA" clears it (a typed number counts again); otherwise "NA" / an N marks it NA
      const p = progressInput(!!cur.notApplicable, v);
      if (!p) return {}; // still typing
      // "44." or "44.0" on the way to 44.05: keep the text, or the decimal point could not be typed
      return !p.notApplicable && /^\d{1,2}\.\d*$/.test(String(v).trim()) ? ({ ...p, progressPercent: String(v).trim() } as unknown as Patch) : p;
    }
    default:
      return { [k]: v } as Patch;
  }
}
/** An edit of Completed Qty, Total Qty or Progress % with the other value that goes with it (see linkQtyPct). `was` = the saved activity. */
function linked(was: Activity, cur: Activity, k: string, p: Patch, on: boolean): Patch {
  if (!on || (k !== 'completedQty' && k !== 'quantity' && k !== 'progressPercent')) return p;
  if (k === 'progressPercent' && !('progressPercent' in p) && !p.notApplicable) return p;
  // Marked NA: the box was emptied on the way, so the saved % and quantity come back (they are kept, just not counted)
  if (p.notApplicable) return { ...p, progressPercent: was.progressPercent, completedQty: was.completedQty ?? null } as Patch;
  const next = { ...cur, ...p, ...(k === 'completedQty' ? { qtyNa: isNA(p.completedQty) } : {}) } as Activity;
  const l = linkQtyPct(next, k);
  // The % put back to the saved one: the saved quantity comes back too, not a rounded one
  const t = totalQty(was);
  if (k === 'progressPercent' && l.completedQty != null && t != null && was.completedQty != null && Number(next.quantity) === t && Number(next.progressPercent) === Number(was.progressPercent) && pctFromQty(t, was.completedQty) === Number(was.progressPercent)) l.completedQty = Number(was.completedQty);
  return { ...p, ...l } as Patch;
}
const actualDur = (cal: WorkCalendar, a: Activity) => (a.actualStartDate && a.actualEndDate && a.actualEndDate >= a.actualStartDate ? cal.countWorking(a.actualStartDate, a.actualEndDate) : null);

export default function ScheduleSheet() {
  const { activities, project, model, user, applyUpdate, toast, cal, registerSave, setView, exportPage } = useApp();
  const m = model!;
  const updates = useUserUpdates();
  const [draft, setDraft] = useState<Record<string, Patch>>({});
  // "Open activity" from a monitoring notification: start with that activity in the filter
  const [q, setQ] = useState(() => { try { const v = sessionStorage.getItem('swelect.focusActivity'); if (v) { sessionStorage.removeItem('swelect.focusActivity'); return v; } } catch { /* ignore */ } return ''; });
  const [section, setSection] = useState('');
  const [colEdit, setColEdit] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editRow, setEditRow] = useState<Activity | null>(null);
  const [addSec, setAddSec] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const canEdit = user.canEdit && !user.mustChangePassword;
  // user@: only actual start / end / duration and progress % can be edited; planned columns and structure are locked
  const actualsOnly = isActualsOnly(user);
  // Automatic progress (progress model): Progress % is never typed; the total quantity is revised only by Planning / approvers.
  const pm = project?.progressModel ?? null;
  const canRevise = hasFullAccess(user) || user.role === 'Admin' || !!user.canApprove;
  const canField = (k: string, a?: Activity) => canEdit && !(pm && k === 'progressPercent' && !(a && modeOf(merged(a).section) === 'quantity')) && !(pm && k === 'quantity' && !canRevise) && (!actualsOnly || (ACTUAL_FIELDS as readonly string[]).includes(k));
  const modeOf = (section: string) => (pm ? sectionOf(pm, section)?.mode ?? null : null);
  const hasQty = !pm && activities.some((a) => totalQty(a) != null);
  /** Progress shown for a row: calculated live from the (unsaved) quantities when the project has a progress model. */
  const pctOf = (r: Activity): number | null => { if (r.notApplicable) return null; const m = modeOf(r.section); return m ? activityPct(r, m) : Number(r.progressPercent); };
  const canPlan = canEdit && !actualsOnly;
  const dirty = Object.keys(draft).length;
  const byId = useMemo(() => new Map(activities.map((a) => [a.activityId, a])), [activities]);
  const merged = (a: Activity): Activity => { const d = draft[a.activityId] as Record<string, unknown> | undefined; return ({ ...a, ...(d ?? {}), ...(d && 'completedQty' in d ? { qtyNa: isNA(d.completedQty) } : {}), ...(d && ('progressPercent' in d || 'completedQty' in d) ? { pctManual: false } : {}) }) as Activity; };

  const change = (a: Activity, k: string, v: unknown) =>
    setDraft((d) => {
      const cur = { ...a, ...(d[a.activityId] ?? {}) } as Activity;
      const dv = derive(cal, cur, k, v);
      const next = { ...(d[a.activityId] ?? {}), ...linked(a, cur, k, dv, !pm || modeOf(cur.section) === 'quantity') } as Record<string, unknown>;
      for (const key of Object.keys(next)) if (String((a as unknown as Record<string, unknown>)[key] ?? '') === String(next[key] ?? '')) delete next[key];
      const n = { ...d };
      if (Object.keys(next).length) n[a.activityId] = next as Patch;
      else delete n[a.activityId];
      return n;
    });

  const run = async (label: string, fn: () => Promise<{ project: NonNullable<typeof project>; activities: Activity[]; changed?: number }>, okMsg: string) => {
    setBusy(label);
    try {
      const r = await fn();
      applyUpdate(r);
      toast(`${okMsg}${r.changed != null ? ` (${r.changed} rows)` : ''}`);
      return true;
    } catch (e) {
      toast((e as Error).message, 'err');
      return false;
    } finally {
      setBusy('');
    }
  };
  const save = async () => {
    const ok = await run('save', () => api.updateActivities(project!.id, { activities: Object.entries(draft).map(([activityId, p]) => ({ activityId, ...p })) }), 'Schedule saved');
    if (ok) setDraft({});
  };
  // Double-click a cell to edit it; Enter / leaving the cell saves that row, Esc cancels.
  const [cell, setCell] = useState<{ id: string; k: string } | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const cancelRef = useRef(false);
  const dropRow = (aid: string) => setDraft((d) => { const n = { ...d }; delete n[aid]; return n; });
  const commit = async (aid: string) => {
    setCell(null);
    if (cancelRef.current) { cancelRef.current = false; dropRow(aid); return; }
    const p = draftRef.current[aid];
    if (!p) return;
    const ok = await run('save', () => api.updateActivities(project!.id, { activities: [{ activityId: aid, ...p }] }), `${aid} saved`);
    if (ok) dropRow(aid);
  };
  // Actual duration: the stored value (e.g. copied from Excel) unless the actual dates are being edited.
  const adOf = (r: Activity) => { const d = draft[r.activityId]; return d && ('actualStartDate' in d || 'actualEndDate' in d) ? actualDur(cal, r) : (r.actualDuration ?? actualDur(cal, r)); };
  const vc = (a: Activity, k: string, type: 'date' | 'number' | 'text', display: React.ReactNode, cls: string, extra?: Record<string, unknown>) => {
    const r = merged(a);
    if (cell && cell.id === a.activityId && cell.k === k) {
      const v = k === 'actualDuration' ? adOf(r) ?? '' : k === 'completedQty' && r.qtyNa ? 'NA' : k === 'progressPercent' && r.notApplicable ? 'NA' : (r as unknown as Record<string, unknown>)[k];
      return (
        <td className="border-b border-solar-amber bg-solar-amber/10 p-0 ring-2 ring-inset ring-solar-amber">
          <input autoFocus className={clsx('sheet-input font-mono', type !== 'text' && 'text-center')} type={type} value={String(v ?? '')} list={k === 'incharge' ? 'incharge-list' : k === 'uom' ? 'uom-list' : undefined}
            onChange={(e) => change(a, k, type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}
            onBlur={() => commit(a.activityId)}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { cancelRef.current = true; (e.target as HTMLInputElement).blur(); } }} {...extra} />
        </td>
      );
    }
    const editable = canField(k, a) && !(a.isMilestone && k === 'plannedDuration');
    return (
      <td className={clsx(cls, editable && 'cursor-cell hover:bg-solar-amber/10 hover:ring-1 hover:ring-inset hover:ring-solar-amber/40')} title={editable ? 'Double-click to edit' : undefined}
        onDoubleClick={() => editable && setCell({ id: a.activityId, k })}>{display}</td>
    );
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    registerSave(dirty ? () => saveRef.current() : null);
    return () => registerSave(null);
  }, [dirty, registerSave]);

  const exportSuite = async () => {
    setBusy('xlsx');
    try { await exportPage('xlsx', 'schedule'); } finally { setBusy(''); }
  };


  const rows = activities.filter((a) => (!section || a.section === section) && (!q || `${a.activityId} ${a.activityName}`.toLowerCase().includes(q.toLowerCase())));
  const groups = [...new Set(rows.map((a) => a.section))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
  const allSections = [...new Set(activities.map((a) => a.section))];
  // Section numbers follow the project's own sections in standard order (the PO section, when on, is section 1).
  const sectionNo = new Map([...allSections].sort((x, y) => (ORDER.indexOf(x) + 1 || 99) - (ORDER.indexOf(y) + 1 || 99)).map((x, i) => [x, i + 1]));
  const secColors = sectionColorMap(allSections);
  const inchargeNames = [...new Set(activities.map((a) => a.incharge).filter(Boolean))].sort();
  // Material quantity column (SCM weekly report, Qty BoM/PR): shown once any activity has a BoM quantity.
  // Quantity columns belong to the Rajasthan way of working (project with automatic progress): other projects do not show them.
  // Projects without a progress model show them too once any activity has a total quantity (e.g. Murugan Renewables).
  const showQty = !!pm || hasQty;
  const wd = cal.countWorking(project!.plannedStartDate, project!.plannedEndDate);
  const toggle = (s: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(s)) n.delete(s); else n.add(s); return n; });


  const th = 'whitespace-nowrap border-b border-dark-600 px-3 py-3 text-left text-[13px] font-semibold';
  const cellIn = (a: Activity, k: string, type: 'date' | 'number' | 'text', extra?: Record<string, unknown>) => {
    const r = merged(a);
    const v = k === 'actualDuration' ? adOf(r) ?? '' : k === 'progressPercent' && r.notApplicable ? 'NA' : (r as unknown as Record<string, unknown>)[k];
    const changed = draft[a.activityId] && (k in draft[a.activityId] || (k === 'actualDuration' && 'actualEndDate' in draft[a.activityId]));
    return (
      <td className={clsx('border-b border-dark-800 p-0', changed && 'bg-solar-amber/15')}>
        <input className="sheet-input text-center font-mono" type={type} value={String(v ?? '')} disabled={!canField(k, a) || (a.isMilestone && k === 'plannedDuration')}
          onChange={(e) => change(a, k, type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} {...extra} />
      </td>
    );
  };


  // Master Schedule columns, in the order each account sees them (plan / full accounts vs the actual-only account,
  // and Rajasthan projects with quantities vs other projects).
  type ColKey = 'sno' | 'name' | 'qty' | 'uom' | 'done' | 'pdur' | 'pstart' | 'pend' | 'adur' | 'astart' | 'aend' | 'pct' | 'status' | 'incharge' | 'reason' | 'actions';
  const cols: ColKey[] = [...(showQty
    ? actualsOnly
      ? ['sno', 'name', 'qty', 'uom', 'done', 'astart', 'aend', 'pct', 'status', 'incharge', 'reason']
      : ['sno', 'name', 'qty', 'uom', 'done', 'pct', 'status', 'adur', 'astart', 'aend', 'pstart', 'pend', 'pdur', 'incharge', 'reason']
    : actualsOnly
      ? ['sno', 'name', 'astart', 'aend', 'pct', 'status', 'incharge', 'reason']
      : ['sno', 'name', 'pct', 'status', 'adur', 'astart', 'aend', 'pdur', 'pstart', 'pend', 'incharge', 'reason']) as ColKey[], 'actions'];
  const headOf: Record<ColKey, React.ReactNode> = {
    sno: <th key="sno" data-h="name" className={clsx(th, 'w-14 text-slate-300')}>S.No.</th>,
    name: <th key="name" data-h="name" className={clsx(th, 'text-slate-300')}>Activity Name</th>,
    qty: <th key="qty" data-h="qty" className={clsx(th, 'text-right text-sky-300')}>Total Qty{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    uom: <th key="uom" data-h="qty" className={clsx(th, 'text-sky-300')}>UOM{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    done: <th key="done" data-h="done" className={clsx(th, 'text-right text-emerald-300')} title="Completed quantity (Procurement: Qty (BoM/PR) received & accepted) — progress = this ÷ Total Qty; NA = enter Progress % directly. Approval sections: Approved / Not approved.">Completed Qty / Approval<span className="block text-[10px] font-normal text-amber-300">Procurement: Qty (BoM/PR) received</span></th>,
    pdur: <th key="pdur" data-h="plan" className={clsx(th, 'text-center text-solar-gold')}>Planned Duration{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    pstart: <th key="pstart" data-h="plan" className={clsx(th, 'text-center text-solar-gold')}>Planned Start Date{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    pend: <th key="pend" data-h="plan" className={clsx(th, 'text-center text-solar-gold')}>Planned End Date{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    adur: <th key="adur" data-h="actual" className={clsx(th, 'text-center text-cyan-300')}>Actual Duration{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    astart: <th key="astart" data-h="actual" className={clsx(th, 'text-center text-cyan-300')}>Actual Start Date{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    aend: <th key="aend" data-h="actual" className={clsx(th, 'text-center text-cyan-300')}>Actual End Date{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    pct: <th key="pct" data-h="pct" className={clsx(th, 'text-center text-emerald-300')}>Progress %{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    status: <th key="status" data-h="status" className={clsx(th, 'text-center text-slate-300')}>Status</th>,
    incharge: <th key="incharge" data-h="incharge" className={clsx(th, 'text-violet-300')}>Activity Incharge{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    reason: <th key="reason" data-h="reason" className={clsx(th, 'text-rose-300')}>Delay Reason{colEdit && <Pencil className="ml-1.5 inline h-3 w-3 opacity-60" />}</th>,
    actions: <th key="actions" data-h="actions" className={clsx(th, 'text-center text-slate-300')}>Actions</th>,
  };
  const cellOf = (k: ColKey, a: Activity, r: Activity, mm: ActivityMetrics, ad: number | null): React.ReactNode => {
    switch (k) {
      case 'sno': return <td className="border-b border-dark-800 px-3 py-2.5 text-center font-mono text-xs text-slate-500">{a.sNo}</td>;
      case 'name': return (cell && cell.id === a.activityId && cell.k === 'activityName' ? vc(a, 'activityName', 'text', null, '') : <td className={clsx('max-w-[420px] border-b border-dark-800 px-3', canEdit && 'cursor-cell hover:bg-solar-amber/10')} title={canEdit ? 'Double-click to edit name' : undefined} onDoubleClick={() => canPlan && setCell({ id: a.activityId, k: 'activityName' })}>
                            <div className="flex items-center gap-2">
                              <span className={clsx('truncate font-medium', mm.critical ? 'text-rose-200' : 'text-slate-100')} title={`${a.activityId} · ${r.activityName}`}>{r.activityName}</span>
                              {a.isMilestone && <span className="shrink-0 rounded border border-solar-amber/50 bg-solar-amber/15 px-1.5 text-[9px] font-bold uppercase text-solar-gold">Milestone</span>}
                              {r.status === 'On Hold' && <PauseCircle className="h-3.5 w-3.5 shrink-0 text-solar-amber" />}
                            </div>
                          </td>);
      case 'qty': return (colEdit && canField('quantity') ? cellIn(a, 'quantity', 'text', { min: 0, step: 'any', placeholder: modeOf(a.section) === 'quantity' ? 'NA' : '—' }) : vc(a, 'quantity', 'text', r.quantity != null && Number(r.quantity) > 0 ? Number(r.quantity).toLocaleString('en-IN') : modeOf(a.section) === 'quantity' ? <span className="font-sans text-xs font-semibold text-amber-300" title="Total Qty NA: not quantity based — Progress % is entered directly">NA</span> : <span className="text-slate-600">—</span>, 'whitespace-nowrap border-b border-dark-800 px-3 text-right font-mono text-sky-200', { min: 0, step: 'any' }));
      case 'uom': return (colEdit && canField('quantity') ? <td className={clsx('border-b border-dark-800 p-0', draft[a.activityId] && 'uom' in draft[a.activityId] && 'bg-solar-amber/15')}>
                                <input className="sheet-input min-w-[80px]" list="uom-list" placeholder="Nos" value={r.uom ?? ''} onChange={(e) => change(a, 'uom', e.target.value)} />
                              </td> : vc(a, 'uom', 'text', r.uom ? <span className="text-sky-200">{r.uom}</span> : <span className="text-slate-600">—</span>, 'whitespace-nowrap border-b border-dark-800 px-3', { placeholder: 'Nos', list: 'uom-list' }));
      case 'done': return ((modeOf(a.section) === 'milestone'
                            ? <td className="whitespace-nowrap border-b border-dark-800 px-2 text-right">
                                {canField('approvedOn', a) ? (
                                  <select aria-label={`Approval ${a.activityId}`} className={clsx('rounded-md border bg-dark-900 px-2 py-1 text-sm font-semibold', r.approvedOn ? 'border-emerald-500/50 text-emerald-300' : 'border-dark-600 text-slate-400')}
                                    value={r.approvedOn ? 'yes' : 'no'} disabled={!!busy}
                                    onChange={(e) => { const yes = e.target.value === 'yes'; run('save', () => api.updateActivities(project!.id, { activities: [{ activityId: a.activityId, approvedOn: yes ? a.approvedOn || m.today : null }] as never }), `${a.activityId} ${yes ? 'approved' : 'marked not approved'}`); }}>
                                    <option value="no">Not approved</option>
                                    <option value="yes">✓ Approved</option>
                                  </select>
                                ) : r.approvedOn ? <span className="font-semibold text-emerald-300">✓ Approved</span> : <span className="text-slate-500">Not approved</span>}
                              </td>
                            : modeOf(a.section) === 'quantity'
                              ? vc(a, 'completedQty', 'text', isQtyNA(r) ? <span className="font-sans text-xs text-amber-300/80" title="NA: not quantity based — enter Progress % directly (type a number here to calculate again)">NA · manual %</span> : Number(r.completedQty ?? 0).toLocaleString('en-IN'), 'whitespace-nowrap border-b border-dark-800 px-3 text-right font-mono text-emerald-200', { min: 0, step: 'any', max: r.quantity ?? undefined })
                              : !pm && totalQty(r) != null
                                ? vc(a, 'completedQty', 'text', Number(r.completedQty ?? 0).toLocaleString('en-IN'), 'whitespace-nowrap border-b border-dark-800 px-3 text-right font-mono text-emerald-200', { min: 0, step: 'any', max: r.quantity ?? undefined })
                                : <td className="border-b border-dark-800 px-3 text-right text-slate-600">—</td>));
      case 'pdur': return (colEdit && canEdit ? cellIn(a, 'plannedDuration', 'number', { min: 0 }) : vc(a, 'plannedDuration', 'number', a.isMilestone ? '◆' : !r.plannedStartDate || !r.plannedEndDate ? '—' : `${r.plannedDuration} d`, 'border-b border-dark-800 text-center font-mono text-solar-gold', { min: 0 }));
      case 'pstart': return (colEdit && canEdit ? cellIn(a, 'plannedStartDate', 'date') : vc(a, 'plannedStartDate', 'date', fmt(r.plannedStartDate) || '—', 'border-b border-dark-800 text-center font-mono text-slate-200'));
      case 'pend': return (colEdit && canEdit ? cellIn(a, 'plannedEndDate', 'date') : vc(a, 'plannedEndDate', 'date', fmt(r.plannedEndDate) || '—', 'border-b border-dark-800 text-center font-mono text-slate-200'));
      case 'adur': return (colEdit && canEdit ? cellIn(a, 'actualDuration', 'number', { min: 1, placeholder: 'auto' }) : vc(a, 'actualDuration', 'number', ad != null ? `${ad} d` : '—', 'border-b border-dark-800 text-center font-mono text-cyan-300', { min: 1 }));
      case 'astart': return (colEdit && canEdit ? cellIn(a, 'actualStartDate', 'date') : vc(a, 'actualStartDate', 'date', fmt(r.actualStartDate) || '—', 'border-b border-dark-800 text-center font-mono text-slate-200'));
      case 'aend': return (colEdit && canEdit ? cellIn(a, 'actualEndDate', 'date') : vc(a, 'actualEndDate', 'date', fmt(r.actualEndDate) || '—', 'border-b border-dark-800 text-center font-mono text-slate-200'));
      case 'pct': return (colEdit && canEdit ? cellIn(a, 'progressPercent', 'text', { inputMode: 'decimal', placeholder: '0–100 / NA', title: 'Progress % (0–100), or NA if the activity does not apply' }) : (() => { const pc = pctOf(r); return vc(a, 'progressPercent', 'text', r.notApplicable ? <span className="rounded bg-slate-500/20 px-1.5 py-0.5 font-sans text-xs font-bold text-slate-300" title="Not applicable: left out of all progress (double-click and type a % to count it again)">NA</span> : pc == null ? <span className="text-xs text-slate-500">N/A</span> : <span title={!pm ? undefined : modeOf(r.section) !== 'quantity' ? 'Follows Approved / Not approved' : isQtyNA(r) ? 'Quantity NA: entered directly (double-click to edit)' : 'Completed ÷ total qty. Double-click to type a %: the completed qty changes with it'}>{pc}%{pm && r.pctManual && !isQtyNA(r) && modeOf(r.section) === 'quantity' ? <span className="ml-1 rounded bg-amber-500/15 px-1 font-sans text-[9px] font-bold uppercase text-amber-300">manual</span> : null}</span>, clsx('border-b border-dark-800 text-center font-mono font-semibold', (pc ?? 0) >= 100 ? 'text-emerald-300' : (pc ?? 0) > 0 ? 'text-solar-gold' : 'text-slate-400'), { inputMode: 'decimal', placeholder: '0–100 / NA' }); })());
      case 'status': return <td className="border-b border-dark-800 px-2 text-center">
                            <div className="flex items-center justify-center gap-1.5">{r.notApplicable ? <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-xs font-bold text-slate-300" title="Not applicable: not counted">NA</span> : <><StatusBadge status={mm.status} />{mm.delayDays > 0 && <span className="font-mono text-[11px] text-brand-rose">+{mm.delayDays}d</span>}</>}</div>
                          </td>;
      case 'incharge': return (colEdit && canField('incharge') ? <td className={clsx('border-b border-dark-800 p-0', draft[a.activityId] && 'incharge' in draft[a.activityId] && 'bg-solar-amber/15')}>
                                <input className="sheet-input min-w-[150px]" list="incharge-list" placeholder="Name" value={r.incharge ?? ''} onChange={(e) => change(a, 'incharge', e.target.value)} />
                              </td> : vc(a, 'incharge', 'text', r.incharge ? <span className="flex items-center gap-1.5 truncate text-violet-200"><UserRound className="h-3.5 w-3.5 shrink-0" />{r.incharge}</span> : <span className="text-slate-600">—</span>, 'max-w-[180px] border-b border-dark-800 px-3', { placeholder: 'Staff name' }));
      case 'reason': return (colEdit && canField('incharge') ? <td className={clsx('border-b border-dark-800 p-0', draft[a.activityId] && 'delayReason' in draft[a.activityId] && 'bg-solar-amber/15')}>
                                <input className={clsx('sheet-input min-w-[200px]', mm.delayDays > 0 && !r.delayReason && 'placeholder:text-rose-400')} placeholder={mm.delayDays > 0 ? 'Why is it delayed?' : ''} value={r.delayReason ?? ''} onChange={(e) => change(a, 'delayReason', e.target.value)} />
                              </td> : vc(a, 'delayReason', 'text', r.delayReason ? <span className="block truncate text-rose-200" title={r.delayReason}>{r.delayReason}</span>
                                  : mm.delayDays > 0 ? <span className="flex items-center gap-1 text-xs text-rose-400"><AlertTriangle className="h-3.5 w-3.5" />Reason needed</span> : <span className="text-slate-600">—</span>, 'max-w-[240px] border-b border-dark-800 px-3', { placeholder: 'Why is it delayed?' }));
      case 'actions': return <td className="border-b border-dark-800 px-2 text-center">
                            <button disabled={!canEdit} onClick={() => setEditRow(byId.get(a.activityId) ?? a)} className="inline-flex items-center gap-1 rounded-md border border-brand-blue/50 bg-brand-blue/10 px-2.5 py-1 text-xs font-semibold text-blue-300 hover:bg-brand-blue/20 disabled:opacity-40"><Pencil className="h-3 w-3" />Edit</button>
                          </td>;
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Master Schedule" right={<div className="flex flex-wrap items-center gap-2"><UserUpdatesButton s={updates} /><Button onClick={() => setView('dashboard')}><LayoutGrid className="h-4 w-4" />Go to Dashboard</Button></div>} />
      <UserUpdatesPanel s={updates} />
      <ProjectInfoBar project={project!} days={wd} packages={activities.length} fmtDate={fmt} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-60"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter activities..." className="w-full pl-9" /></div>
        <Select value={section} onChange={(e) => setSection(e.target.value)} className="w-auto min-w-[230px]"><option value="">All Sections ({allSections.length})</option>{[...ORDER.filter((s) => allSections.includes(s)), ...allSections.filter((s) => !ORDER.includes(s))].map((s) => <option key={s}>{s}</option>)}</Select>
        {canPlan && <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Import Excel File</Button>}
        <Button variant="outline" className="!border-brand-emerald/50 !text-emerald-300" onClick={() => downloadTemplate(project!.name, activities)}><Download className="h-4 w-4" />Template</Button>
        <Button variant="outline" loading={busy === 'xlsx'} onClick={exportSuite}><FileDown className="h-4 w-4" />Export Excel</Button>
        <ApprovedModal projectId={project!.id} />
        {canPlan && <Button onClick={() => setAddSec(section || CUSTOM_SECTION)}><Plus className="h-4 w-4" />Add Activity</Button>}
        {canEdit && <Button variant="outline" className={clsx(colEdit ? '!border-brand-cyan !bg-brand-cyan/20 !text-cyan-200' : '!border-brand-cyan/50 !text-cyan-300')} onClick={() => setColEdit(!colEdit)}><Columns3 className="h-4 w-4" />{colEdit ? 'Exit Column Edit' : 'Column Edit'}</Button>}
        {dirty > 0 ? (
          <>
            <Button loading={busy === 'save'} onClick={save}><Save className="h-4 w-4" />Save ({dirty})</Button>
            <Button variant="ghost" onClick={() => setDraft({})}><Undo2 className="h-4 w-4" />Discard</Button>
          </>
        ) : <span className="flex items-center gap-1.5 rounded-lg border border-dark-600 px-3 py-2 text-sm text-slate-400"><Save className="h-4 w-4" />Saved</span>}
        {canPlan && (
          <div className="ml-auto flex gap-2">
            {(user.role === 'Admin' || user.canApprove) && <Button variant="ghost" size="sm" loading={busy === 'base'} onClick={() => confirm('Set the baseline equal to the current plan?') && run('base', () => api.updateActivities(project!.id, { action: 'rebaseline' }), 'Baseline updated')}><Lock className="h-3.5 w-3.5" />Re-baseline</Button>}
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-dark-700 bg-[#0b111c]">
        <div className="max-h-[70vh] overflow-auto">
          <table className="grid-table sched-lines w-full border-collapse text-sm" style={{ minWidth: Math.max(900, cols.length * 140) }}>
            <thead className="sticky top-0 z-10 bg-dark-850">
              <tr>
                {cols.map((k) => headOf[k])}
              </tr>
            </thead>
            <tbody>
              {groups.map((g, gIdx) => {
                // Every section heading gets its own colour band.
                const color = secColors.get(g) ?? SERIES[gIdx % SERIES.length];
                const list = rows.filter((a) => a.section === g);
                const isCol = collapsed.has(g);
                // Weighted progress (same engine as the Dashboard), never a simple average. Unsaved edits are included.
                const secAll = activities.filter((a) => a.section === g).map((a) => merged(a)).map((x) => (pm ? { ...x, progressPercent: pctOf(x) ?? 0 } : x));
                const secW = weightsFor(secAll);
                const secProg = secAll.length ? secAll.reduce((x, a, i) => x + (secW[i] * Math.min(100, Math.max(0, Number(a.progressPercent)))) / 100, 0).toFixed(2) : '0.00';
                const secStart = firstStart(list, '');
                const secEnd = lastEnd(list, '');
                return (
                  <Fragment key={g}>
                    {/* Section heading: the section colour fills the whole row, edge to edge. It has a cell under every column
                        heading, so the column lines run unbroken from the heading to the last row; the title lies over them. */}
                    <tr className="sec-row" style={{ ['--sec' as string]: color }}>
                      <td colSpan={2} className="relative z-[1] border-t px-3 py-2.5" style={{ borderLeft: `4px solid ${color}` }}>
                        <div className="sec-title flex w-max items-center gap-2.5 whitespace-nowrap pr-3">
                          <button onClick={() => toggle(g)} className="text-slate-300">{isCol ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</button>
                          <span className="h-3 w-3 rounded-full" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
                          <span className="font-bold" style={{ color }}>SECTION {sectionNo.get(g)}: {g}</span>
                          <span className="font-mono text-xs text-slate-300">({list.length} activities)</span>
                          {secStart && <span className="font-mono text-[11px] text-slate-400">{fmt(secStart)} → {fmt(secEnd)}</span>}
                          <span className="rounded px-1.5 py-0.5 font-mono text-[11px] font-bold" style={{ color, background: `${color}22` }}>{secProg}%</span>
                          {canPlan && <button onClick={() => setAddSec(g)} className="flex items-center gap-1 rounded-md border border-solar-amber/50 px-2 py-0.5 text-xs font-semibold text-solar-gold hover:bg-solar-amber/10"><Plus className="h-3 w-3" />Add Activity</button>}
                        </div>
                      </td>
                      {cols.slice(2).map((k) => <td key={k} className="border-t" />)}
                    </tr>
                    {!isCol && list.map((a) => {
                      const mm = m.an.byId.get(a.activityId)!;
                      const r = merged(a);
                      const ad = adOf(r);
                      return (
                        <tr key={a.id} className="hover:bg-dark-800/40">
                          {cols.map((k) => <Fragment key={k}>{cellOf(k, a, r, mm, ad)}</Fragment>)}
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-4 border-t border-dark-700 bg-dark-900 px-4 py-2.5 font-mono text-xs text-slate-400">
          <span>Total Rows: <b className="text-white">{activities.length} Activities</b></span>
          <span>Completed: <b className="text-emerald-300">{m.kpis.completed}</b></span>
          <span>In Progress: <b className="text-solar-gold">{m.kpis.inProgress}</b></span>
          <span>Delayed: <b className="text-brand-rose">{m.kpis.delayed}</b></span>
          {canEdit && <span className="text-slate-500">Tip: double-click any cell to edit · Enter saves · Esc cancels</span>}
          <span className="ml-auto flex items-center gap-1.5">{dirty ? <span className="text-solar-gold">{dirty} unsaved row{dirty > 1 ? 's' : ''}. Click Save.</span> : <><CheckCircle2 className="h-4 w-4 text-brand-emerald" /><span className="text-emerald-300">All changes saved permanently</span></>}</span>
        </div>
      </div>


      <datalist id="incharge-list">{inchargeNames.map((n) => <option key={n} value={n} />)}</datalist>
      <datalist id="uom-list">{[...new Set([...UOMS, ...activities.map((a) => a.uom ?? '').filter(Boolean)])].map((n) => <option key={n} value={n} />)}</datalist>
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      {addSec && <AddActivityModal open onClose={() => setAddSec(null)} initialSection={addSec} />}
      {editRow && <EditActivityModal act={editRow} onClose={() => setEditRow(null)} />}
    </div>
  );
}

/** Units offered when typing a UOM (any other text is allowed too). */
const UOMS = ['Nos', 'No', 'Set', 'LS', 'Meters', 'Acres', 'Pairs', 'Kg', 'MT', 'Sqm', 'Cum', 'Km', 'Lot'];

function EditActivityModal({ act, onClose }: { act: Activity; onClose: () => void }) {
  const { project, activities, applyUpdate, toast, cal, user } = useApp();
  // Completed Qty marked NA shows as "NA" in the dialog; typing a number (or clearing it) undoes the NA.
  const [init] = useState<Activity>(() => (act.qtyNa ? ({ ...act, completedQty: 'NA' as unknown as number }) : act));
  const [r, setR] = useState<Activity>(init);
  const [busy, setBusy] = useState('');
  // Project without a progress model that has quantities: Progress % follows Completed ÷ Total Qty when either changes.
  const plainQty = !project?.progressModel && totalQty(act) != null;
  const set = (k: string, v: unknown) => setR((cur) => {
    const linkOn = project?.progressModel ? sectionOf(project.progressModel, cur.section)?.mode === 'quantity' : true;
    return { ...cur, ...(k === 'completedQty' ? { qtyNa: isNA(v), pctManual: false } : {}), ...(k === 'progressPercent' ? { pctManual: false } : {}), ...linked(act, cur, k, derive(cal, cur, k, v), linkOn) } as Activity;
  });
  const custom = act.activityId.startsWith('CUS-');
  const lock = isActualsOnly(user); // user@: planned fields, name, section, department and remarks are read-only
  const ad = actualDur(cal, r);
  const pmMode = project?.progressModel ? sectionOf(project.progressModel, r.section)?.mode ?? null : null;
  const pmPct = pmMode ? activityPct(r, pmMode) : null;
  const canReviseQty = !project?.progressModel || hasFullAccess(user) || user.role === 'Admin' || !!user.canApprove;
  const save = async () => {
    const p: Record<string, unknown> = {};
    for (const k of ['activityName', 'section', 'department', 'plannedDuration', 'plannedStartDate', 'plannedEndDate', 'actualStartDate', 'actualEndDate', 'progressPercent', 'status', 'remarks', 'incharge', 'delayReason', 'inchargePerf', 'quantity', 'uom', 'bomQty', 'bomUom', 'completedQty', 'approvedOn', 'pctManual', 'notApplicable'] as const)
      if (String(r[k] ?? '') !== String(init[k] ?? '')) p[k] = r[k];
    if (!Object.keys(p).length) return onClose();
    setBusy('save');
    try {
      applyUpdate(await api.updateActivities(project!.id, { activities: [{ activityId: act.activityId, ...p }] as never }));
      toast(`${act.activityId} saved`);
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  const del = async () => {
    if (!confirm(`Delete custom activity ${act.activityId}?`)) return;
    setBusy('del');
    try {
      applyUpdate(await api.updateActivities(project!.id, { deleteIds: [act.activityId] }));
      toast(`${act.activityId} deleted`);
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  return (
    <Modal open onClose={onClose} title={<span>Edit activity <span className="font-mono text-solar-gold">{act.activityId}</span></span>} wide>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="md:col-span-3"><Field label="Activity name"><Input className="w-full" disabled={lock} value={r.activityName} onChange={(e) => set('activityName', e.target.value)} /></Field></div>
        <Field label="Section"><Select disabled={lock} value={r.section} onChange={(e) => set('section', e.target.value)}>{[...new Set([r.section, ...projectSectionList(activities)])].map((s) => <option key={s}>{s}</option>)}</Select></Field>
        <Field label="Department"><Select disabled={lock} value={String(r.department)} onChange={(e) => set('department', e.target.value)}>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></Field>
        {pmMode === 'quantity' ? (
          <Field label={isQtyNA(r) ? 'Progress % (NA — enter directly)' : 'Progress % (sets the completed qty)'}>
            <div className="flex gap-2">
              <Input className="w-full" inputMode="decimal" placeholder="0–100 or NA" value={r.notApplicable ? 'NA' : isManualPct(r, pmMode) || String(r.progressPercent) !== String(init.progressPercent) ? r.progressPercent : pmPct ?? 0} onChange={(e) => set('progressPercent', e.target.value)} />
            </div>
          </Field>
        ) : pmMode ? (
          <Field label="Progress % (automatic)"><Input className="w-full" disabled value={pmPct == null ? 'N/A – no total quantity' : `${pmPct}%`} title="Calculated from the quantities / approval date" /></Field>
        ) : <Field label="Progress % (or NA)"><Input className="w-full" inputMode="decimal" placeholder="0–100 or NA" value={r.notApplicable ? 'NA' : r.progressPercent} onChange={(e) => set('progressPercent', e.target.value)} title="Type NA if this activity does not apply: it is then left out of all progress" /></Field>}
        {(pmMode === 'quantity' || plainQty) && totalQty(r) != null && <Field label={`${/procurement/i.test(r.section) ? 'Qty (BoM/PR) received & accepted' : 'Completed qty'}${r.quantity != null ? ` (of ${Number(r.quantity).toLocaleString('en-IN')}${r.uom ? ` ${r.uom}` : ''})` : ''}`}><Input className="w-full" value={r.completedQty ?? ''} placeholder="0 (or NA: enter Progress % directly)" onChange={(e) => set('completedQty', e.target.value === '' ? null : e.target.value)} /></Field>}
        {pmMode === 'milestone' && <Field label="Final approval"><Select value={r.approvedOn ? 'yes' : 'no'} onChange={(e) => set('approvedOn', e.target.value === 'yes' ? act.approvedOn || todayIso() : null)}><option value="no">Not approved</option><option value="yes">✓ Approved</option></Select></Field>}
        {(project?.progressModel || plainQty) && <>
        <Field label="Total quantity"><Input className="w-full" disabled={lock || !canReviseQty} value={r.quantity ?? ''} placeholder={pmMode === 'quantity' ? 'NA (blank = Progress % entered directly)' : '—'} onChange={(e) => set('quantity', e.target.value === '' ? null : e.target.value)} /></Field>
        <Field label="UOM (unit)"><Input className="w-full" list="uom-list" disabled={lock} value={r.uom ?? ''} placeholder="Nos, Meters, Set, LS…" onChange={(e) => set('uom', e.target.value)} /></Field>
        {/procurement/i.test(r.section) && <><Field label="SCM report Qty (BoM/PR) — reference only"><Input className="w-full" type="number" min={0} step="any" disabled={lock} value={r.bomQty ?? ''} placeholder="—" onChange={(e) => set('bomQty', e.target.value === '' ? null : e.target.value)} /></Field>
        <Field label="BoM unit"><Input className="w-full" list="uom-list" disabled={lock} value={r.bomUom ?? ''} placeholder="Nos, Meters…" onChange={(e) => set('bomUom', e.target.value)} /></Field></>}
        </>}
      </div>
      <div className="mt-4 grid gap-3 rounded-xl border border-dark-700 bg-dark-950/50 p-3 md:grid-cols-3">
        <Field label="Planned duration (working days)"><Input className="w-full" type="number" min={0} disabled={lock || r.isMilestone} value={r.plannedDuration} onChange={(e) => set('plannedDuration', e.target.value)} /></Field>
        <Field label="Planned start"><Input className="w-full" type="date" disabled={lock} value={r.plannedStartDate} onChange={(e) => set('plannedStartDate', e.target.value)} /></Field>
        <Field label="Planned end"><Input className="w-full" type="date" disabled={lock} value={r.plannedEndDate} onChange={(e) => set('plannedEndDate', e.target.value)} /></Field>
        <Field label="Actual duration (working days)"><Input className="w-full" type="number" min={1} placeholder="auto" value={ad ?? ''} onChange={(e) => set('actualDuration', e.target.value)} /></Field>
        <Field label="Actual start"><Input className="w-full" type="date" value={r.actualStartDate ?? ''} onChange={(e) => set('actualStartDate', e.target.value)} /></Field>
        <Field label="Actual end"><Input className="w-full" type="date" value={r.actualEndDate ?? ''} onChange={(e) => set('actualEndDate', e.target.value)} /></Field>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <Field label="Hold">
          <button type="button" onClick={() => set('status', r.status === 'On Hold' ? 'Active' : 'On Hold')} className={clsx('flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold', r.status === 'On Hold' ? 'border-solar-amber bg-solar-amber/15 text-solar-gold' : 'border-dark-600 text-slate-300')}>
            <PauseCircle className="h-4 w-4" />{r.status === 'On Hold' ? 'On Hold (click to release)' : 'Not on hold'}
          </button>
        </Field>
        <Field label="Activity incharge"><Input className="w-full" list="incharge-list" value={r.incharge ?? ''} onChange={(e) => set('incharge', e.target.value)} placeholder="Staff name" /></Field>
        <Field label="Delay reason (if delayed)"><Input className="w-full" value={r.delayReason ?? ''} onChange={(e) => set('delayReason', e.target.value)} placeholder="e.g. Land owner dispute, material not delivered" /></Field>
        <div className="md:col-span-3"><Field label="Remarks / hold reason"><Input className="w-full" disabled={lock} value={r.remarks ?? ''} onChange={(e) => set('remarks', e.target.value)} /></Field></div>
      </div>
      <div className="mt-5 flex items-center gap-2">
        {custom && user.canEdit && !lock && <Button variant="danger" loading={busy === 'del'} onClick={del}><Trash2 className="h-4 w-4" />Delete</Button>}
        <span className="flex-1 text-xs text-slate-500">Dates follow the working calendar: all 7 days are working (Sundays included); only gazetted holidays are skipped.</span>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button loading={busy === 'save'} onClick={save}><Save className="h-4 w-4" />Save activity</Button>
      </div>
    </Modal>
  );
}

export function AddActivityModal({ open, onClose, initialSection = CUSTOM_SECTION }: { open: boolean; onClose: () => void; initialSection?: string }) {
  const { project, activities, applyUpdate, toast, user, cal } = useApp();
  const [f, setF] = useState({ activityName: '', section: initialSection, department: user.department, plannedStartDate: project?.plannedStartDate ?? '', plannedDuration: 5 });
  const [busy, setBusy] = useState(false);
  const secList = projectSectionList(activities);
  const inSec = activities.filter((a) => a.section === f.section).sort((a, b) => a.sNo - b.sNo);
  const [after, setAfter] = useState(''); // '' = after the last activity of the section
  const afterId = after && (after === INSERT_AT_START || inSec.some((a) => a.activityId === after)) ? after : '';
  const newSno = !inSec.length ? Math.max(0, ...activities.map((a) => a.sNo)) + 1 : afterId === INSERT_AT_START ? inSec[0].sNo : (afterId ? inSec.find((a) => a.activityId === afterId)! : inSec[inSec.length - 1]).sNo + 1;
  const nextId = () => {
    const ids = new Set(activities.map((a) => a.activityId));
    let n = activities.filter((a) => a.activityId.startsWith('CUS-')).length;
    let id: string;
    do id = `CUS-${String(++n).padStart(3, '0')}`; while (ids.has(id));
    return id;
  };
  const end = isValidIso(f.plannedStartDate) && f.plannedDuration > 0 ? cal.finishFrom(f.plannedStartDate, f.plannedDuration) : f.plannedStartDate;
  const submit = async () => {
    if (!f.activityName.trim()) return toast('Activity name required', 'err');
    setBusy(true);
    try {
      applyUpdate(await api.updateActivities(project!.id, { activities: [{ activityId: nextId(), ...f, plannedEndDate: end, ...(afterId ? { insertAfter: afterId } : {}) }] as never }));
      toast('Activity added');
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Add project-specific activity">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Activity name"><Input className="w-full" value={f.activityName} onChange={(e) => setF({ ...f, activityName: e.target.value })} /></Field></div>
        <Field label="Section"><Select value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })}>{secList.map((s, i) => <option key={s} value={s}>{s === CUSTOM_SECTION ? s : `${i + 1}. ${s}`}</option>)}</Select></Field>
        <Field label="Department"><Select value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })}>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></Field>
        <div className="sm:col-span-2"><Field label="Insert after S.No"><Select aria-label="Insert after S.No" value={afterId} onChange={(e) => setAfter(e.target.value)} disabled={!inSec.length}>
          {inSec.length ? <option value="">{`After ${inSec[inSec.length - 1].sNo}. ${inSec[inSec.length - 1].activityName} (end of section)`}</option> : <option value="">New section: at the end</option>}
          {inSec.length > 0 && <option value={INSERT_AT_START}>{`At the start of the section (before ${inSec[0].sNo})`}</option>}
          {inSec.slice(0, -1).map((a) => <option key={a.activityId} value={a.activityId}>{`After ${a.sNo}. ${a.activityName}`}</option>)}
        </Select></Field>
        <p className="mt-1 text-xs text-slate-400">New activity becomes S.No <b className="font-mono text-solar-gold">{newSno}</b>; the activities below move down by one.</p></div>
        <Field label="Planned start"><Input className="w-full" type="date" value={f.plannedStartDate} onChange={(e) => setF({ ...f, plannedStartDate: e.target.value })} /></Field>
        <Field label="Duration (working days)"><Input className="w-full" type="number" min={0} value={f.plannedDuration} onChange={(e) => setF({ ...f, plannedDuration: Number(e.target.value) })} /></Field>
      </div>
      <p className="mt-3 text-xs text-slate-400">Planned end: <b className="font-mono text-solar-gold">{fmt(end)}</b> (working calendar)</p>
      <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={busy}><Plus className="h-4 w-4" />Add activity</Button></div>
    </Modal>
  );
}

