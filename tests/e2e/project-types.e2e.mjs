// Project types: who sees them, creating a project from one, circular links refused, dates fixed afterwards.
const BASE = process.env.TEST_BASE_URL;
let bad = 0;
const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : `  ${JSON.stringify(x)}`}`); if (!c) bad++; };
const login = async (who) => {
  const jar = {};
  const call = async (path, method = 'GET', body) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: body && JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    return { s: r.status, d: await r.json().catch(() => ({})) };
  };
  ok(`${who}@ signs in`, (await call('/api/auth/login', 'POST', { email: `${who}@swelectes.com`, password: 'Demo-pass1' })).s === 200);
  return call;
};
const plan = await login('plan'), admin = await login('admin'), user = await login('user');
const list = await plan('/api/project-types');
ok('plan@ sees the project types', list.s === 200 && list.d.types.length === 1 && list.d.types[0].activities === 5, list);
ok('admin@ and user@ do not', (await admin('/api/project-types')).s === 403 && (await user('/api/project-types')).s === 403);
ok('without signing in: refused', (await fetch(`${BASE}/api/project-types`)).status === 401);
const fileData = [{ ...JSON.parse((await import('node:fs')).readFileSync('tests/fixtures/projectTypes.json', 'utf8'))[0], name: 'Loaded sample' }];
ok('templates file: only plan@ can load it', (await user('/api/project-types', 'POST', { templates: fileData })).s === 403 && (await admin('/api/project-types', 'POST', { templates: fileData })).s === 403);
ok('a wrong file is refused', (await plan('/api/project-types', 'POST', { templates: [{ id: 'x' }] })).s === 400 && (await plan('/api/project-types', 'POST', { templates: 'x' })).s === 400);
const up = await plan('/api/project-types', 'POST', { templates: fileData });
ok('templates file loaded and kept', up.s === 200 && (await plan('/api/project-types')).d.types[0].name === 'Loaded sample', up);
const { rows } = (await plan('/api/project-types?id=sample')).d.type;
ok('unknown type → 404', (await plan('/api/project-types?id=nope')).s === 404);
const p = { name: 'From a type', capacityMw: 5, plannedStartDate: '2027-07-01', projectPassword: 'pw-1', scheduleName: 'Sample 2 MW', plainDays: true };
// the approval: every activity with the dates the user saw
const seen = (list) => list.map(([k, a, b]) => [k, a, b]);
const none = await plan('/api/projects', 'POST', { ...p, schedule: rows });
ok('not approved → refused, nothing stored', none.s === 400 && /approve/i.test(none.d.error) && (await plan('/api/projects')).d.projects.length === 0, none);
ok('standard schedule without approval → refused too', (await plan('/api/projects', 'POST', { ...p })).s === 400);
p.approved = true;
const wrong = await plan('/api/projects', 'POST', { ...p, schedule: rows, approvedDates: seen(rows.map((r) => [r.key, '2027-07-01', '2027-07-02'])) });
ok('other dates than the approved ones → refused (409)', wrong.s === 409, wrong);
const loop = await plan('/api/projects', 'POST', { ...p, schedule: rows.map((r) => (r.key === 0 ? { ...r, links: [{ to: 2, type: 'FS', lag: 0 }] } : r)) });
ok('circular links are refused', loop.s === 400 && /circle/i.test(loop.d.error), loop);
ok('user@ cannot create from a type', (await user('/api/projects', 'POST', { ...p, schedule: rows })).s === 403);
const made = await plan('/api/projects', 'POST', { ...p, approvedDates: [[0, '2027-07-01', '2027-07-10'], [1, '2027-07-10', '2027-07-13'], [2, '2027-07-14', '2027-07-19'], [4, '2027-07-19', '2027-07-19']], schedule: rows.map((r) => (r.key === 0 ? { ...r, days: 10 } : r.key === 3 ? { ...r, on: false } : r)) });
const acts = made.d.activities ?? [];
ok('project created with the changed durations, without the left-out activity', made.s === 201 && acts.length === 4 && acts[0].plannedEndDate === '2027-07-10' && acts[1].plannedStartDate === '2027-07-10', made.d);
ok('project end = last activity', made.d.project?.plannedEndDate === acts.map((a) => a.plannedEndDate).sort().pop());
ok('quantities kept', acts[2]?.quantity === 1000 && acts[2]?.uom === 'Nos', acts[2]);
const id = made.d.project.id;
ok('listed on Project Storage', (await plan('/api/projects')).d.projects.some((x) => x.id === id));
const kept = (await plan(`/api/projects/${id}/approved-schedule`)).d.approved;
ok('the approved schedule is kept with its links', kept?.rows.length === 5 && kept.rows[1].links[0].to === 0 && kept.dates.length === 4 && kept.by === 'plan@swelectes.com', kept);
const before = (await plan(`/api/projects/${id}`)).d.activities;
const ch = await plan(`/api/projects/${id}/activities`, 'PUT', { activities: [{ activityId: before[0].activityId, plannedDuration: 40, plannedEndDate: '2027-08-09' }] });
const after = (await plan(`/api/projects/${id}`)).d.activities;
ok('after creation: changing one activity changes that activity', ch.s === 200 && after[0].plannedEndDate === '2027-08-09', [ch, after[0]]);
ok('after creation: no other date moves by itself', before.slice(1).every((a, i) => a.plannedStartDate === after[i + 1].plannedStartDate && a.plannedEndDate === after[i + 1].plannedEndDate));
ok('the approved copy did not change', JSON.stringify((await plan(`/api/projects/${id}/approved-schedule`)).d.approved) === JSON.stringify(kept));
const del = await plan(`/api/projects/${id}`, 'DELETE', { password: 'pw-1', declaration: true });
ok('a project from a type can be deleted, without an error', del.s === 200 && !(await plan('/api/projects')).d.projects.some((x) => x.id === id), del);
process.exit(bad ? 1 : 0);
