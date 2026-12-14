import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkCalendar } from '../../src/lib/calendar';
import { analyzeProject, buildSCurve, computeKpis, computeWeights, isPlanned, summarizeBy, validateModel, withDerivedFields } from '../../src/lib/schedule';
import { buildTimePhasedSCurve } from '../../src/lib/scurve';
import { fitSchedule } from '../../src/server/projectService';
import type { Activity } from '../../src/lib/types';

const cal = new WorkCalendar([]);
const mk = (i: number, ps: string | null, pe: string | null, extra: Partial<Activity> = {}): Activity => ({
  id: `P__A${i}`, projectId: 'P', sNo: i, activityId: `A${i}`, activityName: `act ${i}`, section: i === 2 ? 'Procurement' : 'Land', department: 'PRO',
  plannedDuration: ps && pe ? cal.countWorking(ps, pe) : 0, plannedStartDate: ps as string, plannedEndDate: pe as string, baselineStartDate: ps, baselineEndDate: pe,
  actualDuration: null, actualStartDate: null, actualEndDate: null, progressPercent: 0, weightage: 0, isMilestone: false, delayDays: 0, delayLabel: '0',
  status: 'Not Started', remarks: '', incharge: '', delayReason: '', quantity: null, uom: '', ...extra,
});

test('activities without planned dates are kept but left out of the plan', () => {
  let acts = [mk(1, '2026-10-01', '2026-10-10', { progressPercent: 50, actualStartDate: '2026-10-02' }), mk(2, null, null, { quantity: 38100, uom: 'Meters' }), mk(3, '2026-11-01', '2026-11-05')];
  assert.equal(isPlanned(acts[1]), false);
  const w = computeWeights(acts);
  assert.equal(w[1], 0); // no duration, no weight
  acts = acts.map((a, i) => ({ ...a, weightage: w[i] }));
  const today = '2026-12-14';
  const an = analyzeProject(acts, cal, today);
  assert.equal(an.byId.size, 3);
  assert.equal(an.byId.get('A2')!.status, 'Not Started');
  assert.equal(an.byId.get('A2')!.delayDays, 0);
  assert.equal(an.plannedFinish, '2026-11-05');
  const d = withDerivedFields(acts, an);
  assert.equal(d[1].status, 'Not Started');
  const curve = buildSCurve(acts, cal, an);
  assert.ok(curve.length > 0);
  assert.ok(Math.abs(curve[curve.length - 1].planned - 100) < 1e-6);
  const k = computeKpis(acts, cal, an);
  assert.equal(k.total, 3);
  const secs = summarizeBy(acts, 'section', cal, an);
  const proc = secs.find((s) => s.key === 'Procurement')!;
  assert.equal(proc.start, '');
  assert.equal(proc.planned, 0);
  assert.ok(validateModel(acts, cal, an, curve, k));
  const ts = buildTimePhasedSCurve(acts, { cal, today });
  assert.ok(ts.points.length > 0);
  // fitting the plan to a new length leaves undated activities untouched
  const fit = fitSchedule(acts, cal, '2026-10-01', 60);
  assert.equal(fit[1].plannedStartDate, null);
  assert.ok(fit[2].plannedEndDate > '2026-11-05');
});

test('an activity whose dates are cleared stops counting until it is dated again', async () => {
  const { weightsFor, plannedPctAt } = await import('../../src/lib/schedule');
  const acts = [mk(1, '2026-10-01', '2026-10-10', { weightage: 60 }), mk(2, null, null, { weightage: 40 })];
  const w = weightsFor(acts);
  assert.equal(w[0], 100);
  assert.equal(w[1], 0);
  const { WorkIndex } = await import('../../src/lib/calendar');
  const idx = new WorkIndex(cal, '2026-09-30', '2026-12-31');
  assert.ok(Math.abs(plannedPctAt(acts, idx, '2026-12-31') - 100) < 1e-9);
});

test('SCM stages: report statuses map to progress', async () => {
  const { scmLineStage, scmStagePct } = await import('../../src/lib/scm');
  const p = (o: string, d: string) => scmLineStage(o, d).pct;
  assert.equal(p('PO/OLA Issued', 'Dispatched (In- Transit)'), 90);
  assert.equal(p('PO/OLA Issued', 'MDCC Issued & Ready for Dispatch'), 75);
  assert.equal(p('PO/OLA Issued', 'Materails Ready & Inspection Call Awaited'), 60);
  assert.equal(p('In-house Production', 'Materails Ready & Inspection Call Awaited'), 60);
  assert.equal(p('PO/OLA Issued', 'Inspection Call recd & Inspection Scheduled'), 60);
  assert.equal(p('PO/OLA Issued', 'Manufacturing in Progress'), 30);
  assert.equal(p('PO/OLA Issued', 'Manufacturing Clreance Awaited'), 10);
  assert.equal(p('PO/OLA Issued', '0'), 10);
  assert.equal(p('PO/OLA Issued', 'Delivered (100%)'), 100);
  assert.equal(p('Material In-Stock', 'In-Stock at HO Store'), 100);
  assert.equal(p('Under Technical Evaluation', 'Drawings Submitted Under Approval'), 0);
  assert.equal(p('PO Creation / Under Approval', '0'), 0);
  assert.equal(p('Hold', '0'), 0);
  assert.equal(scmStagePct('Dispatched (in transit)'), 90);
  assert.equal(scmStagePct('Manufacturing ×4 · Ready / inspection ×2'), null);
});
