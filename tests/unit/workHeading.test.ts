import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractorWork, headingFor, poScopeHeading, workHeadingOf } from '../../src/lib/workHeading';

test('work headings from real activity names', () => {
  const cases: [string, string][] = [
    ['MMS STRUCTURE ERECTION', 'DC works'], ['Module Mounting Foundations-Piling', 'DC works'], ['SCB fixing & Erection Work', 'DC works'], ['6 Sq.mm DC Cable laying', 'DC works'],
    ['Inverter Installation', 'AC works'], ['IDT (Installation)', 'AC works'], ['HT Cable Laying', 'AC works'], ['TRF to INVERTER side termination(BBT)', 'AC works'], ['Erection of 25 Watts Streets Lights', 'AC works'],
    ['Switch Yard (Erection)', 'Switchyard works'], ['Installation of Fencing - Metering Yard', 'Switchyard works'], ['Equipment Installation (CT, PT, Trafo, Isolator)', 'Switchyard works'],
    ['POLE ERECTION', 'Transmission line (OHTL) works'], ['TL Tower Foundations', 'Transmission line (OHTL) works'],
    ['Pheriperal Fencing', 'Civil works'], ['RCC Control Room (MCR)', 'Civil works'], ['Transformer Foundation', 'Civil works'], ['WMM Road formation', 'Civil works'],
    ['CEIG Inspection', 'Statutory approvals & CEIG'], ['Pre Commissioning Test', 'Testing & commissioning'],
  ];
  for (const [name, want] of cases) assert.equal(workHeadingOf({ activityName: name, section: 'CONSTRUCTION' }), want, name);
});

test('PO scope headings and a typed heading', () => {
  assert.equal(poScopeHeading({ poNo: '1', scope: 'BUS DUCT ERECTION WORK' }), 'AC works');
  assert.equal(poScopeHeading({ poNo: '1', scope: '33KV METERING YARD ERECTION' }), 'Switchyard works');
  assert.equal(poScopeHeading({ poNo: '1', scope: 'ERECTION OF 33KV SINGLE CIRCUIT OHT DOG LINE' }), 'Transmission line (OHTL) works');
  assert.equal(poScopeHeading({ poNo: '1', scope: 'CIVIL, MCR, FENCING & GATE WORKS' }), 'Civil works');
  assert.equal(poScopeHeading({ poNo: '1', scope: 'anything' }, { '1': { activityIds: [], workHeading: 'Switch yard works' } }), 'Switch yard works');
  assert.equal(headingFor({ P: { activityIds: ['a'], workHeading: 'DC works' } }, { poNo: 'P' }, { activityName: 'Inverter Installation' }), 'DC works');
});

test('a contractor lists its packages of work, biggest value first', () => {
  const po = (poNo: string, poValue: number, names: string[]) => ({ poNo, poValue, scope: '', activities: names.map((n, i) => ({ activityId: `${poNo}${i}`, sNo: i, activityName: n, progressPercent: 0 })) }) as never;
  const w = contractorWork([po('A', 300, ['Module mounting', 'MMS Assembly', 'Inverter Installation']), po('B', 50, [])], {}, new Map());
  assert.deepEqual(w.map((x) => [x.heading, x.value]), [['DC works', 200], ['AC works', 100], ['Other works', 50]]);
});
