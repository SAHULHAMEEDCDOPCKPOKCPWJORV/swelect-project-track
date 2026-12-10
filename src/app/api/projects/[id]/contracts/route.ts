// Contractor & Payments for one project.
//   GET  -> { packages, payments, canEdit }
//   POST { action: 'savePackage', package: {...} }      add or change a contractor package
//        { action: 'deletePackage', id }                 remove a package and its payments
//        { action: 'setValue', packageId, activityId, field: 'share' | 'done', value }   value share / work done value of one activity
//        { action: 'addPayment', packageId, paidOn, ref, amount, note }
//        { action: 'updatePayment', id, paidOn?, ref?, amount?, note? }   change a payment (double-click on the page)
//        { action: 'deletePayment', id }
//        { action: 'importPo', fileName, lines: [...] }   replace this project's rows of the Project-wise PO report
//        { action: 'linkPo', poNo, sNos?: number[] | null, manualPct?: number | null }   progress of a PO: its activities (S.No) or an entered %
// Physical progress is not stored here: it is read live from the Master Schedule.
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { canEditModule } from '@/lib/access';
import { packageActivities, rupees, snoListText, type ContractPackage } from '@/lib/contracts';
import { addPayment, deletePackage, deletePayment, getPackage, getPayment, getPoImportInfo, getPoLinks, listPackages, listPayments, listPoLines, newPackageId, replacePoLines, savePackage, setPoLinks, updatePayment } from '@/server/contracts';
import { normCode, type PoLineInput } from '@/lib/poReport';
import type { Activity, SessionUser } from '@/lib/types';

type Ctx = { params: Promise<{ id: string }> };
const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const text = (v: unknown, max: number, field: string) => {
  if (v == null) return '';
  if (typeof v !== 'string') throw new HttpError(400, `${field} must be text`);
  if (v.length > max) throw new HttpError(400, `${field} is too long (max ${max} characters)`);
  return v.trim();
};

async function load(projectId: string) {
  const [packages, payments, poLines, poLinks, poImport] = await Promise.all([listPackages(projectId), listPayments(projectId), listPoLines(projectId), getPoLinks(projectId), getPoImportInfo(projectId)]);
  return { packages, payments, poLines, poLinks, poImport };
}

async function project(u: SessionUser, id: string) {
  await assertProjectAccess(u, id);
  const p = await getStore().getProject(id);
  if (!p) throw new HttpError(404, 'Project not found');
  return p;
}

export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const u = await requireUser({ module: 'contracts' });
  const { id } = await ctx.params;
  await project(u, id);
  return ok({ ...(await load(id)), canEdit: canEditModule(u, 'contracts') });
});

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ edit: true, module: 'contracts' });
  const { id } = await ctx.params;
  const p = await project(u, id);
  const store = getStore();
  const b = await body<Record<string, unknown>>(req);
  const log = (e: { action: string; fieldName?: string; oldValue?: string | null; newValue?: string | null; activityName?: string | null }) =>
    store.addAudit([audit(u, { projectId: id, projectName: p.name, section: 'Contractor & Payments', ...e })]);

  if (b.action === 'savePackage') {
    const x = (b.package ?? {}) as Record<string, unknown>;
    const acts: Activity[] = await store.listActivities(id);
    const before = typeof x.id === 'string' && x.id ? await getPackage(x.id) : null;
    if (x.id && (!before || before.projectId !== id)) throw new HttpError(404, 'Package not found');
    const name = text(x.name, 120, 'Package name');
    if (!name) throw new HttpError(400, 'Give the package a name');
    // activities: by S.No (as shown in the Master Schedule) or by activity ID
    let activityIds: string[] = [];
    if (Array.isArray(x.sNos)) {
      const bySno = new Map(acts.map((a) => [Number(a.sNo), a.activityId]));
      const missing = (x.sNos as unknown[]).map(Number).filter((n) => !bySno.has(n));
      if (missing.length) throw new HttpError(400, `No activity with S.No ${snoListText(missing)} in this project`);
      activityIds = (x.sNos as unknown[]).map((n) => bySno.get(Number(n))!);
    } else if (Array.isArray(x.activityIds)) {
      const known = new Set(acts.map((a) => a.activityId));
      activityIds = (x.activityIds as unknown[]).map(String);
      const missing = activityIds.filter((a) => !known.has(a));
      if (missing.length) throw new HttpError(400, `Not an activity of this project: ${missing.join(', ')}`);
    }
    activityIds = [...new Set(activityIds)];
    const ownSections = [...new Set(acts.map((a) => a.section))];
    const sections = Array.isArray(x.sections) ? (x.sections as unknown[]).map(String).map((s) => ownSections.find((o) => norm(o) === norm(s)) ?? s) : [];
    const badSec = sections.filter((s) => !ownSections.includes(s));
    if (badSec.length) throw new HttpError(400, `Not a section of this project: ${badSec.join(', ')}`);
    if (!activityIds.length && !sections.length) throw new HttpError(400, 'Choose the activities (S.No) or a whole section for this package');
    const cv = x.contractValue == null || x.contractValue === '' ? null : Number(x.contractValue);
    if (cv != null && (!Number.isFinite(cv) || cv < 0 || cv > 1e12)) throw new HttpError(400, 'Contract value must be a positive amount in ₹');
    const pkg: ContractPackage = {
      id: before?.id ?? newPackageId(), projectId: id, sort: Number.isFinite(Number(x.sort)) ? Number(x.sort) : before?.sort ?? 999,
      name, contractor: text(x.contractor, 120, 'Contractor'), activityIds, sections, contractValue: cv,
      values: before?.values ?? {}, // amounts per activity are changed with 'setValue' only
      note: text(x.note, 500, 'Note'),
    };
    // one activity is paid through one contractor only
    const mine = new Set(packageActivities(pkg, acts).map((a) => a.activityId));
    for (const other of (await listPackages(id)).filter((o) => o.id !== pkg.id)) {
      const clash = packageActivities(other, acts).filter((a) => mine.has(a.activityId));
      if (clash.length) throw new HttpError(409, `S.No ${snoListText(clash.map((a) => Number(a.sNo)))} already belong to "${other.name}"`);
    }
    await savePackage(pkg, u.email);
    const desc = (q: ContractPackage | null) =>
      q ? `${q.name} | ${q.contractor || 'contractor not entered'} | S.No ${snoListText(packageActivities(q, acts).map((a) => Number(a.sNo)))} | value ${rupees(q.contractValue)}` : null;
    await log({ action: before ? 'CONTRACT_PACKAGE_CHANGED' : 'CONTRACT_PACKAGE_ADDED', activityName: pkg.name, fieldName: 'package', oldValue: desc(before), newValue: desc(pkg) });
    return ok(await load(id));
  }

  if (b.action === 'deletePackage') {
    const before = typeof b.id === 'string' ? await getPackage(b.id) : null;
    if (!before || before.projectId !== id) throw new HttpError(404, 'Package not found');
    const paid = (await listPayments(id)).filter((x) => x.packageId === before.id);
    await deletePackage(before.id);
    await log({ action: 'CONTRACT_PACKAGE_DELETED', activityName: before.name, fieldName: 'package', oldValue: `${before.name} | ${before.contractor} | ${paid.length} payment(s), ${rupees(paid.reduce((s, x) => s + x.amount, 0))}`, newValue: null });
    return ok(await load(id));
  }

  if (b.action === 'setValue') {
    const pkg = typeof b.packageId === 'string' ? await getPackage(b.packageId) : null;
    if (!pkg || pkg.projectId !== id) throw new HttpError(404, 'Package not found');
    const field = b.field === 'share' || b.field === 'done' ? b.field : null;
    if (!field) throw new HttpError(400, "field must be 'share' or 'done'");
    const acts: Activity[] = await store.listActivities(id);
    const act = packageActivities(pkg, acts).find((a) => a.activityId === b.activityId);
    if (!act) throw new HttpError(400, 'That activity is not in this package');
    const value = b.value == null || b.value === '' ? null : Number(b.value);
    if (value != null && (!Number.isFinite(value) || value < 0 || value > 1e11)) throw new HttpError(400, 'Amount must be 0 or more (₹)');
    const cur = { ...(pkg.values[act.activityId] ?? {}) };
    const old = cur[field] ?? null;
    cur[field] = value == null ? null : Math.round(value * 100) / 100;
    if (cur.share == null && cur.done == null) delete pkg.values[act.activityId];
    else pkg.values[act.activityId] = cur;
    await savePackage(pkg, u.email);
    await log({ action: 'CONTRACT_VALUE_SET', activityName: `${pkg.name} – S.No ${act.sNo} ${act.activityName}`, fieldName: field === 'share' ? 'Value share' : 'Work done value', oldValue: old == null ? null : rupees(old), newValue: value == null ? null : rupees(value) });
    return ok(await load(id));
  }

  if (b.action === 'addPayment') {
    const pkg = typeof b.packageId === 'string' ? await getPackage(b.packageId) : null;
    if (!pkg || pkg.projectId !== id) throw new HttpError(404, 'Package not found');
    if (!isDate(b.paidOn)) throw new HttpError(400, 'Payment date must be a date');
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) throw new HttpError(400, 'Amount must be more than ₹ 0');
    const pay = await addPayment({ packageId: pkg.id, projectId: id, paidOn: b.paidOn as string, ref: text(b.ref, 80, 'Bill / reference'), amount: Math.round(amount * 100) / 100, note: text(b.note, 300, 'Remarks') }, u.email);
    await log({ action: 'CONTRACT_PAYMENT_ADDED', activityName: pkg.name, fieldName: 'payment', oldValue: null, newValue: `${rupees(pay.amount)} on ${pay.paidOn}${pay.ref ? ` (${pay.ref})` : ''}` });
    return ok(await load(id));
  }

  if (b.action === 'updatePayment') {
    const before = typeof b.id === 'string' ? await getPayment(b.id) : null;
    if (!before || before.projectId !== id) throw new HttpError(404, 'Payment not found');
    const next = { ...before };
    if (b.paidOn !== undefined) { if (!isDate(b.paidOn)) throw new HttpError(400, 'Payment date must be a date'); next.paidOn = b.paidOn as string; }
    if (b.amount !== undefined) {
      const amount = Number(b.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) throw new HttpError(400, 'Amount must be more than ₹ 0');
      next.amount = Math.round(amount * 100) / 100;
    }
    if (b.ref !== undefined) next.ref = text(b.ref, 80, 'Bill / reference');
    if (b.note !== undefined) next.note = text(b.note, 300, 'Remarks');
    await updatePayment(next);
    const pkg = await getPackage(next.packageId);
    const show = (x: typeof next) => `${rupees(x.amount)} on ${x.paidOn}${x.ref ? ` (${x.ref})` : ''}${x.note ? ` – ${x.note}` : ''}`;
    await log({ action: 'CONTRACT_PAYMENT_CHANGED', activityName: pkg?.name ?? null, fieldName: 'payment', oldValue: show(before), newValue: show(next) });
    return ok(await load(id));
  }

  if (b.action === 'deletePayment') {
    const pay = typeof b.id === 'string' ? await getPayment(b.id) : null;
    if (!pay || pay.projectId !== id) throw new HttpError(404, 'Payment not found');
    const pkg = await getPackage(pay.packageId);
    await deletePayment(pay.id);
    await log({ action: 'CONTRACT_PAYMENT_DELETED', activityName: pkg?.name ?? null, fieldName: 'payment', oldValue: `${rupees(pay.amount)} on ${pay.paidOn}${pay.ref ? ` (${pay.ref})` : ''}`, newValue: null });
    return ok(await load(id));
  }

  if (b.action === 'importPo') {
    if (!Array.isArray(b.lines)) throw new HttpError(400, 'lines must be a list');
    if (b.lines.length > 3000) throw new HttpError(400, 'Too many rows for one project (max 3000)');
    const money = (v: unknown, f: string) => {
      if (v == null || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw new HttpError(400, `${f} must be an amount`);
      return Math.round(n * 100) / 100;
    };
    const lines: PoLineInput[] = (b.lines as Record<string, unknown>[]).map((x, i) => {
      const r = (k: string, max: number) => text(x?.[k] == null ? '' : String(x[k]), max, `Row ${i + 1} ${k}`);
      const l: PoLineInput = {
        vendor: r('vendor', 160).toUpperCase(), poNo: r('poNo', 40), poDate: r('poDate', 40), scope: r('scope', 300), poValue: money(x?.poValue, 'PO value'),
        invoiceNo: r('invoiceNo', 60), invoiceDate: r('invoiceDate', 40), invoiceValue: money(x?.invoiceValue, 'Invoice value'),
        paymentValue: money(x?.paymentValue, 'Payment value'), paymentDate: r('paymentDate', 40), status: r('status', 40).toUpperCase(),
      };
      if (!l.vendor || !l.poNo) throw new HttpError(400, `Row ${i + 1}: vendor and PO No are needed`);
      return l;
    });
    if (b.projectCode != null && normCode(b.projectCode) !== normCode(p.projectCode)) throw new HttpError(400, `These rows are for Project ID ${String(b.projectCode)}, not ${p.projectCode || 'this project'}`);
    const before = await listPoLines(id);
    const info = { fileName: text(b.fileName, 200, 'File name') || 'PO report', importedAt: new Date().toISOString(), importedBy: u.email };
    await replacePoLines(id, lines, info);
    const pos = (ls: { vendor: string; poNo: string }[]) => new Set(ls.map((l) => `${l.vendor}|${l.poNo}`)).size;
    await log({ action: 'CONTRACT_PO_IMPORTED', activityName: info.fileName, fieldName: 'PO report', oldValue: before.length ? `${before.length} invoice rows, ${pos(before)} POs` : null, newValue: `${lines.length} invoice rows, ${pos(lines)} POs, ${new Set(lines.map((l) => l.vendor)).size} contractors` });
    return ok(await load(id));
  }

  if (b.action === 'linkPo') {
    const poNo = text(b.poNo, 40, 'PO No');
    const lines = await listPoLines(id);
    if (!poNo || !lines.some((l) => l.poNo === poNo)) throw new HttpError(404, 'PO not found in this project');
    const links = await getPoLinks(id);
    const cur = { activityIds: [...(links[poNo]?.activityIds ?? [])], manualPct: links[poNo]?.manualPct ?? null };
    const acts: Activity[] = await store.listActivities(id);
    const bySno = new Map(acts.map((a) => [Number(a.sNo), a]));
    const show = (l: { activityIds: string[]; manualPct?: number | null }) =>
      [l.activityIds.length ? `S.No ${snoListText(acts.filter((a) => l.activityIds.includes(a.activityId)).map((a) => Number(a.sNo)))}` : '', l.manualPct != null ? `entered ${l.manualPct}%` : ''].filter(Boolean).join(' · ') || null;
    const old = show(cur);
    if (b.sNos !== undefined) {
      const sNos = b.sNos == null ? [] : Array.isArray(b.sNos) ? (b.sNos as unknown[]).map(Number) : null;
      if (!sNos) throw new HttpError(400, 'sNos must be a list');
      const missing = sNos.filter((n) => !bySno.has(n));
      if (missing.length) throw new HttpError(400, `No activity with S.No ${snoListText(missing)} in this project`);
      cur.activityIds = [...new Set(sNos.map((n) => bySno.get(n)!.activityId))];
    }
    if (b.manualPct !== undefined) {
      const m = b.manualPct == null || b.manualPct === '' ? null : Number(b.manualPct);
      if (m != null && (!Number.isFinite(m) || m < 0 || m > 100)) throw new HttpError(400, 'Progress must be 0 to 100 %');
      cur.manualPct = m == null ? null : Math.round(m * 100) / 100;
    }
    if (!cur.activityIds.length && cur.manualPct == null) delete links[poNo];
    else links[poNo] = cur;
    await setPoLinks(id, links);
    const vendor = lines.find((l) => l.poNo === poNo)?.vendor ?? '';
    await log({ action: 'CONTRACT_PO_LINKED', activityName: `${vendor} – PO ${poNo}`, fieldName: 'progress from', oldValue: old, newValue: show(cur) });
    return ok(await load(id));
  }

  throw new HttpError(400, 'Unknown action');
});
