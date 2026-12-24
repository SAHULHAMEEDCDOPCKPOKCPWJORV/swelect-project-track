// Main activity delays on the dashboards: only main works, longest delay first, at most 10.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mainDelays, mainWorkOf } from '../../src/lib/mainDelays';
import { MASTER_ACTIVITIES } from '../../src/lib/master';
import type { ActivityMetrics } from '../../src/lib/schedule';
import type { Activity } from '../../src/lib/types';

const row = (name: string, delayDays: number, extra: Partial<Activity> = {}) => ({
  a: { activityId: name, activityName: name, section: 'S', progressPercent: 0, plannedEndDate: '2026-10-01', weightage: 1, ...extra } as Activity,
  m: { delayDays, status: delayDays > 0 ? 'Delayed' : 'Not Started', forecastEnd: '2026-12-01', critical: false } as unknown as ActivityMetrics,
});

test('main works are found, small supplies, drawings and side works are not', () => {
  for (const n of ['Module mounting', 'PV MODULES 615Wp', 'DTH Drilling', 'MMS Assembly', 'CENTRAL INVERTER', 'INVERTER DUTY Transformer', 'Field HT Panel', 'RCC Control Room (MCR)', 'HT Cable Laying', 'CEIG Approval', 'BESS System – LFP Battery Racks + PCS']) assert.ok(mainWorkOf(n) >= 0, n);
  for (const n of ['Rest Room', 'Main Gate & Wicket gate', 'Street Light pole', 'Computer', 'CONTROL ROOM GA & CONSTRUCTION LAYOUT', 'TRANSFORMER FOUNDATION GA DRAWING', 'Oil choke pit', 'RFQ for OHTL', 'Bi-metallic Cable lugs 300 mm2 for M12', 'Auxiliary Transformer (Ordering)']) assert.equal(mainWorkOf(n), -1, n);
});

test('longest delay first, at most 10, not applicable and finished work left out', () => {
  const works = MASTER_ACTIVITIES.map((x) => x.name).filter((n) => mainWorkOf(n) >= 0);
  assert.ok(works.length > 20);
  const d = mainDelays([...works.map((n, i) => row(`${n}`, i + 1)), row('Rest Room', 999), row('HT Panel (Erection) NA', 500, { notApplicable: true }), row('Module mounting done', 0)]);
  assert.equal(d.items.length, 10);
  assert.equal(d.delayed, works.length);
  assert.equal(d.total, works.length + 1);
  assert.deepEqual(d.items.map((x) => x.delayDays), [...d.items.map((x) => x.delayDays)].sort((a, b) => b - a));
  assert.equal(new Set(d.items.map((x) => x.work)).size, 10);
  assert.ok(!d.items.some((x) => x.name === 'Rest Room'));
});

test('no delays: empty list', () => assert.deepEqual(mainDelays([row('Module mounting', 0)]), { items: [], delayed: 0, total: 1 }));
