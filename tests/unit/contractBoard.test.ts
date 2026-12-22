import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardRow, boardTotals, byVendor, eligibility, eligibleSplit, moneyTicks, shortRupees, weightedProgress } from '../../src/lib/contractBoard';

const act = (id: string, sNo: number, progressPercent: number, weightage: number) => ({ activityId: id, sNo, progressPercent, weightage, section: 'CIVIL' }) as never;
const acts = [act('A', 1, 100, 3), act('B', 2, 0, 1), act('C', 3, 50, 0), act('D', 4, 20, 1)];
const pkg = (id: string, contractor: string, activityIds: string[], m: { contractValue?: number | null; invoiced?: number | null; paid?: number | null } = {}) =>
  ({ id, projectId: 'P', sort: 1, name: id, contractor, activityIds, sections: [], contractValue: m.contractValue ?? null, invoiced: m.invoiced ?? null, paid: m.paid ?? null, values: {}, note: '' });

test('progress is weighted by the Master Schedule weightage', () => {
  assert.equal(weightedProgress([acts[0], acts[1]]), 75);
  assert.equal(weightedProgress([acts[2]]), 50); // no weightage → plain average
  assert.equal(weightedProgress([]), null);
});

test('no amounts are made up: empty stays empty, balance = PO − paid', () => {
  const empty = boardRow(pkg('Civil', 'Northern Sky', ['A', 'B']), acts);
  assert.deepEqual([empty.po, empty.invoiced, empty.paid, empty.balance], [null, null, null, null]);
  assert.equal(empty.progressPct, 75);
  const r = boardRow(pkg('AC', 'Explex', ['D'], { contractValue: 1000000, invoiced: 400000, paid: 250000 }), acts);
  assert.equal(r.balance, 750000);
  assert.equal(r.workDone, 200000); // PO 10 L × 20 % progress
  assert.equal(empty.workDone, null); // no PO value → no work done value
  const noPaid = boardRow(pkg('X', 'Y', [], { contractValue: 500 }), acts);
  assert.equal(noPaid.balance, 500);
  assert.equal(noPaid.progressPct, null); // no activities (e.g. Bay work N/A)
});

test('vendor groups add up the entered amounts and weigh all their activities', () => {
  const rows = [
    boardRow(pkg('Civil', 'Northern Sky', ['A'], { contractValue: 100, paid: 40 }), acts),
    boardRow(pkg('DC-1', 'Northern Sky LLP', ['B']), acts),
    boardRow(pkg('AC', 'Explex', ['D'], { invoiced: 10 }), acts),
  ];
  const v = byVendor(rows, acts);
  assert.equal(v.length, 2);
  assert.equal(v[0].rows.length, 2);
  assert.deepEqual([v[0].po, v[0].paid, v[0].balance, v[0].invoiced], [100, 40, 60, null]);
  assert.equal(v[0].progressPct, 75);
  assert.deepEqual([v[1].po, v[1].balance, v[1].invoiced], [null, null, 10]);
  const t = boardTotals(rows, acts);
  assert.deepEqual([t.po, t.paid, t.balance, t.invoiced, t.withPo], [100, 40, 60, 10, 1]);
  assert.equal(t.workDone, 100); // Civil: PO 100 × 100 %
});

test('short amounts: thousands below 1 lakh, lakhs from 1 lakh', () => {
  assert.equal(shortRupees(null), '—');
  assert.equal(shortRupees(950), '₹950');
  assert.equal(shortRupees(1000), '₹1k');
  assert.equal(shortRupees(2500), '₹2.5k');
  assert.equal(shortRupees(60000), '₹60k');
  assert.equal(shortRupees(99000), '₹99k');
  assert.equal(shortRupees(99990), '₹1L'); // rounds up to 100k → 1 lakh
  assert.equal(shortRupees(100000), '₹1L');
  assert.equal(shortRupees(125000), '₹1.25L');
  assert.equal(shortRupees(2500000), '₹25L');
  assert.equal(shortRupees(15000000), '₹1.5Cr');
  assert.equal(shortRupees(-40000), '−₹40k');
});

test('graph scale uses round ₹ steps', () => {
  assert.deepEqual(moneyTicks(0), [0, 25000, 50000, 75000, 100000]);
  assert.deepEqual(moneyTicks(100000), [0, 25000, 50000, 75000, 100000]);
  assert.deepEqual(moneyTicks(350000), [0, 100000, 200000, 300000, 400000]);
  assert.deepEqual(moneyTicks(45000), [0, 20000, 40000, 60000]);
});

test('eligible only when the actual progress has reached the share to be paid', () => {
  const row = (progressPct: number | null, eligible: number | null, paid: number | null = null, po: number | null = 1000) => ({ po, progressPct, eligible, paid, workDone: po == null ? null : (po * (progressPct ?? 0)) / 100 });
  assert.equal(eligibility(row(84, 100))?.ok, true); // 10 % advance, 84 % done
  assert.equal(eligibility(row(10, 100))?.ok, true); // exactly reached
  assert.equal(eligibility(row(9.9, 100))?.ok, false);
  assert.equal(eligibility(row(97.16, 1000))?.ok, false); // 100 % claimed, not finished
  assert.equal(eligibility(row(0, 200))?.ok, false);
  assert.equal(eligibility(row(null, 100)), null); // no activities linked
  assert.equal(eligibility(row(50, 100, null, null)), null); // no PO value
  assert.equal(eligibility(row(50, null, 200))?.ok, true); // amount not entered: work done 500, paid 200
  assert.equal(eligibility(row(50, null, 500))?.ok, false);
  const mk = (id: string, ids: string[], eligible: number) => boardRow({ ...pkg(id, 'V', ids, { contractValue: 1000 }), eligible }, acts);
  assert.deepEqual(eligibleSplit([mk('x', ['A'], 1000), mk('y', ['B'], 200)]), { yes: 1000, no: 200, yesCount: 1, noCount: 1 });
});
