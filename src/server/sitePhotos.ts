// Site photos inside each project.
// Only the site account (user@swelectes.com) uploads; everyone who can open the project can see them.
// Files are kept in the private storage folder "site-photos" (Supabase Storage); the browser only ever
// gets short-lived signed links. On the local demo store the files are kept in memory.
import { randomUUID } from 'node:crypto';
import { PHOTO_UPLOADER_EMAIL, type SitePhoto } from '@/lib/sitePhotos';
import { remove, select, upsert, type Row } from './db';
import { getDb, HttpError } from './store';

export const BUCKET = 'site-photos';
const T = 'swelect_site_photos';
const MAX_MAIN = 4 * 1024 * 1024; // the browser shrinks photos to ~0.3–0.8 MB first
const MAX_THUMB = 700 * 1024;
const g = globalThis as unknown as { __swPhotos?: Map<string, { buf: Buffer; type: string }>; __swBucketOk?: boolean };
const memFiles = (g.__swPhotos ??= new Map());

export { canUploadPhotos } from '@/lib/sitePhotos';

/** What kind of picture the bytes are (checked from the file itself, not from the name). */
export function imageType(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}
const ext = (t: string) => (t === 'image/png' ? 'png' : t === 'image/webp' ? 'webp' : 'jpg');

async function ensureBucket() {
  const db = getDb();
  if (!db || g.__swBucketOk) return;
  const { data } = await db.storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await db.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_MAIN, allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] });
    if (error && !/already exists/i.test(error.message)) throw new HttpError(500, `Photo storage is not available: ${error.message}`);
  }
  g.__swBucketOk = true;
}

async function putFile(path: string, buf: Buffer, type: string) {
  const db = getDb();
  if (!db) { memFiles.set(path, { buf, type }); return; }
  await ensureBucket();
  const { error } = await db.storage.from(BUCKET).upload(path, buf, { contentType: type, upsert: false, cacheControl: '31536000' });
  if (error) throw new HttpError(500, `The photo could not be stored: ${error.message}`);
}
async function dropFiles(paths: string[]) {
  const db = getDb();
  if (!db) { for (const p of paths) memFiles.delete(p); return; }
  await db.storage.from(BUCKET).remove(paths);
}
/** The bytes of a stored file (demo store, or a fallback when signed links are not available). */
export async function readFile(path: string): Promise<{ buf: Buffer; type: string } | null> {
  const db = getDb();
  if (!db) return memFiles.get(path) ?? null;
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) return null;
  return { buf: Buffer.from(await data.arrayBuffer()), type: data.type || 'image/jpeg' };
}

const fromRow = (r: Row): Omit<SitePhoto, 'url' | 'thumbUrl'> => ({
  id: r.id, projectId: r.project_id, fileName: r.file_name ?? null, caption: r.caption ?? null, section: r.section ?? null, source: r.source,
  takenAt: r.taken_at ?? null, uploadedAt: r.uploaded_at, uploadedByEmail: r.uploaded_by_email ?? null, uploadedById: r.uploaded_by_id ?? null,
  sizeBytes: r.size_bytes ?? null, width: r.width ?? null, height: r.height ?? null,
});

export async function listPhotos(projectId: string): Promise<SitePhoto[]> {
  const rows = await select(T, { eq: { project_id: projectId }, order: ['uploaded_at', 'desc'], limit: 2000 });
  const db = getDb();
  const local = (r: Row, size: 'full' | 'thumb') => `/api/projects/${encodeURIComponent(projectId)}/photos/${r.id}?size=${size}`;
  if (!db || !rows.length) return rows.map((r) => ({ ...fromRow(r), url: local(r, 'full'), thumbUrl: local(r, 'thumb') }));
  // one batch of signed links (valid 2 hours) for every full photo and thumbnail
  const paths = rows.flatMap((r) => [r.path, r.thumb_path ?? r.path]);
  const { data } = await db.storage.from(BUCKET).createSignedUrls([...new Set(paths)], 7200);
  const link = new Map((data ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
  return rows.map((r) => ({ ...fromRow(r), url: link.get(r.path) ?? local(r, 'full'), thumbUrl: link.get(r.thumb_path ?? r.path) ?? local(r, 'thumb') }));
}

export async function getPhotoRow(projectId: string, id: string): Promise<Row | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await select(T, { eq: { id, project_id: projectId }, limit: 1 });
  return r ?? null;
}

export interface NewPhoto { main: Buffer; thumb: Buffer | null; fileName: string; caption: string; section: string; source: 'camera' | 'gallery'; takenAt: string | null; width: number | null; height: number | null }
export async function savePhoto(u: { id: string; email: string }, projectId: string, p: NewPhoto): Promise<Omit<SitePhoto, 'url' | 'thumbUrl'>> {
  if (!p.main.length) throw new HttpError(400, 'The photo is empty.');
  if (p.main.length > MAX_MAIN) throw new HttpError(413, 'The photo is too large (more than 4 MB).');
  const type = imageType(p.main);
  if (!type) throw new HttpError(415, 'Only photos (JPEG, PNG or WebP) can be uploaded.');
  const tType = p.thumb && p.thumb.length <= MAX_THUMB ? imageType(p.thumb) : null;
  const id = randomUUID();
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // India date
  const path = `${projectId}/${day}/${id}.${ext(type)}`;
  const thumbPath = tType ? `${projectId}/${day}/${id}_thumb.${ext(tType)}` : null;
  await putFile(path, p.main, type);
  if (thumbPath && p.thumb) await putFile(thumbPath, p.thumb, tType!).catch(() => undefined);
  const row = {
    id, project_id: projectId, path, thumb_path: thumbPath, file_name: p.fileName.slice(0, 200) || null, caption: p.caption.slice(0, 500) || null,
    section: p.section.slice(0, 200) || null, source: p.source, taken_at: p.takenAt, uploaded_at: new Date().toISOString(),
    uploaded_by_id: u.id, uploaded_by_email: u.email, size_bytes: p.main.length, width: p.width, height: p.height,
  };
  try { await upsert(T, [row]); } catch (e) { await dropFiles([path, ...(thumbPath ? [thumbPath] : [])]).catch(() => undefined); throw e; }
  return fromRow(row);
}

export async function deletePhoto(r: Row) {
  await remove(T, { id: r.id });
  await dropFiles([r.path, ...(r.thumb_path ? [r.thumb_path] : [])]).catch(() => undefined);
}
