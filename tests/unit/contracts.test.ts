// Contractor & Payments calculations: weighted work done, RA-bill money figures, S.No lists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packageActivities, parseSnoList, snoListText, summarize, totals, rupees, type ContractPackage, type ContractPayment } from '../../src/lib/contracts';
import type { Activity } from '../../src/lib/types';

const act = (sNo: number, id: string, section: string, dur: number, progress: number): Activity =>
  ({ id: `P1:${id}`, projectId: 'P1', sNo, activityId: id, activityName: `Act ${id}`, section, department: 'SITE', plannedDuration: dur, progressPercent: progress } as unknown as Activity);

const acts = [
  act(88, 'A', 'CIVIL', 10, 100),
  act(89, 'B', 'CIVIL', 30, 50),
  act(90, 'C', 'CIVIL', 60, 0),
  act(127, 'O1', 'OHTL – OVERHEAD TRANSMISSION LINE', 5, 40),
  act(128, 'O2', 'OHTL – OVERHEAD TRANSMISSION LINE', 5, 60),
];
const pkg = (p: Partial<ContractPackage>): ContractPackage => ({ id: 'K1', projectId: 'P1', sort: 1, name: 'Civil', contractor: 'ABC', activityIds: [], sections: [], contractValue: null, retentionPct: 5, weights: {}, note: '', ...p });
const pay = (amount: number, paidOn = '2026-11-01', packageId = 'K1'): ContractPayment => ({ id: `${packageId}-${paidOn}-${amount}`, packageId, projectId: 'P1', paidOn, ref: 'RA-1', amount, note: '' });

test('work done % is weighted by planned duration by default', () => {
  const s = summarize(pkg({ activityIds: ['A', 'B', 'C'] }), acts, []);
  // (10*100 + 30*50 + 60*0) / 100 = 25 %
  assert.equal(s.workDonePct, 25);
  assert.deepEqual(s.lines.map((l) => Math.round(l.weightPct)), [10, 30, 60]);
  assert.equal(s.contractValue, null);
  assert.equal(s.valueDone, null);
});

test('hand-set weights replace the duration', () => {
  const s = summarize(pkg({ activityIds: ['A', 'B', 'C'], weights: { A: 1, B: 1, C: 2 } }), acts, []);
  // (1*100 + 1*50 + 2*0) / 4 = 37.5 %
  assert.equal(s.workDonePct, 37.5);
  assert.ok(s.lines[0].custom);
});

test('RA bill figures: value done, retention, payable, paid, due, balance', () => {
  const s = summarize(pkg({ activityIds: ['A', 'B', 'C'], contractValue: 1_000_000, retentionPct: 5 }), acts, [pay(100_000), pay(50_000, '2026-12-01'), pay(999, '2026-12-01', 'OTHER')]);
  assert.equal(s.valueDone, 250_000); // 25 % of 10 L
  assert.equal(s.retention, 12_500); // 5 % of value done
  assert.equal(s.payable, 237_500);
  assert.equal(s.paid, 150_000); // other package's payment not counted
  assert.equal(s.dueNow, 87_500);
  assert.equal(s.balance, 850_000);
  assert.equal(s.paidPct, 15);
  assert.equal(s.balancePct, 85);
  assert.equal(s.lastPaidOn, '2026-12-01');
  assert.equal(s.lines[0].valueShare, 100_000);
  assert.equal(s.lines[1].valueDone, 150_000);
});

test('paid ahead of work shows a negative amount due (advance)', () => {
  const s = summarize(pkg({ activityIds: ['C'], contractValue: 100_000 }), acts, [pay(20_000)]);
  assert.equal(s.workDonePct, 0);
  assert.equal(s.dueNow, -20_000);
});

test('a whole section includes all its activities, in S.No order', () => {
  const list = packageActivities({ activityIds: [], sections: ['ohtl – overhead transmission line'] }, acts);
  assert.deepEqual(list.map((a) => a.activityId), ['O1', 'O2']);
  const s = summarize(pkg({ sections: ['OHTL – OVERHEAD TRANSMISSION LINE'] }), acts, []);
  assert.equal(s.workDonePct, 50);
});

test('project totals use packages that have a contract value', () => {
  const a = summarize(pkg({ id: 'K1', activityIds: ['A', 'B', 'C'], contractValue: 1_000_000 }), acts, [pay(100_000)]);
  const b = summarize(pkg({ id: 'K2', sections: ['OHTL – OVERHEAD TRANSMISSION LINE'], contractValue: 1_000_000, retentionPct: 0 }), acts, []);
  const c = summarize(pkg({ id: 'K3', activityIds: ['A'] }), acts, []);
  const t = totals([a, b, c]);
  assert.equal(t.contractValue, 2_000_000);
  assert.equal(t.valueDone, 750_000); // 2.5 L + 5 L
  assert.equal(t.workDonePct, 37.5);
  assert.equal(t.paid, 100_000);
  assert.equal(t.paidPct, 5);
  assert.equal(t.complete, false);
});

test('S.No lists', () => {
  assert.deepEqual(parseSnoList('88-91, 95 to 96; 101'), [88, 89, 90, 91, 95, 96, 101]);
  assert.deepEqual(parseSnoList('113,114,121'), [113, 114, 121]);
  assert.deepEqual(parseSnoList('88 – 90'), [88, 89, 90]);
  assert.equal(parseSnoList('88-abc'), null);
  assert.equal(parseSnoList('97-88'), null);
  assert.equal(snoListText([88, 89, 90, 91, 95, 96, 101]), '88–91, 95–96, 101');
});

test('rupees in Indian grouping', () => {
  assert.equal(rupees(1234567), '₹\u00a012,34,567');
  assert.equal(rupees(-5000), '−₹\u00a05,000');
  assert.equal(rupees(null), '—');
});
