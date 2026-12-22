// End-to-end test: Live Activity Monitor and the central monitoring notifications.
// Every event becomes a notification for plan@swelectes.com ONLY; the actor is recorded separately;
// no other account can read, change or delete the feed.
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 0; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.9.${++ipN}`; }
  async call(method, path, json) {
    const headers = { 'Content-Type': 'application/json', 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const r = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v === '' || /max-age=0/i.test(c)) this.jar.delete(k); else this.jar.set(k, v); }
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  }
  login(email) { return this.call('POST', '/api/auth/login', { email, password: 'Demo-pass1' }); }
}

const plan = new Client(); // the monitoring account
check('plan@swelectes.com signs in', (await plan.login('plan@swelectes.com')).status === 200);
const feed = async (q = '') => (await plan.call('GET', `/api/notifications?limit=200${q}`)).data;
const newest = async (pred) => (await feed()).items?.find(pred);
// start from a clean, all-read feed
await plan.call('PATCH', '/api/notifications', { all: true, read: true });

// ── Test A: admin login → notification only for plan@ ──
const admin = new Client();
check('A: admin@swelectes.com signs in', (await admin.login('admin@swelectes.com')).status === 200);
const nA = await newest((n) => n.metadata.action === 'LOGIN' && n.actorEmail === 'admin@swelectes.com' && !n.isRead);
check('A: admin login notified to plan@', !!nA, JSON.stringify((await feed()).items?.slice(0, 3)));
check('A: message names the actor and the fixed recipient', /User: admin@swelectes\.com/.test(nA?.message ?? '') && /Notification Recipient: plan@swelectes\.com/.test(nA?.message ?? ''));
check('A: actor role recorded', nA?.actorRole === 'Management (view only)', nA?.actorRole);
check('A: admin@ cannot read the feed', (await admin.call('GET', '/api/notifications')).status === 403);
check('A: admin@ cannot read the unread count', (await admin.call('GET', '/api/notifications?count=1')).status === 403);

// ── Test B: user login ──
const user = new Client();
check('B: user@swelectes.com signs in', (await user.login('user@swelectes.com')).status === 200);
check('B: user login notified to plan@', !!(await newest((n) => n.metadata.action === 'LOGIN' && n.actorEmail === 'user@swelectes.com')));
check('B: user@ cannot read the feed', (await user.call('GET', '/api/notifications')).status === 403);
check('B: user@ cannot mark notifications read', (await user.call('PATCH', '/api/notifications', { all: true, read: true })).status === 403);
check('B: user@ cannot delete notifications', (await user.call('DELETE', '/api/notifications', { clearRead: true })).status === 403);
check('B: user@ cannot read or change preferences', (await user.call('GET', '/api/notifications/prefs')).status === 403 && (await user.call('PUT', '/api/notifications/prefs', { prefs: { loginNotifications: false } })).status === 403);
check('B: user@ cannot register a push device', (await user.call('POST', '/api/notifications/push', { subscription: { endpoint: 'https://example.com/x', keys: { p256dh: 'a', auth: 'b' } } })).status === 403);

// ── own actions of plan@ are not notified (default) ──
const before = (await feed()).items.length;
await plan.login('plan@swelectes.com');
check('plan@ own sign-in is not notified by default', (await feed()).items.length === before);

// ── Test C: project created and edited (by another full account) ──
const other = new Client();
const ol = await other.login('plan@swelect.com');
check('other planner signs in', ol.status === 200, JSON.stringify(ol));
const p = await other.call('POST', '/api/projects', { approved: true, name: `Monitor ${RUN}`, capacityMw: 2, plannedStartDate: '2026-12-01', projectPassword: 'mon-pw' });
const P = p.data.project?.id;
check('C: project created', p.status === 201);
check('C: project creation notified', !!(await newest((n) => n.metadata.action === 'PROJECT_CREATED' && n.projectId === P && n.actorEmail === 'plan@swelect.com')));
const ed = await other.call('PATCH', `/api/projects/${P}`, { description: `Edited ${RUN}` });
check('C: project edited', ed.status === 200, JSON.stringify(ed.data));
const nC = await newest((n) => n.projectId === P && n.type === 'project' && n.metadata.action === 'PROJECT_UPDATED');
check('C: project edit notified with actor and project', !!nC && nC.metadata.projectName === `Monitor ${RUN}`, JSON.stringify((await feed()).items.filter((n) => n.projectId === P).map((n) => n.metadata.action)));

// ── Test E: activity created ──
const add = await other.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: 'MON-1', activityName: 'Cable tray installation', section: 'Solar PV Installation', plannedStartDate: '2026-12-02', plannedDuration: 5 }], action: 'edit' });
check('E: activity created', add.status === 200, JSON.stringify(add.data).slice(0, 200));
const nE = await newest((n) => n.type === 'activity_create' && n.metadata.activityId === 'MON-1');
check('E: activity creation notified', !!nE && nE.metadata.section === 'Solar PV Installation');

// ── Test D: actual start date changed by user@ (actuals-only) ──
check('D: user@ unlocks the project', (await user.call('POST', `/api/projects/${P}/unlock`, { password: 'mon-pw' })).status === 200);
await other.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: 'MON-1', actualStartDate: '2026-12-06' }], action: 'edit' });
const ch = await user.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: 'MON-1', actualStartDate: '2026-12-08' }], action: 'edit' });
check('D: user@ changes the actual start date', ch.status === 200, JSON.stringify(ch.data).slice(0, 200));
const nD = await newest((n) => n.actorEmail === 'user@swelectes.com' && n.metadata.activityId === 'MON-1' && n.metadata.changes.some((c) => c.field === 'actualStartDate'));
const cD = nD?.metadata.changes.find((c) => c.field === 'actualStartDate');
check('D: notification has old and new dates', cD?.old === '2026-12-06' && cD?.new === '2026-12-08', JSON.stringify(nD?.metadata));
check('D: message shows DD-MM-YYYY values', /Previous Value: 06-12-2026/.test(nD?.message ?? '') && /New Value: 08-12-2026/.test(nD?.message ?? ''));
check('D: typed as a schedule change', nD?.type === 'schedule', nD?.type);
const mon = await plan.call('GET', '/api/monitor');
check('D: Live Activity Monitor lists the change', mon.status === 200 && mon.data.logs.some((l) => l.userEmail === 'user@swelectes.com' && l.activityId === 'MON-1' && l.fieldName === 'actualStartDate' && l.newValue === '2026-12-08'));
check('D: monitor records the actor role', mon.data.logs.find((l) => l.activityId === 'MON-1' && l.fieldName === 'actualStartDate')?.actorRole === 'Site (actuals only)');

// completion
await other.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: 'MON-1', progressPercent: 100 }], action: 'edit' });
check('completion: 100% is notified as Activity Completed', !!(await newest((n) => n.type === 'completion' && n.metadata.actionLabel === 'Activity Completed' && n.metadata.activityId === 'MON-1')));

// ── Test F: activity deleted ──
await other.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: 'MON-2', activityName: 'Temporary item', section: 'Civil', plannedStartDate: '2026-12-02' }], action: 'edit' });
const del = await other.call('PUT', `/api/projects/${P}/activities`, { activities: [], action: 'edit', deleteIds: ['MON-2'] });
check('F: activity deleted', del.status === 200, JSON.stringify(del.data).slice(0, 200));
const nF = await newest((n) => n.type === 'activity_delete' && n.metadata.activityId === 'MON-2');
check('F: deletion notified and keeps the activity name', nF?.metadata.activityName === 'Temporary item');

// ── project opened / closed, logout ──
await user.call('POST', `/api/projects/${P}/opened`);
check('project opened by user@ notified', !!(await newest((n) => n.metadata.action === 'PROJECT_OPENED' && n.actorEmail === 'user@swelectes.com' && n.projectId === P)));
check('project closed recorded', (await user.call('POST', `/api/projects/${P}/closed`)).status === 200);
check('project closed notified', !!(await newest((n) => n.metadata.action === 'PROJECT_CLOSED' && n.actorEmail === 'user@swelectes.com')));

// ── Test H: access to the monitor and the feed ──
const am = await admin.call('GET', '/api/monitor?initial=1');
check('H: admin@ can open the Live Activity Monitor (read-only, like Activity History)', am.status === 200);
check('H: admin@ sees no unread count (feed is plan@ only)', am.data.stats?.unread === null);
check('H: admin@ viewing the monitor is itself recorded and notified', !!(await newest((n) => n.metadata.action === 'AUDIT_VIEWED' && n.actorEmail === 'admin@swelectes.com')));
check('H: user@ cannot open the monitor', (await user.call('GET', '/api/monitor')).status === 403);
check('H: plan@ sees the unread count', typeof mon.data.stats?.unread === 'number');
check('H: recipient reported as configured', mon.data.recipient?.email === 'plan@swelectes.com' && mon.data.recipient?.configured === true);
check('H: existing project access still works for user@', (await user.call('GET', `/api/projects/${P}`)).status === 200);

// ── Test I: exports are recorded ──
check('I: admin@ export is recorded', (await admin.call('POST', '/api/monitor', { kind: 'pdf', rows: 12, page: 'monitor' })).status === 200);
check('I: export notified', !!(await newest((n) => n.metadata.action === 'AUDIT_EXPORTED' && /PDF \(12 entries\)/.test(n.metadata.details ?? ''))));
check('I: user@ cannot export audit records', (await user.call('POST', '/api/monitor', { kind: 'xlsx', rows: 1 })).status === 403);

// ── preferences ──
check('prefs: plan@ turns login notifications off', (await plan.call('PUT', '/api/notifications/prefs', { prefs: { loginNotifications: false } })).data.prefs?.loginNotifications === false);
const n0 = (await feed()).items.length;
await new Client().login('admin@swelectes.com');
check('prefs: login not notified while off', (await feed()).items.length === n0);
await plan.call('PUT', '/api/notifications/prefs', { prefs: { loginNotifications: true } });
check('prefs: the recipient is not a preference', !('recipientEmail' in ((await plan.call('GET', '/api/notifications/prefs')).data.prefs ?? {})));

// ── read / unread / delete ──
const all = await feed();
const one = all.items[0];
check('feed has unread items', all.unread > 0);
const r1 = await plan.call('PATCH', '/api/notifications', { ids: [one.id], read: true });
check('mark as read', r1.status === 200 && (await feed()).items.find((n) => n.id === one.id)?.isRead === true);
await plan.call('PATCH', '/api/notifications', { ids: [one.id], read: false });
check('mark as unread', (await feed()).items.find((n) => n.id === one.id)?.isRead === false);
const ra = await plan.call('PATCH', '/api/notifications', { all: true, read: true });
check('mark all as read', ra.data.unread === 0);
await plan.call('DELETE', '/api/notifications', { ids: [one.id] });
check('delete one', !(await feed()).items.some((n) => n.id === one.id));
check('unread filter works', (await feed('&unread=1')).items.length === 0);
check('search works', (await feed(`&q=${encodeURIComponent('Temporary item')}`)).items.every((n) => /temporary item/i.test(n.message + n.title + (n.metadata.activityName ?? ''))));
check('type filter works', (await feed('&type=activity_delete')).items.every((n) => n.type === 'activity_delete'));
await plan.call('DELETE', '/api/notifications', { clearRead: true });
check('clear read notifications', (await feed()).items.length === 0);

// ── no duplicates, logout ──
await other.call('PUT', `/api/projects/${P}/activities`, { activities: [{ activityId: 'MON-1', remarks: `R ${RUN}` }], action: 'edit' });
const items = (await feed()).items;
const ids = items.flatMap((n) => n.metadata.auditIds);
check('no history entry is notified twice', ids.length === new Set(ids).size);
check('logout recorded', (await user.call('POST', '/api/auth/logout')).status === 200);
check('logout notified', !!(await newest((n) => n.metadata.action === 'LOGOUT' && n.actorEmail === 'user@swelectes.com')));
check('signed-out user@ cannot read the feed', (await user.call('GET', '/api/notifications')).status === 401);

// ── session expired: a correctly signed but expired session is recorded once, then cleared ──
// (the test server's SESSION_SECRET is the e2e runner's 'test-only-secret')
{
  const { createHmac } = await import('node:crypto');
  const uid = (await plan.call('GET', '/api/users')).data.users?.find((x) => x.email === 'user@swelectes.com')?.id;
  const payload = Buffer.from(JSON.stringify({ uid, exp: Date.now() - 60_000 })).toString('base64url');
  const tok = `${payload}.${createHmac('sha256', process.env.TEST_SESSION_SECRET || 'test-only-secret').update(payload).digest('base64url')}`;
  const exp = new Client(); exp.jar.set('swelect_session', tok);
  const me = await exp.call('GET', '/api/auth/me');
  check('session expired: the app sees no signed-in user', me.status === 200 && me.data.user === null);
  check('session expired: the expired cookie is cleared', !exp.jar.has('swelect_session'));
  check('session expired: notified to plan@ with the actor', !!uid && !!(await newest((n) => n.metadata.action === 'SESSION_EXPIRED' && n.actorEmail === 'user@swelectes.com')));
  const n1 = (await feed()).items.filter((n) => n.metadata.action === 'SESSION_EXPIRED').length;
  await exp.call('GET', '/api/auth/me');
  check('session expired: recorded once (cookie gone)', (await feed()).items.filter((n) => n.metadata.action === 'SESSION_EXPIRED').length === n1);
}

// ── Test J: existing project data still works ──
const pj = await other.call('GET', `/api/projects/${P}`);
check('J: project and activities load', pj.status === 200 && pj.data.activities?.some((a) => a.activityId === 'MON-1'));
check('J: Activity History still lists the changes', (await plan.call('GET', `/api/audit?projectId=${P}`)).data.logs?.some((l) => l.fieldName === 'actualStartDate'));
await sleep(10);

for (const [s, n, e] of results) console.log(`${s}  ${n}${e ? `  ${e}` : ''}`);
const bad = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
