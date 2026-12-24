// End-to-end test: a site groups put projects into columns on Project Storage
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 0; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.3.${++ipN}`; }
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
const mk = async (name, siteGroup) => (await admin.call('POST', '/api/projects', { approved: true, name, capacityMw: 2, plannedStartDate: '2026-12-01', projectPassword: 'pw-1', ...(siteGroup !== undefined ? { siteGroup } : {}) })).data.project;
const G1 = `Siteone${RUN}`, G2 = `Sitetwo${RUN}`;
const a = await mk(`Grp A ${RUN}`, G1);
check('created with a site group', a?.siteGroup === G1, JSON.stringify(a));
const b = await mk(`Grp B ${RUN}`, G2);
const c = await mk(`Grp C ${RUN}`, ` ${G1.toLowerCase()}  `);
check('same group matched without regard to case/spaces', c?.siteGroup === G1, JSON.stringify(c));
const d = await mk(`Grp D ${RUN}`);
check('no group -> empty', d?.siteGroup === '');
let l = (await admin.call('GET', '/api/projects')).data;
const oi = (g) => l.groupOrder.indexOf(g);
check('group order: first group first, new group last', oi(G1) >= 0 && oi(G2) > oi(G1), JSON.stringify(l.groupOrder));
check('list carries each project group', l.projects.find((p) => p.id === a.id)?.siteGroup === G1 && l.projects.find((p) => p.id === b.id)?.siteGroup === G2);
// renaming the column of its only project keeps the column's place
const G3 = `Sitethree${RUN}`, G2b = `Siterenamed${RUN}`;
const e = await mk(`Grp E ${RUN}`, G3);
await admin.call('POST', `/api/projects/${b.id}/unlock`, { password: 'pw-1' });
await admin.call('PATCH', `/api/projects/${b.id}`, { siteGroup: G2b });
l = (await admin.call('GET', '/api/projects')).data;
check('a renamed column keeps its place', oi(G1) < oi(G2b) && oi(G2b) < oi(G3) && oi(G2) === -1, JSON.stringify(l.groupOrder));
await admin.call('DELETE', `/api/projects/${e.id}`, { password: 'pw-1', declaration: true });
// move B into G1: G2 has no project left and disappears from the order
await admin.call('POST', `/api/projects/${b.id}/unlock`, { password: 'pw-1' });
const mv = await admin.call('PATCH', `/api/projects/${b.id}`, { siteGroup: G1 });
check('PATCH moves the project to another group', mv.status === 200 && mv.data.project?.siteGroup === G1, JSON.stringify(mv.data));
l = (await admin.call('GET', '/api/projects')).data;
check('an empty group leaves the order', !l.groupOrder.includes(G2));
check('editing other fields keeps the group', (await admin.call('PATCH', `/api/projects/${b.id}`, { capacityMw: 3 })).data.project?.siteGroup === G1);
check('too long a group is refused', (await admin.call('PATCH', `/api/projects/${b.id}`, { siteGroup: 'x'.repeat(61) })).status === 400);
check('clearing the group -> Other', (await admin.call('PATCH', `/api/projects/${b.id}`, { siteGroup: '' })).data.project?.siteGroup === '');
// deleting a project drops it from its group
await admin.call('DELETE', `/api/projects/${c.id}`, { password: 'pw-1', declaration: true });
await admin.call('DELETE', `/api/projects/${a.id}`, { password: 'pw-1', declaration: true });
l = (await admin.call('GET', '/api/projects')).data;
check('deleted projects leave their group (group gone)', !l.groupOrder.includes(G1), JSON.stringify(l.groupOrder));

for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
