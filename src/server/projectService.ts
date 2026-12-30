import { randomBytes } from 'node:crypto';
import type { Activity, AuditLog, Project, SessionUser } from '@/lib/types';
import { ACTUAL_FIELDS, isActualsOnly } from '@/lib/types';
import { WorkCalendar, addDays, diffDays, isValidIso, todayIso, fmt } from '@/lib/calendar';
import { CUSTOM_SECTION, PO_SECTION, PO_SPAN_DAYS, templateActivities } from '@/lib/master';
import { activityKey, analyzeProject, computeWeights, firstStart, generateFromMaster, isPlanned, lastEnd, renumberBySection, withDerivedFields } from '@/lib/schedule';
import { getStore, HttpError } from './store';
import { getSetting, setSetting } from './db';
import { PROGRESS_MODEL_KEY, activityPct, applyProgressModel, isNA, isQtyNA, sectionOf, totalQty, type ProgressModel, linkQtyPct, pctFromQty } from '@/lib/qtyProgress';
import { audit } from './auth';
import { canSeeActivity, hasFullAccess } from '@/lib/access';
import { activitiesFromRows, assertApproved, assertCanCreate, cleanRows } from './projectTypes';
import { APPROVED_KEY, PLAIN_DAYS, planDates, type ApprovedSchedule } from '@/lib/projectTypes';

export async function calendar() {
  const hs = await getStore().listHolidays();
  return new WorkCalendar(hs);
}

const str = (v: unknown, max = 300) => (v == null ? '' : String(v).slice(0, max).trim());

/**
 * A Project ID belongs to one project, unless the user ticks "Same Project ID as another project" (shareCode):
 * then several projects may carry the same ID. Keeping an unchanged ID on an edit is always allowed.
 */
export async function assertCodeFree(p: Project, opts: { shareCode?: unknown; prevCode?: string } = {}) {
  if (!p.projectCode) return;
  if (opts.prevCode != null && opts.prevCode.toUpperCase() === p.projectCode) return;
  if (opts.shareCode === true || opts.shareCode === 'true') return;
  const other = (await getStore().listProjects()).find((x) => x.id !== p.id && (x.projectCode ?? '').toUpperCase() === p.projectCode);
  if (other) throw new HttpError(409, `Project ID ${p.projectCode} is already used by "${other.name}". Tick "Same Project ID as another project" to use it for this project too.`);
}

export function sanitizeProjectInput(b: Record<string, unknown>, prev?: Project): Project {
  const name = str(b.name ?? prev?.name, 200);
  if (!name) throw new HttpError(400, 'Project name is required');
  const start = (b.plannedStartDate ?? prev?.plannedStartDate) as string;
  if (!isValidIso(start)) throw new HttpError(400, 'Planned start date must be YYYY-MM-DD');
  const cap = Number(b.capacityMw ?? prev?.capacityMw ?? 0);
  if (!Number.isFinite(cap) || cap < 0) throw new HttpError(400, 'Capacity must be a positive number');
  const opt = (k: keyof Project) => {
    const v = b[k as string] !== undefined ? b[k as string] : prev?.[k];
    return v == null || v === '' ? null : isValidIso(v) ? (v as string) : (() => { throw new HttpError(400, `${String(k)} must be YYYY-MM-DD`); })();
  };
  return {
    id: prev?.id ?? `PRJ-${randomBytes(4).toString('hex').toUpperCase()}`,
    name,
    projectCode: str(b.projectCode ?? prev?.projectCode, 30).toUpperCase().replace(/\s+/g, ''),
    capacityMw: cap,
    projectType: str(b.projectType ?? prev?.projectType ?? 'Solar EPC', 40) || 'Solar EPC',
    state: str(b.state ?? prev?.state, 80),
    district: str(b.district ?? prev?.district, 80),
    village: str(b.village ?? prev?.village, 120),
    plannedStartDate: start,
    plannedEndDate: prev?.plannedEndDate ?? start,
    actualStartDate: opt('actualStartDate'),
    actualEndDate: opt('actualEndDate'),
    description: str(b.description ?? prev?.description, 2000),
    status: str(b.status ?? prev?.status ?? 'In Progress', 40) || 'In Progress',
    createdAt: prev?.createdAt,
  };
}

/**
 * Stretch or compress the plan so it finishes in about `targetWd` working days from `start`, keeping its shape:
 * every planned start and finish moves in proportion; durations are the working days between the new dates.
 * Actual dates and progress are not touched.
 */
export function fitSchedule(acts: Activity[], cal: WorkCalendar, start: string, targetWd: number): Activity[] {
  if (!acts.some(isPlanned)) return acts;
  const s0 = firstStart(acts, start);
  const e0 = lastEnd(acts, start);
  const cur = Math.max(1, diffDays(s0, e0));
  const want = Math.max(1, diffDays(start, cal.finishFrom(start, Math.max(1, targetWd))));
  const f = want / cur;
  const out = acts.map((a) => {
    if (!isPlanned(a)) return a; // no planned dates yet: nothing to move
    const ps = cal.nextWorking(addDays(start, Math.round(diffDays(s0, a.plannedStartDate) * f)));
    const pe = a.isMilestone ? ps : (() => { const e = addDays(start, Math.round(diffDays(s0, a.plannedEndDate) * f)); return e < ps ? ps : e; })();
    return { ...a, plannedStartDate: ps, plannedEndDate: pe, plannedDuration: a.isMilestone ? 0 : cal.countWorking(ps, pe) };
  });
  // Weightage stays as it is (frozen); a schedule without weightage gets weights from durations.
  if (out.some((a) => Number(a.weightage) > 0)) return out;
  const w = computeWeights(out);
  return out.map((a, i) => ({ ...a, weightage: w[i] }));
}

const targetOf = (input: Record<string, unknown>) => {
  const n = Math.round(Number(input.plannedDuration));
  return Number.isFinite(n) && n >= 5 && n <= 3000 ? n : null;
};

/** Re-plan an existing project's planned dates to a new start and/or total duration. */
export async function refitProject(u: SessionUser, projectId: string, input: Record<string, unknown>) {
  if (!hasFullAccess(u)) throw new HttpError(403, 'Only Planning (PLAN) or Commissioning (COMM) can re-plan the whole schedule');
  const store = getStore();
  const project = await store.getProject(projectId);
  if (!project) throw new HttpError(404, 'Project not found');
  const cal = await calendar();
  let acts = await store.listActivities(projectId);
  // A project with no activities gets the standard master schedule again.
  if (!acts.length) acts = generateFromMaster(projectId, project.plannedStartDate, cal, u.email);
  const target = targetOf(input) ?? cal.countWorking(project.plannedStartDate, project.plannedEndDate);
  let list = fitSchedule(acts, cal, project.plannedStartDate, target);
  list = withDerivedFields(list, analyzeProject(list, cal, todayIso())).map((a) => ({ ...a, updatedBy: u.email }));
  await store.upsertActivities(list);
  const next: Project = { ...project, plannedEndDate: lastEnd(list, project.plannedEndDate) };
  await store.saveProject(next);
  await store.addAudit([audit(u, { action: 'RESCHEDULED', projectId, projectName: project.name, newValue: `Schedule fitted to ${target} working days: ${project.plannedStartDate} → ${next.plannedEndDate}` })]);
  return { project: next, activities: list };
}

export async function createProject(u: SessionUser, input: Record<string, unknown>) {
  const store = getStore();
  const p = sanitizeProjectInput(input);
  await assertCodeFree(p, { shareCode: input.shareCode });
  const cal = await calendar();
  const includePo = input.includePo === true || input.includePo === 'true';
  // Made from a project type on the Create page: its own activities, durations and quantities.
  const fromType = input.schedule !== undefined;
  if (fromType) assertCanCreate(u);
  const rows = fromType ? cleanRows(input.schedule) : null;
  // PDF templates count every day, so that their dates stay as printed; the standard schedule leaves out the holidays.
  const plain = input.plainDays === true, planCal = plain ? PLAIN_DAYS : cal;
  assertApproved(input, rows, p.plannedStartDate, planCal);
  let acts = rows ? activitiesFromRows(p.id, rows, p.plannedStartDate, planCal, u.email, cal) : generateFromMaster(p.id, p.plannedStartDate, cal, u.email, includePo);
  const target = fromType ? null : targetOf(input);
  if (target) acts = fitSchedule(acts, cal, p.plannedStartDate, target).map((a) => ({ ...a, baselineStartDate: a.plannedStartDate, baselineEndDate: a.plannedEndDate }));
  p.plannedEndDate = acts.map((a) => a.plannedEndDate).sort().pop()!;
  if (rows) {
    const kept = rows.filter((r) => r.on), plan = planDates(rows, p.plannedStartDate, planCal);
    const copy: ApprovedSchedule = {
      plain,
      at: new Date().toISOString(), by: u.email, type: String(input.scheduleName ?? '').slice(0, 120), start: p.plannedStartDate, finish: p.plannedEndDate, rows,
      dates: kept.map((r) => [r.key, plan.dates.get(r.key)!.start, plan.dates.get(r.key)!.end]),
    };
    await setSetting(APPROVED_KEY(p.id), copy);
  }
  await store.saveProject(p);
  await store.upsertActivities(acts);
  await store.addAudit([audit(u, { action: 'PROJECT_CREATED', projectId: p.id, projectName: p.name, newValue: `${p.capacityMw} MW, ${acts.length} activities${fromType ? ` (project type: ${String(input.scheduleName ?? '').slice(0, 120)})` : includePo ? ' (PO section on)' : ''}, ${p.plannedStartDate} → ${p.plannedEndDate}` })]);
  return { project: p, activities: acts };
}

/** Does the project have the PO section? */
export const hasPoSection = (acts: Pick<Activity, 'section'>[]) => acts.some((a) => a.section === PO_SECTION);

/**
 * Switch the PO section on or off for an existing project.
 *  - On: the PO section activities (Project Initiation & Planning, 14) become S.No 1-14 (every other S.No moves
 *    down by 14) and are planned to finish just
 *    before the current schedule starts, so no existing date moves. The project start moves earlier to match.
 *  - Off: the PO activities are removed and S.No closes up. Refused while any PO activity has progress or actual dates.
 * Weightages: the existing weights are scaled so that, with the PO weights, the total stays 100.
 */
export async function setPoSection(u: SessionUser, projectId: string, enabled: boolean) {
  if (!hasFullAccess(u)) throw new HttpError(403, 'Only Planning (PLAN) or Commissioning (COMM) can change the project sections');
  const store = getStore();
  const project = await store.getProject(projectId);
  if (!project) throw new HttpError(404, 'Project not found');
  const cal = await calendar();
  const acts = (await store.listActivities(projectId)).sort((a, b) => a.sNo - b.sNo);
  const has = hasPoSection(acts);
  if (has === enabled) return { project, activities: acts, changed: false };
  let list: Activity[];
  let next: Project = project;
  let deleteKeys: string[] = [];
  if (enabled) {
    const first = firstStart(acts, project.plannedStartDate);
    const poStart = addDays(first, -PO_SPAN_DAYS);
    const po = templateActivities(true).filter((m) => m.optional);
    const taken = new Set(acts.map((a) => a.activityId));
    const poActs: Activity[] = po.map((m, i) => {
      const ps = cal.nextWorking(addDays(poStart, m.startDay));
      const pe = m.isMilestone ? ps : addDays(poStart, m.finishDay) < ps ? ps : addDays(poStart, m.finishDay);
      const id = taken.has(m.activityId) ? `${m.activityId}-${i + 1}` : m.activityId;
      return {
        id: activityKey(projectId, id), projectId, sNo: i + 1, activityId: id, activityName: m.name, section: m.section, department: m.department,
        plannedDuration: m.isMilestone ? 0 : cal.countWorking(ps, pe), plannedStartDate: ps, plannedEndDate: pe, baselineStartDate: ps, baselineEndDate: pe,
        actualDuration: null, actualStartDate: null, actualEndDate: null, progressPercent: 0, weightage: 0, isMilestone: m.isMilestone,
        delayDays: 0, delayLabel: '0', status: 'Not Started', remarks: '', incharge: '', delayReason: '', updatedBy: u.email,
      };
    });
    // PO weight = its share of planned working days; existing weights keep their proportions in the rest.
    const durOf = (l: Activity[]) => l.reduce((x, a) => x + (a.isMilestone ? 0 : Math.max(0, a.plannedDuration)), 0);
    const poShare = (durOf(poActs) / Math.max(1, durOf(poActs) + durOf(acts))) * 100;
    const curSum = acts.reduce((x, a) => x + Math.max(0, Number(a.weightage) || 0), 0);
    const poW = computeWeights(poActs).map((w) => (w * poShare) / 100);
    const shifted = acts.map((a) => ({ ...a, sNo: a.sNo + po.length, weightage: curSum > 0 ? (Math.max(0, Number(a.weightage) || 0) / curSum) * (100 - poShare) : a.weightage, updatedBy: u.email }));
    list = [...poActs.map((a, i) => ({ ...a, weightage: poW[i] })), ...shifted];
    next = { ...project, plannedStartDate: poActs.map((a) => a.plannedStartDate).sort()[0] < project.plannedStartDate ? poActs.map((a) => a.plannedStartDate).sort()[0] : project.plannedStartDate };
  } else {
    const po = acts.filter((a) => a.section === PO_SECTION);
    const used = po.filter((a) => Number(a.progressPercent) > 0 || a.actualStartDate || a.actualEndDate);
    if (used.length) throw new HttpError(409, `The PO section has progress or actual dates (${used.map((a) => a.activityId).join(', ')}). Clear them first.`);
    const rest = acts.filter((a) => a.section !== PO_SECTION);
    const restSum = rest.reduce((x, a) => x + Math.max(0, Number(a.weightage) || 0), 0);
    list = rest.map((a, i) => ({ ...a, sNo: i + 1, weightage: restSum > 0 ? (Math.max(0, Number(a.weightage) || 0) / restSum) * 100 : a.weightage, updatedBy: u.email }));
    deleteKeys = po.map((a) => a.id);
    const first = firstStart(list, project.plannedStartDate);
    next = { ...project, plannedStartDate: first > project.plannedStartDate ? first : project.plannedStartDate };
  }
  list = withDerivedFields(list, analyzeProject(list, cal, todayIso()));
  if (deleteKeys.length) await store.deleteActivities(deleteKeys);
  await store.upsertActivities(list);
  if (JSON.stringify(next) !== JSON.stringify(project)) await store.saveProject(next);
  await store.addAudit([audit(u, { action: enabled ? 'PO_SECTION_ADDED' : 'PO_SECTION_REMOVED', projectId, projectName: project.name, newValue: enabled ? `PO section added as section 1 (${list.filter((a) => a.section === PO_SECTION).length} activities); S.No renumbered` : 'PO section removed; S.No renumbered' })]);
  return { project: next, activities: list.sort((a, b) => a.sNo - b.sNo), changed: true };
}

const EDITABLE = [
  'activityName', 'section', 'department', 'plannedDuration', 'plannedStartDate', 'plannedEndDate',
  'actualStartDate', 'actualEndDate', 'progressPercent', 'status', 'remarks', 'isMilestone', 'incharge', 'delayReason', 'inchargePerf', 'quantity', 'uom', 'bomQty', 'bomUom', 'scmStatus', 'completedQty', 'approvedOn', 'notApplicable',
] as const;
type Editable = (typeof EDITABLE)[number];

function cleanField(k: Editable, v: unknown): unknown {
  switch (k) {
    case 'plannedStartDate':
    case 'plannedEndDate':
      if (v == null || v === '') return null; // not planned yet (e.g. "NA" in the client's schedule)
      if (!isValidIso(v)) throw new HttpError(400, `${k} must be a valid date`);
      return v;
    case 'actualStartDate':
    case 'actualEndDate':
      if (v == null || v === '') return null;
      if (!isValidIso(v)) throw new HttpError(400, `${k} must be a valid date`);
      return v;
    case 'plannedDuration': {
      const n = Math.ceil(Number(v) - 1e-9); // part days count as a full day (5.4 -> 6)
      if (!Number.isFinite(n) || n < 0 || n > 2000) throw new HttpError(400, 'Duration must be 0–2000 working days');
      return n;
    }
    case 'progressPercent': {
      const n = Math.round(Number(v) * 10) / 10;
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new HttpError(400, 'Progress must be 0–100');
      return n;
    }
    case 'inchargePerf': {
      if (v == null || v === '') return null; // empty = automatic (completed 100%, else 0%)
      const n = Math.round(Number(v) * 10) / 10;
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new HttpError(400, 'Incharge performance must be 0–100');
      return n;
    }
    case 'bomQty':
    case 'completedQty':
    case 'quantity': {
      if (v == null || v === '' || /^\s*(n\/?a|-|—)\s*$/i.test(String(v))) return null; // no quantity (NA)
      const n = Number(String(v).replace(/,/g, ''));
      if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new HttpError(400, 'Quantity must be a number of 0 or more');
      return Math.round(n * 1000) / 1000;
    }
    case 'approvedOn': {
      if (v == null || v === '') return null; // not approved yet
      if (!isValidIso(v)) throw new HttpError(400, 'Approval date must be a valid date');
      if ((v as string) > todayIso()) throw new HttpError(400, 'Approval date cannot be in the future: enter it once the final approval is officially received');
      return v;
    }
    case 'uom':
    case 'bomUom':
      return str(v, 20);
    case 'scmStatus':
      return str(v, 200);
    case 'isMilestone':
    case 'notApplicable':
      return !!v;
    case 'status':
      return v === 'On Hold' ? 'On Hold' : 'Active';
    default:
      return str(v, k === 'remarks' || k === 'delayReason' ? 1000 : 200);
  }
}

export type ActivityPatch = Partial<Record<Editable, unknown>> & { activityId: string; insertAfter?: string };

/** Apply edits (and new custom activities), recompute derived fields, persist, write audit trail. */
export async function updateActivities(
  u: SessionUser,
  projectId: string,
  patches: ActivityPatch[],
  opts: { action?: 'edit' | 'import' | 'reschedule' | 'rebaseline'; deleteIds?: string[] } = {},
) {
  const store = getStore();
  // Load project, holidays and activities at the same time (one database round trip instead of three).
  const [project, cal, current, pm] = await Promise.all([store.getProject(projectId), calendar(), store.listActivities(projectId), getSetting<ProgressModel | null>(PROGRESS_MODEL_KEY(projectId), null)]);
  if (!project) throw new HttpError(404, 'Project not found');
  // Automatic progress (progress model): Progress % comes only from completed ÷ total quantity or the approval date.
  const PM_MSG = 'Progress % of this activity is set automatically: approval milestones follow Approved / Not approved.';
  const canRevise = hasFullAccess(u) || u.role === 'Admin' || !!u.canApprove;
  const today = todayIso();
  const byId = new Map(current.map((a) => [a.activityId, { ...a }]));
  const logs: AuditLog[] = [];
  const touched = new Set<string>();
  const action = opts.action ?? 'edit';
  const actLabel = action === 'import' ? 'SCHEDULE_IMPORTED' : 'ACTIVITY_UPDATED';
  const full = hasFullAccess(u);
  if (!full && (action === 'reschedule' || action === 'rebaseline')) throw new HttpError(403, 'Only Planning (PLAN) or Commissioning (COMM) can re-plan the whole schedule');
  const actualsOnly = isActualsOnly(u);
  const NOPE = 'Invalid: this account can only enter actual dates, actual duration, progress %, status, incharge and delay reason.';
  if (actualsOnly && (action !== 'edit' || (opts.deleteIds?.length ?? 0) > 0)) throw new HttpError(403, NOPE);

  for (const p0 of patches ?? []) {
    const aid = str(p0.activityId, 40).toUpperCase();
    if (!aid) continue;
    let a = byId.get(aid);
    // NA typed in Progress %: the activity is not applicable (left out of all progress). A number makes it applicable again.
    const p: ActivityPatch = { ...p0 };
    if ('progressPercent' in p && isNA(p.progressPercent)) { delete p.progressPercent; p.notApplicable = true; }
    else if ('progressPercent' in p && !('notApplicable' in p) && a?.notApplicable && p.progressPercent !== '' && p.progressPercent != null) p.notApplicable = false;
    if (a && !canSeeActivity(u, a)) throw new HttpError(403, `${aid} belongs to ${a.department}. You can only edit ${u.department} activities.`);
    if (!a && actualsOnly) throw new HttpError(403, NOPE); // cannot add activities
    if (!a) {
      const name = str(p.activityName, 200);
      if (!name) throw new HttpError(400, `New activity ${aid} needs a name`);
      const start = isValidIso(p.plannedStartDate) ? (p.plannedStartDate as string) : project.plannedStartDate;
      const dur = p.plannedDuration == null ? 1 : (cleanField('plannedDuration', p.plannedDuration) as number);
      a = {
        id: activityKey(projectId, aid), projectId, sNo: Math.max(0, ...[...byId.values()].map((x) => x.sNo)) + 1, activityId: aid,
        activityName: name, section: str(p.section, 120) || CUSTOM_SECTION, department: full ? str(p.department, 10) || u.department : u.department,
        plannedDuration: dur, plannedStartDate: start, plannedEndDate: dur > 0 ? cal.finishFrom(start, dur) : start,
        baselineStartDate: null, baselineEndDate: null, actualDuration: null, actualStartDate: null, actualEndDate: null,
        progressPercent: 0, weightage: 0, isMilestone: dur === 0, delayDays: 0, delayLabel: '0', status: 'Not Started', remarks: '', incharge: '', delayReason: '',
      };
      a.baselineStartDate = a.plannedStartDate;
      a.baselineEndDate = a.plannedEndDate;
      byId.set(aid, a);
      touched.add(aid);
      logs.push(audit(u, { action: 'ACTIVITY_ADDED', projectId, projectName: project.name, activityId: aid, activityName: name, section: a.section, newValue: `${a.plannedStartDate} → ${a.plannedEndDate}` }));
    }
    const wasApproved = a.approvedOn ?? null;
    const pctBefore = Number(a.progressPercent), qtyBefore = a.completedQty ?? null, totalBefore = a.quantity ?? null;
    for (const k of EDITABLE) {
      if (!(k in p) || k === ('activityId' as string)) continue;
      if (actualsOnly && !(ACTUAL_FIELDS as readonly string[]).includes(k)) {
        // planned dates, durations, names, status...: unchanged values (whole rows sent back) are fine, changes are refused
        const cur = (a as unknown as Record<string, unknown>)[k];
        const nv0 = cleanField(k, p[k]);
        if (k === 'status') { if ((nv0 === 'On Hold') !== (cur === 'On Hold')) throw new HttpError(403, NOPE); continue; } // only hold on/off is a status change
        if ((cur ?? null) === (nv0 ?? null) || String(cur ?? '') === String(nv0 ?? '')) continue;
        throw new HttpError(403, NOPE);
      }
      if (!full && k === 'department') continue; // department staff cannot move activities to another department
      if (pm && k === 'progressPercent') {
        // Quantity sections take a typed Progress % too (NA rows always; rows with quantities: it sets the completed quantity).
        // Approval milestones only follow Approved / Not approved.
        if (sectionOf(pm, String('section' in p ? p.section : a.section))?.mode !== 'quantity') {
          if (action === 'import') continue; // an imported sheet's % is ignored: quantities decide
          if (Number(p[k]) !== Number(a.progressPercent)) throw new HttpError(400, `${aid}: ${PM_MSG}`);
          continue;
        }
      }
      if (pm && k === 'completedQty') {
        // "NA" in Completed Qty: the row is not quantity based any more (Progress % entered directly); a number undoes it.
        const na = isNA(p[k]);
        if (na !== !!a.qtyNa) {
          logs.push(audit(u, { action: actLabel, projectId, projectName: project.name, activityId: aid, activityName: a.activityName, section: a.section, fieldName: 'completedQty', oldValue: a.qtyNa ? 'NA' : a.completedQty == null ? null : String(a.completedQty), newValue: na ? 'NA' : String(p[k] ?? '') }));
          a.qtyNa = na;
          touched.add(aid);
        }
        if (na) { if (a.completedQty != null) a.completedQty = null; continue; }
      }
      const nv = cleanField(k, p[k]);
      if (pm && k === 'quantity' && String(nv ?? '') !== String(a.quantity ?? '') && !canRevise) throw new HttpError(403, `${aid}: only Planning, Commissioning or an approver can revise the total quantity`);
      if (k === 'status') {
        const wasHold = a.status === 'On Hold';
        if (nv === 'On Hold' && !wasHold) {
          logs.push(audit(u, { action: 'HOLD_APPLIED', projectId, projectName: project.name, activityId: aid, activityName: a.activityName, section: a.section, fieldName: 'status', oldValue: String(a.status), newValue: 'On Hold' }));
          a.status = 'On Hold';
          touched.add(aid);
        } else if (nv !== 'On Hold' && wasHold) {
          logs.push(audit(u, { action: 'HOLD_RELEASED', projectId, projectName: project.name, activityId: aid, activityName: a.activityName, section: a.section, fieldName: 'status', oldValue: 'On Hold', newValue: 'Released' }));
          a.status = 'Not Started';
          touched.add(aid);
        }
        continue;
      }
      const ov = (a as unknown as Record<string, unknown>)[k];
      if ((ov ?? null) === (nv ?? null) || String(ov ?? '') === String(nv ?? '')) continue;
      (a as unknown as Record<string, unknown>)[k] = nv;
      touched.add(aid);
      logs.push(audit(u, { action: actLabel, projectId, projectName: project.name, activityId: aid, activityName: a.activityName, section: a.section, fieldName: k, oldValue: ov == null ? null : String(ov), newValue: nv == null ? null : String(nv) }));
    }
    // Completed Qty and Progress % go together: whichever was changed sets the other (a changed quantity wins over a % sent with it).
    if (!pm || sectionOf(pm, a.section)?.mode === 'quantity') {
      const qtyChanged = 'completedQty' in p && !isNA(p.completedQty) && (a.completedQty ?? null) !== qtyBefore;
      const pctChanged = 'progressPercent' in p && Number(a.progressPercent) !== pctBefore;
      const t = totalQty(a);
      const agree = t != null && Math.abs(pctFromQty(t, a.completedQty) - Number(a.progressPercent)) < 0.0501;
      const link = qtyChanged ? (pctChanged && agree ? {} : linkQtyPct(a, 'completedQty')) : pctChanged ? linkQtyPct(a, 'progressPercent') : (a.quantity ?? null) !== totalBefore ? linkQtyPct(a, 'quantity') : {};
      for (const [k, nv] of Object.entries(link) as ['completedQty' | 'progressPercent', number][]) {
        const ov = a[k];
        if (ov != null && Number(ov) === nv) continue;
        if (pm && k === 'progressPercent') continue; // set (and recorded) with the progress model below
        a[k] = nv;
        touched.add(aid);
        const l = logs.find((x) => x.activityId === aid && x.fieldName === k); // changed by hand and corrected: one entry
        if (l) l.newValue = String(nv);
        else logs.push(audit(u, { action: actLabel, projectId, projectName: project.name, activityId: aid, activityName: a.activityName, section: a.section, fieldName: k, oldValue: ov == null ? null : String(ov), newValue: String(nv) }));
      }
    }
    if (pm) {
      const sec = sectionOf(pm, a.section);
      if (sec?.mode === 'quantity') {
        // Rows with quantities always follow completed ÷ total (a typed Progress % has set the completed quantity above).
        const wasManual = !!a.pctManual;
        if (wasManual && !isQtyNA(a) && ('progressPercent' in p || 'completedQty' in p || (p as Record<string, unknown>).pctManual === false)) a.pctManual = false;
        if (!!a.pctManual !== wasManual) {
          logs.push(audit(u, { action: actLabel, projectId, projectName: project.name, activityId: aid, activityName: a.activityName, section: a.section, fieldName: 'progressMode', oldValue: wasManual ? 'manual %' : 'from quantity', newValue: a.pctManual ? 'manual %' : 'from quantity' }));
          touched.add(aid);
        }
      }
      if (sec?.mode === 'quantity' && a.completedQty != null && Number(a.completedQty) > 0) {
        const t = totalQty(a);
        if (t == null) throw new HttpError(400, `${aid}: enter the total quantity before the completed quantity`);
        if (Number(a.completedQty) > t + 1e-9) throw new HttpError(400, `${aid}: completed quantity ${a.completedQty} is more than the total ${t}${a.uom ? ` ${a.uom}` : ''}. The total has to be revised first (Planning, Commissioning or an approver).`);
      }
      if (sec) {
        const pct = activityPct(a, sec.mode) ?? 0;
        if (pct !== Number(a.progressPercent)) {
          logs.push(audit(u, { action: actLabel, projectId, projectName: project.name, activityId: aid, activityName: a.activityName, section: a.section, fieldName: 'progressPercent', oldValue: String(a.progressPercent), newValue: String(pct) }));
          a.progressPercent = pct;
          touched.add(aid);
        }
        if (sec.mode === 'milestone' && a.approvedOn && !a.actualEndDate) { a.actualEndDate = a.approvedOn; touched.add(aid); }
        // Marked "Not approved" again: the actual end that the approval filled in goes with it.
        if (sec.mode === 'milestone' && !a.approvedOn && wasApproved && a.actualEndDate === wasApproved) { a.actualEndDate = null; touched.add(aid); }
      }
    }
    if (action === 'import' && (p as Record<string, unknown>).actualDuration != null && Number((p as Record<string, unknown>).actualDuration) !== a.actualDuration) touched.add(aid);
    // Excel import keeps the sheet's row order.
    const so = (p as Record<string, unknown>).sNo;
    if (action === 'import' && so != null) {
      const n = Math.round(Number(so));
      if (Number.isFinite(n) && n > 0 && a.sNo !== n) { a.sNo = n; touched.add(aid); }
    }
    // Keep planned dates consistent with duration
    if (touched.has(aid)) {
      // A date that was changed never moves the other date: changing the planned start keeps the planned end,
      // changing the planned end keeps the planned start, and the duration is recounted from the two dates.
      // Only typing a new duration moves the planned end (the start stays).
      if ('plannedDuration' in p && !('plannedEndDate' in p) && isValidIso(a.plannedStartDate)) {
        a.plannedEndDate = a.isMilestone || a.plannedDuration === 0 ? a.plannedStartDate : cal.finishFrom(a.plannedStartDate, a.plannedDuration);
      } else if ('plannedStartDate' in p && !('plannedEndDate' in p) && a.isMilestone) {
        a.plannedEndDate = a.plannedStartDate;
      }
      if (('plannedStartDate' in p || 'plannedEndDate' in p) && isValidIso(a.plannedStartDate) && isValidIso(a.plannedEndDate) && a.plannedEndDate < a.plannedStartDate) {
        throw new HttpError(400, `${aid}: planned end ${fmt(a.plannedEndDate)} is before planned start ${fmt(a.plannedStartDate)}. The other date is not moved automatically: change it too.`);
      }
      // Dates decide the duration: working days from start to finish, both included. Sundays count;
      // only holidays are left out. (An imported sheet's own duration number is not kept.)
      if (a.isMilestone) a.plannedDuration = 0;
      else if (isValidIso(a.plannedStartDate) && isValidIso(a.plannedEndDate) && a.plannedEndDate >= a.plannedStartDate) a.plannedDuration = cal.countWorking(a.plannedStartDate, a.plannedEndDate);
      else if (!isValidIso(a.plannedStartDate) || !isValidIso(a.plannedEndDate)) a.plannedDuration = 0; // no planned dates: no duration yet
      // Progress ↔ actual dates
      // Progress % is only what the user enters: an Actual End Date never changes it, and changing the
      // progress never clears an Actual End Date that was entered.
      if (a.progressPercent >= 100 && !a.actualEndDate) a.actualEndDate = today;
      // The Actual Start Date is only what the user enters: neither an Actual End Date nor a Progress % fills it in.
      if (a.actualStartDate && a.actualEndDate && a.actualEndDate < a.actualStartDate) throw new HttpError(400, `${aid}: actual finish is before actual start`);
      a.actualDuration = a.actualStartDate && a.actualEndDate ? cal.countWorking(a.actualStartDate, a.actualEndDate) : null;
      a.updatedBy = u.email;
    }
  }

  // Changing an actual start or end date never changes the dates of other activities (user, 17-12-2026).

  let list = [...byId.values()];
  const deleteIds = (opts.deleteIds ?? []).map((x) => str(x, 40).toUpperCase()).filter((x) => byId.has(x));
  for (const d of deleteIds) if (!canSeeActivity(u, byId.get(d)!)) throw new HttpError(403, `${d} belongs to another department`);
  if (deleteIds.length) {
    list = list.filter((a) => !deleteIds.includes(a.activityId));
    for (const d of deleteIds) logs.push(audit(u, { action: 'ACTIVITY_DELETED', projectId, projectName: project.name, activityId: d, activityName: byId.get(d)!.activityName, section: byId.get(d)!.section }));
  }

  // S.No follows the sections: an added activity, or one moved to another section, comes right after the last
  // activity of its section and the S.Nos below move down by one; a deleted activity closes its gap.
  if (action === 'edit') {
    const before = new Map(current.map((a) => [a.activityId, a.section]));
    const moved = new Set(list.filter((a) => before.get(a.activityId) !== a.section).map((a) => a.activityId));
    if (moved.size || deleteIds.length) {
      const after = new Map((patches ?? []).filter((p) => p && typeof p.insertAfter === 'string' && p.insertAfter).map((p) => [str(p.activityId, 40).toUpperCase(), str(p.insertAfter, 40).toUpperCase()]));
      for (const a of renumberBySection(list, moved, after)) { touched.add(a.activityId); a.updatedBy = u.email; }
      list = list.sort((a, b) => a.sNo - b.sNo);
    }
  }

  // "Re-plan from logic" was removed: it rewrote every planned date from the logic links.
  if (action === 'reschedule') throw new HttpError(400, 'Re-plan from logic is no longer available. Change planned dates in the Master Schedule or Project Setup.');
  if (action === 'rebaseline') {
    if (u.role !== 'Admin' && !u.canApprove) throw new HttpError(403, 'Only approvers can re-baseline');
    list = list.map((a) => ({ ...a, baselineStartDate: a.plannedStartDate, baselineEndDate: a.plannedEndDate }));
    list.forEach((a) => touched.add(a.activityId));
    logs.push(audit(u, { action: 'REBASELINED', projectId, projectName: project.name, newValue: 'Baseline = current plan' }));
  }

  // Weightage is frozen: every activity keeps its weightage when dates, durations or progress change.
  // Only when activities are added or removed are the weights rescaled so the total stays 100 (a new
  // activity gets its share by planned duration). A project with no weightage yet gets weights from durations.
  const existingIds = new Set(current.map((a) => a.activityId));
  const explicitW = new Set((patches ?? []).filter((p) => p && 'weightage' in p).map((p) => str(p.activityId, 40).toUpperCase()));
  const isNew = (a: Activity) => !existingIds.has(a.activityId) && !explicitW.has(a.activityId);
  const durOf = (l: Activity[]) => l.reduce((x, a) => x + (a.isMilestone ? 0 : Math.max(0, a.plannedDuration)), 0);
  let weights: number[];
  if (pm) {
    // Progress model: weightage = section weight × the activity's share in its section; progress from quantities.
    const modelled = applyProgressModel(list, pm);
    list = list.map((a, i) => {
      const m = modelled[i];
      if (m.progressPercent !== Number(a.progressPercent)) {
        logs.push(audit(u, { action: actLabel, projectId, projectName: project.name, activityId: a.activityId, activityName: a.activityName, section: a.section, fieldName: 'progressPercent', oldValue: String(a.progressPercent), newValue: String(m.progressPercent) }));
        touched.add(a.activityId);
        const x = { ...a, progressPercent: m.progressPercent };
        if (x.progressPercent >= 100 && !x.actualEndDate) x.actualEndDate = today;
        x.actualDuration = x.actualStartDate && x.actualEndDate ? cal.countWorking(x.actualStartDate, x.actualEndDate) : x.actualDuration;
        return x;
      }
      return a;
    });
    weights = modelled.map((m) => m.weightage);
  } else if (!list.some((a) => Number(a.weightage) > 0)) weights = computeWeights(list);
  else {
    const fresh = list.filter(isNew);
    const share = fresh.length ? (durOf(fresh) / Math.max(1, durOf(list))) * 100 : 0;
    const keptSum = list.filter((a) => !isNew(a)).reduce((x, a) => x + Math.max(0, Number(a.weightage) || 0), 0);
    const freshW = computeWeights(fresh);
    const rescale = fresh.length > 0 || deleteIds.length > 0;
    weights = list.map((a) => {
      if (isNew(a)) return Math.round(((freshW[fresh.indexOf(a)] * share) / 100) * 10000) / 10000;
      const w = Math.max(0, Number(a.weightage) || 0);
      return rescale && keptSum > 0 ? Math.round(((w / keptSum) * (100 - share)) * 10000) / 10000 : w;
    });
  }
  list = list.map((a, i) => {
    if (Math.abs((a.weightage ?? 0) - weights[i]) > 1e-6) touched.add(a.activityId);
    return { ...a, weightage: weights[i] };
  });
  const before = new Map(list.map((a) => [a.activityId, `${a.status}|${a.delayDays}|${a.delayLabel}`]));
  list = withDerivedFields(list, analyzeProject(list, cal, today));
  for (const a of list) if (before.get(a.activityId) !== `${a.status}|${a.delayDays}|${a.delayLabel}`) touched.add(a.activityId);


  // Keep project dates in sync
  const plannedEnd = lastEnd(list, project.plannedEndDate);
  const firstActual = list.map((a) => a.actualStartDate).filter(Boolean).sort()[0] as string | undefined;
  const allDone = list.length > 0 && list.every((a) => a.progressPercent >= 100);
  const newProject: Project = {
    ...project,
    plannedEndDate: plannedEnd,
    actualStartDate: project.actualStartDate ?? firstActual ?? null,
    actualEndDate: allDone ? list.map((a) => a.actualEndDate!).sort().pop()! : project.actualEndDate,
    status: allDone ? 'Completed' : project.status,
  };
  // An import writes one history line per activity instead of one per changed field.
  let audits = logs;
  if (action === 'import') {
    const per = new Map<string, AuditLog>();
    audits = [];
    for (const l of logs) {
      if (l.action !== actLabel || !l.activityId) { audits.push(l); continue; }
      // Progress changes stay as their own line: they are the recorded history behind the actual S-curve.
      if (l.fieldName === 'progressPercent') { audits.push(l); continue; }
      const cur = per.get(l.activityId);
      if (cur) cur.newValue = `${cur.newValue}, ${l.fieldName}`;
      else { const x = { ...l, fieldName: 'import', oldValue: null, newValue: `Updated from Excel: ${l.fieldName}` }; per.set(l.activityId, x); audits.push(x); }
    }
  }
  // Save everything in parallel.
  await Promise.all([
    store.upsertActivities(list.filter((a) => touched.has(a.activityId))),
    deleteIds.length ? store.deleteActivities(deleteIds.map((d) => activityKey(projectId, d))) : null,
    JSON.stringify(newProject) !== JSON.stringify(project) ? store.saveProject(newProject) : null,
    audits.length ? store.addAudit(audits) : null,
  ]);
  return { project: pm ? { ...newProject, progressModel: pm } : newProject, activities: list.sort((a, b) => a.sNo - b.sNo), changed: touched.size };
}

