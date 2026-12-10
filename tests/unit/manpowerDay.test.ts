// One manpower count per day, shared over the running activities.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyTotals, runningOn, splitTotal, type MPDaily } from '../../src/lib/manpower';

const a = (sNo: number, s: string | null, e: string | null) => ({ activityId: `A${sNo}`, sNo, actualStartDate: s, actualEndDate: e });

test('running activities: inside actual dates, open ones up to today', () => {
  const acts = [a(3, '2026-12-01', null), a(1, '2026-11-01', '2026-11-30'), a(2, '2026-12-05', '2026-12-20'), a(4, null, null)];
  assert.deepEqual(runningOn(acts, '2026-12-08', '2026-12-10').map((x) => x.sNo), [2, 3]);
  assert.deepEqual(runningOn(acts, '2026-11-30', '2026-12-10').map((x) => x.sNo), [1]);
  assert.deepEqual(runningOn(acts, '2026-12-11', '2026-12-10').map((x) => x.sNo), [2]);
});

test('equal split in whole people adds up to the total', () => {
  const m = splitTotal(10, [{ activityId: 'A' }, { activityId: 'B' }, { activityId: 'C' }]);
  assert.deepEqual([...m.values()], [4, 3, 3]);
  assert.equal([...splitTotal(7, [{ activityId: 'A' }, { activityId: 'B' }]).values()].reduce((s, x) => s + x, 0), 7);
  assert.deepEqual([...splitTotal(0, [{ activityId: 'A' }, { activityId: 'B' }]).values()], [0, 0]);
});

test('split by planned manpower when every running activity has one', () => {
  assert.deepEqual([...splitTotal(30, [{ activityId: 'A', plannedManpower: 10 }, { activityId: 'B', plannedManpower: 20 }]).values()], [10, 20]);
  assert.deepEqual([...splitTotal(30, [{ activityId: 'A', plannedManpower: 10 }, { activityId: 'B', plannedManpower: null }]).values()], [15, 15]);
});

test('day count = the number in that date cells (highest when they differ)', () => {
  const r = (activityId: string, date: string, actual: number | null): MPDaily => ({ activityId, date, planned: null, actual, siteIncharge: null, remarks: null, offDayWork: false });
  const t = dailyTotals([r('A', '2026-12-01', 5), r('B', '2026-12-01', 7), r('A', '2026-12-02', null), r('X', '2026-12-02', 3)], new Set(['A', 'B']));
  assert.deepEqual(t.map((d) => [d.date, d.count, d.same]), [['2026-12-01', 7, false]]);
  const same = dailyTotals([r('A', '2026-12-03', 10), r('B', '2026-12-03', 10)]);
  assert.deepEqual(same.map((d) => [d.count, d.same]), [[10, true]]);
});
