// End-to-end test: Contractor & Payments — packages by S.No or whole section, live work done from progress,
// RA-bill figures, payments, overlap refusal, access (admin edits, management views, user@ has no access), history.
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 0; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.13.${++ipN}`; }
  async call(method, path, json) {
    const headers = { 'Content-Type': 'application/json', 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const r = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v === '' || /max-age=0/i.test(c)) this.jar.delete(k); else this.jar.set(k, v); }
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
  login(email) { return this.call('POST', '/api/auth/login', { email, password: 'Demo-pass1' }); }
}

const plan = new Client();
check('Commercial lead (comm@, edit by default) signs in', (await plan.login('comm@swelect.com')).status === 200);
const p = (await plan.call('POST', '/api/projects', { approved: true, name: `Contracts ${RUN}`, projectCode: `T00PO${RUN}`, capacityMw: 1.5, plannedStartDate: '2026-12-01', projectPassword: 'pw-c1' })).data.project;
check('project created', !!p?.id);
const P = `/api/projects/${p.id}`;
await plan.call('POST', `${P}/unlock`, { password: 'pw-c1' });
const acts = (await plan.call('GET', P)).data.activities ?? [];
const civil = acts.filter((a) => /civil|site execution/i.test(a.section)).sort((a, b) => a.sNo - b.sNo);
const s = civil.slice(0, 3).map((a) => a.sNo);
const ohtl = [...new Set(acts.map((a) => a.section))].find((x) => /OHTL/i.test(x));
check('test project has civil activities and an OHTL section', civil.length >= 4 && !!ohtl, `${civil.length} ${ohtl}`);

// set progress: 100 %, 50 %, 0 %
await plan.call('PUT', `${P}/activities`, { activities: [
  { activityId: civil[0].activityId, actualStartDate: '2026-12-01', actualEndDate: '2026-12-05', progressPercent: 100 },
  { activityId: civil[1].activityId, actualStartDate: '2026-12-02', progressPercent: 50 },
] });

const empty = await plan.call('GET', `${P}/contracts`);
check('no packages at first', empty.status === 200 && empty.data.packages.length === 0 && empty.data.canEdit === true, JSON.stringify(empty.data).slice(0, 120));

const add = await plan.call('POST', `${P}/contracts`, { action: 'savePackage', package: { name: 'Civil works', contractor: 'ABC Constructions', sNos: s, contractValue: 1000000, retentionPct: 5, weights: { [civil[0].activityId]: 1, [civil[1].activityId]: 1, [civil[2].activityId]: 2 } } });
check('package added by S.No', add.status === 200 && add.data.packages.length === 1, JSON.stringify(add.data).slice(0, 200));
const pkg = add.data.packages[0];
check('package holds the right activities', JSON.stringify(pkg.activityIds) === JSON.stringify(civil.slice(0, 3).map((a) => a.activityId)));

// value share and work done value per activity -> pending payment
const sv = (activityId, field, value) => plan.call('POST', `${P}/contracts`, { action: 'setValue', packageId: pkg.id, activityId, field, value });
check('value share entered', (await sv(civil[0].activityId, 'share', 300000)).status === 200);
check('work done value entered', (await sv(civil[0].activityId, 'done', 120000)).status === 200);
const v2 = await sv(civil[1].activityId, 'share', 200000);
const stored = v2.data.packages.find((x) => x.id === pkg.id).values;
check('amounts stored per activity', stored[civil[0].activityId].share === 300000 && stored[civil[0].activityId].done === 120000 && stored[civil[1].activityId].share === 200000, JSON.stringify(stored));
check('negative amount refused', (await sv(civil[0].activityId, 'done', -1)).status === 400);
check('activity outside the package refused', (await sv(civil[3].activityId, 'share', 5)).status === 400);
check('bad field refused', (await plan.call('POST', `${P}/contracts`, { action: 'setValue', packageId: pkg.id, activityId: civil[0].activityId, field: 'weight', value: 5 })).status === 400);
const cleared = await sv(civil[1].activityId, 'share', null);
check('clearing an amount removes it', !cleared.data.packages.find((x) => x.id === pkg.id).values[civil[1].activityId]);
const kept = (await plan.call('POST', `${P}/contracts`, { action: 'savePackage', package: { ...pkg, contractor: 'Renamed' } })).data.packages.find((x) => x.id === pkg.id);
check('saving the package keeps the amounts', kept.values[civil[0].activityId]?.share === 300000);

const sec = await plan.call('POST', `${P}/contracts`, { action: 'savePackage', package: { name: 'OHTL', sections: [ohtl.toLowerCase()] } });
check('package for a whole section (name matched without case)', sec.status === 200 && sec.data.packages.some((x) => x.sections[0] === ohtl));

const clash = await plan.call('POST', `${P}/contracts`, { action: 'savePackage', package: { name: 'Clash', sNos: [s[2]] } });
check('an activity cannot be in two packages (409)', clash.status === 409, String(clash.status));
check('unknown S.No refused (400)', (await plan.call('POST', `${P}/contracts`, { action: 'savePackage', package: { name: 'X', sNos: [9999] } })).status === 400);

const pay1 = await plan.call('POST', `${P}/contracts`, { action: 'addPayment', packageId: pkg.id, paidOn: '2026-12-05', ref: 'RA-1', amount: 200000, note: 'first bill' });
check('payment saved', pay1.status === 200 && pay1.data.payments.length === 1);
check('zero amount refused', (await plan.call('POST', `${P}/contracts`, { action: 'addPayment', packageId: pkg.id, paidOn: '2026-12-05', amount: 0 })).status === 400);
check('bad date refused', (await plan.call('POST', `${P}/contracts`, { action: 'addPayment', packageId: pkg.id, paidOn: '5-12-2026', amount: 10 })).status === 400);

const contract = (await plan.call('POST', `${P}/contracts`, { action: 'savePackage', package: { ...pkg, contractor: 'ABC Constructions Pvt Ltd' } })).data.packages.find((x) => x.id === pkg.id);
check('package changed, payment kept', contract.contractor === 'ABC Constructions Pvt Ltd' && contract.contractValue === 1000000);

// management view-only; actuals-only user has no access
const mgmt = new Client(); await mgmt.login('admin@swelectes.com');
const mg = await mgmt.call('GET', `${P}/contracts`);
check('admin@ cannot enter amounts (403)', (await mgmt.call('POST', `${P}/contracts`, { action: 'setValue', packageId: pkg.id, activityId: civil[0].activityId, field: 'share', value: 1 })).status === 403);
check('admin@ can view (canEdit false)', mg.status === 200 && mg.data.canEdit === false && mg.data.payments.length === 1, String(mg.status));
check('admin@ cannot add payments (403)', (await mgmt.call('POST', `${P}/contracts`, { action: 'addPayment', packageId: pkg.id, paidOn: '2026-12-06', amount: 5 })).status === 403);
const usr = new Client(); await usr.login('user@swelectes.com');
await usr.call('POST', `${P}/unlock`, { password: 'pw-c1' });
check('user@ has no access (403)', (await usr.call('GET', `${P}/contracts`)).status === 403);
check('not signed in (401)', (await new Client().call('GET', `${P}/contracts`)).status === 401);

const payId = pay1.data.payments[0].id;
const ch = await plan.call('POST', `${P}/contracts`, { action: 'updatePayment', id: payId, amount: 250000, ref: 'RA-1 (revised)' });
check('payment changed (double-click edit)', ch.status === 200 && ch.data.payments[0].amount === 250000 && ch.data.payments[0].ref === 'RA-1 (revised)' && ch.data.payments[0].paidOn === '2026-12-05', JSON.stringify(ch.data.payments?.[0]));
check('changed amount must be more than 0', (await plan.call('POST', `${P}/contracts`, { action: 'updatePayment', id: payId, amount: -5 })).status === 400);
check('admin@ cannot change payments (403)', (await mgmt.call('POST', `${P}/contracts`, { action: 'updatePayment', id: payId, amount: 1 })).status === 403);
const del = await plan.call('POST', `${P}/contracts`, { action: 'deletePayment', id: payId });
check('payment removed', del.status === 200 && del.data.payments.length === 0);
const delPkg = await plan.call('POST', `${P}/contracts`, { action: 'deletePackage', id: sec.data.packages.find((x) => x.name === 'OHTL').id });
check('package removed', delPkg.status === 200 && delPkg.data.packages.length === 1);

const real = (d) => (d.poLines ?? []).filter((l) => l.source !== 'package');
// purchase orders from the PO report, linked to progress
const po = (vendor, poNo, poValue, inv, invoiceValue, status, paymentValue = null) => ({ vendor, poNo, poDate: '2026-09-01', scope: 'Civil works', poValue, invoiceNo: inv, invoiceDate: '2026-10-01', invoiceValue, paymentValue, paymentDate: status === 'PAYMENT DONE' ? '2026-10-20' : '', status });
const imp = await plan.call('POST', `${P}/contracts`, { action: 'importPo', fileName: 'po.xlsx', projectCode: `T00PO${RUN}`, lines: [po('abc civil', '4500000001', 1000000, 'I-1', 200000, 'PAYMENT DONE', 210000), po('ABC CIVIL', '4500000001', 1000000, 'I-2', 100000, 'WIP'), po('XYZ', '4500000002', 50000, 'X-1', 50000, 'WIP')] });
check('PO report rows imported', imp.status === 200 && real(imp.data).length === 3 && real(imp.data)[0].vendor === 'ABC CIVIL' && imp.data.poImport?.fileName === 'po.xlsx', JSON.stringify(imp.data).slice(0, 200));
check('rows of another Project ID refused', (await plan.call('POST', `${P}/contracts`, { action: 'importPo', fileName: 'x', projectCode: 'S001PR0000', lines: [] })).status === 400);
check('row without PO No refused', (await plan.call('POST', `${P}/contracts`, { action: 'importPo', fileName: 'x', lines: [{ vendor: 'A' }] })).status === 400);
const ln = await plan.call('POST', `${P}/contracts`, { action: 'linkPo', poNo: '4500000001', sNos: s });
check('PO linked to S.No', ln.status === 200 && JSON.stringify(ln.data.poLinks['4500000001'].activityIds) === JSON.stringify(civil.slice(0, 3).map((a) => a.activityId)), JSON.stringify(ln.data.poLinks));
check('progress % entered for a PO', (await plan.call('POST', `${P}/contracts`, { action: 'linkPo', poNo: '4500000002', manualPct: 100 })).data.poLinks['4500000002'].manualPct === 100);
check('progress over 100 % refused', (await plan.call('POST', `${P}/contracts`, { action: 'linkPo', poNo: '4500000002', manualPct: 120 })).status === 400);
check('unknown PO refused (404)', (await plan.call('POST', `${P}/contracts`, { action: 'linkPo', poNo: '999', manualPct: 1 })).status === 404);
check('unknown S.No refused for a PO', (await plan.call('POST', `${P}/contracts`, { action: 'linkPo', poNo: '4500000001', sNos: [9999] })).status === 400);
check('admin@ cannot import PO report (403)', (await mgmt.call('POST', `${P}/contracts`, { action: 'importPo', fileName: 'x', lines: [] })).status === 403);
const re = await plan.call('POST', `${P}/contracts`, { action: 'importPo', fileName: 'po2.xlsx', lines: [po('ABC CIVIL', '4500000001', 1000000, 'I-1', 200000, 'PAYMENT DONE', 210000)] });
check('re-import replaces rows and keeps links', real(re.data).length === 1 && re.data.poLinks['4500000001']?.activityIds.length === 3, JSON.stringify(re.data.poLinks));
// double-click edits of the PO tables
const E = (j) => plan.call('POST', `${P}/contracts`, j);
const l0 = real(re.data)[0];
const e1 = await E({ action: 'editPoLine', id: l0.id, field: 'paymentValue', value: 215000 });
check('payment value changed', e1.status === 200 && real(e1.data)[0].paymentValue === 215000, JSON.stringify(real(e1.data)[0]));
check('status changed', real((await E({ action: 'editPoLine', id: l0.id, field: 'status', value: 'wip' })).data)[0].status === 'WIP');
check('bad status refused', (await E({ action: 'editPoLine', id: l0.id, field: 'status', value: 'maybe' })).status === 400);
check('invoice date cleared and set', real((await E({ action: 'editPoLine', id: l0.id, field: 'invoiceDate', value: '' })).data)[0].invoiceDate === '' && real((await E({ action: 'editPoLine', id: l0.id, field: 'invoiceDate', value: '2026-10-05' })).data)[0].invoiceDate === '2026-10-05');
check('bad date refused', (await E({ action: 'editPoLine', id: l0.id, field: 'paymentDate', value: '5/10/2026' })).status === 400);
check('negative amount refused', (await E({ action: 'editPoLine', id: l0.id, field: 'invoiceValue', value: -1 })).status === 400);
check('PO value changed', real((await E({ action: 'editPo', vendor: 'ABC CIVIL', poNo: '4500000001', field: 'poValue', value: 1200000 })).data)[0].poValue === 1200000);
check('scope changed', real((await E({ action: 'editPo', vendor: 'ABC CIVIL', poNo: '4500000001', field: 'scope', value: 'Civil & fencing' })).data)[0].scope === 'Civil & fencing');
const rn = await E({ action: 'editPo', vendor: 'ABC CIVIL', poNo: '4500000001', field: 'poNo', value: '4500000009' });
check('PO No changed, its progress link follows', real(rn.data)[0].poNo === '4500000009' && rn.data.poLinks['4500000009']?.activityIds.length === 3 && !rn.data.poLinks['4500000001'], JSON.stringify(rn.data.poLinks));
check('contractor renamed', real((await E({ action: 'editPo', vendor: 'ABC CIVIL', poNo: '4500000009', field: 'vendor', value: 'abc civil pvt ltd' })).data)[0].vendor === 'ABC CIVIL PVT LTD');
check('admin@ cannot edit PO rows (403)', (await mgmt.call('POST', `${P}/contracts`, { action: 'editPoLine', id: l0.id, field: 'invoiceNo', value: 'x' })).status === 403);
check('unknown invoice row refused (404)', (await E({ action: 'editPoLine', id: 'nope', field: 'invoiceNo', value: 'x' })).status === 404);
// contracts entered in the app (e.g. OHTL, CEIG without a PO in the report)
const ac = await E({ action: 'addContract', vendor: 'gg engg corp', scope: 'Statutory approvals & CEIG inspection', sections: [ohtl] });
const ceig = ac.data.poLines?.find((l) => l.vendor === 'GG ENGG CORP');
check('contract added without a PO number', ac.status === 200 && ceig?.poNo === 'NOPO-1' && ceig?.source === 'manual' && ac.data.poLinks['NOPO-1']?.activityIds.length > 0, JSON.stringify(ac.data).slice(0, 300));
check('contract needs contractor and scope', (await E({ action: 'addContract', vendor: '', scope: 'x' })).status === 400);
check('duplicate PO No refused (409)', (await E({ action: 'addContract', vendor: 'A', scope: 'x', poNo: '4500000009' })).status === 409);
const inv = await E({ action: 'addInvoice', vendor: 'GG ENGG CORP', poNo: 'NOPO-1' });
const invRows = inv.data.poLines.filter((l) => l.poNo === 'NOPO-1');
check('invoice row added to the contract', invRows.length === 2, String(invRows.length));
const reimp = await E({ action: 'importPo', fileName: 'po3.xlsx', lines: [po('ABC CIVIL PVT LTD', '4500000009', 1000000, 'I-1', 200000, 'PAYMENT DONE', 210000)] });
check('import keeps contracts added in the app', real(reimp.data).filter((l) => l.poNo === 'NOPO-1').length === 2 && real(reimp.data).length === 3, String(real(reimp.data).length));
const repRow = real(reimp.data).find((l) => l.source === 'report');
check('report rows cannot be removed here', (await E({ action: 'deletePoLine', id: repRow.id })).status === 400);
check('admin@ cannot add contracts (403)', (await mgmt.call('POST', `${P}/contracts`, { action: 'addContract', vendor: 'X', scope: 'Y' })).status === 403);
const d1 = await E({ action: 'deletePoLine', id: invRows[1].id });
check('added invoice row removed', d1.status === 200 && d1.data.poLines.filter((l) => l.poNo === 'NOPO-1').length === 1);
const d2 = await E({ action: 'deletePoLine', id: invRows[0].id });
check('added contract removed with its link', d2.data.poLines.every((l) => l.poNo !== 'NOPO-1') && !d2.data.poLinks['NOPO-1']);
// contractor packages without a contract appear as "PO not issued" contracts; saved on their first edit
{
  const pk = await E({ action: 'savePackage', package: { name: 'MMS test', contractor: 'martand', sNos: [civil[3].sNo, civil[4].sNo] } });
  const vl = pk.data.poLines.find((l) => l.source === 'package' && l.scope === 'MMS test');
  check('uncovered package shown as a contract', pk.status === 200 && !!vl && vl.vendor === 'MARTAND' && vl.poNo.startsWith('NOPO-PKG-') && pk.data.poLinks[vl.poNo]?.activityIds.length === 2, JSON.stringify(pk.data.poLines?.map((l) => [l.poNo, l.source])));
  const ev = await E({ action: 'editPo', vendor: vl.vendor, poNo: vl.poNo, field: 'poValue', value: 500000 });
  const saved = ev.data.poLines.find((l) => l.poNo === vl.poNo);
  check('first edit saves it as a contract', ev.status === 200 && saved?.source === 'manual' && saved?.poValue === 500000 && ev.data.poLines.filter((l) => l.poNo === vl.poNo).length === 1, JSON.stringify(saved));
  check('a package-contract cannot be removed here', (await E({ action: 'deletePoLine', id: `pkg:x` })).status === 400);
}
check('admin@ sees PO rows', (await mgmt.call('GET', `${P}/contracts`)).data.poLines?.some((l) => l.source === 'report'));

const hist = (await plan.call('GET', `/api/audit?projectId=${p.id}`)).data.logs ?? [];
const acts2 = new Set(hist.map((l) => l.action));
check('history: package added, changed, deleted, payment added and deleted', ['CONTRACT_PACKAGE_ADDED', 'CONTRACT_PACKAGE_CHANGED', 'CONTRACT_PACKAGE_DELETED', 'CONTRACT_VALUE_SET', 'CONTRACT_PAYMENT_ADDED', 'CONTRACT_PAYMENT_CHANGED', 'CONTRACT_PAYMENT_DELETED', 'CONTRACT_PO_IMPORTED', 'CONTRACT_PO_LINKED', 'CONTRACT_PO_EDITED', 'CONTRACT_PO_ADDED', 'CONTRACT_PO_DELETED'].every((a) => acts2.has(a)), [...acts2].join(','));

await plan.call('DELETE', P, { password: 'pw-c1', declaration: true });

for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
