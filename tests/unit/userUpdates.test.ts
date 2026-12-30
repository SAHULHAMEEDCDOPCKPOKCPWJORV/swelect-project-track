import test from 'node:test';
import assert from 'node:assert/strict';
import { summariseUpdates } from '../../src/lib/userUpdates';
import type { Activity, AuditLog } from '../../src/lib/types';

const act = (id: string, sNo: number, p: number) => ({ activityId: id, sNo, activityName: `Work ${id}`, section: 'CIVIL', plannedDuration: 10, plannedStartDate: '2026-12-01', plannedEndDate: '2026-12-10', progressPercent: p, weightage: 50 }) as unknown as Activity;
const log = (id: string, f: string, o: string | null, n: string | null, t: string) => ({ activityId: id, fieldName: f, oldValue: o, newValue: n, timestamp: `2026-12-30T${t}:00Z`, action: 'ACTIVITY_UPDATED' }) as AuditLog;

test('one row per activity: first old value to last new value, newest first', () => {
  const r = summariseUpdates([log('A', 'progressPercent', '30', '40', '06:00'), log('A', 'progressPercent', '20', '30', '05:00'), log('B', 'actualStartDate', null, '2026-12-29', '07:00')], [act('A', 1, 40), act('B', 2, 0)]);
  assert.deepEqual(r.updates.map((u) => u.activityId), ['B', 'A']);
  assert.deepEqual(r.updates[1].fields, [{ field: 'progressPercent', before: '20', after: '40' }]);
  assert.deepEqual(r.overall, { before: 10, now: 20 });
});
test('put back, unknown fields and activities no longer in the schedule are left out', () => {
  const r = summariseUpdates([log('A', 'progressPercent', '20', '30', '05:00'), log('A', 'progressPercent', '30', '20', '06:00'), log('A', 'progressMode', 'x', 'y', '06:00'), log('Z', 'progressPercent', '0', '5', '06:00')], [act('A', 1, 20)]);
  assert.deepEqual(r, { updates: [], overall: null });
});
