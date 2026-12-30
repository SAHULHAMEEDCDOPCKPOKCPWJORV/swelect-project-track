import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkCalendar } from '../../src/lib/calendar';
import { activityPct, applyProgressModel, isManualPct, linkQtyPct, pctFromQty, progressInput, qtyFromPct, sectionProgress, type ProgressModel } from '../../src/lib/qtyProgress';
import { weightsFor, earnedPct } from '../../src/lib/schedule';
import type { Activity } from '../../src/lib/types';

const cal = new WorkCalendar([]);
const mk = (id: string, section: string, ps: string | null, pe: string | null, x: Partial<Activity> = {}): Activity => ({
  id: `P__${id}`, projectId: 'P', sNo: 1, activityId: id, activityName: id, section, department: 'PRO',
  plannedDuration: ps && pe ? cal.countWorking(ps, pe) : 0, plannedStartDate: ps as string, plannedEndDate: pe as string, baselineStartDate: ps, baselineEndDate: pe,
  actualDuration: null, actualStartDate: null, actualEndDate: null, progressPercent: 0, weightage: 0, isMilestone: false, delayDays: 0, delayLabel: '0',
  status: 'Not Started', remarks: '', incharge: '', delayReason: '', quantity: null, uom: '', completedQty: null, approvedOn: null, ...x,
});
const model: ProgressModel = { sections: [{ name: 'Land', mode: 'quantity', weight: 10 }, { name: 'Procurement', mode: 'quantity', weight: 60 }, { name: 'CEIG Approvals', mode: 'milestone', weight: 30 }] };

test('activity progress from quantities and approvals', () => {
  assert.equal(activityPct(mk('A', 'Procurement', '2026-10-01', '2026-10-10', { quantity: 39872, completedQty: 9968 }), 'quantity'), 25);
  assert.equal(activityPct(mk('A', 'Procurement', '2026-10-01', '2026-10-10', { quantity: 2.5, completedQty: 1.25 }), 'quantity'), 50); // decimals
  assert.equal(activityPct(mk('A', 'Procurement', '2026-10-01', '2026-10-10', { quantity: null, progressPercent: 35 }), 'quantity'), 35); // Total Qty NA = Progress % entered directly
  assert.equal(activityPct(mk('A', 'Procurement', '2026-10-01', '2026-10-10', { quantity: 0 }), 'quantity'), 0);
  assert.equal(isManualPct({ quantity: null }, 'quantity'), true);
  assert.equal(isManualPct({ quantity: 5 }, 'quantity'), false);
  assert.equal(isManualPct({ quantity: null }, 'milestone'), false); // approvals stay on the approval date
  assert.equal(isManualPct({ quantity: 5, qtyNa: true }, 'quantity'), true); // Completed Qty NA
  assert.equal(isManualPct({ quantity: 5, completedQty: 'na' as never }, 'quantity'), true);
  assert.equal(activityPct(mk('A', 'Procurement', '2026-10-01', '2026-10-10', { quantity: 10, completedQty: 5, qtyNa: true, progressPercent: 12 }), 'quantity'), 12);
  assert.equal(activityPct(mk('M', 'CEIG Approvals', '2026-10-01', '2026-10-02'), 'milestone'), 0);
  assert.equal(activityPct(mk('M', 'CEIG Approvals', '2026-10-01', '2026-10-02', { approvedOn: '2026-12-01' }), 'milestone'), 100);
});

test('section weights drive activity weightage, overall progress and the engine alike', () => {
  const acts = applyProgressModel([
    mk('L1', 'Land', '2026-09-01', '2026-09-10', { quantity: 100, completedQty: 50, uom: 'Acres' }),
    mk('P1', 'Procurement', '2026-10-01', '2026-10-10', { quantity: 1000, completedQty: 1000, uom: 'Nos' }), // 10 days
    mk('P2', 'Procurement', '2026-10-01', '2026-10-30', { quantity: 500, completedQty: 0, uom: 'Meters' }), // 30 days
    mk('P3', 'Procurement', null, null, { quantity: 9, completedQty: 9, uom: 'Nos' }), // undated: no weight
    mk('C1', 'CEIG Approvals', '2026-11-01', '2026-11-02', { approvedOn: '2026-11-02' }),
    mk('C2', 'CEIG Approvals', '2026-11-03', '2026-11-04'),
    mk('C3', 'CEIG Approvals', '2026-11-05', '2026-11-06'),
    mk('X1', 'Other', '2026-11-05', '2026-11-06', { progressPercent: 100 }),
  ], { ...model, milestoneWeights: { C1: 2 } });
  const w = Object.fromEntries(acts.map((a) => [a.activityId, a.weightage]));
  assert.equal(w.L1, 10);
  assert.equal(w.P1 + w.P2, 60);
  assert.equal(w.P1, 15); // 10 of 40 planned days
  assert.equal(w.P3, 0);
  assert.equal(w.C1, 15); // weight 2 of 4
  assert.equal(w.X1, 0);
  const p = Object.fromEntries(acts.map((a) => [a.activityId, a.progressPercent]));
  assert.deepEqual([p.L1, p.P1, p.P2, p.P3, p.C1, p.C2], [50, 100, 0, 100, 100, 0]);
  const sp = sectionProgress(acts, { ...model, milestoneWeights: { C1: 2 } });
  const by = Object.fromEntries(sp.sections.map((s) => [s.name, s]));
  assert.equal(by.Land.progress, 50);
  assert.equal(by.Procurement.progress, 25);
  assert.equal(by['CEIG Approvals'].progress, 50);
  assert.equal(by['CEIG Approvals'].approved, 1);
  assert.equal(by['CEIG Approvals'].pending, 2);
  assert.deepEqual(by.Procurement.quantities.find((q) => q.uom === 'Meters'), { uom: 'Meters', total: 500, completed: 0, balance: 500 });
  assert.equal(sp.overall, 5 + 15 + 15); // 10%×50 + 60%×25 + 30%×50
  // the app's engine (weights → earned %) gives the same overall progress
  assert.ok(Math.abs(earnedPct(acts) - sp.overall) < 0.05, `${earnedPct(acts)} vs ${sp.overall}`);
  assert.ok(Math.abs(weightsFor(acts).reduce((s, x) => s + x, 0) - 100) < 1e-6);
});

test('completed quantity and Progress % set each other', () => {
  assert.equal(qtyFromPct(3903, 50), 1952);
  assert.equal(qtyFromPct(9940, 90), 8946);
  assert.equal(qtyFromPct(14.11, 44.3), 6.25);
  assert.equal(qtyFromPct(14.11, 100), 14.11);
  assert.equal(qtyFromPct(14.11, 0), 0);
  for (const t of [1, 2, 3, 0.5, 14.11, 28, 666, 27916, 83856.5]) for (let p = 0; p <= 1000; p++) {
    const q = qtyFromPct(t, p / 10);
    assert.ok(q >= 0 && q <= t); assert.equal(pctFromQty(t, q), p / 10, `${p / 10}% of ${t}`);
  }
  const a = mk('A', 'Procurement', '2026-10-01', '2026-10-10', { quantity: 200, completedQty: 50, progressPercent: 25 });
  assert.deepEqual(linkQtyPct({ ...a, completedQty: 100 }, 'completedQty'), { progressPercent: 50 });
  assert.deepEqual(linkQtyPct({ ...a, completedQty: null }, 'completedQty'), { progressPercent: 0 });
  assert.deepEqual(linkQtyPct({ ...a, progressPercent: 75 }, 'progressPercent'), { completedQty: 150 });
  assert.deepEqual(linkQtyPct({ ...a, quantity: 100 }, 'quantity'), { progressPercent: 50 });
  assert.deepEqual(linkQtyPct({ ...a, quantity: null }, 'progressPercent'), {}); // no total quantity: the % stands alone
  assert.deepEqual(linkQtyPct({ ...a, qtyNa: true }, 'progressPercent'), {});
});

test('typing NA letter by letter stays NA', () => {
  assert.deepEqual(progressInput(false, 'N'), { notApplicable: true });
  assert.deepEqual(progressInput(true, 'NAA'), { notApplicable: true });
  assert.deepEqual(progressInput(true, 'N'), { progressPercent: 0, notApplicable: false }); // one letter deleted: NA is cleared
  assert.deepEqual(progressInput(true, 'NA75'), { progressPercent: 75, notApplicable: false });
});
