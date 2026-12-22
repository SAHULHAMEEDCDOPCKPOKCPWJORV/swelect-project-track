import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WorkCalendar } from '../../src/lib/calendar';
import { findLoop, linksText, parseLinks, planDates, quantityFor, scaleQuantity, scaleToDuration, unpackRows, type PackedType } from '../../src/lib/projectTypes';
import { activitiesFromRows, cleanRows } from '../../src/server/projectTypes';

const [T] = JSON.parse(readFileSync('tests/fixtures/projectTypes.json', 'utf8')) as PackedType[];
const rows = () => unpackRows(T.acts);
const cal = new WorkCalendar([]);
const S = '2027-06-01';

test('dates follow the start, durations and links', () => {
  const p = planDates(rows(), S, cal);
  assert.deepEqual([...p.dates.values()].map((d) => `${d.start.slice(5)} ${d.end.slice(5)}`), ['06-01 06-05', '06-05 06-08', '06-09 06-14', '06-07 06-09', '06-14 06-14']);
  assert.equal(p.calendarDays, 14);
  const longer = planDates(rows().map((r) => (r.key === 0 ? { ...r, days: 8 } : r)), S, cal);
  assert.equal(longer.finish, '2027-06-17'); // 3 days more → everything after it moves 3 days
  assert.equal(planDates(rows(), '2028-01-10', cal).finish, '2028-01-23');
});
test('holidays are skipped', () => {
  const h = new WorkCalendar([{ date: '2027-06-03', name: 'x', type: '' }]);
  assert.equal(planDates(rows(), S, h).dates.get(0)!.end, '2027-06-06');
});
test('a switched-off activity takes no time and passes its links on', () => {
  const p = planDates(rows().map((r) => (r.key === 1 ? { ...r, on: false } : r)), S, cal);
  assert.equal(p.dates.get(2)!.start, '2027-06-06');
});
test('circular links are found and never planned', () => {
  assert.equal(findLoop(rows()), null);
  const l = rows().map((r) => (r.key === 0 ? { ...r, links: [{ to: 2, type: 'FS' as const, lag: 0 }] } : r));
  assert.deepEqual(new Set(findLoop(l)), new Set([0, 1, 2]));
  assert.ok(planDates(l, S, cal).loop);
  assert.throws(() => activitiesFromRows('P', l, S, cal, 'x'), /round in a circle/);
  assert.deepEqual(findLoop([{ key: 1, links: [{ to: 1, type: 'FS', lag: 0 }] }]), [1, 1]);
});
test('total duration can be stretched or shortened', () => {
  for (const n of [7, 28, 90]) assert.ok(Math.abs(planDates(scaleToDuration(rows(), S, cal, n), S, cal).calendarDays - n) <= 2, String(n));
});
test('links are typed with the row numbers', () => {
  const keyOf = (n: number) => rows()[n - 1]?.key;
  assert.deepEqual(parseLinks('2+3, 3ss-1', keyOf), { links: [{ to: 1, type: 'FS', lag: 3 }, { to: 2, type: 'SS', lag: -1 }] });
  assert.equal(linksText([{ to: 1, type: 'FS', lag: 3 }, { to: 2, type: 'SS', lag: 0 }], (k) => k + 1), '2+3, 3SS');
  assert.ok('error' in parseLinks('99', keyOf) && 'error' in parseLinks('abc', keyOf));
  assert.deepEqual(parseLinks('', keyOf), { links: [] });
});
test('quantities by capacity', () => {
  assert.equal(scaleQuantity(1000, 'Nos', 2.5), 2500);
  assert.equal(scaleQuantity(1, 'Set', 5), 1);
  assert.equal(scaleQuantity(3, 'Nos', 5), 3);
  assert.equal(scaleQuantity(12.5, 'Acres', 2), 25);
  assert.deepEqual(quantityFor(rows()[3], 6, 2, 4), { quantity: 600, uom: 'Meters' }); // empty → from the reference schedule
  assert.deepEqual(quantityFor(rows()[0], 6, 2, 4), { quantity: null, uom: '' });
});
test('created activities are plain dates; bad input is refused', () => {
  const a = activitiesFromRows('P', cleanRows(rows()), S, cal, 'x');
  assert.equal(a.length, 5);
  assert.deepEqual([a[2].plannedStartDate, a[2].plannedDuration, a[2].quantity, a[2].uom, a[2].progressPercent], ['2027-06-09', 6, 1000, 'Nos', 0]);
  assert.ok(!('links' in a[2]));
  assert.ok(Math.abs(a.reduce((s, x) => s + x.weightage, 0) - 100) < 0.01);
  assert.throws(() => cleanRows([]), /no activities/);
  assert.throws(() => cleanRows([{ key: 0, name: '', section: 'A', days: 1 }]), /name/);
  assert.throws(() => cleanRows([{ key: 0, name: 'A', section: 'A', days: -4 }]), /range/);
});
