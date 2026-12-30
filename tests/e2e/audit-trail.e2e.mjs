// End-to-end test: a Activity History shows the email, the password used, the project opened and the section and activity changed
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 0; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.5.${++ipN}`; }
  async call(method, path, json) {
    const headers = { 'Content-Type': 'application/json', 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const r = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v === '' || /max-age=0/i.test(c)) this.jar.delete(k); else this.jar.set(k, v); }
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  }
  login(email) { return this.call('POST', '/api/auth/login', { email, password: 'Demo-pass1' }); }
}


const since = new Date(Date.now() - 1000).toISOString();
const admin = new Client();
// a wrong password first: recorded with the email that was typed, never the password
const bad = new Client();
check('wrong account password refused', (await bad.call('POST', '/api/auth/login', { email: 'eng@swelect.com', password: 'not-the-password' })).status === 401);
check('admin login', (await admin.login('plan@swelect.com')).status === 200);
const P = (await admin.call('POST', '/api/projects', { approved: true, name: `Audit ${RUN}`, capacityMw: 1, plannedStartDate: '2026-12-01', projectPassword: 'pw-1' })).data.project;
const seed = (await admin.call('GET', `/api/projects/${P.id}`)).data.activities;
const act = seed.find((a) => a.section) ?? seed[0];
check('change an activity', (await admin.call('PUT', `/api/projects/${P.id}/activities`, { action: 'edit', activities: [{ activityId: act.activityId, remarks: `audit ${RUN}` }] })).status === 200);
// open with the project password (as another browser would)
const other = new Client(); await other.login('land@swelect.com');
check('wrong project password', (await other.call('POST', `/api/projects/${P.id}/unlock`, { password: 'nope' })).status === 403);
check('right project password', (await other.call('POST', `/api/projects/${P.id}/unlock`, { password: 'pw-1' })).status === 200);
check('opened recorded', (await other.call('POST', `/api/projects/${P.id}/opened`)).status === 200);
const lockedOut = new Client(); await lockedOut.login('user@swelect.com');
check('opening a locked project is not recorded (refused)', (await lockedOut.call('POST', `/api/projects/${P.id}/opened`)).status >= 400);

const logs = (await admin.call('GET', '/api/audit?limit=5000')).data.logs.filter((l) => l.timestamp >= since);
const failed = logs.find((l) => l.action === 'LOGIN_FAILED' && l.userEmail === 'eng@swelect.com');
check('failed sign-in recorded with the email', failed?.newValue === 'Wrong account password', JSON.stringify(failed));
check('no password text anywhere in the history', !JSON.stringify(logs).includes('not-the-password') && !JSON.stringify(logs).includes('"nope"'));
check('sign-in recorded with how', logs.some((l) => l.action === 'LOGIN' && l.userEmail === 'plan@swelect.com' && l.newValue === 'Email + account password'));
const upd = logs.find((l) => l.action === 'ACTIVITY_UPDATED' && l.projectId === P.id && l.activityId === act.activityId);
check('activity change has project, section and activity', upd?.projectName === P.name && upd?.section === act.section && upd?.activityName === act.activityName && upd?.fieldName === 'remarks', JSON.stringify(upd));
check('wrong project password recorded', logs.some((l) => l.action === 'PROJECT_UNLOCK_FAILED' && l.projectId === P.id && l.newValue === 'Wrong project password'));
check('right project password recorded', logs.some((l) => l.action === 'PROJECT_UNLOCKED' && l.projectId === P.id && l.newValue === 'Project password correct'));
check('project open recorded with how', logs.some((l) => l.action === 'PROJECT_OPENED' && l.projectId === P.id && l.newValue === 'Project password'));
check('locked-out open not recorded', !logs.some((l) => l.action === 'PROJECT_OPENED' && l.userEmail === 'user@swelect.com' && l.projectId === P.id));
// with the project locked again, All activity still lists its entries but withholds the values
check('lock all projects', (await admin.call('DELETE', '/api/projects/_all/unlock')).status === 200);
const locked = (await admin.call('GET', '/api/audit?limit=5000')).data.logs.filter((l) => l.timestamp >= since && l.projectId === P.id);
const lu = locked.find((l) => l.action === 'ACTIVITY_UPDATED' && l.activityId === act.activityId);
check('locked project: change still listed with section and activity', lu?.section === act.section && lu?.activityName === act.activityName && lu?.fieldName === 'remarks', JSON.stringify(lu));
check('locked project: old/new values withheld', lu?.valuesHidden === true && lu?.newValue === null && lu?.oldValue === null);
check('locked project: opens still shown in full', locked.some((l) => l.action === 'PROJECT_OPENED' && l.newValue === 'Project password' && !l.valuesHidden));
await admin.call('POST', `/api/projects/${P.id}/unlock`, { password: 'pw-1' });
const un = (await admin.call('GET', '/api/audit?limit=5000')).data.logs.find((l) => l.timestamp >= since && l.action === 'ACTIVITY_UPDATED' && l.activityId === act.activityId && l.projectId === P.id);
check('unlocked again: values shown', un?.newValue === `audit ${RUN}` && !un?.valuesHidden, JSON.stringify(un));
// sign-ins and opens are history only, not live updates
const live = (await admin.call('GET', `/api/live?since=${since}`)).data.changes ?? [];
check('live feed has the activity change', live.some((c) => c.projectId === P.id && c.activityId === act.activityId));
check('live feed leaves out sign-ins and opens', !live.some((c) => ['LOGIN', 'LOGIN_FAILED', 'PROJECT_OPENED', 'PROJECT_UNLOCKED', 'PROJECT_UNLOCK_FAILED'].includes(c.action)), JSON.stringify(live.map((c) => c.action)));

// Activity History: plan@swelectes.com (and admin@swelectes.com, read-only); leaves out plan@swelectes.com's own actions
const t0 = new Date(Date.now() - 1000).toISOString();
const usr = new Client(); check('user@swelectes.com signs in', (await usr.login('user@swelectes.com')).status === 200);
const mgmt = new Client(); await mgmt.login('admin@swelectes.com');
await new Client().call('POST', '/api/auth/login', { email: 'plan@swelectes.com', password: 'wrong-pass' }); // someone trying plan@'s account
const owner = new Client(); check('plan@swelectes.com signs in', (await owner.login('plan@swelectes.com')).status === 200);
const OP = (await owner.call('POST', '/api/projects', { approved: true, name: `Owner ${RUN}`, capacityMw: 1, plannedStartDate: '2026-12-01', projectPassword: 'pw-1' })).data.project;
const oa = (await owner.call('GET', `/api/projects/${OP.id}`)).data.activities[0];
check('plan@swelectes.com changes an activity', (await owner.call('PUT', `/api/projects/${OP.id}/activities`, { action: 'edit', activities: [{ activityId: oa.activityId, remarks: `owner ${RUN}` }] })).status === 200);
check('plan@swelectes.com opens it', (await owner.call('POST', `/api/projects/${OP.id}/opened`)).status === 200);
check('user@swelectes.com cannot open Activity History', (await usr.call('GET', '/api/audit?view=history')).status === 403);
const mh = await mgmt.call('GET', '/api/audit?view=history&limit=3000');
check('admin@swelectes.com can read Activity History', mh.status === 200 && Array.isArray(mh.data.logs), String(mh.status));
check('admin@swelectes.com still cannot change anything', (await mgmt.call('PUT', `/api/projects/${OP.id}/activities`, { action: 'edit', activities: [{ activityId: oa.activityId, remarks: 'x' }] })).status === 403);
check('user@swelectes.com cannot read the all-projects history either', (await usr.call('GET', '/api/audit')).status === 403);
const h = await owner.call('GET', '/api/audit?view=history&limit=3000');
const hs = (h.data.logs ?? []).filter((l) => l.timestamp >= t0);
check('plan@swelectes.com opens Activity History', h.status === 200, JSON.stringify(h.data).slice(0, 120));
check("plan@swelectes.com's own sign-ins and opens are left out", !hs.some((l) => l.userEmail === 'plan@swelectes.com' && ['LOGIN', 'PROJECT_OPENED', 'PROJECT_UNLOCKED', 'PROJECT_UNLOCK_FAILED'].includes(l.action)), JSON.stringify(hs.map((l) => [l.userEmail, l.action])));
check("plan@swelectes.com's changes are listed", hs.some((l) => l.userEmail === 'plan@swelectes.com' && l.action === 'ACTIVITY_UPDATED' && l.activityId === oa.activityId && l.newValue === `owner ${RUN}`) && hs.some((l) => l.userEmail === 'plan@swelectes.com' && l.action === 'PROJECT_CREATED'), JSON.stringify(hs.filter((l) => l.userEmail === 'plan@swelectes.com').map((l) => l.action)));
check('a failed sign-in on plan@swelectes.com is still listed', hs.some((l) => l.userEmail === 'plan@swelectes.com' && l.action === 'LOGIN_FAILED'));
check("other accounts' actions are listed", hs.some((l) => l.userEmail === 'user@swelectes.com' && l.action === 'LOGIN') && hs.some((l) => l.userEmail === 'admin@swelectes.com' && l.action === 'LOGIN'));

// Master Schedule → "Today's updates": only user@swelectes.com's changes, only with access to the project
const up = `/api/projects/${OP.id}/updates`;
check("today's updates: refused while the project is locked for user@", (await usr.call('GET', up)).status === 423);
check('user@swelectes.com unlocks the project', (await usr.call('POST', `/api/projects/${OP.id}/unlock`, { password: 'pw-1' })).status === 200);
check("today's updates: empty before user@ changes anything (plan@'s change is not listed)", (await usr.call('GET', up)).data.updates?.length === 0);
check('user@swelectes.com enters progress', (await usr.call('PUT', `/api/projects/${OP.id}/activities`, { action: 'edit', activities: [{ activityId: oa.activityId, progressPercent: 35, actualStartDate: '2026-12-01' }] })).status === 200);
for (const [n, c] of [['plan@', owner], ['admin@', mgmt], ['user@', usr]]) {
  const r = (await c.call('GET', up)).data; const x = r.updates?.[0]; const pf = x?.fields.find((f) => f.field === 'progressPercent');
  check(`today's updates: ${n} sees the activity and its old and new progress`, r.updates?.length === 1 && x.activityId === oa.activityId && Number(pf?.before) === 0 && Number(pf?.after) === 35 && r.email === 'user@swelectes.com', JSON.stringify(r).slice(0, 300));
}
check("today's updates: signed out is refused", (await new Client().call('GET', up)).status === 401);

for (const r of results) console.log(r.join('  '));
const failedN = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failedN}/${results.length} passed`);
process.exit(failedN ? 1 : 0);
