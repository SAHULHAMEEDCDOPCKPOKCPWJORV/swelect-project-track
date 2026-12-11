import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poByVendor, type PoLine } from '../../src/lib/poReport';
import { contractorCurves, headingCurves } from '../../src/lib/contractCurves';

const line = (o: Partial<PoLine>): PoLine => ({ id: Math.random().toString(36), projectId: 'P', lineNo: 1, vendor: 'PYRAMID', poNo: 'PO1', poDate: '2026-01-01', scope: '', poValue: 1_000_000, invoiceNo: '', invoiceDate: '', invoiceValue: null, paymentValue: null, paymentDate: '', status: '', source: 'report', ...o } as PoLine);
const acts = [
  { activityId: 'A1', sNo: 1, activityName: 'Piling', section: 'CIVIL', plannedStartDate: '2026-01-01', plannedEndDate: '2026-01-31', actualStartDate: '2026-01-01', actualEndDate: '2026-01-31', progressPercent: 100 },
  { activityId: 'A2', sNo: 2, activityName: 'Cabling', section: 'ELECTRICAL', plannedStartDate: '2026-02-01', plannedEndDate: '2026-03-02', actualStartDate: '2026-02-10', actualEndDate: null, progressPercent: 50 },
];

test('contract S-curve: PO, planned, actual work, invoiced, paid and pending at today', () => {
  const lines = [
    line({ invoiceNo: 'I1', invoiceDate: '2026-02-05', invoiceValue: 400_000, paymentValue: 450_000, paymentDate: '2026-02-20', status: 'PAYMENT DONE' }),
    line({ lineNo: 2, invoiceNo: 'I2', invoiceDate: '2026-02-25', invoiceValue: 200_000 }),
  ];
  const vendors = poByVendor(lines, { PO1: { activityIds: ['A1', 'A2'] } }, acts);
  const { project, each } = contractorCurves(vendors, acts, '2026-03-01');
  const c = each[0];
  assert.equal(c.value, 1_000_000);
  assert.equal(project.value, 1_000_000);
  const n = c.now;
  assert.equal(n.po, 1_000_000);
  assert.equal(n.actual, 750_000, 'A1 500k done + A2 50% of 500k');
  assert.equal(n.invoiced, 600_000);
  assert.equal(n.paid, 400_000, 'paid counts the invoice basic value');
  assert.equal(n.pending, 350_000, 'actual work − paid');
  assert.ok(n.planned > 900_000 && n.planned < 1_000_000, `planned ${n.planned}`);
  const first = c.points[0];
  assert.equal(first.actual, 0);
  assert.ok(c.points.every((p, i) => i === 0 || (p.planned ?? 0) >= (c.points[i - 1].planned ?? 0)), 'planned never goes down');
  assert.ok(c.points.filter((p) => p.t > Date.UTC(2026, 2, 1)).every((p) => p.actual === null && p.paid === null), 'nothing actual after today');
});

test('heading curves split the PO value, invoices and payments by linked activities', () => {
  const lines = [line({ invoiceNo: 'I1', invoiceDate: '2026-02-05', invoiceValue: 400_000, paymentDate: '2026-02-20', status: 'PAYMENT DONE' })];
  const [v] = poByVendor(lines, { PO1: { activityIds: ['A1', 'A2'] } }, acts);
  const h = headingCurves(v, acts, (a) => (a.section === 'CIVIL' ? 'Civil' : 'Electrical'), '2026-03-01');
  assert.deepEqual(h.map((x) => x.title), ['Civil', 'Electrical']);
  assert.deepEqual(h.map((x) => x.value), [500_000, 500_000]);
  assert.deepEqual(h.map((x) => x.now.actual), [500_000, 250_000]);
  assert.deepEqual(h.map((x) => x.now.paid), [200_000, 200_000]);
  assert.deepEqual(h.map((x) => x.now.pending), [300_000, 50_000]);
});

test('a contract with no linked activities shows PO and money curves, no actual work', () => {
  const [v] = poByVendor([line({ vendor: 'KAIZER', poNo: 'NOPO-1', poDate: '' })], {}, acts);
  const h = headingCurves(v, acts, () => 'x', '2026-03-01');
  assert.equal(h[0].title, 'Not linked to the Master Schedule');
  assert.equal(h[0].hasActual, false);
  assert.equal(h[0].now.po, 1_000_000);
});
