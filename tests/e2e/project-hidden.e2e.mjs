// End-to-end test: a project hidden from one account does not exist for that account, anywhere.
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 0; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.1.${++ipN}`; }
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
const h = await admin.call('POST', '/api/projects', { approved: true, name: `Hidden ${RUN}`, capacityMw: 26.65, plannedStartDate: '2026-12-01', projectPassword: 'hide-pw' });
const H = h.data.project?.id;
const s = await admin.call('POST', '/api/projects', { approved: true, name: `Shown ${RUN}`, capacityMw: 2, plannedStartDate: '2026-12-01', projectPassword: 'show-pw' });
const S = s.data.project?.id;
check('two projects created', h.status === 201 && s.status === 201);
await admin.call('PUT', `/api/projects/${H}/activities`, { activities: [{ activityId: 'X-1', activityName: 'Hidden work', section: 'Civil', plannedStartDate: '2026-12-01', plannedEndDate: '2026-12-05' }], action: 'import' });

const vo0 = new Client(); await vo0.login('admin@swelectes.com');
check('before hiding, admin@swelectes.com sees the project', (await vo0.call('GET', '/api/projects')).data.projects?.some((p) => p.id === H));

// only a full Admin can set it, and not for their own account
const vo = new Client(); await vo.login('admin@swelectes.com');
check('view-only account cannot change visibility', (await vo.call('PUT', `/api/projects/${H}/hidden`, { emails: [] })).status === 403);
check('admin cannot hide a project from themselves', (await admin.call('PUT', `/api/projects/${H}/hidden`, { emails: ['plan@swelect.com'] })).status === 400);
const set = await admin.call('PUT', `/api/projects/${H}/hidden`, { emails: [' Admin@SwelectES.com '] });
check('admin hides the project from admin@swelectes.com', set.status === 200 && set.data.emails?.[0] === 'admin@swelectes.com', JSON.stringify(set.data));
check('GET hidden list', (await admin.call('GET', `/api/projects/${H}/hidden`)).data.emails?.includes('admin@swelectes.com'));

// the hidden account: the project does not exist
const list = await vo.call('GET', '/api/projects');
check('list leaves the hidden project out', list.status === 200 && !list.data.projects.some((p) => p.id === H));
check('list still has the other project', list.data.projects.some((p) => p.id === S));
check('no progress summary for the hidden project', !list.data.summaries.some((x) => x.projectId === H));
check('GET hidden project -> 404', (await vo.call('GET', `/api/projects/${H}`)).status === 404);
check('GET other project -> 200 (management opens directly)', (await vo.call('GET', `/api/projects/${S}`)).status === 200);
check('unlock with the right password -> 404', (await vo.call('POST', `/api/projects/${H}/unlock`, { password: 'hide-pw' })).status === 404);
check('still 404 after trying the password', (await vo.call('GET', `/api/projects/${H}`)).status === 404);
check('project history -> 404', (await vo.call('GET', `/api/audit?projectId=${H}`)).status === 404);
const g = await vo.call('GET', '/api/audit?limit=5000');
check('all-projects history: readable, but the hidden project is left out', g.status === 200 && !g.data.logs.some((l) => l.projectId === H) && !g.data.logs.some((l) => /Hidden work/.test(JSON.stringify(l))), String(g.status));
const gh = await vo.call('GET', '/api/audit?view=history&limit=5000');
check('Activity History page data: hidden project left out too', gh.status === 200 && !gh.data.logs.some((l) => l.projectId === H));
const live = await vo.call('GET', `/api/live?since=${new Date(Date.now() - 3600_000).toISOString()}`);
check('live feed leaves it out', live.status === 200 && !live.data.changes.some((c) => c.projectId === H));
check('manpower -> 404', (await vo.call('GET', `/api/projects/${H}/manpower`)).status === 404);

// everyone else still sees it
const pl = new Client(); await pl.login('plan@swelect.com');
check('other accounts still see it', (await pl.call('GET', '/api/projects')).data.projects.some((p) => p.id === H));

// showing it again
check('admin shows it again', (await admin.call('PUT', `/api/projects/${H}/hidden`, { emails: [] })).status === 200);
await new Promise((r) => setTimeout(r, 50));
check('admin@swelectes.com sees it again', (await vo.call('GET', '/api/projects')).data.projects.some((p) => p.id === H));

for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
