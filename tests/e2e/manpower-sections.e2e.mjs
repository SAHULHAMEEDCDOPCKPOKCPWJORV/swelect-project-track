// End-to-end test: a a project chooses which sections get Manpower Management
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 0; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.4.${++ipN}`; }
  async call(method, path, json) {
    const headers = { 'Content-Type': 'application/json', 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const r = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v === '' || /max-age=0/i.test(c)) this.jar.delete(k); else this.jar.set(k, v); }
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  }
  login(email) { return this.call('POST', '/api/auth/login', { email, password: 'Demo-pass1' }); }
}


const admin = new Client();
check('admin login', (await admin.login('plan@swelect.com')).status === 200);
const p = (await admin.call('POST', '/api/projects', { approved: true, name: `MP Sections ${RUN}`, capacityMw: 2, projectType: 'BESS', plannedStartDate: '2026-11-02', projectPassword: 'pw-1' })).data.project;
const seed = (await admin.call('GET', `/api/projects/${p.id}`)).data.activities.map((a) => a.activityId);
const CIV = 'CIVIL & STRUCTURAL WORKS', BESS = 'BESS INSTALLATION (1 MW / 5 MWh LFP)';
const imp = await admin.call('PUT', `/api/projects/${p.id}/activities`, { action: 'import', deleteIds: seed, activities: [
  { activityId: 'CUS-001', sNo: 1, activityName: 'Procure racks', section: 'PROCUREMENT', plannedStartDate: '2026-11-02', plannedEndDate: '2026-11-20' },
  { activityId: 'CUS-002', sNo: 2, activityName: 'PCS foundation', section: CIV, plannedStartDate: '2026-11-02', plannedEndDate: '2026-11-20', actualStartDate: '2026-11-02', progressPercent: 30 },
  { activityId: 'CUS-003', sNo: 3, activityName: 'Rack positioning', section: BESS, plannedStartDate: '2026-11-10', plannedEndDate: '2026-11-25', actualStartDate: '2026-11-10', progressPercent: 10 },
] });
check('schedule imported', imp.status === 200, JSON.stringify(imp.data).slice(0, 200));
let mp = (await admin.call('GET', `/api/projects/${p.id}/manpower`)).data;
check('default: only the civil section', mp.sections === null && mp.activities.map((a) => a.activityId).join() === 'CUS-002', JSON.stringify(mp.activities?.map((a) => a.activityId)));
check('all sections listed in schedule order', mp.allSections?.join('|') === `PROCUREMENT|${CIV}|${BESS}`, JSON.stringify(mp.allSections));
check('BESS activity refused before it is chosen', (await admin.call('PUT', `/api/projects/${p.id}/manpower/settings`, { activityId: 'CUS-003', plannedManpower: 8 })).status === 400);

const viewer = new Client(); await viewer.login('admin@swelectes.com');
check('view-only account cannot choose sections', (await viewer.call('PUT', `/api/projects/${p.id}/manpower/sections`, { sections: [CIV, BESS] })).status === 403);
check('unknown section refused', (await admin.call('PUT', `/api/projects/${p.id}/manpower/sections`, { sections: [CIV, 'NO SUCH SECTION'] })).status === 400);
const set = await admin.call('PUT', `/api/projects/${p.id}/manpower/sections`, { sections: [BESS.toLowerCase(), CIV] });
check('choose Civil & Structural + BESS Installation', set.status === 200 && set.data.sections?.join('|') === `${CIV}|${BESS}`, JSON.stringify(set.data));
mp = (await admin.call('GET', `/api/projects/${p.id}/manpower`)).data;
check('both sections now in Manpower Management', mp.activities.map((a) => a.activityId).join() === 'CUS-002,CUS-003', JSON.stringify(mp.activities.map((a) => a.activityId)));
check('procurement stays out', !mp.activities.some((a) => a.activityId === 'CUS-001'));
check('BESS activity takes planned manpower', (await admin.call('PUT', `/api/projects/${p.id}/manpower/settings`, { activityId: 'CUS-003', plannedManpower: 8, siteIncharge: 'Kumar' })).status === 200);
const day = await admin.call('PUT', `/api/projects/${p.id}/manpower`, { entries: [{ activityId: 'CUS-003', date: '2026-11-12', actual: 6 }] });
check('BESS activity takes daily manpower', day.status === 200 && day.data.saved?.some((r) => r.activityId === 'CUS-003' && r.actual === 6), JSON.stringify(day.data).slice(0, 200));
check('procurement activity still refused', (await admin.call('PUT', `/api/projects/${p.id}/manpower/settings`, { activityId: 'CUS-001', plannedManpower: 3 })).status === 400);
const back = await admin.call('PUT', `/api/projects/${p.id}/manpower/sections`, { sections: [] });
check('back to the default', back.status === 200 && back.data.sections === null);
mp = (await admin.call('GET', `/api/projects/${p.id}/manpower`)).data;
check('default again: civil only, the BESS day record is kept', mp.activities.map((a) => a.activityId).join() === 'CUS-002' && mp.daily.some((r) => r.activityId === 'CUS-003'));

// a CONSTRUCTION section (e.g. U-SOLAR) is a manpower section by default
const q = (await admin.call('POST', '/api/projects', { approved: true, name: `MP Construction ${RUN}`, capacityMw: 26, plannedStartDate: '2026-11-02', projectPassword: 'pw-1' })).data.project;
const qseed = (await admin.call('GET', `/api/projects/${q.id}`)).data.activities.map((a) => a.activityId);
await admin.call('PUT', `/api/projects/${q.id}/activities`, { action: 'import', deleteIds: qseed, activities: [
  { activityId: 'CUS-001', sNo: 1, activityName: 'Drawings', section: 'ENGINEERING', plannedStartDate: '2026-11-02', plannedEndDate: '2026-11-10' },
  { activityId: 'CUS-002', sNo: 2, activityName: 'Land development', section: 'CONSTRUCTION', plannedStartDate: '2026-11-02', plannedEndDate: '2026-11-20', actualStartDate: '2026-11-03', progressPercent: 20 },
  { activityId: 'CUS-003', sNo: 3, activityName: 'Control Room', section: 'CONSTRUCTION', plannedStartDate: '2026-11-05', plannedEndDate: '2026-11-25' },
] });
const qm = (await admin.call('GET', `/api/projects/${q.id}/manpower`)).data;
check('CONSTRUCTION activities are in Manpower Management by default', qm.sections === null && qm.activities.map((a) => a.activityId).join() === 'CUS-002,CUS-003', JSON.stringify(qm.activities?.map((a) => a.activityId)));
check('a CONSTRUCTION activity takes daily manpower', (await admin.call('PUT', `/api/projects/${q.id}/manpower`, { entries: [{ activityId: 'CUS-002', date: '2026-11-04', actual: 12 }] })).status === 200);

for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
