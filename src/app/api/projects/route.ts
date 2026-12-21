import { NextResponse } from 'next/server';
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { createProject } from '@/server/projectService';
import { checkNew, lockState, savePassword } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { cleanGroup, getGroups, getGroupTotals, setProjectGroup, withGroup } from '@/server/projectGroups';

export const GET = handler(async () => {
  const u = await requireUser({ module: 'projects' });
  const store = getStore();
  const [projects, summaries, lock, groups] = await Promise.all([store.listProjects(), store.activitySummaries(), lockState(u), getGroups()]);
  // A locked project shows its name and place, but no progress numbers, until its password is entered.
  // A project hidden from this account is left out completely.
  const shown = projects.filter((p) => lock.visible(p.id));
  const used = new Set(shown.map((p) => groups.byProject[p.id]).filter(Boolean));
  const groupTotals = await getGroupTotals(groups);
  return ok({ groupOrder: groups.order.filter((x) => used.has(x)), groupSeq: groups.seq, groupTotals, projects: shown.map((p) => withGroup(lock.decorate(p), groups)), summaries: summaries.filter((s) => lock.open(s.projectId)) });
});

export const POST = handler(async (req: Request) => {
  const u = await requireUser({ edit: true, module: 'projects' });
  const { projectPassword, siteGroup, ...fields } = await body<Record<string, unknown>>(req);
  const group = cleanGroup(siteGroup);
  // Every new project must have a password; check it before anything is created.
  if (typeof projectPassword !== 'string' || !projectPassword) throw new HttpError(400, 'Project password is required');
  checkNew(projectPassword);
  const wantsPassword = true;
  const created = await createProject(u, fields);
  const g = group ? (await setProjectGroup(created.project.id, group)).after : '';
  created.project = { ...created.project, siteGroup: g };
  const res = NextResponse.json({ ...created, project: { ...created.project, locked: wantsPassword, unlocked: true } }, { status: 201 });
  if (wantsPassword) {
    await savePassword(u, created.project.id, { newPassword: projectPassword }, res, { fresh: true });
    await getStore().addAudit([audit(u, { action: 'PROJECT_PASSWORD_SET', projectId: created.project.id, projectName: created.project.name, newValue: 'Project password set' })]);
  }
  return res;
});
