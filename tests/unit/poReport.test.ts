// PO report: matching rows by Project ID, PO value counted once, progress-based payment per contractor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePoRows, poByVendor, poTotals, toIsoDate, type PoLine } from '../../src/lib/poReport';

const head = ['Sl No', 'Vendor  Name', 'project ID', 'Project', 'Scope of Work', 'PO No', 'PO DATE', 'PO Base value', 'Invoice No', 'Invoice Date', 'INVOICE BASIC VALUE', 'payment Value', 'payment Date', 'Payment Status'];
const rows: unknown[][] = [
  head,
  [1, 'NIHIL  AGENCY', 'S001PR0195', 'ESG 4.4', 'CIVIL', 4500018382, new Date(Date.UTC(2026, 3, 7)), 4817952.1, 'N10', new Date(Date.UTC(2026, 6, 14)), 1189040, 1284163.2, new Date(Date.UTC(2026, 7, 19)), 'PAYMENT DONE'],
  [2, 'NIHIL AGENCY', ' S001PR0195', 'ESG 4.4', 'CIVIL', 4500018382, null, 4817952.1, 'N20', '16.10.2026', 165000, null, null, 'WIP'],
  [3, 'OTHER', 'S001PR0193', 'MKK', 'X', 1, null, 10, 'A', null, 10, 10, null, 'PAYMENT DONE'],
  [4, null, null, null, null, null, null, null, null, null, null, null, null, null],
];

test('only the rows of the project, matched by Project ID (spaces ignored)', () => {
  const r = parsePoRows(rows, 's001pr0195');
  assert.equal(r.lines.length, 2);
  assert.equal(r.totalRows, 3);
  assert.equal(r.lines[0].vendor, 'NIHIL AGENCY');
  assert.equal(r.lines[0].poNo, '4500018382');
  assert.equal(r.lines[0].poDate, '2026-04-07');
  assert.equal(r.lines[1].invoiceDate, '2026-10-16');
});

test('a file without the report header is refused', () => {
  assert.throws(() => parsePoRows([['a', 'b'], [1, 2]], 'X'), /not the Project-wise PO report/);
});

test('dates', () => {
  assert.equal(toIsoDate('31.08.2026'), '2026-08-31');
  assert.equal(toIsoDate('hfp'), 'hfp');
  assert.equal(toIsoDate(46000), '2025-12-09');
});

const line = (p: Partial<PoLine>): PoLine => ({ id: Math.random().toString(), projectId: 'P', lineNo: 1, vendor: 'A', poNo: '1', poDate: '2026-01-01', scope: '', poValue: 1000, invoiceNo: '', invoiceDate: '', invoiceValue: 0, paymentValue: null, paymentDate: '', status: '', ...p });
const acts = [
  { activityId: 'X1', sNo: 88, activityName: 'MCR', progressPercent: 100 },
  { activityId: 'X2', sNo: 89, activityName: 'Gate', progressPercent: 50 },
];

test('PO value counted once; work done = PO value × average progress; payable = work done − paid', () => {
  const v = poByVendor([
    line({ invoiceValue: 300, status: 'PAYMENT DONE', paymentValue: 330 }),
    line({ invoiceValue: 200, status: 'WIP' }),
    line({ vendor: 'B', poNo: '2', poValue: 500, invoiceValue: 100, status: 'WIP' }),
  ], { '1': { activityIds: ['X1', 'X2'] }, '2': { activityIds: [], manualPct: 10 } }, acts);
  const a = v.find((x) => x.vendor === 'A')!;
  assert.equal(a.poValue, 1000);
  assert.equal(a.progress, 75);
  assert.equal(a.workDone, 750);
  assert.equal(a.invoiced, 500);
  assert.equal(a.paidBasic, 300);
  assert.equal(a.paid, 330);
  assert.equal(a.payable, 450);
  assert.equal(a.notPaidValue, 200);
  assert.equal(a.balanceToInvoice, 500);
  const b = v.find((x) => x.vendor === 'B')!;
  assert.equal(b.pos[0].progressFrom, 'entered');
  assert.equal(b.workDone, 50);
  assert.equal(b.payable, 50);
  const t = poTotals(v);
  assert.equal(t.poValue, 1500);
  assert.equal(t.workDone, 800);
  assert.equal(t.progress, 53.33);
  assert.equal(t.payable, 500);
});

test('a PO without links has no progress and is left out of the payable', () => {
  const v = poByVendor([line({ invoiceValue: 100, status: 'PAYMENT DONE', paymentValue: 100 })]);
  assert.equal(v[0].progress, null);
  assert.equal(v[0].payable, null);
  assert.equal(poTotals(v).unlinkedPos, 1);
});

test('status not readable in the file: PAYMENT DONE when payment value and date are entered, else WIP', () => {
  const r = parsePoRows([head,
    [1, 'A', 'P1', '', '', 1, null, 10, 'I1', null, 10, 11, new Date(Date.UTC(2026, 0, 2)), new Date(NaN)],
    [2, 'A', 'P1', '', '', 1, null, 10, 'I2', null, 10, null, null, null],
  ], 'P1');
  assert.deepEqual(r.lines.map((l) => l.status), ['PAYMENT DONE', 'WIP']);
});
