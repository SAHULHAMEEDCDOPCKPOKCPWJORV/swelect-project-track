// Site photos of a project: list (everyone who can open the project) and upload (site account only).
import { audit, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { canUploadPhotos, listPhotos, savePhoto } from '@/server/sitePhotos';
import { PHOTO_UPLOADER_EMAIL } from '@/lib/sitePhotos';

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser();
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  return ok({ photos: await listPhotos(id), canUpload: canUploadPhotos(u) });
});

/** multipart/form-data: photo (required), thumb, caption, section, source=camera|gallery, takenAt, width, height */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser();
  if (!canUploadPhotos(u)) throw new HttpError(403, `Only ${PHOTO_UPLOADER_EMAIL} can upload site photos.`);
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  let form: FormData;
  try { form = await req.formData(); } catch { throw new HttpError(400, 'No photo received.'); }
  const file = form.get('photo');
  if (!(file instanceof Blob)) throw new HttpError(400, 'No photo received.');
  const thumb = form.get('thumb');
  const str = (k: string) => String(form.get(k) ?? '').trim();
  const num = (k: string) => (Number.isFinite(Number(str(k))) && Number(str(k)) > 0 ? Math.round(Number(str(k))) : null);
  const takenAt = str('takenAt') && !Number.isNaN(Date.parse(str('takenAt'))) ? new Date(str('takenAt')).toISOString() : null;
  const photo = await savePhoto(u, id, {
    main: Buffer.from(await file.arrayBuffer()), thumb: thumb instanceof Blob ? Buffer.from(await thumb.arrayBuffer()) : null,
    fileName: (file as File).name ?? '', caption: str('caption'), section: str('section'), source: str('source') === 'camera' ? 'camera' : 'gallery',
    takenAt, width: num('width'), height: num('height'),
  });
  await store.addAudit([audit(u, { action: 'PHOTO_UPLOADED', projectId: id, projectName: project.name, section: photo.section, fieldName: 'photo',
    newValue: `Site photo ${photo.source === 'camera' ? 'taken with the camera' : 'uploaded'}${photo.caption ? `: ${photo.caption}` : ''} (${Math.round((photo.sizeBytes ?? 0) / 1024)} KB)` })]);
  return ok({ photo }, 201);
});
