import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { refitProject, sanitizeProjectInput, assertCodeFree } from '@/server/projectService';
import { assertProjectAccess, assertProjectVisible, checkPassword, forgetPassword, lockState } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { cleanGroup, getGroups, setProjectGroup, withGroup } from '@/server/projectGroups';
import { setManpowerSections } from '@/server/manpowerSections';
import { clientIp, enforce, LIMITS } from '@/server/rateLimit';
import { getSetting, remove } from '@/server/db';
import { isValidIso } from '@/lib/calendar';
import { APPROVED_KEY } from '@/lib/projectTypes';
import { PROGRESS_MODEL_KEY, type ProgressModel } from '@/lib/qtyProgress';

/** Expected COD fixed for a project (setting `cod.expected.<id>`, a date). */
const COD_KEY = (id: string) => `cod.expected.${id}`;
const fixedCod = async (id: string) => { const v = await getSetting<unknown>(COD_KEY(id), null); return typeof v === 'string' && isValidIso(v) ? { expectedCod: v } : {}; };

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser({ module: 'projects' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id); // 423 until the project password is entered
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) throw new HttpError(404, 'Project not found');
  const progressModel = await getSetting<ProgressModel | null>(PROGRESS_MODEL_KEY(id), null);
  return ok({ project: { ...withGroup((await lockState(u)).decorate(project), await getGroups()), ...(progressModel ? { progressModel } : {}), ...(await fixedCod(id)) }, activities: await store.listActivities(id) });
});

export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ edit: true, module: 'projects' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  const store = getStore();
  const prev = await store.getProject(id);
  if (!prev) throw new HttpError(404, 'Project not found');
  const input = await body<Record<string, unknown>>(req);
  const next = sanitizeProjectInput(input, prev);
  await assertCodeFree(next, { shareCode: input.shareCode, prevCode: prev.projectCode ?? '' });
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => k !== 'updatedAt' && String(next[k] ?? '') !== String(prev[k] ?? ''));
  if (changed.length) {
    await store.saveProject(next);
    await store.addAudit(changed.map((k) => audit(u, { action: 'PROJECT_UPDATED', projectId: id, projectName: next.name, fieldName: k, oldValue: String(prev[k] ?? ''), newValue: String(next[k] ?? '') })));
  }
  if ('siteGroup' in input) {
    const { before, after } = await setProjectGroup(id, cleanGroup(input.siteGroup));
    if (before !== after) await store.addAudit([audit(u, { action: 'PROJECT_UPDATED', projectId: id, projectName: next.name, fieldName: 'siteGroup', oldValue: before, newValue: after })]);
  }
  const groups = await getGroups();
  if (input.refit) {
    const r = await refitProject(u, id, input);
    return ok({ ...r, project: { ...withGroup((await lockState(u)).decorate(r.project), groups), ...(await fixedCod(id)) } });
  }
  return ok({ project: { ...withGroup((await lockState(u)).decorate(next), groups), ...(await fixedCod(id)) } });
});

/**
 * DELETE { password, declaration: true } -> deletes the project.
 * Always needs the project's password and the signed declaration, even for an Admin account.
 */
export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ admin: true });
  await enforce([LIMITS.deleteIp, clientIp(req)]);
  const { id } = await ctx.params;
  await assertProjectVisible(u, id);
  const store = getStore();
  const prev = await store.getProject(id);
  if (!prev) throw new HttpError(404, 'Project not found');
  const { password, declaration } = await body<{ password?: unknown; declaration?: unknown }>(req);
  if (declaration !== true) throw new HttpError(400, 'Tick the declaration to confirm the deletion');
  if (!(await checkPassword(id, password))) {
    await store.addAudit([audit(u, { action: 'PROJECT_DELETE_REFUSED', projectId: id, projectName: prev.name, newValue: 'Wrong project password' })]);
    throw new HttpError(403, 'Incorrect project password. The project was not deleted.');
  }
  await store.deleteProject(id);
  await forgetPassword(id);
  await setProjectGroup(id, '');
  await setManpowerSections(id, []);
  await remove('swelect_settings', { key: COD_KEY(id) });
  await remove('swelect_settings', { key: APPROVED_KEY(id) }); // a setting cannot be empty: the row goes
  await store.addAudit([audit(u, { action: 'PROJECT_DELETED', projectId: id, projectName: prev.name, newValue: `Deleted with project password and signed declaration by ${u.email}` })]);
  return ok({ ok: true });
});
