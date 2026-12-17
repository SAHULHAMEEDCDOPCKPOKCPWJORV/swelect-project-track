import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedCod } from '../../src/lib/scurve';

const a = (sNo: number, actualEndDate: string | null) => ({ sNo, actualEndDate }) as never;

test('Expected COD = actual end date of the last activity (highest S.No)', () => {
  assert.equal(expectedCod([a(1, '2027-03-01'), a(2, '2026-12-01'), a(3, '2026-12-20')]), '2026-12-20');
});
test('Expected COD follows the last activity, not the latest date elsewhere', () => {
  assert.equal(expectedCod([a(5, '2027-05-01'), a(9, '2027-01-15')]), '2027-01-15');
});
test('no actual end date on the last activity → no Expected COD', () => {
  assert.equal(expectedCod([a(1, '2026-11-01'), a(2, null)]), null);
  assert.equal(expectedCod([]), null);
});
test('combined stations: the latest of their last activities', () => {
  assert.equal(expectedCod([a(136, '2027-01-10'), a(136, '2027-02-01'), a(135, '2027-04-01')]), '2027-02-01');
});
