import test from 'node:test';
import assert from 'node:assert/strict';
import { combineProgress } from '../../src/server/contractsShared';
import type { Activity } from '../../src/lib/types';
const a = (id: string, p: number, na = false) => ({ activityId: id, sNo: 1, progressPercent: p, notApplicable: na }) as unknown as Activity;

test('progress of all stations together: weighted by MW, NA stations not counted', () => {
  const s1 = [a('A', 100), a('B', 50), a('C', 80)];
  const r = combineProgress(s1, [{ mw: 10, activities: s1 }, { mw: 30, activities: [a('A', 20), a('B', 0, true)] }]);
  assert.deepEqual(r.map((x) => x.progressPercent), [40, 50, 80]);
  assert.equal(combineProgress([a('A', 0, true)], [{ mw: 1, activities: [a('A', 0, true)] }])[0].notApplicable, true);
});
