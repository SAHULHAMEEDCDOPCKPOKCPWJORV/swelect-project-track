// S-curve lines must stop on their own finish dates, with no extra dates after the work ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProjectSCurve, buildTimePhasedSCurve } from '../../src/lib/scurve';
import { chartPoints } from '../../src/lib/scurveView';
import { endLinesAtFinish } from '../../src/lib/sectionColors';
import type { Activity } from '../../src/lib/types';

const cal = { isWorking: (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0 }; // Sundays off
const act = (id: string, ps: string, pe: string, dur: number, p: number, extra: Partial<Activity> = {}) =>
  ({ activityId: id, activityName: id, section: 'S', plannedStartDate: ps, plannedEndDate: pe, plannedDuration: dur, progressPercent: p, ...extra }) as Activity;

// Planned finish 2026-03-14; the second activity is late, so the forecast runs to 2026-04-30.
const acts = [
  act('A', '2026-01-05', '2026-01-31', 20, 100, { actualStartDate: '2026-01-05', actualEndDate: '2026-01-31' }),
  act('B', '2026-02-02', '2026-03-14', 30, 40, { actualStartDate: '2026-02-10', actualEndDate: '2026-04-30' }),
];
const r = buildTimePhasedSCurve(acts, { cal, today: '2026-02-20' });

test('no checkpoint dates after the last finish', () => {
  assert.equal(r.baselineTarget, '2026-03-14');
  assert.equal(r.forecastDate, '2026-04-30');
  assert.equal(r.points[r.points.length - 1].date, '2026-04-30');
});

test('planned (blue) line stops on the planned finish date', () => {
  const d = endLinesAtFinish(r.points);
  const lastPlanned = d.filter((p) => p.planned != null).pop()!;
  assert.equal(lastPlanned.date, '2026-03-14');
  assert.equal(lastPlanned.planned, 100);
  assert.ok(d.filter((p) => p.date > '2026-03-14').every((p) => p.planned == null));
});

test('forecast line stops on the forecast finish date', () => {
  const d = endLinesAtFinish(r.points);
  const lastForecast = d.filter((p) => p.forecast != null).pop()!;
  assert.equal(lastForecast.date, '2026-04-30');
  assert.equal(lastForecast.forecast, 100);
});

test('actual line stops when the work is complete', () => {
  const done = buildTimePhasedSCurve([act('A', '2026-01-05', '2026-01-31', 20, 100, { actualStartDate: '2026-01-05', actualEndDate: '2026-01-24' })], { cal, today: '2026-02-20' });
  const d = endLinesAtFinish(done.points);
  const lastActual = d.filter((p) => p.actual != null).pop()!;
  assert.equal(lastActual.actual, 100);
  assert.ok(lastActual.date < '2026-02-20', `actual should stop at completion, not run on to today (${lastActual.date})`);
});

test('"Physical progress %" (S-curve actual today) equals the overall progress KPI', async () => {
  const { earnedPct } = await import('../../src/lib/schedule');
  const mixed = [
    act('A', '2026-01-05', '2026-01-31', 20, 100, { actualStartDate: '2026-01-05', actualEndDate: '2026-01-31', weightage: 30 }),
    act('B', '2026-02-02', '2026-03-14', 30, 40, { actualStartDate: '2026-02-10', weightage: 50 }),
    act('C', '2026-02-02', '2026-02-02', 0, 100, { actualStartDate: '2026-02-02', actualEndDate: '2026-02-02', weightage: 0 }),
    act('M', '2026-03-14', '2026-03-14', 0, 0, { isMilestone: true, weightage: 20 }),
  ];
  const sc = buildTimePhasedSCurve(mixed, { cal, today: '2026-02-20' });
  assert.equal(Math.round(sc.actualToday * 1000) / 1000, Math.round(earnedPct(mixed) * 1000) / 1000);
  assert.equal(Math.round(earnedPct(mixed) * 1000) / 1000, 50); // 30*100% + 50*40% + 0 + 20*0% = 50
});

// Forecast rule: unfinished work is projected forward from the reporting date, never left in the past.
import { analyzeProject } from '../../src/lib/schedule';
import { WorkCalendar } from '../../src/lib/calendar';
{
  const wc = new WorkCalendar([]); // Sundays are working days; no holidays
  // Each in its own section: no logic link between them (activities in one section follow the one above).
  const today = '2026-12-02';
  const f = [
    act('D1', '2026-11-01', '2026-11-10', 10, 100, { actualStartDate: '2026-11-01', actualEndDate: '2026-11-10' }),
    // 3% done, actual end typed in the past: 97% of 10 days = 10 days still to go, counted from today
    act('D2', '2026-11-11', '2026-11-20', 10, 3, { section: 'S2', actualStartDate: '2026-11-11', actualEndDate: '2026-11-19' }),
    // not started, planned in the past: starts today
    act('D3', '2026-11-15', '2026-11-24', 10, 0, { section: 'S3' }),
    // in progress, actual end typed in the future: that date is the forecast
    act('D4', '2026-11-20', '2026-12-05', 16, 50, { section: 'S4', actualStartDate: '2026-11-20', actualEndDate: '2026-12-20' }),
  ];
  const an = analyzeProject(f, wc, today);
  test('finished activity keeps its actual end as forecast', () => assert.equal(an.byId.get('D1')!.forecastEnd, '2026-11-10'));
  test('partly done activity with a past actual end is projected from today', () => assert.equal(an.byId.get('D2')!.forecastEnd, wc.finishFrom(today, 10)));
  test('overdue not-started activity starts today', () => {
    assert.equal(an.byId.get('D3')!.forecastStart, today);
    assert.equal(an.byId.get('D3')!.forecastEnd, wc.finishFrom(today, 10));
  });
  test('a future actual end date is used as the forecast', () => assert.equal(an.byId.get('D4')!.forecastEnd, '2026-12-20'));
  test('no forecast finish is before the reporting date for open work', () =>
    assert.ok(['D2', 'D3', 'D4'].every((id) => an.byId.get(id)!.forecastEnd >= today)));
}

// Activities added for the project are not linked: a later actual end of one never moves the next one.
{
  const wc = new WorkCalendar([]);
  const f = [
    act('C1', '2026-12-01', '2026-12-05', 5, 100, { sNo: 1, actualStartDate: '2026-12-01', actualEndDate: '2026-12-12' }),
    act('C2', '2026-12-06', '2026-12-10', 5, 0, { sNo: 2 }),
  ];
  const an = analyzeProject(f, wc, '2026-12-03');
  test('a later actual end does not move the activity below', () => assert.equal(an.byId.get('C2')!.forecastStart, '2026-12-06'));
}

test('COD dates fixed for the project: only the dates change, and the chart always reaches them', () => {
  const opt = { cal: { isWorking: () => true }, today: '2026-07-10' };
  const a = [act('A', '2026-07-01', '2026-07-05', 5, 100, { sNo: 1 }), act('B', '2026-07-06', '2026-07-15', 10, 0, { sNo: 2, actualEndDate: '2026-08-15' })];
  const plain = buildTimePhasedSCurve(a, opt);
  assert.equal(plain.expectedCod, '2026-08-15');
  assert.deepEqual(buildProjectSCurve({}, a, opt), plain);
  const r = buildProjectSCurve({ expectedCod: '2026-12-30', plannedCod: '2026-07-20' }, a, opt);
  assert.deepEqual([r.expectedCod, r.plannedCod, r.baselineTarget, r.actualToday, r.plannedToday, r.forecastDate], ['2026-12-30', '2026-07-20', plain.baselineTarget, plain.actualToday, plain.plannedToday, plain.forecastDate]);
  for (const mode of ['week', 'month'] as const) {
    const pts = chartPoints(r.points, { mode, today: opt.today, baseline: r.baselineTarget, expectedCod: r.expectedCod, plannedCod: r.plannedCod }).map((p) => p.date);
    assert.ok(pts.includes('2026-12-30') && pts.includes('2026-07-20'), mode);
  }
});
