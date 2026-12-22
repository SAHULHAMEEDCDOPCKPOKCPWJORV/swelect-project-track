'use client';
// Master Schedule → "Approved schedule": the schedule as it was approved on the Create page (read only, never recalculated).
import { useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button, Modal } from '../ui';
import { useApp } from '../AppShell';
import ScheduleReview from './ScheduleReview';
import { api } from '@/lib/api';
import { diffDays, fmt } from '@/lib/calendar';
import { PLAIN_DAYS, floatOf, type ApprovedSchedule, type TypePlan } from '@/lib/projectTypes';

export default function ApprovedModal({ projectId }: { projectId: string }) {
  const { cal: appCal, project } = useApp();
  const [a, setA] = useState<ApprovedSchedule | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { let on = true; setA(null); api.approvedSchedule(projectId).then((r) => { if (on) setA(r.approved); }).catch(() => undefined); return () => { on = false; }; }, [projectId]);
  const view = useMemo(() => {
    if (!a) return null;
    const cal = a.plain ? PLAIN_DAYS : appCal;
    const plan: TypePlan = { dates: new Map(a.dates.map(([k, start, end]) => [k, { start, end }])), start: a.start, finish: a.finish, loop: null, calendarDays: diffDays(a.start, a.finish) + 1, workingDays: cal.countWorking(a.start, a.finish) };
    return { plan, floats: floatOf(a.rows, plan, cal) };
  }, [a, appCal]);
  if (!a || !view) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><ShieldCheck className="h-4 w-4" />Approved schedule</Button>
      <Modal open={open} onClose={() => setOpen(false)} wide title={<span>Approved schedule<span className="block text-xs font-normal text-slate-400">Approved {fmt(new Date(Date.parse(a.at) + 198e5).toISOString().slice(0, 10))} by {a.by}, from {a.type}. Read only.</span></span>}>
        <ScheduleReview title={project?.name ?? ''} rows={a.rows} plan={view.plan} floats={view.floats} />
      </Modal>
    </>
  );
}
