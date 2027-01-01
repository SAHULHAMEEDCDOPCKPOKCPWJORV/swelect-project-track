// Contractor & Payments for one project.
//   GET  -> { packages, payments, canEdit }
//   POST { action: 'savePackage', package: {...} }      add or change a contractor package
//        { action: 'setAmount', packageId, field: 'contractValue'|'eligible'|'invoiced'|'paid', value }   PO value / invoiced / paid of a contract
//        { action: 'deletePackage', id }                 remove a package and its payments
//        { action: 'setValue', packageId, activityId, field: 'share' | 'done', value }   value share / work done value of one activity
//        { action: 'addPayment', packageId, paidOn, ref, amount, note }
//        { action: 'updatePayment', id, paidOn?, ref?, amount?, note? }   change a payment (double-click on the page)
//        { action: 'addEntry', packageId, kind: 'po'|'invoice'|'payment', date, ref, amount, note }   adds to PO value / invoiced / paid
//        { action: 'deleteEntry', id }                   removes an entry and takes its amount back off
//        { action: 'deletePayment', id }
//        { action: 'importPo', fileName, lines: [...] }   replace this project's rows of the Project-wise PO report
//        { action: 'editPo', vendor, poNo, field: 'vendor'|'poNo'|'poDate'|'scope'|'poValue', value }   change a PO (all its invoice rows)
//        { action: 'editPoLine', id, field: 'invoiceNo'|'invoiceDate'|'invoiceValue'|'paymentValue'|'paymentDate'|'status', value }
//        { action: 'addContract', vendor, poNo?, poDate?, scope, poValue?, sNos?, sections? }   a contract entered in the app (kept on import)
//        { action: 'addInvoice', vendor, poNo }          another (empty) invoice row of a PO, filled by double-click
//        { action: 'deletePoLine', id }                  remove a row entered in the app (report rows cannot be removed)
//        { action: 'linkPo', poNo, sNos?: number[] | null, manualPct?: number | null, workHeading?: string | null }   progress of a PO: its activities (S.No) or an entered %; its package of work
// Physical progress is not stored here: it is read live from the Master Schedule.
import { contractsHome, packageStation, shownIn, stationOf, type ContractsHome } from '@/server/contractsShared';
import { audit, body, handler, ok, requireUser } from '@/server/auth';
import { assertProjectAccess } from '@/server/projectLock';
import { getStore, HttpError } from '@/server/store';
import { canEditModule } from '@/lib/access';
import { packageActivities, rupees, snoListText, type ContractPackage } from '@/lib/contracts';
import { addPayment, deletePackage, deletePayment, getPackage, getPayment, addManualPoLine, deletePoLine, getPoImportInfo, getPoLinks, listPackages, listPayments, listPoLines, newPackageId, patchPoLines, replacePoLines, savePackage, setPoLinks, updatePayment } from '@/server/contracts';
import { NO_PO_PREFIX, PKG_PO_PREFIX, hasInvoice, normCode, packageContracts, type PoLine, type PoLineInput } from '@/lib/poReport';
import type { Activity, SessionUser } from '@/lib/types';
import { todayIso } from '@/lib/calendar';

const ENTRY_FIELD = { po: 'contractValue', invoice: 'invoiced', payment: 'paid' } as const;
const ENTRY_LABEL = { po: 'PO', invoice: 'Invoice', payment: 'Payment' } as const;

type Ctx = { params: Promise<{ id: string }> };
const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const text = (v: unknown, max: number, field: string) => {
  if (v == null) return '';
  if (typeof v !== 'string') throw new HttpError(400, `${field} must be text`);
  if (v.length > max) throw new HttpError(400, `${field} is too long (max ${max} characters)`);
  return v.trim();
};

/** Contractor packages not covered by any contract, shown as "PO not issued" contracts (not stored). */
async function virtualContracts(projectId: string, packages?: Awaited<ReturnType<typeof listPackages>>, poLines?: PoLine[], poLinks?: Awaited<ReturnType<typeof getPoLinks>>) {
  const [pk, lines, links, acts] = await Promise.all([packages ?? listPackages(projectId), poLines ?? listPoLines(projectId), poLinks ?? getPoLinks(projectId), getStore().listActivities(projectId)]);
  return packageContracts(projectId, pk.map((pkg) => ({ pkg, activityIds: packageActivities(pkg, acts).map((a) => a.activityId) })), lines, links);
}

async function load(home: ContractsHome) {
  const projectId = home.id;
  const [allPackages, allPayments, poLines, poLinks, poImport] = await Promise.all([listPackages(projectId), listPayments(projectId), listPoLines(projectId), getPoLinks(projectId), getPoImportInfo(projectId)]);
  const packages = shownIn(home, allPackages);
  const hidden = new Set(allPackages.filter((p) => !packages.includes(p)).map((p) => p.id));
  const payments = allPayments.filter((p) => !hidden.has(p.packageId));
  const v = await virtualContracts(projectId, packages, poLines, poLinks);
  return { packages, payments, poLines: [...poLines, ...v.lines], poLinks: { ...poLinks, ...v.links }, poImport, ...(home.shared ? { shared: home.shared, activities: await home.activities(packages) } : {}) };
}

/** A package shown as a contract is saved as a contract (with its activities) the first time it is changed. */
async function materialize(projectId: string, poNo: unknown, by: string) {
  if (typeof poNo !== 'string' || !poNo.startsWith(PKG_PO_PREFIX)) return;
  if ((await listPoLines(projectId)).some((l) => l.poNo === poNo)) return;
  const v = await virtualContracts(projectId);
  const line = v.lines.find((l) => l.poNo === poNo);
  if (!line) return;
  await addManualPoLine(projectId, { vendor: line.vendor, poNo, poDate: '', scope: line.scope, poValue: line.poValue, invoiceNo: '', invoiceDate: '', invoiceValue: null, paymentValue: null, paymentDate: '', status: 'WIP' }, by);
  const links = await getPoLinks(projectId);
  links[poNo] = v.links[poNo];
  await setPoLinks(projectId, links);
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
  return ok({ ...(await load(await contractsHome(id))), canEdit: canEditModule(u, 'contracts') });
});

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const u = await requireUser({ edit: true, module: 'contracts' });
  const { id: openId } = await ctx.params;
  let p = await project(u, openId);
  // stations of one combined project (e.g. Rajasthan) share one list of contracts, whichever station is open
  const home = await contractsHome(openId);
  const id = home.id;
  if (id !== openId) p = (await getStore().getProject(id)) ?? p;
  const store = getStore();
  const b = await body<Record<string, unknown>>(req);
  const log = (e: { action: string; fieldName?: string; oldValue?: string | null; newValue?: string | null; activityName?: string | null }) =>
    store.addAudit([audit(u, { projectId: id, projectName: p.name, section: 'Contractor & Payments', ...e })]);

  if (b.action === 'savePackage') {
    const x = (b.package ?? {}) as Record<string, unknown>;
    const acts: Activity[] = await home.all();
    const before = typeof x.id === 'string' && x.id ? await getPackage(x.id) : null;
    if (x.id && (!before || before.projectId !== id)) throw new HttpError(404, 'Package not found');
    const name = text(x.name, 120, 'Package name');
    if (!name) throw new HttpError(400, 'Give the package a name');
    // activities: by S.No (as shown in the Master Schedule) or by activity ID
    let activityIds: string[] = [];
    if (Array.isArray(x.sNos)) {
      // a contract of one station keeps to that station; all others take the (joint) Master Schedule
      const station = packageStation(before);
      const bySno = new Map(acts.filter((a) => stationOf(a.activityId) === station).map((a) => [Number(a.sNo), a.activityId]));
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
    // a contract may have no activities yet (e.g. Bay work: N/A); its progress then shows as —
    const cv = x.contractValue == null || x.contractValue === '' ? null : Number(x.contractValue);
    if (cv != null && (!Number.isFinite(cv) || cv < 0 || cv > 1e12)) throw new HttpError(400, 'Contract value must be a positive amount in ₹');
    const pkg: ContractPackage = {
      id: before?.id ?? newPackageId(), projectId: id, sort: Number.isFinite(Number(x.sort)) ? Number(x.sort) : before?.sort ?? 999,
      name, contractor: text(x.contractor, 120, 'Contractor'), activityIds, sections, contractValue: cv,
      invoiced: before?.invoiced ?? null, eligible: before?.eligible ?? null, paid: before?.paid ?? null, // amounts are changed with 'setAmount'
      values: before?.values ?? {}, // amounts per activity are changed with 'setValue' only
      note: text(x.note, 500, 'Note'),
    };
    // one activity is paid through one contractor only. One PO price for several works: the contract with the PO value may
    // cover the whole section while the same vendor's works without an amount of their own list their activities too.
    const samePo = (o: ContractPackage) => (o.contractValue == null) !== (pkg.contractValue == null) && !!pkg.contractor && norm(o.contractor) === norm(pkg.contractor);
    const mine = new Set(packageActivities(pkg, acts).map((a) => a.activityId));
    for (const other of (await listPackages(id)).filter((o) => o.id !== pkg.id && !samePo(o))) {
      const clash = packageActivities(other, acts).filter((a) => mine.has(a.activityId));
      if (clash.length) throw new HttpError(409, `S.No ${snoListText(clash.map((a) => Number(a.sNo)))} already belong to "${other.name}"`);
    }
    await savePackage(pkg, u.email);
    const desc = (q: ContractPackage | null) =>
      q ? `${q.name} | ${q.contractor || 'contractor not entered'} | S.No ${snoListText(packageActivities(q, acts).map((a) => Number(a.sNo)))} | value ${rupees(q.contractValue)}` : null;
    await log({ action: before ? 'CONTRACT_PACKAGE_CHANGED' : 'CONTRACT_PACKAGE_ADDED', activityName: pkg.name, fieldName: 'package', oldValue: desc(before), newValue: desc(pkg) });
    return ok(await load(home));
  }

  if (b.action === 'setAmount') {
    // PO value / invoiced / paid of one contract (double-click in the vendor-wise table); balance = PO value − paid
    const pkg = await getPackage(String(b.packageId ?? ''));
    if (!pkg || pkg.projectId !== id) throw new HttpError(404, 'Contract not found');
    const field = String(b.field ?? '');
    if (!['contractValue', 'eligible', 'invoiced', 'paid'].includes(field)) throw new HttpError(400, 'Unknown amount');
    const value = b.value == null || b.value === '' ? null : Number(String(b.value).replace(/[,₹\s]/g, ''));
    if (value != null && (!Number.isFinite(value) || value < 0 || value > 1e12)) throw new HttpError(400, 'Enter a positive amount in ₹');
    const v = value == null ? null : Math.round(value * 100) / 100;
    const key = field as 'contractValue' | 'eligible' | 'invoiced' | 'paid';
    const old = (pkg[key] ?? null) as number | null;
    if (old === v) return ok(await load(home));
    await savePackage({ ...pkg, [key]: v }, u.email);
    const label = { contractValue: 'PO value', eligible: 'Eligible', invoiced: 'Invoiced', paid: 'Paid' }[key];
    await log({ action: 'CONTRACT_AMOUNT_SET', activityName: `${pkg.name} – ${pkg.contractor || 'contractor not entered'}`, fieldName: label, oldValue: old == null ? null : rupees(old), newValue: v == null ? null : rupees(v) });
    return ok(await load(home));
  }

  if (b.action === 'deletePackage') {
    const before = typeof b.id === 'string' ? await getPackage(b.id) : null;
    if (!before || before.projectId !== id) throw new HttpError(404, 'Package not found');
    const paid = (await listPayments(id)).filter((x) => x.packageId === before.id);
    await deletePackage(before.id);
    await log({ action: 'CONTRACT_PACKAGE_DELETED', activityName: before.name, fieldName: 'package', oldValue: `${before.name} | ${before.contractor} | ${paid.length} payment(s), ${rupees(paid.reduce((s, x) => s + x.amount, 0))}`, newValue: null });
    return ok(await load(home));
  }

  if (b.action === 'setValue') {
    const pkg = typeof b.packageId === 'string' ? await getPackage(b.packageId) : null;
    if (!pkg || pkg.projectId !== id) throw new HttpError(404, 'Package not found');
    const field = b.field === 'share' || b.field === 'done' ? b.field : null;
    if (!field) throw new HttpError(400, "field must be 'share' or 'done'");
    const acts: Activity[] = await home.all();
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
    return ok(await load(home));
  }

  if (b.action === 'addPayment') {
    const pkg = typeof b.packageId === 'string' ? await getPackage(b.packageId) : null;
    if (!pkg || pkg.projectId !== id) throw new HttpError(404, 'Package not found');
    if (!isDate(b.paidOn)) throw new HttpError(400, 'Payment date must be a date');
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) throw new HttpError(400, 'Amount must be more than ₹ 0');
    const pay = await addPayment({ packageId: pkg.id, projectId: id, paidOn: b.paidOn as string, ref: text(b.ref, 80, 'Bill / reference'), amount: Math.round(amount * 100) / 100, note: text(b.note, 300, 'Remarks') }, u.email);
    await log({ action: 'CONTRACT_PAYMENT_ADDED', activityName: pkg.name, fieldName: 'payment', oldValue: null, newValue: `${rupees(pay.amount)} on ${pay.paidOn}${pay.ref ? ` (${pay.ref})` : ''}` });
    return ok(await load(home));
  }

  if (b.action === 'addEntry') {
    // a new PO, invoice or payment of a contract (entry form below the vendor table):
    // kept as its own row and added to the contract's PO value / invoiced / paid
    const pkg = typeof b.packageId === 'string' ? await getPackage(b.packageId) : null;
    if (!pkg || pkg.projectId !== id) throw new HttpError(404, 'Contract not found');
    const kind = b.kind;
    if (kind !== 'po' && kind !== 'invoice' && kind !== 'payment') throw new HttpError(400, 'Choose PO, Invoice or Payment');
    // A PO may be entered without its PO date (not known yet); an invoice or payment needs its date.
    const noDate = kind === 'po' && (b.date == null || b.date === '');
    if (!noDate && !isDate(b.date)) throw new HttpError(400, kind === 'po' ? 'PO date must be a date' : `${kind === 'invoice' ? 'Invoice' : 'Payment'} date must be a date`);
    if (!noDate && (b.date as string) > todayIso()) throw new HttpError(400, 'The date cannot be in the future');
    const amount = Number(String(b.amount ?? '').replace(/[,₹\s]/g, ''));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) throw new HttpError(400, 'Amount must be more than ₹ 0');
    const amt = Math.round(amount * 100) / 100;
    const entry = await addPayment({ packageId: pkg.id, projectId: id, paidOn: noDate ? '' : (b.date as string), ref: text(b.ref, 80, 'PO / invoice / reference no.'), amount: amt, note: text(b.note, 300, 'Remarks'), kind }, u.email);
    const field = ENTRY_FIELD[kind];
    const old = (pkg[field] ?? null) as number | null;
    const next = Math.round(((old ?? 0) + amt) * 100) / 100;
    await savePackage({ ...pkg, [field]: next }, u.email);
    await log({ action: 'CONTRACT_ENTRY_ADDED', activityName: `${pkg.name} – ${pkg.contractor || 'vendor not entered'}`, fieldName: ENTRY_LABEL[kind], oldValue: old == null ? null : rupees(old),
      newValue: `${rupees(next)} (+${rupees(amt)} ${ENTRY_LABEL[kind]}${entry.paidOn ? ` on ${entry.paidOn}` : ''}${entry.ref ? `, ${entry.ref}` : ''})` });
    return ok(await load(home));
  }

  if (b.action === 'deleteEntry') {
    // remove an entry and take its amount back off the contract's total
    const e = typeof b.id === 'string' ? await getPayment(b.id) : null;
    if (!e || e.projectId !== id) throw new HttpError(404, 'Entry not found');
    const kind = e.kind ?? 'payment';
    const pkg = await getPackage(e.packageId);
    await deletePayment(e.id);
    if (pkg) {
      const field = ENTRY_FIELD[kind];
      const old = (pkg[field] ?? null) as number | null;
      const next = old == null ? null : Math.max(0, Math.round((old - e.amount) * 100) / 100);
      await savePackage({ ...pkg, [field]: next }, u.email);
      await log({ action: 'CONTRACT_ENTRY_DELETED', activityName: `${pkg.name} – ${pkg.contractor || 'vendor not entered'}`, fieldName: ENTRY_LABEL[kind], oldValue: old == null ? null : rupees(old),
        newValue: `${next == null ? '—' : rupees(next)} (−${rupees(e.amount)} ${ENTRY_LABEL[kind]} of ${e.paidOn}${e.ref ? `, ${e.ref}` : ''} removed)` });
    }
    return ok(await load(home));
  }

  if (b.action === 'updatePayment') {
    const before = typeof b.id === 'string' ? await getPayment(b.id) : null;
    if (!before || before.projectId !== id) throw new HttpError(404, 'Payment not found');
    const next = { ...before };
    if (b.paidOn !== undefined) {
      // a PO's date may be cleared (not known); an invoice or payment keeps a date
      if ((b.paidOn == null || b.paidOn === '') && before.kind === 'po') next.paidOn = '';
      else if (!isDate(b.paidOn)) throw new HttpError(400, 'The date must be a date');
      else if ((b.paidOn as string) > todayIso()) throw new HttpError(400, 'The date cannot be in the future');
      else next.paidOn = b.paidOn as string;
    }
    if (b.amount !== undefined) {
      const amount = Number(b.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) throw new HttpError(400, 'Amount must be more than ₹ 0');
      next.amount = Math.round(amount * 100) / 100;
    }
    if (b.ref !== undefined) next.ref = text(b.ref, 80, 'Bill / reference');
    if (b.note !== undefined) next.note = text(b.note, 300, 'Remarks');
    await updatePayment(next);
    const pkg = await getPackage(next.packageId);
    const show = (x: typeof next) => `${rupees(x.amount)} on ${x.paidOn || 'date not given'}${x.ref ? ` (${x.ref})` : ''}${x.note ? ` – ${x.note}` : ''}`;
    await log({ action: 'CONTRACT_PAYMENT_CHANGED', activityName: pkg?.name ?? null, fieldName: 'payment', oldValue: show(before), newValue: show(next) });
    return ok(await load(home));
  }

  if (b.action === 'deletePayment') {
    const pay = typeof b.id === 'string' ? await getPayment(b.id) : null;
    if (!pay || pay.projectId !== id) throw new HttpError(404, 'Payment not found');
    const pkg = await getPackage(pay.packageId);
    await deletePayment(pay.id);
    await log({ action: 'CONTRACT_PAYMENT_DELETED', activityName: pkg?.name ?? null, fieldName: 'payment', oldValue: `${rupees(pay.amount)} on ${pay.paidOn}${pay.ref ? ` (${pay.ref})` : ''}`, newValue: null });
    return ok(await load(home));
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
    return ok(await load(home));
  }

  if (b.action === 'addContract') {
    const vendor = text(b.vendor, 160, 'Contractor').toUpperCase();
    const scope = text(b.scope, 300, 'Scope of work');
    if (!vendor || !scope) throw new HttpError(400, 'Enter the contractor and the scope of work');
    const lines = await listPoLines(id);
    let poNo = text(b.poNo, 40, 'PO No');
    if (poNo && lines.some((l) => l.poNo === poNo)) throw new HttpError(409, `PO ${poNo} is already in this project`);
    if (!poNo) { let n = 1; while (lines.some((l) => l.poNo === `${NO_PO_PREFIX}${n}`)) n++; poNo = `${NO_PO_PREFIX}${n}`; }
    const poDate = text(b.poDate, 40, 'PO date');
    if (poDate && !isDate(poDate)) throw new HttpError(400, 'PO date must be a date');
    const pv = b.poValue == null || b.poValue === '' ? null : Number(b.poValue);
    if (pv != null && (!Number.isFinite(pv) || pv < 0 || pv > 1e12)) throw new HttpError(400, 'PO value must be 0 or more (₹)');
    // activities: by S.No and/or whole sections
    const acts: Activity[] = await home.all();
    const bySno = new Map(acts.map((a) => [Number(a.sNo), a]));
    const sNos = Array.isArray(b.sNos) ? (b.sNos as unknown[]).map(Number) : [];
    const missing = sNos.filter((n) => !bySno.has(n));
    if (missing.length) throw new HttpError(400, `No activity with S.No ${snoListText(missing)} in this project`);
    const secs = Array.isArray(b.sections) ? (b.sections as unknown[]).map(String) : [];
    const ownSections = [...new Set(acts.map((a) => a.section))];
    const badSec = secs.filter((x) => !ownSections.some((o) => norm(o) === norm(x)));
    if (badSec.length) throw new HttpError(400, `Not a section of this project: ${badSec.join(', ')}`);
    const ids = [...new Set([...sNos.map((n) => bySno.get(n)!.activityId), ...acts.filter((a) => secs.some((x) => norm(x) === norm(a.section))).map((a) => a.activityId)])];
    await addManualPoLine(id, { vendor, poNo, poDate, scope, poValue: pv == null ? null : Math.round(pv * 100) / 100, invoiceNo: '', invoiceDate: '', invoiceValue: null, paymentValue: null, paymentDate: '', status: 'WIP' }, u.email);
    if (ids.length) { const links = await getPoLinks(id); links[poNo] = { activityIds: ids, manualPct: null }; await setPoLinks(id, links); }
    const snoTxt = ids.length ? `S.No ${snoListText(acts.filter((a) => ids.includes(a.activityId)).map((a) => Number(a.sNo)))}` : 'no activities linked';
    await log({ action: 'CONTRACT_PO_ADDED', activityName: `${vendor} – ${poNo.startsWith(NO_PO_PREFIX) ? 'PO not issued' : `PO ${poNo}`}`, fieldName: 'contract', oldValue: null, newValue: `${scope} | ${pv == null ? 'PO value not entered' : rupees(pv)} | ${snoTxt}` });
    return ok(await load(home));
  }

  if (b.action === 'addInvoice') {
    await materialize(id, b.poNo, u.email);
    const lines = await listPoLines(id);
    const po = lines.filter((l) => l.poNo === b.poNo && l.vendor === b.vendor);
    if (!po.length) throw new HttpError(404, 'PO not found in this project');
    const f = po[0];
    await addManualPoLine(id, { vendor: f.vendor, poNo: f.poNo, poDate: f.poDate, scope: f.scope, poValue: f.poValue, invoiceNo: '', invoiceDate: '', invoiceValue: null, paymentValue: null, paymentDate: '', status: 'WIP' }, u.email);
    await log({ action: 'CONTRACT_PO_EDITED', activityName: `${f.vendor} – PO ${f.poNo}`, fieldName: 'Invoice row', oldValue: null, newValue: 'added' });
    return ok(await load(home));
  }

  if (b.action === 'deletePoLine') {
    if (typeof b.id === 'string' && b.id.startsWith('pkg:')) throw new HttpError(400, 'This contract comes from the Contractor packages tab; change or delete the package there');
    const lines = await listPoLines(id);
    const line = lines.find((l) => l.id === b.id);
    if (!line) throw new HttpError(404, 'Row not found in this project');
    if (line.source !== 'manual') throw new HttpError(400, 'Rows from the PO report cannot be removed here; they change with the next import');
    await deletePoLine(id, line.id);
    const rest = lines.filter((l) => l.id !== line.id && l.poNo === line.poNo);
    if (!rest.length) { const links = await getPoLinks(id); if (links[line.poNo]) { delete links[line.poNo]; await setPoLinks(id, links); } }
    await log({ action: rest.length ? 'CONTRACT_PO_EDITED' : 'CONTRACT_PO_DELETED', activityName: `${line.vendor} – PO ${line.poNo}`, fieldName: rest.length ? 'Invoice row' : 'contract',
      oldValue: hasInvoice(line) ? `${line.invoiceNo || 'invoice'} ${line.invoiceValue != null ? rupees(line.invoiceValue) : ''}`.trim() : line.scope, newValue: null });
    return ok(await load(home));
  }

  if (b.action === 'editPo' || b.action === 'editPoLine') {
    if (b.action === 'editPo') await materialize(id, b.poNo, u.email);
    if (b.action === 'editPoLine' && typeof b.id === 'string' && b.id.startsWith('pkg:')) {
      const poNo = `${PKG_PO_PREFIX}${b.id.slice(4)}`;
      await materialize(id, poNo, u.email);
      const saved = (await listPoLines(id)).find((l) => l.poNo === poNo);
      if (saved) b.id = saved.id;
    }
    const lines = await listPoLines(id);
    const money = (v: unknown) => {
      if (v == null || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new HttpError(400, 'Amount must be 0 or more (₹)');
      return Math.round(n * 100) / 100;
    };
    const dateOrEmpty = (v: unknown, f: string) => {
      const t = text(v, 40, f);
      if (t && !isDate(t)) throw new HttpError(400, `${f} must be a date`);
      return t;
    };
    const shown = (v: unknown, kind: string) => (v == null || v === '' ? null : kind === 'money' ? rupees(Number(v)) : String(v));
    if (b.action === 'editPo') {
      const vendor = text(b.vendor, 160, 'Contractor');
      const poNo = text(b.poNo, 40, 'PO No');
      const mine = lines.filter((l) => l.poNo === poNo && (!vendor || l.vendor === vendor));
      const all = vendor && b.field === 'vendor' ? lines.filter((l) => l.vendor === vendor) : mine; // a contractor is renamed on all its POs
      if (!all.length) throw new HttpError(404, 'PO not found in this project');
      const before = all[0];
      let col: string; let value: unknown; let kind = 'text'; let old: unknown;
      switch (b.field) {
        case 'vendor': col = 'vendor'; value = text(b.value, 160, 'Contractor').toUpperCase(); old = before.vendor; if (!value) throw new HttpError(400, 'Enter the contractor name'); break;
        case 'poNo': {
          col = 'po_no'; value = text(b.value, 40, 'PO No'); old = before.poNo;
          if (!value) throw new HttpError(400, 'Enter the PO No');
          if (value !== poNo && lines.some((l) => l.poNo === value)) throw new HttpError(409, `PO ${value} is already in this project`);
          break;
        }
        case 'poDate': col = 'po_date'; value = dateOrEmpty(b.value, 'PO date'); old = before.poDate; break;
        case 'scope': col = 'scope'; value = text(b.value, 300, 'Scope of work'); old = before.scope; break;
        case 'poValue': col = 'po_value'; value = money(b.value); old = before.poValue; kind = 'money'; break;
        default: throw new HttpError(400, 'Unknown field');
      }
      await patchPoLines(id, all.map((l) => l.id), { [col]: value });
      if (b.field === 'poNo' && value !== poNo) { // the PO's progress link follows its number
        const links = await getPoLinks(id);
        if (links[poNo]) { links[value as string] = links[poNo]; delete links[poNo]; await setPoLinks(id, links); }
      }
      const label = { vendor: 'Contractor', poNo: 'PO No', poDate: 'PO date', scope: 'Scope of work', poValue: 'PO value' }[b.field as string];
      await log({ action: 'CONTRACT_PO_EDITED', activityName: `${before.vendor} – PO ${poNo}`, fieldName: label, oldValue: shown(old, kind), newValue: shown(value, kind) });
      return ok(await load(home));
    }
    const line = lines.find((l) => l.id === b.id);
    if (!line) throw new HttpError(404, 'Invoice row not found in this project');
    let col: string; let value: unknown; let kind = 'text'; let old: unknown;
    switch (b.field) {
      case 'invoiceNo': col = 'invoice_no'; value = text(b.value, 60, 'Invoice no'); old = line.invoiceNo; break;
      case 'invoiceDate': col = 'invoice_date'; value = dateOrEmpty(b.value, 'Invoice date'); old = line.invoiceDate; break;
      case 'invoiceValue': col = 'invoice_value'; value = money(b.value); old = line.invoiceValue; kind = 'money'; break;
      case 'paymentValue': col = 'payment_value'; value = money(b.value); old = line.paymentValue; kind = 'money'; break;
      case 'paymentDate': col = 'payment_date'; value = dateOrEmpty(b.value, 'Payment date'); old = line.paymentDate; break;
      case 'status': {
        col = 'status'; old = line.status;
        value = text(b.value, 40, 'Status').toUpperCase();
        if (!['PAYMENT DONE', 'WIP'].includes(value as string)) throw new HttpError(400, "Status must be 'PAYMENT DONE' or 'WIP'");
        break;
      }
      default: throw new HttpError(400, 'Unknown field');
    }
    await patchPoLines(id, [line.id], { [col]: value });
    const label = { invoiceNo: 'Invoice no', invoiceDate: 'Invoice date', invoiceValue: 'Invoice basic value', paymentValue: 'Payment value', paymentDate: 'Payment date', status: 'Status' }[b.field as string];
    await log({ action: 'CONTRACT_PO_EDITED', activityName: `${line.vendor} – PO ${line.poNo} – invoice ${line.invoiceNo || line.lineNo}`, fieldName: label, oldValue: shown(old, kind), newValue: shown(value, kind) });
    return ok(await load(home));
  }

  if (b.action === 'linkPo') {
    await materialize(id, b.poNo, u.email);
    const poNo = text(b.poNo, 60, 'PO No');
    const lines = await listPoLines(id);
    if (!poNo || !lines.some((l) => l.poNo === poNo)) throw new HttpError(404, 'PO not found in this project');
    const links = await getPoLinks(id);
    const cur: { activityIds: string[]; manualPct: number | null; workHeading?: string | null } = { activityIds: [...(links[poNo]?.activityIds ?? [])], manualPct: links[poNo]?.manualPct ?? null, workHeading: links[poNo]?.workHeading ?? null };
    const oldHeading = cur.workHeading ?? null;
    const acts: Activity[] = await home.all();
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
    if (b.workHeading !== undefined) cur.workHeading = text(b.workHeading, 60, 'Work heading') || null;
    if (!cur.workHeading) delete cur.workHeading;
    if (!cur.activityIds.length && cur.manualPct == null && !cur.workHeading) delete links[poNo];
    else links[poNo] = cur;
    await setPoLinks(id, links);
    const vendor = lines.find((l) => l.poNo === poNo)?.vendor ?? '';
    if (b.workHeading !== undefined) await log({ action: 'CONTRACT_PO_LINKED', activityName: `${vendor} – PO ${poNo}`, fieldName: 'work heading', oldValue: oldHeading, newValue: cur.workHeading ?? '(automatic)' });
    else await log({ action: 'CONTRACT_PO_LINKED', activityName: `${vendor} – PO ${poNo}`, fieldName: 'progress from', oldValue: old, newValue: show(cur) });
    return ok(await load(home));
  }

  throw new HttpError(400, 'Unknown action');
});
