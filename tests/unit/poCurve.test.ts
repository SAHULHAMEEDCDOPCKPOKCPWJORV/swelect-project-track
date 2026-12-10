// Contractor work vs payment S-curve.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poByVendor, type PoLine } from '../../src/lib/poReport';
import { contractorCurve } from '../../src/lib/poCurve';

const cal = { isWorking: (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0 };
const act = (id: string, s: string, e: string, pc: number, as: string | null, ae: string | null) =>
  ({ activityId: id, sNo: Number(id.slice(1)), activityName: id, section: 'CIVIL', department: 'SITE', plannedDuration: 10, plannedStartDate: s, plannedEndDate: e, actualStartDate: as, actualEndDate: ae, progressPercent: pc, weightage: 0 });
const acts = [act('A1', '2026-01-05', '2026-01-31', 100, '2026-01-05', '2026-01-30'), act('A2', '2026-02-02', '2026-02-28', 0, null, null)];
const line = (p: Partial<PoLine>): PoLine => ({ id: Math.random().toString(), projectId: 'P', lineNo: 1, vendor: 'V', poNo: '1', poDate: '2026-01-01', scope: '', poValue: 1000, invoiceNo: 'I', invoiceDate: '2026-02-05', invoiceValue: 300, paymentValue: 330, paymentDate: '2026-02-20', status: 'PAYMENT DONE', ...p });

test('work progress today equals the table; paid follows the payment date', () => {
  const [v] = poByVendor([line({})], { '1': { activityIds: ['A1', 'A2'] } }, acts as never);
  assert.equal(v.progress, 50);
  const c = contractorCurve(v, cal, '2026-03-10');
  assert.equal(c.workToday, 50);
  assert.equal(c.plannedToday, 100);
  assert.equal(c.paidToday, 30);
  assert.equal(c.invoicedToday, 30);
  assert.equal(c.gap, 20);
  const before = c.points.filter((p) => p.date < '2026-02-20' && p.date >= '2026-02-05');
  assert.ok(before.length && before.every((p) => p.paid === 0 && p.invoiced === 30), JSON.stringify(before));
  const jan = c.points.find((p) => p.date === '2026-01-31' || p.date === '2026-02-01');
  assert.ok(jan && jan.work! > 45 && jan.planned! >= 45, JSON.stringify(jan));
  const upto = c.points.filter((p) => p.paid != null);
  assert.ok(upto.length > 5 && upto.every((p, i, a) => i === 0 || p.paid! >= a[i - 1].paid!), 'paid never goes down');
});

test('no linked activities: payment curve only', () => {
  const [v] = poByVendor([line({})]);
  const c = contractorCurve(v, cal, '2026-03-10');
  assert.equal(c.hasWork, false);
  assert.equal(c.workToday, null);
  assert.equal(c.paidToday, 30);
  assert.ok(c.points.every((p) => p.work == null && p.planned == null));
});

test('entered progress % rises from the PO date to today', () => {
  const [v] = poByVendor([line({})], { '1': { activityIds: [], manualPct: 80 } });
  const c = contractorCurve(v, cal, '2026-03-10');
  assert.equal(c.workToday, 80);
  assert.equal(c.hasPlan, false);
  const mid = c.points.find((p) => p.date > '2026-01-20' && p.date < '2026-02-10')!;
  assert.ok(mid.work! > 0 && mid.work! < 80, JSON.stringify(mid));
});

test('pending payment = work progress − paid, not below 0', () => {
  const [v] = poByVendor([line({})], { '1': { activityIds: ['A1', 'A2'] } }, acts as never);
  const c = contractorCurve(v, cal, '2026-03-10');
  assert.equal(c.pendingToday, 20);
  const t = c.points.find((p) => p.date === '2026-03-10')!;
  assert.equal(t.pending, 20);
  assert.ok(c.points.every((p) => p.pending == null || p.pending >= 0));
});
