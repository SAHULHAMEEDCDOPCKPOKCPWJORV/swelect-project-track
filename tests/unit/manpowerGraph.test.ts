// Manpower graph of the project dashboard: same daily totals as Manpower Management.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manpowerGraph, workPlan, type MPDaily } from '../../src/lib/manpower';
import type { Activity } from '../../src/lib/types';

const act = (id: string, sNo: number, section = 'CIVIL AND SITE EXECUTION') => ({ activityId: id, sNo, activityName: `Work ${id}`, section }) as Activity;
const rec = (activityId: string, date: string, actual: number | null) => ({ activityId, date, planned: null, actual, siteIncharge: null, remarks: null, offDayWork: false }) as MPDaily;
const acts = [act('A', 1), act('B', 2), act('C', 3, 'LAND')];
const today = '2026-12-29'; // Tuesday

test('totals, average, highest day and the activities of each day; other sections are left out', () => {
  const g = manpowerGraph(acts, [rec('A', '2026-12-28', 10), rec('B', '2026-12-28', 5), rec('A', '2026-12-21', 9), rec('C', '2026-12-28', 99), rec('B', '2026-12-22', null)], today);
  assert.deepEqual([g.latest?.date, g.latest?.total, g.manDays, g.daysEntered, g.avgPerDay, g.peak?.total], ['2026-12-28', 15, 24, 2, 12, 15]);
  assert.deepEqual(g.byDay.get('2026-12-28'), { total: 15, activities: [{ activityId: 'A', sNo: 1, name: 'Work A', people: 10 }, { activityId: 'B', sNo: 2, name: 'Work B', people: 5 }] });
  assert.deepEqual([g.byDay.get('2026-12-21')?.activities.length, g.byDay.get('2026-12-22'), g.first], [1, undefined, '2026-12-21']);
});

test('days without an entry are empty, a real 0 stays 0; bars add up in every view', () => {
  const daily = [rec('A', '2026-11-30', 4), rec('A', '2026-12-26', 0), rec('A', '2026-12-27', 6), rec('A', '2026-12-28', 7)];
  const g = manpowerGraph(acts, daily, today);
  assert.equal(g.bars.day.length, 30);
  assert.equal(g.bars.day.at(-1)!.key, today);
  assert.deepEqual(g.bars.day.slice(-4).map((b) => b.people), [0, 6, 7, null]);
  assert.deepEqual(g.bars.week.map((b) => [b.key, b.people]), [['2026-11-30', 4], ['2026-12-07', null], ['2026-12-14', null], ['2026-12-21', 6], ['2026-12-28', 7]]);
  assert.deepEqual(g.bars.month.map((b) => [b.label, b.people, b.daysEntered]), [['Nov 2026', 4, 1], ['Dec 2026', 13, 3]]);
});

test('own manpower sections are used; months cross the year; nothing entered = empty graph', () => {
  const g = manpowerGraph(acts, [rec('C', '2026-12-30', 3), rec('A', '2026-12-30', 8)], '2027-01-02', ['Land']);
  assert.equal(g.manDays, 3);
  assert.deepEqual(g.bars.month.map((b) => b.people), [3, null]);
  const e = manpowerGraph(acts, [], today);
  assert.deepEqual([e.latest, e.peak, e.avgPerDay, e.bars.day.length], [null, null, null, 0]);
});

test('no manpower yet: activities per week by their actual dates, running ones first', () => {
  const d = (id: string, sNo: number, s: string | null, e: string | null, pct = 0) => ({ ...act(id, sNo), actualStartDate: s, actualEndDate: e, progressPercent: pct }) as Activity;
  const w = workPlan([d('A', 1, '2027-01-04', '2027-01-05'), d('B', 2, '2026-12-29', '2027-01-11'), d('C', 3, '2026-11-01', '2026-11-05'), d('D', 4, '2026-12-01', '2026-12-31', 100), d('E', 5, null, null)], today);
  assert.deepEqual(w.weeks.map((x) => [x.label, x.count]), [['28-12', 1], ['04-01', 2], ['11-01', 1]]);
  assert.deepEqual([w.list.map((x) => x.activityId), w.running, w.upcoming, w.total], [['B', 'A'], 1, 1, 5]);
});
