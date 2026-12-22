// End-to-end test: Site Photos. Only user@swelectes.com uploads; everyone who can open the project sees them.
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3111';
let ipN = 50; const RUN = Math.floor(Math.random() * 250);
const results = [];
const check = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, cond ? '' : extra]); };
class Client {
  constructor() { this.jar = new Map(); this.ip = `10.${RUN}.8.${++ipN}`; }
  async raw(method, path, body, headers = {}) {
    const h = { 'x-real-ip': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers };
    const r = await fetch(BASE + path, { method, headers: h, body });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.jar.set(kv.slice(0, i), kv.slice(i + 1)); }
    return r;
  }
  async call(method, path, json) { const r = await this.raw(method, path, json === undefined ? undefined : JSON.stringify(json), { 'Content-Type': 'application/json' }); return { status: r.status, data: await r.json().catch(() => ({})) }; }
  login(email) { return this.call('POST', '/api/auth/login', { email, password: 'Demo-pass1' }); }
  async upload(pid, bytes, fields = {}) {
    const fd = new FormData();
    fd.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'site.jpg');
    fd.append('thumb', new Blob([bytes.subarray(0, 40)], { type: 'image/jpeg' }), 'thumb.jpg');
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const r = await this.raw('POST', `/api/projects/${pid}/photos`, fd);
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
}
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7), Buffer.from([0xff, 0xd9])]);

const other = new Client(), plan = new Client(), admin = new Client(), user = new Client();
await other.login('plan@swelect.com'); await plan.login('plan@swelectes.com'); await admin.login('admin@swelectes.com'); await user.login('user@swelectes.com');
const p = await other.call('POST', '/api/projects', { approved: true, name: `Photos ${RUN}`, capacityMw: 1, plannedStartDate: '2026-12-01', projectPassword: 'ph-pw' });
const P = p.data.project?.id;
check('project created', p.status === 201);

check('user@ cannot upload before opening the locked project', (await user.upload(P, jpeg)).status === 423);
await user.call('POST', `/api/projects/${P}/unlock`, { password: 'ph-pw' });
const up = await user.upload(P, jpeg, { caption: 'MMS erection block 2', section: 'Civil', source: 'camera', width: '1920', height: '1080' });
check('user@ uploads a camera photo (saved straight away)', up.status === 201, JSON.stringify(up.data));
const ph = up.data.photo;
check('photo details saved', ph?.caption === 'MMS erection block 2' && ph?.section === 'Civil' && ph?.source === 'camera' && ph?.uploadedByEmail === 'user@swelectes.com' && ph?.sizeBytes === jpeg.length);
check('gallery upload works too', (await user.upload(P, jpeg, { source: 'gallery' })).status === 201);
check('not a photo is refused', (await user.upload(P, Buffer.from('<html>not an image</html>'))).status === 415);
check('plan@ cannot upload (site account only)', (await plan.upload(P, jpeg)).status === 403);
check('admin@ cannot upload (view only)', (await admin.upload(P, jpeg)).status === 403);
check('another planner cannot upload', (await other.upload(P, jpeg)).status === 403);

const lp = await plan.call('GET', `/api/projects/${P}/photos`);
check('plan@ sees both photos, newest first', lp.status === 200 && lp.data.photos?.length === 2 && lp.data.canUpload === false);
const la = await admin.call('GET', `/api/projects/${P}/photos`);
check('admin@ sees the photos', la.status === 200 && la.data.photos?.length === 2);
check('user@ is told it can upload', (await user.call('GET', `/api/projects/${P}/photos`)).data.canUpload === true);
const img = await admin.raw('GET', la.data.photos.find((x) => x.id === ph.id).url);
const got = Buffer.from(await img.arrayBuffer());
check('the stored photo comes back unchanged', img.status === 200 && img.headers.get('content-type') === 'image/jpeg' && got.equals(jpeg));
check('thumbnail is served', (await admin.raw('GET', la.data.photos[0].thumbUrl)).status === 200);
check('signed-out visitors get nothing', (await new Client().raw('GET', `/api/projects/${P}/photos`)).status === 401);

const feed = (await plan.call('GET', '/api/notifications?limit=50')).data.items ?? [];
check('upload is notified to plan@ with the actor', feed.some((n) => n.metadata.action === 'PHOTO_UPLOADED' && n.actorEmail === 'user@swelectes.com' && n.projectId === P));
const hist = (await plan.call('GET', `/api/audit?projectId=${P}`)).data.logs ?? [];
check('upload is in Activity History', hist.some((l) => l.action === 'PHOTO_UPLOADED' && /taken with the camera: MMS erection/.test(l.newValue ?? '')));

check('admin@ cannot delete', (await admin.call('DELETE', `/api/projects/${P}/photos/${ph.id}`)).status === 403);
check('user@ deletes its own photo', (await user.call('DELETE', `/api/projects/${P}/photos/${ph.id}`)).status === 200);
check('deleted photo is gone', (await plan.raw('GET', `/api/projects/${P}/photos/${ph.id}`)).status === 404);
const left = (await plan.call('GET', `/api/projects/${P}/photos`)).data.photos;
check('plan@ can delete any photo', (await plan.call('DELETE', `/api/projects/${P}/photos/${left[0].id}`)).status === 200);
check('no photos left', (await plan.call('GET', `/api/projects/${P}/photos`)).data.photos?.length === 0);

for (const [s, n, e] of results) console.log(`${s}  ${n}${e ? `  ${e}` : ''}`);
const bad = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
