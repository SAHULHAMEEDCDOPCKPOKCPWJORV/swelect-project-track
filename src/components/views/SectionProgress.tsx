'use client';
// Dashboard panel for a project with automatic progress (Rajasthan): one card per section with its own progress %,
// planned vs actual, completed / total / balance (per unit) or approved / pending milestones, and the overall
// progress from the management section weights (editable by Planning, Commissioning or an admin).
import { useMemo, useState } from 'react';
import { Scale } from 'lucide-react';
import { useApp } from '../AppShell';
import { Button, Field, Input, Modal } from '../ui';
import { api } from '@/lib/api';
import { hasFullAccess } from '@/lib/access';
import { sectionProgress, type ProgressModel } from '@/lib/qtyProgress';
import { sectionColorMap } from '@/lib/sectionColors';

const n = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });

export default function SectionProgress({ pm }: { pm: ProgressModel }) {
  const { activities, model, project, user, applyUpdate, toast } = useApp();
  const sp = useMemo(() => sectionProgress(activities, pm), [activities, pm]);
  const colors = sectionColorMap(pm.sections.map((s) => s.name));
  const planned = new Map((model?.sections ?? []).map((s) => [s.key, s.planned]));
  const canWeights = (hasFullAccess(user) && user.canEdit) || user.role === 'Admin';
  const [open, setOpen] = useState(false);
  const [w, setW] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const openWeights = () => { setW(Object.fromEntries(pm.sections.map((s) => [s.name, String(s.weight)]))); setOpen(true); };
  const total = Object.values(w).reduce((s, x) => s + (Number(x) || 0), 0);
  const save = async () => {
    setBusy(true);
    try {
      applyUpdate(await api.setProgressWeights(project!.id, { sectionWeights: Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Number(v) || 0])) }));
      toast('Section weights saved; progress recalculated');
      setOpen(false);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-2xl border border-dark-700 bg-dark-850 p-4">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-white">Section progress — automatic from quantities</h3>
          <p className="text-sm text-slate-300">Progress % = completed ÷ total quantity (approvals: officially approved milestones). Overall = Σ section progress × section weight.</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-right">
            <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-300">Overall progress</div>
            <div className="font-mono text-2xl font-extrabold text-white">{sp.overall.toFixed(1)}%</div>
          </div>
          {canWeights && <Button variant="outline" onClick={openWeights}><Scale className="h-4 w-4" />Section weights</Button>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {sp.sections.map((s, i) => {
          const c = colors.get(s.name) ?? '#10b981';
          const pl = planned.get(s.name);
          return (
            <div key={s.name} className="rounded-xl border border-dark-700 bg-dark-900/60 p-3" style={{ boxShadow: `inset 3px 0 0 ${c}` }}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-white"><span className="mr-1 text-slate-500">{i + 1}.</span>{s.name}</span>
                <span className="text-xs text-slate-400">weight {s.weightShare.toFixed(1)}%</span>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-extrabold" style={{ color: c }}>{s.progress == null ? 'N/A' : `${s.progress.toFixed(1)}%`}</span>
                {pl != null && <span className="text-xs text-slate-400">planned {pl.toFixed(1)}%</span>}
              </div>
              <div className="relative mt-1.5 h-2 overflow-hidden rounded bg-dark-700">
                {pl != null && <div className="absolute inset-y-0 left-0 bg-slate-500/50" style={{ width: `${Math.min(100, pl)}%` }} />}
                <div className="absolute inset-y-0 left-0" style={{ width: `${Math.min(100, s.progress ?? 0)}%`, background: c }} />
              </div>
              <div className="mt-2 space-y-0.5 text-xs text-slate-300">
                {s.mode === 'milestone' ? (
                  <>
                    <div>Approved <b className="text-emerald-300">{s.approved}</b> of {s.activities} milestones</div>
                    <div>Pending <b className="text-rose-300">{s.pending}</b></div>
                  </>
                ) : (
                  <>
                    <div>{s.complete} of {s.applicable} activities complete{s.manual ? <span className="text-amber-300" title="Progress % typed directly (quantity NA or manual override)"> · {s.manual} manual %</span> : null}</div>
                    {s.quantities.slice(0, 4).map((q) => (
                      <div key={q.uom} className="font-mono">{q.uom}: <span className="text-emerald-300">{n(q.completed)}</span> / {n(q.total)} · balance <span className="text-rose-300">{n(q.balance)}</span></div>
                    ))}
                    {s.quantities.length > 4 && <div className="text-slate-500">+ {s.quantities.length - 4} more units</div>}
                  </>
                )}
                {s.undated > 0 && <div className="text-slate-500">{s.undated} without planned dates (not weighted)</div>}
              </div>
            </div>
          );
        })}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Section weights (management approved)">
        <p className="mb-3 text-sm text-slate-300">Overall progress = Σ section progress × weight ÷ total weight. Weights are relative; they need not add up to 100.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {pm.sections.map((s) => (
            <Field key={s.name} label={`${s.name} (${s.mode === 'milestone' ? 'approval milestones' : 'quantities'})`}>
              <Input className="w-full" type="number" min={0} step="any" value={w[s.name] ?? ''} onChange={(e) => setW((x) => ({ ...x, [s.name]: e.target.value }))} />
            </Field>
          ))}
        </div>
        <p className="mt-2 text-sm text-slate-400">Total weight: <b className="text-white">{n(total)}</b></p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button loading={busy} disabled={total <= 0} onClick={save}>Save weights</Button>
        </div>
      </Modal>
    </section>
  );
}
