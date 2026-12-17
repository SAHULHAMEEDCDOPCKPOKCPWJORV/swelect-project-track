import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillSuccessorStarts } from '../../src/lib/schedule';
import { WorkCalendar } from '../../src/lib/calendar';
import { templateActivities } from '../../src/lib/master';

const cal = new WorkCalendar([]);
const tpl = templateActivities(false);
// A successor with one predecessor (the master logic is a chain of finish-to-start links).
const one = tpl.find((a) => a.predecessors.length === 1)!;
const act = (id: string, x: Record<string, unknown> = {}) => ({ activityId: id, actualStartDate: null, actualEndDate: null, status: 'Not Started', ...x }) as never;

test('empty actual start of the next activity = next working day after the actual end', () => {
  const p = one.predecessors[0];
  const now = [act(p, { actualStartDate: '2026-12-01', actualEndDate: '2026-12-10' }), act(one.activityId)];
  const before = [act(p, { actualStartDate: '2026-12-01' }), act(one.activityId)];
  assert.deepEqual(fillSuccessorStarts(now, before, cal, '2026-12-17'), [{ activityId: one.activityId, date: '2026-12-11', after: p }]);
});
test('holidays are skipped', () => {
  const p = one.predecessors[0];
  const hol = new WorkCalendar([{ date: '2026-12-11', name: 'x' }] as never);
  const r = fillSuccessorStarts([act(p, { actualEndDate: '2026-12-10' }), act(one.activityId)], [act(p), act(one.activityId)], hol, '2026-12-17');
  assert.equal(r[0].date, '2026-12-12');
});
test('an actual start already entered is never changed', () => {
  const p = one.predecessors[0];
  const r = fillSuccessorStarts([act(p, { actualEndDate: '2026-12-10' }), act(one.activityId, { actualStartDate: '2026-12-15' })], [act(p, { actualEndDate: '2026-12-05' }), act(one.activityId, { actualStartDate: '2026-12-15' })], cal, '2026-12-17');
  assert.deepEqual(r, []);
});
test('never in the future, and only after an actual end that changed', () => {
  const p = one.predecessors[0];
  assert.deepEqual(fillSuccessorStarts([act(p, { actualEndDate: '2026-12-17' }), act(one.activityId)], [act(p), act(one.activityId)], cal, '2026-12-17'), []);
  assert.deepEqual(fillSuccessorStarts([act(p, { actualEndDate: '2026-12-10' }), act(one.activityId)], [act(p, { actualEndDate: '2026-12-10' }), act(one.activityId)], cal, '2026-12-17'), []);
});
