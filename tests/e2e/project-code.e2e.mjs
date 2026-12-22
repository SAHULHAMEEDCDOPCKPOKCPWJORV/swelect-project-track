// End-to-end test: a one Project ID can be shared by several projects only when "Same Project ID as another project" is ticked.
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 0; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.2.${++ipN}`; }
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
const code = `SHR${RUN}X`;
const mk = (name, extra = {}) => admin.call('POST', '/api/projects', { approved: true, name, capacityMw: 2, plannedStartDate: '2026-12-01', projectPassword: 'pw-1', projectCode: code, ...extra });
const a = await mk(`Code A ${RUN}`);
check('first project takes the ID', a.status === 201 && a.data.project?.projectCode === code, JSON.stringify(a.data));
const dup = await mk(`Code B ${RUN}`);
check('second project with the same ID, not ticked -> 409', dup.status === 409 && /Same Project ID/.test(dup.data.error ?? ''), JSON.stringify(dup.data));
check('...and it is not created', !(await admin.call('GET', '/api/projects')).data.projects.some((p) => p.name === `Code B ${RUN}`));
const b = await mk(`Code B ${RUN}`, { shareCode: true });
check('ticked -> 201 with the same ID', b.status === 201 && b.data.project?.projectCode === code, JSON.stringify(b.data));
const B = b.data.project?.id, A = a.data.project?.id;
await admin.call('POST', `/api/projects/${A}/unlock`, { password: 'pw-1' });
check('editing a sharing project (ID unchanged) works without the tick', (await admin.call('PATCH', `/api/projects/${A}`, { name: `Code A2 ${RUN}` })).status === 200);
await admin.call('POST', `/api/projects/${B}/unlock`, { password: 'pw-1' });
check('the other one too', (await admin.call('PATCH', `/api/projects/${B}`, { capacityMw: 3 })).status === 200);
const c = await admin.call('POST', '/api/projects', { approved: true, name: `Code C ${RUN}`, capacityMw: 1, plannedStartDate: '2026-12-01', projectPassword: 'pw-1', projectCode: `OWN${RUN}Y` });
const C = c.data.project?.id;
await admin.call('POST', `/api/projects/${C}/unlock`, { password: 'pw-1' });
check('changing an ID to a used one, not ticked -> 409', (await admin.call('PATCH', `/api/projects/${C}`, { projectCode: code })).status === 409);
check('changing it with the tick -> 200', (await admin.call('PATCH', `/api/projects/${C}`, { projectCode: code, shareCode: true })).data.project?.projectCode === code);
check('three projects now share the ID', (await admin.call('GET', '/api/projects')).data.projects.filter((p) => p.projectCode === code).length === 3);

for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
