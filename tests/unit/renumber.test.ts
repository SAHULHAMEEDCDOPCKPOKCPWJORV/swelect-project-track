import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renumberBySection } from '../../src/lib/schedule';

const rows = () => [
  { activityId: 'A1', sNo: 1, section: 'S5' }, { activityId: 'A2', sNo: 2, section: 'S5' },
  { activityId: 'B1', sNo: 3, section: 'S6' }, { activityId: 'B2', sNo: 4, section: 'S6' },
];
const ids = (r: { activityId: string; sNo: number }[]) => [...r].sort((a, b) => a.sNo - b.sNo).map((a) => a.activityId);

test('an added activity follows the last one of its section; the rows below move down', () => {
  const r = [...rows(), { activityId: 'NEW', sNo: 5, section: 'S5' }];
  renumberBySection(r, new Set(['NEW']));
  assert.deepEqual(ids(r), ['A1', 'A2', 'NEW', 'B1', 'B2']);
  assert.deepEqual(r.map((a) => a.sNo), [1, 2, 4, 5, 3]);
});
test('an activity moved to another section goes to the end of that section', () => {
  const r = rows(); r[0].section = 'S6';
  renumberBySection(r, new Set(['A1']));
  assert.deepEqual(ids(r), ['A2', 'B1', 'B2', 'A1']);
});
test('a new section goes at the end; gaps after a delete close', () => {
  const r = rows().filter((a) => a.activityId !== 'A2').concat({ activityId: 'C1', sNo: 9, section: 'Custom' });
  renumberBySection(r, new Set(['C1']));
  assert.deepEqual(r.map((a) => [a.activityId, a.sNo]), [['A1', 1], ['B1', 2], ['B2', 3], ['C1', 4]]);
});

test('a chosen place: right after that activity, or at the start of the section', () => {
  const r = [...rows(), { activityId: 'NEW', sNo: 5, section: 'S6' }];
  renumberBySection(r, new Set(['NEW']), new Map([['NEW', 'B1']]));
  assert.deepEqual(ids(r), ['A1', 'A2', 'B1', 'NEW', 'B2']);
  const q = [...rows(), { activityId: 'NEW', sNo: 5, section: 'S6' }];
  renumberBySection(q, new Set(['NEW']), new Map([['NEW', '^']]));
  assert.deepEqual(ids(q), ['A1', 'A2', 'NEW', 'B1', 'B2']);
  const w = [...rows(), { activityId: 'NEW', sNo: 5, section: 'S6' }];
  renumberBySection(w, new Set(['NEW']), new Map([['NEW', 'A1']])); // another section's activity: end of its own section
  assert.deepEqual(ids(w), ['A1', 'A2', 'B1', 'B2', 'NEW']);
});
