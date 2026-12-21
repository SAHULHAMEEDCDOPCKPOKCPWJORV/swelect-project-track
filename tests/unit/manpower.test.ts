// Manpower Management rules: daily rows (Sundays are working days), holidays, deployment percentage and aggregation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityRange, activityViews, actualPerDay, bandOf, buildDays, cleanCount, dashboardOf, deploymentOf, isManpowerSection, manpowerActivities, scheduleSections,
  periodReport, approvedHolidayMap, orphanRecords, type CompanyHoliday, type MPDaily,
} from '../../src/lib/manpower';
import { WorkCalendar } from '../../src/lib/calendar';
import type { Activity } from '../../src/lib/types';

// Sample activities: one with an actual end date is a completed one (100%); without, it is in progress (50%).
const act = (id: string, section: string, as: string | null, ae: string | null, extra: Partial<Activity> = {}) =>
  ({ activityId: id, activityName: `Act ${id}`, sNo: Number(id.replace(/\D/g, '')) || 1, section, actualStartDate: as, actualEndDate: ae, progressPercent: ae ? 100 : 50, plannedStartDate: '2026-12-01', plannedEndDate: '2026-12-31', plannedDuration: 10, ...extra }) as unknown as Activity;
const rec = (activityId: string, date: string, actual: number | null, extra: Partial<MPDaily> = {}): MPDaily =>
  ({ activityId, date, planned: null, actual, siteIncharge: null, remarks: null, offDayWork: false, ...extra });
const hol = (date: string, name: string, status: CompanyHoliday['status']): CompanyHoliday => ({ date, name, source: 'Company', reference: null, status });

test('only Civil, Site Execution and Construction sections are included by default', () => {
  assert.ok(isManpowerSection('CIVIL AND SITE EXECUTION'));
  assert.ok(isManpowerSection('Civil & Infrastructure Works'));
  assert.ok(isManpowerSection('Site Execution'));
  assert.ok(isManpowerSection('CONSTRUCTION'));
  assert.ok(isManpowerSection('Construction Works'));
  for (const s of ['PROCUREMENT & MATERIALS', 'ENGINEERING, DESIGN AND DRAWINGS', 'LAND AND SITE DEVELOPMENT', 'OHTL – OVERHEAD TRANSMISSION LINE', 'Mechanical Installation', 'PERFORMANCE TEST, TRIAL RUN & COD', 'FACILITY HANDOVER'])
    assert.ok(!isManpowerSection(s), s);
  const list = manpowerActivities([act('A3', 'PROCUREMENT & MATERIALS', null, null), act('A2', 'CIVIL AND SITE EXECUTION', null, null), act('A1', 'CIVIL AND SITE EXECUTION', null, null)]);
  assert.deepEqual(list.map((a) => a.activityId), ['A1', 'A2']); // Master Schedule order
});

test('a project can choose its own manpower sections', () => {
  const acts = [act('B4', 'BESS INSTALLATION (1 MW / 5 MWh LFP)', null, null), act('B3', 'PROCUREMENT', null, null), act('B2', 'CIVIL & STRUCTURAL WORKS', null, null), act('B5', 'TESTING', null, null)];
  // default rule: only the civil section
  assert.deepEqual(manpowerActivities(acts).map((a) => a.activityId), ['B2']);
  // chosen sections (case and spaces do not matter), in Master Schedule order
  const pick = ['civil & structural  works', 'BESS INSTALLATION (1 MW / 5 MWh LFP)'];
  assert.deepEqual(manpowerActivities(acts, pick).map((a) => a.activityId), ['B2', 'B4']);
  assert.deepEqual(manpowerActivities(acts, []).map((a) => a.activityId), ['B2']); // empty = default
  assert.deepEqual(activityViews(acts, [], [], [], '2026-12-01', pick).map((v) => v.activity.activityId), ['B2', 'B4']);
  assert.equal(orphanRecords(acts, [rec('B4', '2026-12-01', 3), rec('B3', '2026-12-01', 2)], pick).length, 1); // only the procurement record
  assert.deepEqual(scheduleSections(acts), ['CIVIL & STRUCTURAL WORKS', 'PROCUREMENT', 'BESS INSTALLATION (1 MW / 5 MWh LFP)', 'TESTING']);
});

test('daily rows: every date from actual start to actual end, Sundays included as working days', () => {
  // 01-12-2026 (Tuesday) to 07-12-2026 (Monday).
  const days = buildDays(act('A1', 'CIVIL', '2026-12-01', '2026-12-07'), [], new Map(), '2026-12-01');
  assert.deepEqual(days.map((d) => `${d.date} ${d.weekday}`), [
    '2026-12-01 Tuesday', '2026-12-02 Wednesday', '2026-12-03 Thursday', '2026-12-04 Friday', '2026-12-05 Saturday', '2026-12-06 Sunday', '2026-12-07 Monday',
  ]);
  const sun = days.find((d) => d.weekday === 'Sunday')!;
  assert.equal(sun.kind, 'work');
  assert.equal(sun.open, true); // open for entry, no extra step
});

test('only APPROVED holidays close a day, with their exact name', () => {
  const map = approvedHolidayMap([hol('2026-12-25', 'Christmas', 'approved'), hol('2026-12-24', 'Pending day', 'pending'), hol('2026-12-23', 'Rejected day', 'rejected')]);
  const days = buildDays(act('A1', 'CIVIL', '2026-12-22', '2026-12-26'), [], map, '2026-12-01');
  const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
  assert.equal(byDate['2026-12-25'].kind, 'holiday');
  assert.equal(byDate['2026-12-25'].holidayName, 'Christmas');
  assert.equal(byDate['2026-12-25'].open, false);
  assert.equal(byDate['2026-12-24'].kind, 'work');
  assert.equal(byDate['2026-12-23'].kind, 'work');
});

test('in progress without actual end: rows up to today; not started: no rows', () => {
  assert.deepEqual(activityRange(act('A', 'CIVIL', '2026-11-28', null), '2026-12-01'), { start: '2026-11-28', end: '2026-12-01', open: true });
  assert.equal(activityRange(act('A', 'CIVIL', null, null), '2026-12-01'), null);
  assert.equal(buildDays(act('A', 'CIVIL', null, null), [], new Map(), '2026-12-01').length, 0);
});

test('records outside the new actual dates are kept and flagged, never dropped', () => {
  const days = buildDays(act('A1', 'CIVIL', '2026-12-03', '2026-12-04'), [rec('A1', '2026-12-01', 9), rec('A1', '2026-12-03', 5)], new Map(), '2026-12-10');
  assert.equal(days.length, 3);
  assert.equal(days.find((d) => d.date === '2026-12-01')!.outOfRange, true);
  assert.equal(days.find((d) => d.date === '2026-12-03')!.outOfRange, false);
});

test('manpower % = days with manpower ÷ working days so far × 100 (Sundays included, future not counted)', () => {
  // 01-12 .. 09-12, today 07-12 → 7 working days so far (06-12 is a Sunday and counts). Manpower on 5 of them.
  const v = activityViews([act('C1', 'CIVIL', '2026-12-01', '2026-12-09')],
    [rec('C1', '2026-12-01', 5), rec('C1', '2026-12-02', 5), rec('C1', '2026-12-03', 0), rec('C1', '2026-12-05', 4), rec('C1', '2026-12-06', 6), rec('C1', '2026-12-07', 6)],
    [], [], '2026-12-07')[0];
  assert.equal(v.totals.daysTotal, 7);
  assert.equal(v.totals.daysWorked, 5); // 0 people on 03-12 and nothing on 04-12 are days without manpower
  assert.equal(Math.round(v.totals.pct! * 10) / 10, 71.4);
  assert.equal(v.totals.actual, 26);
  assert.equal(actualPerDay(v), 4.3); // 26 ÷ 6 days entered
  assert.equal(bandOf(v.totals.pct), 'red');
});

test('every day worked → 100%; nothing yet → no %; never NaN or Infinity', () => {
  const full = activityViews([act('C1', 'CIVIL', '2026-12-05', '2026-12-07')], ['2026-12-05', '2026-12-06', '2026-12-07'].map((d) => rec('C1', d, 3)), [], [], '2026-12-07')[0];
  assert.equal(full.totals.pct, 100);
  assert.equal(bandOf(full.totals.pct), 'green');
  const future = activityViews([act('C2', 'CIVIL', '2026-12-10', '2026-12-12')], [], [], [], '2026-12-07')[0];
  assert.equal(future.totals.daysTotal, 0);
  assert.equal(future.totals.pct, null);
  assert.equal(deploymentOf([], '2026-12-07').pct, null);
  assert.equal(bandOf(99.9), 'orange');
  assert.equal(bandOf(75), 'orange');
  assert.equal(bandOf(74.9), 'red');
});

test('an approved holiday is not a working day unless it is opened as a work day', () => {
  const holidays = [hol('2026-12-02', 'Company Annual Day', 'approved')];
  const closed = activityViews([act('C1', 'CIVIL', '2026-12-01', '2026-12-03')], [rec('C1', '2026-12-01', 4), rec('C1', '2026-12-03', 4)], [], holidays, '2026-12-03')[0];
  assert.equal(closed.totals.daysTotal, 2);
  assert.equal(closed.totals.pct, 100);
  const opened = activityViews([act('C1', 'CIVIL', '2026-12-01', '2026-12-03')], [rec('C1', '2026-12-01', 4), rec('C1', '2026-12-02', 2, { offDayWork: true }), rec('C1', '2026-12-03', 4)], [], holidays, '2026-12-03')[0];
  assert.equal(opened.totals.daysTotal, 3);
  assert.equal(opened.totals.daysWorked, 3);
});

test('dashboard figures come only from saved records', () => {
  const acts = [act('C1', 'CIVIL', '2026-11-28', '2026-12-05', { progressPercent: 50 }), act('C2', 'CIVIL', '2026-11-20', '2026-11-25', { progressPercent: 100 }), act('P1', 'PROCUREMENT', '2026-11-20', '2026-12-05')];
  const daily = [rec('C1', '2026-11-30', 7, { siteIncharge: 'Ravi' }), rec('C2', '2026-11-24', 5), rec('P1', '2026-11-24', 99)];
  const views = activityViews(acts, daily, [{ activityId: 'C2', siteIncharge: 'Kumar' }], [], '2026-12-01');
  const d = dashboardOf(views, [{ name: 'Ravi', phone: null, active: true }], '2026-12-01');
  assert.equal(d.actual, 12);
  assert.equal(d.daysTotal, 4 + 6); // C1: 28-11..01-12; C2: 20-11..25-11
  assert.equal(d.daysWorked, 2);
  assert.equal(d.activeActivities, 1); // C1 runs today; C2 finished
  assert.equal(d.belowFull, 2);
  assert.equal(d.siteIncharges, 2); // Ravi, Kumar (no duplicates)
  assert.equal(orphanRecords(acts, daily).length, 1); // the procurement record is not a manpower activity
});

test('weekly (Monday–Sunday) and monthly reports', () => {
  const v = activityViews([act('A1', 'CIVIL', '2026-11-29', '2026-12-07')], [rec('A1', '2026-11-29', 4), rec('A1', '2026-11-30', 5), rec('A1', '2026-12-06', 2), rec('A1', '2026-12-07', 1)], [], [], '2026-12-07');
  const w = periodReport(v, 'week', '2026-12-07');
  assert.deepEqual(w.map((x) => [x.from, x.to, x.actual, x.daysWorked, x.daysTotal]), [['2026-11-23', '2026-11-29', 4, 1, 1], ['2026-11-30', '2026-12-06', 7, 2, 7], ['2026-12-07', '2026-12-13', 1, 1, 1]]);
  const m = periodReport(v, 'month', '2026-12-07');
  assert.deepEqual(m.map((x) => [x.key, x.actual, x.daysWorked, x.daysTotal]), [['2026-11', 9, 2, 2], ['2026-12', 3, 2, 7]]);
});

test('schedule calendar: Sundays are working days, gazetted holidays are not', () => {
  const cal = new WorkCalendar([{ date: '2026-12-25', name: 'Christmas', type: 'National' } as never]);
  assert.equal(cal.isWorking('2026-12-06'), true); // Sunday
  assert.equal(cal.isWorking('2026-12-25'), false);
  assert.equal(cal.countWorking('2026-12-01', '2026-12-07'), 7);
  assert.equal(cal.finishFrom('2026-12-01', 7), '2026-12-07');
  assert.equal(cal.finishFrom('2026-12-24', 2), '2026-12-26'); // skips the holiday only
});

test('input counts: whole numbers 0..10000 or blank', () => {
  assert.equal(cleanCount(''), null);
  assert.equal(cleanCount(null), null);
  assert.equal(cleanCount('12'), 12);
  assert.equal(cleanCount(0), 0);
  for (const bad of [-1, 1.5, 'abc', 10001, Infinity, NaN]) assert.equal(cleanCount(bad), 'invalid', String(bad));
});

test('manpower: running = in progress (started, below 100%) up to today, even after a passed actual end date', async () => {
  const { activityRange, runningOn } = await import('../../src/lib/manpower');
  const T = '2026-12-21';
  // MMS Assembly 40%, actual end 20-12 already passed: still running today
  assert.deepEqual(activityRange({ actualStartDate: '2026-12-04', actualEndDate: '2026-12-20', progressPercent: 40 }, T), { start: '2026-12-04', end: T, open: true });
  // complete: only inside its actual dates
  assert.deepEqual(activityRange({ actualStartDate: '2026-12-04', actualEndDate: '2026-12-10', progressPercent: 100 }, T), { start: '2026-12-04', end: '2026-12-10', open: false });
  // complete without an end date: the start day only
  assert.deepEqual(activityRange({ actualStartDate: '2026-12-04', actualEndDate: null, progressPercent: 100 }, T), { start: '2026-12-04', end: '2026-12-04', open: false });
  // in progress with an actual end still ahead: up to that end (planned manpower for coming days)
  assert.deepEqual(activityRange({ actualStartDate: '2026-12-15', actualEndDate: '2026-12-28', progressPercent: 30 }, T), { start: '2026-12-15', end: '2026-12-28', open: true });
  // 0% with actual dates already passed: not ongoing (only inside its dates)
  assert.deepEqual(activityRange({ actualStartDate: '2026-12-01', actualEndDate: '2026-12-05', progressPercent: 0 }, T), { start: '2026-12-01', end: '2026-12-05', open: false });
  // started today, 0% so far: running
  assert.deepEqual(activityRange({ actualStartDate: T, actualEndDate: null, progressPercent: 0 }, T), { start: T, end: T, open: true });
  // NA: never
  assert.equal(activityRange({ actualStartDate: '2026-12-04', actualEndDate: null, progressPercent: 50, notApplicable: true }, T), null);
  // in progress but no actual start: no days (enter the actual start first)
  assert.equal(activityRange({ actualStartDate: null, actualEndDate: null, progressPercent: 30 }, T), null);
  // not started
  assert.equal(activityRange({ actualStartDate: null, actualEndDate: null, progressPercent: 0 }, T), null);
  const acts = [
    { activityId: 'A', sNo: 2, actualStartDate: '2026-12-04', actualEndDate: '2026-12-20', progressPercent: 40 },
    { activityId: 'B', sNo: 1, actualStartDate: '2026-12-01', actualEndDate: '2026-12-10', progressPercent: 100 },
    { activityId: 'C', sNo: 3, actualStartDate: '2026-12-25', actualEndDate: null, progressPercent: 0 },
  ];
  assert.deepEqual(runningOn(acts as never, T, T).map((a: { activityId: string }) => a.activityId), ['A']);
  assert.deepEqual(runningOn(acts as never, '2026-12-08', T).map((a: { activityId: string }) => a.activityId), ['B', 'A']);
});
