import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poByVendor, type PoLine } from '../../src/lib/poReport';
import { contractMatrix, valueSplit } from '../../src/lib/contractMatrix';

const line = (o: Partial<PoLine>): PoLine => ({ id: Math.random().toString(36), projectId: 'P', lineNo: 1, vendor: 'PYRAMID', poNo: 'PO1', poDate: '2026-01-01', scope: 'CIVIL WORKS', poValue: 1_000_000, invoiceNo: '', invoiceDate: '', invoiceValue: null, paymentValue: null, paymentDate: '', status: '', source: 'report', ...o } as PoLine);
const acts = [
  { activityId: 'A1', sNo: 1, activityName: 'Module mounting', section: 'X', progressPercent: 100 },
  { activityId: 'A2', sNo: 2, activityName: 'MMS Assembly', section: 'X', progressPercent: 50 },
  { activityId: 'A3', sNo: 3, activityName: 'Inverter Erection', section: 'X', progressPercent: 0 },
  { activityId: 'A4', sNo: 4, activityName: 'Main Gate & Wicket gate', section: 'X', progressPercent: 40 },
];

test('contractor × heading money: split by activities, totals add up', () => {
  const lines = [
    line({ invoiceNo: 'I1', invoiceDate: '2026-02-01', invoiceValue: 300_000, paymentValue: 320_000, paymentDate: '2026-02-20', status: 'PAYMENT DONE' }),
    line({ lineNo: 2, invoiceNo: 'I2', invoiceDate: '2026-03-01', invoiceValue: 150_000 }),
    line({ vendor: 'NIHIL', poNo: 'PO2', poValue: 500_000, scope: 'CIVIL, MCR, FENCING & GATE WORKS', invoiceNo: 'N1', invoiceValue: 100_000, status: 'PAYMENT DONE' }),
    line({ vendor: 'KAIZER', poNo: 'NOPO-1', poValue: null as unknown as number, scope: 'OHTL – overhead transmission line' }),
  ];
  const m = contractMatrix(poByVendor(lines, { PO1: { activityIds: ['A1', 'A2', 'A3'] }, PO2: { activityIds: ['A4'] } }, acts), {
    PO1: { activityIds: ['A1', 'A2', 'A3'] }, PO2: { activityIds: ['A4'] },
  });
  const pyr = m.contractors.find((c) => c.vendor === 'PYRAMID')!;
  assert.deepEqual(pyr.headings.map((h) => h.heading), ['DC works', 'AC works']);
  const dc = pyr.headings[0];
  assert.equal(Math.round(dc.value), 666_667);
  assert.equal(dc.progress, 75);
  assert.equal(Math.round(dc.workDone!), 500_000);
  assert.equal(Math.round(dc.invoiced), 300_000);
  assert.equal(Math.round(dc.paid), 200_000);
  assert.equal(Math.round(dc.balanceToPay), 466_667);
  assert.equal(Math.round(dc.payable!), 300_000);
  assert.equal(Math.round(pyr.value), 1_000_000);
  assert.equal(Math.round(pyr.paid), 300_000);
  assert.equal(Math.round(pyr.balanceToPay), 700_000);
  assert.equal(pyr.progress, 50);
  // totals across all contractors
  assert.equal(Math.round(m.value), 1_500_000);
  assert.equal(Math.round(m.paid), 400_000);
  assert.equal(m.contractors.find((c) => c.vendor === 'KAIZER')!.headings[0].heading, 'Transmission line (OHTL) works');
  assert.ok(m.headings.some((h) => h.heading === 'Civil works' && Math.round(h.value) === 500_000));
  // progress counts only contracts that have one (KAIZER has none): (500k + 0 + 200k) of 1.5M linked value
  assert.equal(m.noProgressCount, 1);
  assert.equal(m.progress, 46.67);
  assert.equal(Math.round(m.payable!), 700_000 - 400_000);
});

test('value bar: paid + invoiced-not-paid + done-not-invoiced + not done = PO value', () => {
  const s = valueSplit({ value: 1000, workDone: 600, invoiced: 400, paid: 250, progress: 60, balanceToInvoice: 600, balanceToPay: 750, payable: 350, invoicedNotPaid: 150, noProgressValue: 0, noProgressCount: 0 });
  assert.deepEqual(s.parts.map((p) => p.amount), [250, 150, 200, 400]);
  assert.equal(s.invoicedAhead, 0);
  const ahead = valueSplit({ value: 1000, workDone: 200, invoiced: 500, paid: 500, progress: 20, balanceToInvoice: 500, balanceToPay: 500, payable: -300, invoicedNotPaid: 0, noProgressValue: 0, noProgressCount: 0 });
  assert.equal(ahead.invoicedAhead, 300);
  assert.equal(ahead.parts.reduce((t, p) => t + p.amount, 0), 1000);
});

test('PO with no linked activities takes the Master Schedule progress of its work heading', () => {
  const v = poByVendor([line({ vendor: 'VOLT', poNo: 'PO9', scope: 'DC WORKS', poValue: 800_000, invoiceNo: 'V1', invoiceValue: 200_000, status: 'PAYMENT DONE' })], {}, acts);
  const p = v[0].pos[0];
  // DC works activities in the schedule: module mounting 100, MMS 50 → 75% (inverter erection is AC works)
  assert.equal(p.progressFrom, 'heading');
  assert.equal(p.progressHeading, 'DC works');
  assert.equal(p.headingActs, 2);
  assert.equal(p.progress, 75);
  assert.equal(p.workDone, 600_000);
  assert.equal(p.payable, 400_000);
  // a typed work heading wins; a heading with no activities in the schedule stays without progress
  const w = poByVendor([line({ vendor: 'VOLT', poNo: 'PO9', scope: 'DC WORKS' })], { PO9: { activityIds: [], workHeading: 'Switchyard works' } }, acts);
  assert.equal(w[0].pos[0].progress, null);
  assert.equal(w[0].pos[0].progressFrom, null);
});

test('a contractor with several contracts keeps each contract apart', () => {
  const lines = [
    line({ vendor: 'NIHIL', poNo: 'N1', poValue: 400_000, scope: 'CIVIL WORKS', invoiceNo: 'a', invoiceValue: 100_000, status: 'PAYMENT DONE' }),
    line({ vendor: 'NIHIL', poNo: 'N2', poValue: 300_000, scope: 'DC WORKS', poDate: '2026-02-01' }),
    line({ vendor: 'NIHIL', poNo: 'N3', poValue: 200_000, scope: 'SWITCHYARD WORKS', poDate: '2026-03-01', invoiceNo: 'b', invoiceValue: 50_000 }),
  ];
  const m = contractMatrix(poByVendor(lines, {}, acts), {});
  const n = m.contractors[0];
  assert.equal(n.contracts.length, 3);
  assert.equal(m.contracts.length, 3);
  assert.deepEqual(n.contracts.map((c) => c.po.poNo), ['N1', 'N2', 'N3']);
  assert.deepEqual(n.contracts.map((c) => c.value), [400_000, 300_000, 200_000]);
  assert.equal(n.contracts[0].paid, 100_000);
  assert.equal(n.contracts[2].invoiced, 50_000);
  assert.equal(n.contracts.reduce((s, c) => s + c.value, 0), n.value);
});
