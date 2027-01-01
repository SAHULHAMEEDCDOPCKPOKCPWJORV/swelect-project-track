// Contracts of a combined project: one list, shown and changed from every station (needs SWELECT_GROUP_TOTALS with "Rajasthan")
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
const results = []; const check = (n, c, x = '') => results.push([c ? 'PASS' : 'FAIL', n, c ? '' : x]);
const RUN = Math.floor(Math.random() * 250);
class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.78.${Client.n = (Client.n ?? 0) + 1}`; }
  async call(method, path, json) {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') }, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.jar.set(kv.slice(0, i), kv.slice(i + 1)); }
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
}
const [plan, mgmt, site] = [new Client(), new Client(), new Client()];
for (const [c, e] of [[plan, 'plan'], [mgmt, 'admin'], [site, 'user']]) await c.call('POST', '/api/auth/login', { email: `${e}@swelectes.com`, password: 'Demo-pass1' });
const mk = async (name, siteGroup) => (await plan.call('POST', '/api/projects', { approved: true, name: `${name} ${RUN}`, siteGroup, capacityMw: 17.6, plannedStartDate: '2026-12-01', projectPassword: 'pw-1' })).data.project;
const S = [await mk('Station 1', 'Rajasthan'), await mk('Station 2', 'Rajasthan'), await mk('Station 3', 'Rajasthan')]; const other = await mk('Other', 'Naranapuram');
const url = (p) => `/api/projects/${p.id}/contracts`;
const a = (await plan.call('GET', `/api/projects/${S[0].id}`)).data.activities[0];
await plan.call('PUT', `/api/projects/${S[0].id}/activities`, { activities: [{ activityId: a.activityId, progressPercent: 90 }] });
let r = await plan.call('POST', url(S[1]), { action: 'savePackage', package: { name: 'Survey', contractor: 'V1', activityIds: [a.activityId] } });
check('contract added from Station 2', r.status === 200 && r.data.packages.length === 1, JSON.stringify(r.data).slice(0, 200));
const id = r.data.packages?.[0]?.id;
r = await plan.call('POST', url(S[2]), { action: 'addEntry', packageId: id, kind: 'po', date: '2026-12-02', ref: 'PO-1', amount: 1000 });
check('PO added to it from Station 3', r.status === 200, JSON.stringify(r.data).slice(0, 200));
r = await plan.call('POST', url(S[0]), { action: 'addEntry', packageId: id, kind: 'payment', date: '2026-12-03', ref: 'P-1', amount: 400 });
check('payment added to it from Station 1', r.status === 200, JSON.stringify(r.data).slice(0, 200));
for (const [n, c] of [['plan@', plan], ['admin@', mgmt]]) for (const [i, p] of S.entries()) {
  const d = (await c.call('GET', url(p))).data;
  check(`${n} Station ${i + 1}: same contract, PO, paid and joint progress`, d.packages?.length === 1 && d.packages[0].contractValue === 1000 && d.packages[0].paid === 400 && d.payments.length === 2 && d.shared?.group === 'Rajasthan' && d.shared.stations === 3
    && d.activities.find((x) => x.activityId === a.activityId).progressPercent === 30, JSON.stringify({ ...d, activities: undefined }).slice(0, 300));
}
// one PO split over the stations: each contract takes the progress of its own station
const scoped = S.map((p) => `${a.activityId}@${p.id}`);
const ids = [];
for (const [i, sid] of scoped.entries()) {
  const q = await plan.call('POST', url(S[i]), { action: 'savePackage', package: { name: `Installation ${i + 1}`, contractor: 'V2', contractValue: null, activityIds: [sid] } });
  check(`split contract for Station ${i + 1} added`, q.status === 200, JSON.stringify(q.data).slice(0, 200));
  ids.push(q.data.packages?.find((x) => x.name === `Installation ${i + 1}`)?.id);
  await plan.call('POST', url(S[i]), { action: 'addEntry', packageId: ids[i], kind: 'invoice', date: '2026-12-02', ref: `PO-${i + 1}`, amount: 10 });
}
for (const [i, sid] of scoped.entries()) {
  const q = (await plan.call('GET', url(S[i]))).data;
  check(`Station ${i + 1} shows its own split contract and the whole-site one only`, q.packages.map((x) => x.id).sort().join() === [id, ids[i]].sort().join(), JSON.stringify(q.packages.map((x) => x.name)));
  check(`Station ${i + 1}: no entries of another station's contract`, q.payments.filter((x) => x.packageId !== id).map((x) => x.packageId).join() === ids[i], JSON.stringify(q.payments));
  check(`Station ${i + 1}: progress of this station`, q.activities.find((x) => x.activityId === sid)?.progressPercent === [90, 0, 0][i]);
}
r = (await plan.call('GET', url(S[1]))).data;
const b2 = (await plan.call('GET', `/api/projects/${S[0].id}`)).data.activities[1];
r = await plan.call('POST', url(S[1]), { action: 'savePackage', package: { ...r.packages.find((x) => x.id === ids[1]), activityIds: undefined, sNos: [a.sNo, b2.sNo], contractor: 'V3' } });
check('edited by S.No: it stays with Station 2', r.status === 200 && r.data.packages.find((x) => x.id === ids[1]).activityIds.join() === [a, b2].map((x) => `${x.activityId}@${S[1].id}`).join(), JSON.stringify(r.data).slice(0, 300));
// one PO price for several works: the contract with the PO value covers the same activities as the vendor's works without an amount
const over = (contractor, contractValue) => plan.call('POST', url(S[0]), { action: 'savePackage', package: { name: 'PO total', contractor, contractValue, activityIds: [scoped[0]] } });
check('another vendor cannot take the same activity', (await over('V9', 1000)).status === 409);
check('nor the same vendor in a second contract without amount', (await over('V2', null)).status === 409);
check('the PO value contract of the same vendor can', (await over('V2', 1000)).status === 200);
r = (await plan.call('GET', url(other))).data;
check('a project outside the group is not affected', r.packages.length === 0 && !r.shared && !r.activities);
await site.call('POST', `/api/projects/${S[1].id}/unlock`, { password: 'pw-1' });
check('user@ still has no access to contracts', (await site.call('GET', url(S[1]))).status === 403);
r = await plan.call('POST', url(S[2]), { action: 'deletePackage', id });
check('deleted from Station 3: gone in Station 1 too', r.status === 200 && !(await plan.call('GET', url(S[0]))).data.packages.some((x) => x.id === id));
for (const x of results) console.log(x.join('  '));
process.exit(results.some((x) => x[0] === 'FAIL') ? 1 : 0);
