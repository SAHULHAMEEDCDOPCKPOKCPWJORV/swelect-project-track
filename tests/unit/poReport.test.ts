// PO report: matching rows by Project ID, PO value counted once, progress-based payment per contractor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundlesOf, parsePoRows, poByVendor, poTotals, toIsoDate, type PoLine } from '../../src/lib/poReport';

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

test('one contractor with several contracts: figures per contract, bundles by package or section', () => {
  const a = [
    { activityId: 'C1', sNo: 89, activityName: 'MCR', progressPercent: 100, section: 'CIVIL AND SITE EXECUTION' },
    { activityId: 'C2', sNo: 90, activityName: 'Gate', progressPercent: 50, section: 'CIVIL AND SITE EXECUTION' },
    { activityId: 'M1', sNo: 101, activityName: 'DTH', progressPercent: 20, section: 'CIVIL AND SITE EXECUTION' },
  ];
  const [v] = poByVendor([
    line({ vendor: 'PYRAMID', poNo: 'A', poValue: 1000, invoiceValue: 400, status: 'PAYMENT DONE', paymentValue: 420 }),
    line({ vendor: 'PYRAMID', poNo: 'B', poValue: 500, invoiceValue: 0, status: 'WIP' }),
  ], { A: { activityIds: ['C1', 'C2', 'M1'] }, B: { activityIds: ['M1'] } }, a);
  assert.equal(v.pos.length, 2);
  const A = v.pos.find((p) => p.poNo === 'A')!;
  assert.equal(A.progress, 56.67);
  assert.equal(A.invoicedPct, 40);
  assert.equal(A.paidPct, 40);
  assert.equal(A.pendingPct, 16.67);
  const pk: Record<string, string> = { C1: 'Civil works', C2: 'Civil works' };
  const b = bundlesOf(A, (x) => pk[x.activityId] ?? x.section!);
  assert.deepEqual(b.map((x) => [x.heading, x.progress, x.activities.length]), [['Civil works', 75, 2], ['CIVIL AND SITE EXECUTION', 20, 1]]);
  const B = v.pos.find((p) => p.poNo === 'B')!;
  assert.equal(B.progress, 20);
  assert.equal(B.pendingPct, 20);
});

test('contractor packages not covered by a contract show as "PO not issued" contracts', async () => {
  const { packageContracts, PKG_PO_PREFIX } = await import('../../src/lib/poReport');
  const pk = (id: string, contractor: string) => ({ id, name: `Pkg ${id}`, contractor, contractValue: null });
  const lines = [line({ poNo: 'P1', vendor: 'NIHIL' })];
  const r = packageContracts('P', [
    { pkg: pk('civil', 'Nihil'), activityIds: ['a1', 'a2', 'a3'] }, // covered by P1
    { pkg: pk('ohtl', 'Admire'), activityIds: ['o1', 'o2', 'o3', 'o4'] }, // 3 of 4 covered -> not shown
    { pkg: pk('mms', 'martand'), activityIds: ['m1', 'm2'] }, // nothing covers it -> shown
    { pkg: pk('empty', ''), activityIds: [] },
  ], lines, { P1: { activityIds: ['a1', 'a2', 'a3', 'o1', 'o2', 'o3'] }, GONE: { activityIds: ['m1', 'm2'] } });
  assert.deepEqual(r.lines.map((l) => [l.poNo, l.vendor, l.scope, l.source]), [[`${PKG_PO_PREFIX}mms`, 'MARTAND', 'Pkg mms', 'package']]);
  assert.deepEqual(r.links[`${PKG_PO_PREFIX}mms`].activityIds, ['m1', 'm2']);
});
