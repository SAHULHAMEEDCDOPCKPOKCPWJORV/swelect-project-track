import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WorkCalendar } from '../../src/lib/calendar';
import { baselineOf, indentRow, moveRow, moveSection, outdentRow, renameSection, setSuccessors, successorsOf, PLAIN_DAYS, changesFrom, numbersOf, outline, checkSchedule, findLoop, floatOf, moveStart, removeRows, type TypeRow, linksText, parseLinks, planDates, quantityFor, scaleQuantity, scaleToDuration, unpackRows, type PackedType } from '../../src/lib/projectTypes';
import { standardType } from '../../src/lib/standardType';
import { activitiesFromRows, assertApproved, cleanRows } from '../../src/server/projectTypes';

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

test('critical path and total float', () => {
  const p = planDates(rows(), S, cal), f = floatOf(rows(), p, cal);
  assert.deepEqual([...f].sort((a, b) => a[0] - b[0]).map((x) => x[1]), [0, 0, 0, 5, 0]);
});
test('typing a start date changes the gap, not the other links', () => {
  const later = moveStart(rows(), 2, '2027-06-20', S, cal) as TypeRow[];
  assert.equal(planDates(later, S, cal).dates.get(2)!.start, '2027-06-20');
  const earlier = moveStart(rows(), 4, '2027-06-07', S, cal) as TypeRow[];
  assert.equal(planDates(earlier, S, cal).dates.get(4)!.start, '2027-06-07');
  assert.ok('error' in moveStart(rows(), 1, '2027-05-01', S, cal));
});
test('removing an activity keeps the chain', () => {
  const l = removeRows(rows(), new Set([1]), S, cal);
  assert.deepEqual(l.find((r) => r.key === 2)!.links.map((x) => x.to), [0]);
  assert.ok(!checkSchedule(l, planDates(l, S, cal)).some((c) => c.level === 'error'));
  const first = removeRows(rows(), new Set([0, 1]), S, cal);
  assert.equal(planDates(first, S, cal).dates.get(2)!.start, '2027-06-09'); // nothing before it: stays where it was
});
test('approval: needed, and only for the dates that were shown', () => {
  const r = cleanRows(rows()), p = planDates(r, S, cal), approvedDates = r.map((x) => [x.key, p.dates.get(x.key)!.start, p.dates.get(x.key)!.end]);
  assert.throws(() => assertApproved({}, r, S, cal), /approve/);
  assert.throws(() => assertApproved({ approved: true, approvedDates: approvedDates.slice(1) }, r, S, cal), /changed/);
  assert.doesNotThrow(() => assertApproved({ approved: true, approvedDates }, r, S, cal));
});
test('the standard schedule keeps its activity IDs', () => {
  const t = standardType('standard'), a = activitiesFromRows('P', cleanRows(t.rows), S, cal, 'x');
  assert.equal(a.length, 170);
  assert.deepEqual(a.map((x) => x.activityId), t.rows.map((x) => x.activityId));
});

test('outline: IDs count the section lines, like MS Project', () => {
  const r = rows().map((x, i) => ({ ...x, section: ['A', 'A › B', 'A › B', 'C', 'Handover'][i], top: i === 4 }));
  assert.deepEqual(outline(r, 'P').map((l) => `${l.id} ${l.wbs} ${l.name}`), ['1 1 P', '2 1.1 A', '3 1.1.1 Survey', '4 1.1.2 B', '5 1.1.2.1 Drawings', '6 1.1.2.2 Module supply', '7 1.2 C', '8 1.2.1 Cable supply', '9 1.3 Handover']);
  assert.equal(numbersOf(r).get(3), 8);
});
test('comparison with the template: empty until something is changed by hand; dates alone are no change', () => {
  assert.deepEqual(changesFrom(rows(), rows()), []);
  const r = rows().map((x) => (x.key === 1 ? { ...x, days: 9 } : x.key === 2 ? { ...x, name: 'Modules' } : x)).filter((x) => x.key !== 3);
  assert.deepEqual(changesFrom(rows(), r).map((d) => `${d.title} ${d.names.length}`), ['Removed or left out 1', 'Renamed 1', 'Duration changed 1']);
});
test('PDF dates stay as printed on a holiday; the stored duration leaves holidays out', () => {
  const app = new WorkCalendar([{ date: '2027-06-05', name: 'x', type: '' }]);
  const a = activitiesFromRows('P', cleanRows(rows()), S, PLAIN_DAYS, 'x', app);
  assert.deepEqual([a[0].plannedEndDate, a[0].plannedDuration, a[1].plannedStartDate], ['2027-06-05', 4, '2027-06-05']);
});

test('successors are the same links seen from the other side', () => {
  assert.deepEqual(successorsOf(rows(), 1).map((l) => `${l.to}${l.type}${l.lag}`), ['2FS1', '3SS2']);
  const r = setSuccessors(rows(), 1, [{ to: 2, type: 'FS', lag: 4 }, { to: 4, type: 'FS', lag: 0 }], S, cal), p = planDates(r, S, cal);
  assert.equal(p.dates.get(2)!.start, '2027-06-12'); // gap changed → moved
  assert.deepEqual(r.find((x) => x.key === 3)!.links, []); // link removed…
  assert.equal(p.dates.get(3)!.start, '2027-06-07'); // …and it keeps its date
  assert.equal(r.find((x) => x.key === 4)!.links.length, 3);
  assert.ok(findLoop(setSuccessors(rows(), 4, [{ to: 0, type: 'FS', lag: 0 }], S, cal)));
});
test('WBS: move, indent, outdent, rename', () => {
  const r = rows().map((x, i) => ({ ...x, section: ['A', 'A › B', 'A › B', 'C', 'C'][i] })), out = (l: TypeRow[]) => l.map((x) => `${x.key}:${x.section}`).join(' ');
  assert.equal(out(moveRow(r, 4, -1)), '0:A 1:A › B 2:A › B 4:C 3:C');
  assert.equal(out(moveRow(r, 3, -1)), '0:A 1:A › B 2:A › B 3:A › B 4:C');
  assert.equal(out(moveSection(r, 'C', -1)), '3:C 4:C 0:A 1:A › B 2:A › B');
  assert.equal(out(moveSection(r, 'A › B', -1)), '1:A › B 2:A › B 0:A 3:C 4:C');
  assert.equal(out(outdentRow(r, 1)), '0:A 2:A › B 1:A 3:C 4:C');
  assert.equal(out(indentRow(r, 0)!), '0:A › B 1:A › B 2:A › B 3:C 4:C');
  assert.equal(indentRow(r, 3), null);
  assert.equal(out(indentRow(r, 3, 'D')!), '0:A 1:A › B 2:A › B 3:C › D 4:C');
  assert.equal(out(renameSection(r, 'A', 'X')), '0:X 1:X › B 2:X › B 3:C 4:C');
  assert.deepEqual(moveSection(r, 'A', -1), r);
});

test('an activity with the same name as its section stays inside it', () => {
  const r = unpackRows([['Sign', 'Sign', 'PLAN', 1, 0, [], 3, null, '', 1], ['B', 'Sign', 'PLAN', 1, null, [[0, 'FS', 0]], 0, null, '', 1], ['End', 'End', 'COMM', 1, null, [[1, 'FS', 0]], 0, null, '', 1]]);
  assert.deepEqual(outline(r).map((l) => l.wbs), ['1', '1.1', '1.1.1', '1.1.2', '1.2']);
});

test('baseline: the dates of the template, null where the PDF prints none', () => {
  const t = { rows: rows(), start: S };
  assert.equal(baselineOf(t, cal).get(2)!.start, '2027-06-09');
  const b = baselineOf({ ...t, note: 'In this PDF the baseline of 2 activities is NA: Drawings; Cable supply. The Start and Finish dates are used.' }, cal);
  assert.deepEqual([...b].filter(([, d]) => !d).map(([k]) => k), [1, 3]);
  assert.ok([...baselineOf({ ...t, note: 'This PDF has no Baseline columns, so its Start and Finish dates are used.' }, cal).values()].every((d) => d === null));
});
