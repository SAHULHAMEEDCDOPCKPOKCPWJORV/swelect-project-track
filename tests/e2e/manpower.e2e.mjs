import { readFileSync } from 'node:fs';
// End-to-end tests for Manpower Management (Civil, Site Execution & Construction), against a demo server with throwaway data.
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
const RUN = Math.floor(Math.random() * 250);
let ipN = 0;
const results = [];
const check = (name, cond, extra = '') => results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]);
const iso = (d) => d.toISOString().slice(0, 10);
const IST = () => new Date(Date.now() + 330 * 60000);
const today = iso(IST());
const add = (d, n) => iso(new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000));
const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${100 + (RUN % 100)}.${++ipN}.9`; }
  async call(method, path, json) {
    const headers = { 'Content-Type': 'application/json', 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const r = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v === '' || /max-age=0/i.test(c)) this.jar.delete(k); else this.jar.set(k, v); }
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
  login(email) { return this.call('POST', '/api/auth/login', { email, password: 'Demo-pass1' }); }
}

const admin = new Client(); await admin.login('plan@swelect.com');
const PW = 'manpower-pw';
const created = await admin.call('POST', '/api/projects', { approved: true, name: `Manpower ${RUN}`, capacityMw: 3, plannedStartDate: add(today, -60), projectPassword: PW });
const P = created.data.project.id;
const civ = created.data.activities.filter((a) => /civil/i.test(a.section));
const nonCiv = created.data.activities.find((a) => !/civil|site\s*execution/i.test(a.section));
check('demo project has Civil activities', civ.length >= 3, String(civ.length));
const [A, B, C] = civ.map((a) => a.activityId);

// A: in progress since 6 days ago (no actual end) -> rows up to today, includes a Sunday
// B: started 2 days ago, forecast actual end in 5 days (via import, keeps progress < 100) -> future rows
const aStart = add(today, -6);
let r = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: A, actualStartDate: aStart, progressPercent: 40 }] });
check('set actual start on activity A', r.status === 200, JSON.stringify(r.data).slice(0, 200));
r = await admin.call('PUT', `/api/projects/${P}/activities`, { action: 'import', activities: [{ activityId: B, actualStartDate: add(today, -2), actualEndDate: add(today, 5), progressPercent: 30 }] });
check('set actual dates on activity B', r.status === 200, JSON.stringify(r.data).slice(0, 200));

// ── access ──
const land = new Client(); await land.login('land@swelect.com');
await land.call('POST', `/api/projects/${P}/unlock`, { password: PW });
check('Land department: no access to manpower (403)', (await land.call('GET', `/api/projects/${P}/manpower`)).status === 403);
check('Land department: cannot save manpower (403)', (await land.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: today, planned: 1 }] })).status === 403);
const site = new Client(); await site.login('site@swelect.com');
check('Site user: project locked until its password (423)', (await site.call('GET', `/api/projects/${P}/manpower`)).status === 423);
await site.call('POST', `/api/projects/${P}/unlock`, { password: PW });
const g1 = await site.call('GET', `/api/projects/${P}/manpower`);
check('Site Execution user can open manpower (200)', g1.status === 200, String(g1.status));
check('only Civil / Site Execution / Construction activities are returned', g1.data.activities.length === civ.length && g1.data.activities.every((a) => /civil|site\s*execution|construction/i.test(a.section)));
check('non-civil activity is not included', !g1.data.activities.some((a) => a.activityId === nonCiv.activityId));
check('site user can edit', g1.data.canEdit === true);
check('no sample/random manpower values exist', g1.data.daily.length === 0);

// ── daily entry ──
const work = [0, -1, -2, -3, -4, -5, -6].map((n) => add(today, n)).find((d) => dow(d) !== 0);
r = await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: work, planned: 12, actual: 9, siteIncharge: 'Ravi', remarks: 'Rain in afternoon' }] });
check('save planned / actual for a working day', r.status === 200, JSON.stringify(r.data));
r = await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: work, actual: 10 }] });
check('second save of the same day updates it', r.status === 200);
let g = await site.call('GET', `/api/projects/${P}/manpower`);
const same = g.data.daily.filter((x) => x.activityId === A && x.date === work);
check('no duplicate record for the same activity and date', same.length === 1, String(same.length));
check('values kept per field (planned 12, actual 10, incharge, remarks)', same[0]?.planned === 12 && same[0]?.actual === 10 && same[0]?.siteIncharge === 'Ravi' && same[0]?.remarks === 'Rain in afternoon', JSON.stringify(same[0]));
check('who saved it is recorded', same[0]?.updatedBy === 'site@swelect.com' && same[0]?.createdBy === 'site@swelect.com' && !!same[0]?.updatedAt);
const other = [0, -1, -2, -3, -4, -5, -6].map((n) => add(today, n)).filter((d) => dow(d) !== 0 && d !== work)[0];
await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: other, planned: 20, actual: 20 }] });
g = await site.call('GET', `/api/projects/${P}/manpower`);
check('different numbers on different days (no repetition)', g.data.daily.filter((x) => x.activityId === A).map((x) => x.planned).sort().join(',') === '12,20');

// ── validation ──
check('date before the actual start is refused', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: add(aStart, -1), planned: 5 }] })).status === 400);
check('activity not started (no actual dates) is refused', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: C, date: today, planned: 5 }] })).status === 400);
check('non-civil activity is refused', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: nonCiv.activityId, date: today, planned: 5 }] })).status === 400);
for (const bad of [-1, 2.5, 'abc', 10001]) check(`invalid count ${bad} refused`, (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: work, planned: bad }] })).status === 400);
const future = [1, 2, 3, 4, 5].map((n) => add(today, n)).find((d) => dow(d) !== 0);
check('planned manpower for a future day is allowed', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: B, date: future, planned: 15 }] })).status === 200);
check('actual manpower for a future day is refused', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: B, date: future, actual: 15 }] })).status === 400);

// ── Sundays ──
const sunday = [0, -1, -2, -3, -4, -5, -6].map((n) => add(today, n)).find((d) => dow(d) === 0);
check('the 7-day range contains a Sunday', !!sunday);
r = await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: sunday, actual: 4 }] });
check('Sunday is a working day: manpower saved directly', r.status === 200, JSON.stringify(r.data));

// ── holidays ──
const hDate = [0, -1, -2, -3, -4, -5, -6].map((n) => add(today, n)).find((d) => dow(d) !== 0 && d !== work && d !== other);
check('non-admin cannot add a company holiday (403)', (await site.call('POST', '/api/company-holidays', { date: hDate, name: 'Site X' })).status === 403);
const hl = await site.call('GET', '/api/company-holidays');
check('Tamil Nadu holidays are loaded as pending', hl.status === 200 && hl.data.holidays.some((h) => h.date === '2026-01-15' && h.name === 'Pongal' && h.status === 'pending'));
r = await admin.call('POST', '/api/company-holidays', { date: hDate, name: `Test Holiday ${RUN}` });
check('admin adds a company holiday (pending)', r.status === 201 && r.data.holiday.status === 'pending', JSON.stringify(r.data));
check('a PENDING holiday does not close the day', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: hDate, planned: 3 }] })).status === 200);
r = await admin.call('PATCH', '/api/company-holidays', { date: hDate, status: 'approved' });
check('admin approves the holiday', r.status === 200 && r.data.holiday.status === 'approved' && r.data.holiday.approvedBy === 'plan@swelect.com');
check('an APPROVED holiday closes the day for new numbers', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: hDate, planned: 7 }] })).status === 400);
check('...unless authorised as off-day work', (await site.call('PUT', `/api/projects/${P}/manpower`, { entries: [{ activityId: A, date: hDate, offDayWork: true, planned: 7 }] })).status === 200);
check('non-admin cannot approve holidays (403)', (await site.call('PATCH', '/api/company-holidays', { date: hDate, status: 'rejected' })).status === 403);

// ── Master Schedule sync ──
// ── Master Schedule: an Actual End Date does not change the progress % ──
{
  // Weightage is frozen: changing dates/durations keeps every weight; adding an activity keeps the total at 100.
  const wBefore = new Map(((await admin.call('GET', `/api/projects/${P}`)).data.activities ?? []).map((x) => [x.activityId, Number(x.weightage)]));
  const W = civ[5].activityId;
  let rw = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: W, plannedEndDate: add(civ[5].plannedEndDate, 9) }] });
  const changedW = (rw.data.activities ?? []).filter((x) => Math.abs(Number(x.weightage) - (wBefore.get(x.activityId) ?? -1)) > 1e-6);
  check('changing a duration keeps every weightage (frozen)', rw.status === 200 && changedW.length === 0, changedW.map((x) => x.activityId).join());
  rw = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: `NEW-${RUN}`, activityName: 'Extra test activity', plannedDuration: 5, section: 'CIVIL AND SITE EXECUTION' }] });
  const sumW = (rw.data.activities ?? []).reduce((x, a) => x + Number(a.weightage), 0);
  const newW = (rw.data.activities ?? []).find((x) => x.activityId === `NEW-${RUN}`);
  check('adding an activity: it gets a share and the total stays 100', rw.status === 200 && Number(newW?.weightage) > 0 && Math.abs(sumW - 100) < 0.05, `${newW?.weightage} ${sumW}`);
  rw = await admin.call('PUT', `/api/projects/${P}/activities`, { deleteIds: [`NEW-${RUN}`], activities: [] });
  check('removing it: total back to 100', rw.status === 200 && Math.abs((rw.data.activities ?? []).reduce((x, a) => x + Number(a.weightage), 0) - 100) < 0.05);
  check('Re-plan from logic is refused', (await admin.call('PUT', `/api/projects/${P}/activities`, { action: 'reschedule', activities: [] })).status === 400);
  // Sundays count in durations: Sat → Mon = 3 days; Sunday alone = 1 day.
  const Y = civ[4].activityId;
  let sat = today; while (dow(sat) !== 6) sat = add(sat, 1);
  let ry = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: Y, plannedStartDate: sat, plannedEndDate: add(sat, 2) }] });
  let ay = (ry.data.activities ?? []).find((x) => x.activityId === Y);
  check('planned Sat → Mon counts the Sunday: 3 days', ry.status === 200 && ay?.plannedDuration === 3, JSON.stringify(ay && [ay.plannedStartDate, ay.plannedEndDate, ay.plannedDuration]));
  const lastSun = (() => { let d = today; while (dow(d) !== 0) d = add(d, -1); return d; })();
  ry = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: Y, actualStartDate: lastSun, actualEndDate: lastSun, progressPercent: 100 }] });
  ay = (ry.data.activities ?? []).find((x) => x.activityId === Y);
  check('actual on a Sunday only: duration 1 day', ry.status === 200 && ay?.actualDuration === 1, JSON.stringify(ay && [ay.actualStartDate, ay.actualEndDate, ay.actualDuration]));
  // a Saturday whose week has no public holiday (holidays are not counted as working days)
  const hol = new Set([...readFileSync(new URL('../../src/lib/calendar.ts', import.meta.url), 'utf8').matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0]).concat([...readFileSync(new URL('../../src/lib/tnHolidays.ts', import.meta.url), 'utf8').matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0])));
  let wk = sat; while ([0, 1, 2, 3, 4, 5, 6].some((i) => hol.has(add(wk, i)))) wk = add(wk, 7);
  ry = await admin.call('PUT', `/api/projects/${P}/activities`, { action: 'import', activities: [{ activityId: Y, plannedStartDate: wk, plannedEndDate: add(wk, 6), plannedDuration: 5 }] });
  ay = (ry.data.activities ?? []).find((x) => x.activityId === Y);
  check('import: duration comes from the dates (7 days), not the sheet number', ry.status === 200 && ay?.plannedDuration === 7, JSON.stringify(ay && [ay.plannedDuration]));
  const X = civ[3].activityId;
  let rx = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: X, actualStartDate: add(today, -4), progressPercent: 30 }] });
  rx = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: X, actualEndDate: add(today, 4) }] });
  let ax = (rx.data.activities ?? []).find((x) => x.activityId === X);
  check('entering an Actual End Date keeps progress at 30% (not 100%)', rx.status === 200 && ax?.progressPercent === 30 && ax?.actualEndDate === add(today, 4), JSON.stringify(ax && { p: ax.progressPercent, e: ax.actualEndDate }));
  rx = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: X, progressPercent: 55 }] });
  ax = (rx.data.activities ?? []).find((x) => x.activityId === X);
  check('changing progress keeps the Actual End Date', rx.status === 200 && ax?.progressPercent === 55 && ax?.actualEndDate === add(today, 4));
}
r = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: A, activityName: `Renamed civil work ${RUN}` }] });
g = await site.call('GET', `/api/projects/${P}/manpower`);
check('activity rename in Master Schedule shows in manpower', g.data.activities.find((a) => a.activityId === A)?.activityName === `Renamed civil work ${RUN}`);
r = await admin.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: A, actualStartDate: today }] });
g = await site.call('GET', `/api/projects/${P}/manpower`);
const a2 = g.data.activities.find((a) => a.activityId === A);
check('actual start change in Master Schedule shows in manpower', a2?.actualStartDate === today, a2?.actualStartDate);
check('records outside the new dates are kept (not deleted)', g.data.daily.some((x) => x.activityId === A && x.date === work && x.planned === 12));

// ── persistence across logout / login ──
await site.call('POST', '/api/auth/logout');
check('after logout: no access (401)', (await site.call('GET', `/api/projects/${P}/manpower`)).status === 401);
await site.login('site@swelect.com');
await site.call('POST', `/api/projects/${P}/unlock`, { password: PW });
g = await site.call('GET', `/api/projects/${P}/manpower`);
check('after login again: records are still there', g.status === 200 && g.data.daily.filter((x) => x.activityId === A).length >= 4);

// ── site incharges ──
check('add a site incharge', (await site.call('POST', `/api/projects/${P}/manpower/incharges`, { name: 'Kumar', phone: '98400 00000' })).status === 201);
check('assign a site incharge to an activity', (await site.call('PUT', `/api/projects/${P}/manpower/settings`, { activityId: A, siteIncharge: 'Kumar' })).status === 200);
g = await site.call('GET', `/api/projects/${P}/manpower`);
check('assignment saved', g.data.settings.find((s) => s.activityId === A)?.siteIncharge === 'Kumar' && g.data.incharges.some((i) => i.name === 'Kumar'));
check('cannot assign incharge to a non-civil activity', (await site.call('PUT', `/api/projects/${P}/manpower/settings`, { activityId: nonCiv.activityId, siteIncharge: 'Kumar' })).status === 400);
check('set planned manpower per day for an activity', (await site.call('PUT', `/api/projects/${P}/manpower/settings`, { activityId: A, plannedManpower: 6 })).status === 200);
g = await site.call('GET', `/api/projects/${P}/manpower`);
check('planned manpower saved and incharge kept', g.data.settings.find((s) => s.activityId === A)?.plannedManpower === 6 && g.data.settings.find((s) => s.activityId === A)?.siteIncharge === 'Kumar');
check('planned manpower rejects decimals / negatives', (await site.call('PUT', `/api/projects/${P}/manpower/settings`, { activityId: A, plannedManpower: -2 })).status === 400 && (await site.call('PUT', `/api/projects/${P}/manpower/settings`, { activityId: A, plannedManpower: 2.5 })).status === 400);
check('planned manpower can be cleared', (await site.call('PUT', `/api/projects/${P}/manpower/settings`, { activityId: A, plannedManpower: null })).status === 200);

// ── audit trail ──
const au = await admin.call('GET', `/api/audit?projectId=${P}`);
check('manpower changes are in the activity history with the user', au.data.logs.some((l) => l.action === 'MANPOWER_UPDATED' && l.userEmail === 'site@swelect.com'));

// ── Standard sections for new projects, optional PO section ──
{
  const secs = (l) => [...new Set(l.map((a) => a.section))];
  const std = created.data.activities;
  check('new project: 170 activities in 9 sections, section 1 = Land and Site Development', std.length === 170 && secs(std).length === 9 && secs(std)[0] === 'LAND AND SITE DEVELOPMENT', `${std.length} ${secs(std)[0]}`);
  const po = await admin.call('POST', '/api/projects', { approved: true, name: `PO on ${RUN}`, capacityMw: 3, plannedStartDate: today, projectPassword: 'po-on-pw', includePo: true });
  const pl = po.data.activities ?? [];
  check('PO ON at creation: 184 activities, Project Initiation & Planning is section 1 with S.No 1-14', po.status === 201 && pl.length === 184 && secs(pl)[0] === 'Project Initiation & Planning' && pl.filter((a) => a.section === 'Project Initiation & Planning').map((a) => a.sNo).join() === Array.from({ length: 14 }, (_, i) => i + 1).join());
  check('PO ON at creation: Land and Site Development starts at S.No 15', pl.find((a) => a.activityName === 'Land identification')?.sNo === 15);
  // switch it on and off for an existing project (open it again with its password first)
  await admin.call('POST', `/api/projects/${P}/unlock`, { password: PW });
  const before = (await admin.call('GET', `/api/projects/${P}`)).data.activities ?? [];
  const datesOf = (list) => list.filter((a) => a.section !== 'Project Initiation & Planning').map((a) => `${a.activityId}:${a.plannedStartDate}:${a.plannedEndDate}:${a.actualStartDate}:${a.actualEndDate}`).sort().join('|');
  let r = await admin.call('PUT', `/api/projects/${P}/po-section`, { enabled: true });
  let l = (r.data.activities ?? []).sort((a, b) => a.sNo - b.sNo);
  check('PO switched ON for an existing project: section 1, S.No renumbered 1..184', r.status === 200 && l.length === 184 && l[0].section === 'Project Initiation & Planning' && l[14].activityName === 'Land identification' && l.map((a) => a.sNo).join() === Array.from({ length: 184 }, (_, i) => i + 1).join());
  check('existing dates unchanged when PO is added', before.length === 170 && datesOf(l) === datesOf(before));
  check('weightages still add up to 100', Math.abs(l.reduce((x, a) => x + Number(a.weightage), 0) - 100) < 0.1, String(l.reduce((x, a) => x + Number(a.weightage), 0)));
  r = await admin.call('PUT', `/api/projects/${P}/po-section`, { enabled: false });
  l = (r.data.activities ?? []).sort((a, b) => a.sNo - b.sNo);
  check('PO switched OFF: back to 170, Land is S.No 1', r.status === 200 && l.length === 170 && l[0].activityName === 'Land identification' && l[0].sNo === 1);
  check('PO switch needs a boolean', (await admin.call('PUT', `/api/projects/${P}/po-section`, { enabled: 'yes' })).status === 400);
}

// ── one count for the whole site per day, shared over the running activities ──
{
  const d = today;
  const dt = await site.call('POST', `/api/projects/${P}/manpower`, { action: 'dayTotal', date: d, total: 9, offDayWork: true });
  const run = (dt.data.saved ?? []).filter((x) => x.date === d && x.actual != null);
  check('day count saved on every running activity', dt.status === 200 && run.length >= 2 && run.every((x) => x.actual === 9), JSON.stringify(dt.data).slice(0, 300));
  check('activity A and B both show the count', run.some((x) => x.activityId === A) && run.some((x) => x.activityId === B));
  const g = await site.call('GET', `/api/projects/${P}/manpower`);
  check('saved day count reads back on each activity', g.data.daily.filter((x) => x.date === d && x.actual != null).every((x) => x.actual === 9));
  check('future date refused', (await site.call('POST', `/api/projects/${P}/manpower`, { action: 'dayTotal', date: add(today, 3), total: 5 })).status === 400);
  check('day with no running activity refused', (await site.call('POST', `/api/projects/${P}/manpower`, { action: 'dayTotal', date: add(today, -30), total: 5 })).status === 400);
  check('bad number refused', (await site.call('POST', `/api/projects/${P}/manpower`, { action: 'dayTotal', date: d, total: 2.5 })).status === 400);
  check('Land department cannot enter a day total (403)', (await land.call('POST', `/api/projects/${P}/manpower`, { action: 'dayTotal', date: d, total: 5 })).status === 403);
  const cl = await site.call('POST', `/api/projects/${P}/manpower`, { action: 'dayTotal', date: d, total: null });
  check('day total cleared', cl.status === 200 && (cl.data.saved ?? []).every((x) => x.actual == null));
  const h = (await admin.call('GET', `/api/audit?projectId=${P}`)).data.logs ?? [];
  check('history records the day total', h.some((l) => l.action === 'MANPOWER_DAY_TOTAL'));
}

// clean up the test holiday
await admin.call('DELETE', `/api/company-holidays?date=${hDate}`);

for (const x of results) console.log(x.join('  '));
const failed = results.filter((x) => x[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
