// Section weights and approval-milestone weights of a project with automatic (quantity-based) progress.
// Only Planning / Commissioning or an admin may change them; the project's activity weightage is then
// re-derived, so the dashboard, S-curves and reports follow at once.
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess, lockState } from '@/server/projectLock';
import { updateActivities } from '@/server/projectService';
import { getSetting, setSetting } from '@/server/db';
import { getStore, HttpError } from '@/server/store';
import { hasFullAccess } from '@/lib/access';
import { PROGRESS_MODEL_KEY, type ProgressModel } from '@/lib/qtyProgress';

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser({ module: 'projects' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  return ok({ progressModel: await getSetting<ProgressModel | null>(PROGRESS_MODEL_KEY(id), null) });
});

export const PUT = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ edit: true, module: 'projects' });
  const { id } = await ctx.params;
  await assertProjectAccess(u, id);
  if (!hasFullAccess(u) && u.role !== 'Admin') throw new HttpError(403, 'Only Planning, Commissioning or an admin can change the progress weights');
  const b = await body<{ sections?: unknown; sectionWeights?: Record<string, unknown>; milestoneWeights?: Record<string, unknown> }>(req);
  let cur = await getSetting<ProgressModel | null>(PROGRESS_MODEL_KEY(id), null);
  if (Array.isArray(b.sections)) {
    // Set up (or redefine) the sections of the model: [{ name, mode: 'quantity' | 'milestone', weight }]
    if (u.role !== 'Admin' && !hasFullAccess(u)) throw new HttpError(403, 'Only an admin or Planning can set up automatic progress');
    const secs = (b.sections as { name?: unknown; mode?: unknown; weight?: unknown }[]).slice(0, 30).map((s) => ({
      name: String(s.name ?? '').trim().slice(0, 120), mode: (s.mode === 'milestone' ? 'milestone' : 'quantity') as 'quantity' | 'milestone', weight: Math.max(0, Number(s.weight) || 0),
    })).filter((s) => s.name);
    if (!secs.length) throw new HttpError(400, 'Give at least one section');
    cur = { sections: secs, milestoneWeights: cur?.milestoneWeights ?? {} };
  }
  if (!cur) throw new HttpError(400, 'This project does not use automatic quantity-based progress');
  const num = (v: unknown, what: string) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1000) throw new HttpError(400, `${what} must be a number of 0 or more`);
    return Math.round(n * 10000) / 10000;
  };
  const sections = cur.sections.map((s) => (b.sectionWeights && s.name in b.sectionWeights ? { ...s, weight: num(b.sectionWeights[s.name], `Weight of ${s.name}`) } : s));
  if (!sections.some((s) => s.weight > 0)) throw new HttpError(400, 'At least one section needs a weight above 0');
  const milestoneWeights = { ...(cur.milestoneWeights ?? {}) };
  for (const [k, v] of Object.entries(b.milestoneWeights ?? {})) milestoneWeights[String(k).toUpperCase().slice(0, 40)] = num(v, `Weight of ${k}`);
  const next: ProgressModel = { ...cur, sections, milestoneWeights };
  await setSetting(PROGRESS_MODEL_KEY(id), next);
  const project = await getStore().getProject(id);
  await getStore().addAudit([audit(u, { action: 'PROGRESS_WEIGHTS_UPDATED', projectId: id, projectName: project?.name ?? id, fieldName: 'progressModel', oldValue: JSON.stringify(cur.sections.map((s) => [s.name, s.weight])), newValue: JSON.stringify(sections.map((s) => [s.name, s.weight])) })]);
  const r = await updateActivities(u, id, [], { action: 'edit' }); // re-derive weightage (and progress) from the new weights
  return ok({ ...r, project: (await lockState(u)).decorate(r.project) });
});
