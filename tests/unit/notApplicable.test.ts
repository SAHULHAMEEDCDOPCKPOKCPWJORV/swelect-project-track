import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earnedPct, weightsFor, computeWeights, isPlanned } from '../../src/lib/schedule';
import { activityPct } from '../../src/lib/qtyProgress';
import { sectionStatus } from '../../src/lib/sectionStatus';
import { weightedProgress } from '../../src/lib/contractBoard';
import type { Activity } from '../../src/lib/types';

const a = (id: string, w: number, p: number, na = false) => ({ activityId: id, section: 'S', weightage: w, progressPercent: p, plannedDuration: 10, isMilestone: false,
  plannedStartDate: '2026-12-01', plannedEndDate: '2026-12-10', notApplicable: na }) as unknown as Activity;

test('an NA activity carries no weight; the others share 100', () => {
  assert.deepEqual(weightsFor([a('A', 50, 100), a('B', 50, 0, true)]), [100, 0]);
  assert.equal(isPlanned(a('B', 50, 0, true)), false);
  assert.deepEqual(computeWeights([a('A', 0, 0), a('B', 0, 0, true)]), [100, 0]);
});
test('NA is left out of overall progress, section status and contract progress', () => {
  assert.equal(earnedPct([a('A', 50, 100), a('B', 50, 0, true)]), 100);
  const s = sectionStatus('S', [a('A', 50, 100), a('B', 50, 0, true)]);
  assert.equal(s.total, 1); assert.equal(s.progress, 100); assert.equal(s.notStarted.length, 0);
  assert.equal(weightedProgress([a('A', 50, 40), a('B', 50, 0, true)]), 40);
});
test('progress model: NA has no %', () => assert.equal(activityPct(a('B', 0, 60, true), 'quantity'), null));

test('Progress %: an NA activity can be changed back to a %', async () => {
  const { progressInput } = await import('../../src/lib/qtyProgress');
  // from NA: typing a number, deleting letters or adding digits clears NA
  assert.deepEqual(progressInput(true, 'NA'), { notApplicable: true });
  assert.deepEqual(progressInput(true, 'NA5'), { progressPercent: 5, notApplicable: false });
  assert.deepEqual(progressInput(true, '45'), { progressPercent: 45, notApplicable: false });
  assert.deepEqual(progressInput(true, 'N'), { progressPercent: 0, notApplicable: false });
  assert.deepEqual(progressInput(true, ''), { progressPercent: 0, notApplicable: false });
  assert.deepEqual(progressInput(true, 'NA150'), { progressPercent: 100, notApplicable: false });
  // from a %: NA or any N marks it NA, numbers set the %
  assert.deepEqual(progressInput(false, 'NA'), { notApplicable: true });
  assert.deepEqual(progressInput(false, '0N'), { notApplicable: true });
  assert.deepEqual(progressInput(false, '62.5'), { progressPercent: 62.5, notApplicable: false });
  assert.equal(progressInput(false, '-'), null);
});
