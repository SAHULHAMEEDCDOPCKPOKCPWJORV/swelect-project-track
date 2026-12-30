// Completed Qty <-> Progress %: a project without a progress model and one with it (quantity sections)
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
const results = []; const check = (n, c, x = '') => results.push([c ? 'PASS' : 'FAIL', n, c ? '' : x]);
const RUN = Math.floor(Math.random() * 250);
class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.77.${Client.n = (Client.n ?? 0) + 1}`; }
  async call(method, path, json) {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') }, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.jar.set(kv.slice(0, i), kv.slice(i + 1)); }
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
}
const plan = new Client(); await plan.call('POST', '/api/auth/login', { email: 'plan@swelectes.com', password: 'Demo-pass1' });
const site = new Client(); await site.call('POST', '/api/auth/login', { email: 'user@swelectes.com', password: 'Demo-pass1' });
for (const model of [false, true]) {
  const P = (await plan.call('POST', '/api/projects', { approved: true, name: `Qty ${RUN} ${model}`, capacityMw: 1, plannedStartDate: '2026-12-01', projectPassword: 'pw-1' })).data.project;
  await site.call('POST', `/api/projects/${P.id}/unlock`, { password: 'pw-1' });
  const url = `/api/projects/${P.id}/activities`, tag = model ? 'progress model' : 'plain project';
  const all = (await plan.call('GET', `/api/projects/${P.id}`)).data.activities;
  if (model) check(`${tag}: set up`, (await plan.call('PUT', `/api/projects/${P.id}/progress-model`, { sections: [...new Set(all.map((a) => a.section))].map((name) => ({ name, mode: 'quantity', weight: 10 })) })).status === 200);
  const [A, B] = all.filter((a) => !a.isMilestone);
  const save = async (c, patch, id = A.activityId) => { const r = await c.call('PUT', url, { action: 'edit', activities: [{ activityId: id, ...patch }] }); return { ...(r.data.activities ?? []).find((a) => a.activityId === id), status: r.status, error: r.data.error }; };
  const is = (r, q, p) => r.status === 200 && r.completedQty === q && r.progressPercent === p;
  let r = await save(plan, { quantity: 3903, uom: 'Nos' }); check(`${tag}: total quantity saved`, r.quantity === 3903, JSON.stringify(r));
  r = await save(site, { completedQty: 1000 }); check(`${tag}: completed qty sets the %`, is(r, 1000, 25.6), JSON.stringify(r));
  r = await save(site, { progressPercent: 50 }); check(`${tag}: % sets the completed qty`, is(r, 1952, 50), JSON.stringify(r));
  r = await save(site, { progressPercent: 100 }); check(`${tag}: 100% = the whole quantity`, is(r, 3903, 100), JSON.stringify(r));
  r = await save(site, { progressPercent: 0 }); check(`${tag}: 0% = 0`, is(r, 0, 0), JSON.stringify(r));
  r = await save(site, { completedQty: 1952, progressPercent: 50 }); check(`${tag}: both sent together (as the screen does)`, is(r, 1952, 50), JSON.stringify(r));
  r = await save(site, { completedQty: 3903, progressPercent: 10 }); check(`${tag}: the quantity wins when they disagree`, is(r, 3903, 100), JSON.stringify(r));
  r = await save(plan, { quantity: 7806 }); check(`${tag}: a new total recalculates the %`, is(r, 3903, 50), JSON.stringify(r));
  r = await save(site, { remarks: undefined, actualStartDate: '2026-12-02' }); check(`${tag}: other edits leave both alone`, is(r, 3903, 50), JSON.stringify(r));
  r = await save(site, { progressPercent: 35 }, B.activityId); check(`${tag}: no total quantity: only the %`, r.progressPercent === 35 && r.completedQty == null, JSON.stringify(r));
  const h = (await plan.call('GET', `/api/projects/${P.id}/updates`)).data.updates?.find((u) => u.activityId === A.activityId);
  check(`${tag}: both are in the updates list`, ['progressPercent', 'completedQty'].every((f) => h?.fields.some((x) => x.field === f)), JSON.stringify(h));
}
for (const r of results) console.log(r.join('  '));
process.exit(results.some((r) => r[0] === 'FAIL') ? 1 : 0);
