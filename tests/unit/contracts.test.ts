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
const pkg = (p: Partial<ContractPackage>): ContractPackage => ({ id: 'K1', projectId: 'P1', sort: 1, name: 'Civil', contractor: 'ABC', activityIds: [], sections: [], contractValue: null, values: {}, note: '', ...p });
const pay = (amount: number, paidOn = '2026-11-01', packageId = 'K1'): ContractPayment => ({ id: `${packageId}-${paidOn}-${amount}`, packageId, projectId: 'P1', paidOn, ref: 'Bill-1', amount, note: '' });

test('progress % is the plain average of the activities', () => {
  const s = summarize(pkg({ activityIds: ['A', 'B', 'C'] }), acts, []);
  assert.equal(s.progressPct, 50); // (100 + 50 + 0) / 3
  assert.equal(s.contractValue, null);
  assert.equal(s.shareTotal, null);
  assert.equal(s.pending, null);
  assert.ok(s.lines.every((l) => l.valueShare == null && l.valueDone == null && l.pending == null));
});

test('pending payment = value share − work done value, per activity and in total', () => {
  const s = summarize(pkg({ activityIds: ['A', 'B', 'C'], values: { A: { share: 100000, done: 100000 }, B: { share: 300000, done: 120000 }, C: { share: 600000 } } }), acts, [pay(150000), pay(999, '2026-12-01', 'OTHER')]);
  assert.deepEqual(s.lines.map((l) => l.pending), [0, 180000, 600000]);
  assert.equal(s.shareTotal, 1000000);
  assert.equal(s.contractValue, 1000000); // no contract value entered: sum of value shares
  assert.equal(s.valueDone, 220000);
  assert.equal(s.pending, 780000);
  assert.equal(s.workDonePct, 22);
  assert.equal(s.paid, 150000); // other package's payment not counted
  assert.equal(s.paidPct, 15);
});

test('an entered contract value is used for the percentages', () => {
  const s = summarize(pkg({ activityIds: ['A'], contractValue: 500000, values: { A: { share: 200000, done: 50000 } } }), acts, [pay(25000)]);
  assert.equal(s.contractValue, 500000);
  assert.equal(s.workDonePct, 10);
  assert.equal(s.paidPct, 5);
  assert.equal(s.pending, 150000);
});

test('a whole section includes all its activities, in S.No order', () => {
  const list = packageActivities({ activityIds: [], sections: ['ohtl – overhead transmission line'] }, acts);
  assert.deepEqual(list.map((a) => a.activityId), ['O1', 'O2']);
  assert.equal(summarize(pkg({ sections: ['OHTL – OVERHEAD TRANSMISSION LINE'] }), acts, []).progressPct, 50);
});

test('project totals', () => {
  const a = summarize(pkg({ id: 'K1', activityIds: ['A', 'B'], values: { A: { share: 100000, done: 100000 }, B: { share: 100000 } } }), acts, [pay(50000)]);
  const b = summarize(pkg({ id: 'K2', activityIds: ['C'], contractValue: 800000, values: { C: { share: 800000, done: 200000 } } }), acts, []);
  const c = summarize(pkg({ id: 'K3', sections: ['OHTL – OVERHEAD TRANSMISSION LINE'] }), acts, []);
  const t = totals([a, b, c]);
  assert.equal(t.contractValue, 1000000);
  assert.equal(t.valueDone, 300000);
  assert.equal(t.pending, 700000);
  assert.equal(t.paid, 50000);
  assert.equal(t.workDonePct, 30);
  assert.equal(t.paidPct, 5);
  assert.equal(t.withValue, 2);
  assert.equal(t.progressPct, 50); // (100 + 50 + 0 + 40 + 60) / 5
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
