// One site photo: the picture itself (demo store / fallback) and delete.
import { audit, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { deletePhoto, getPhotoRow, readFile } from '@/server/sitePhotos';
import { canUploadPhotos } from '@/lib/sitePhotos';
import { isActualsOnly, isViewOnly } from '@/lib/types';

type Ctx = { params: Promise<{ id: string; photoId: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser();
  const { id, photoId } = await ctx.params;
  await assertProjectAccess(u, id);
  const r = await getPhotoRow(id, photoId);
  if (!r) throw new HttpError(404, 'Photo not found');
  const thumb = new URL(req.url).searchParams.get('size') === 'thumb' && r.thumb_path;
  const f = await readFile(thumb ? r.thumb_path : r.path);
  if (!f) throw new HttpError(404, 'Photo file not found');
  return new Response(new Uint8Array(f.buf), { headers: { 'Content-Type': f.type, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
});

/** The site account may delete its own photos; the planning admin (plan@) may delete any. */
export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser();
  const { id, photoId } = await ctx.params;
  await assertProjectAccess(u, id);
  const r = await getPhotoRow(id, photoId);
  if (!r) throw new HttpError(404, 'Photo not found');
  const own = canUploadPhotos(u) && r.uploaded_by_id === u.id;
  const planner = u.role === 'Admin' && !isActualsOnly(u) && !isViewOnly(u);
  if (!own && !planner) throw new HttpError(403, 'You can only delete photos you uploaded.');
  await deletePhoto(r);
  const project = await getStore().getProject(id);
  await getStore().addAudit([audit(u, { action: 'PHOTO_DELETED', projectId: id, projectName: project?.name ?? null, section: r.section ?? null, fieldName: 'photo',
    oldValue: `Site photo of ${String(r.uploaded_at).slice(0, 10)} by ${r.uploaded_by_email ?? 'unknown'}${r.caption ? `: ${r.caption}` : ''}`, newValue: 'Deleted' })]);
  return ok({ ok: true });
});
