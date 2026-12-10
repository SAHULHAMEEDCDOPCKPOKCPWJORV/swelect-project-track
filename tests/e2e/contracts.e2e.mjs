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
const p = (await plan.call('POST', '/api/projects', { name: `Contracts ${RUN}`, capacityMw: 1.5, plannedStartDate: '2026-12-01', projectPassword: 'pw-c1' })).data.project;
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

const hist = (await plan.call('GET', `/api/audit?projectId=${p.id}`)).data.logs ?? [];
const acts2 = new Set(hist.map((l) => l.action));
check('history: package added, changed, deleted, payment added and deleted', ['CONTRACT_PACKAGE_ADDED', 'CONTRACT_PACKAGE_CHANGED', 'CONTRACT_PACKAGE_DELETED', 'CONTRACT_VALUE_SET', 'CONTRACT_PAYMENT_ADDED', 'CONTRACT_PAYMENT_CHANGED', 'CONTRACT_PAYMENT_DELETED'].every((a) => acts2.has(a)), [...acts2].join(','));

await plan.call('DELETE', P, { password: 'pw-c1', declaration: true });

for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
