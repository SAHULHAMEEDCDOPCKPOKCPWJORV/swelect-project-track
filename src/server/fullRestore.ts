// Restore from a complete backup: validate → preview → safety backup → one-transaction apply.
// Nothing is written until an administrator confirms the preview. The database changes run inside one
// Postgres transaction (swelect_restore_apply): if anything fails, every table stays exactly as it was.
import { createHash, randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { type BackupDb, type Row } from './backupDb';
import { decryptBackup } from './backupCrypto';
import { createFullBackup, FORMAT, FORMAT_VERSION, getFullBackupFile, needDb, orderTables, readCatalog, ROOT, saveBackup, type Catalog, type CatTable, prune } from './fullBackup';
import type { FullBackupMeta, FullBackupSummary, RestoreMode, RestorePreview, RestoreTablePreview, VerificationCheck } from '@/lib/fullBackupTypes';

interface ManifestTable { name: string; rowsInDatabase: number; rowsInBackup: number; filtered: boolean; pk: string[]; columns: string[]; jsonColumns: string[]; data: string }
interface Manifest {
  app: string; format: string; version: number; id: string; createdAt: string; createdBy: string; trigger: string; scope: string;
  options: { projectId?: string; projectName?: string; from?: string; to?: string }; restorable: RestoreMode[];
  tables: ManifestTable[]; redactions: { table: string; column?: string; key?: string; what: string }[];
  projects: { id: string; name: string; code: string; activities: number }[];
  totals: { tables: number; records: number; documents: number };
}
export interface Opened { manifest: Manifest; zip: JSZip; checks: VerificationCheck[]; ok: boolean }

/** Tables a restore never writes: earlier backups, the restore staging area, short-lived counters. */
const NEVER = new Set(['swelect_backups', 'swelect_restore_stage', 'swelect_rate_limits']);
/** Live operational settings that belong to the running system, not to the data. */
const LIVE_SETTINGS = /^(backup\.|automation\.lastRun$|news\.lastFetch$)/;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const canon = (r: Row, cols: string[]) => JSON.stringify(cols.map((c) => r[c] ?? null));

export async function openBackup(file: Buffer): Promise<Opened> {
  const checks: VerificationCheck[] = [];
  let plain: Buffer;
  try { plain = decryptBackup(file); checks.push({ name: 'File opened (encryption and integrity seal)', ok: true, detail: `${(file.length / 1048576).toFixed(2)} MB` }); }
  catch (e) { throw new Error((e as Error).message); }
  const zip = await JSZip.loadAsync(plain).catch(() => { throw new Error('The backup file is damaged (not a valid archive)'); });
  const mf = zip.file(`${ROOT}/06_BACKUP_INFORMATION/backup_manifest.json`);
  if (!mf) throw new Error('This is not a SWELECT complete backup (manifest missing)');
  const manifest = JSON.parse(await mf.async('string')) as Manifest;
  const compatible = manifest.app === 'SWELECT Project Control' && manifest.format === FORMAT && manifest.version <= FORMAT_VERSION;
  checks.push({ name: 'Backup format is compatible', ok: compatible, detail: `${manifest.format} v${manifest.version} from ${manifest.createdAt}` });

  const cf = zip.file(`${ROOT}/06_BACKUP_INFORMATION/file_checksums.json`);
  if (!cf) checks.push({ name: 'Every file present and unchanged (checksums)', ok: false, detail: 'checksum list missing' });
  else {
    const list = (JSON.parse(await cf.async('string')) as { files: Record<string, { sha256: string }> }).files;
    const bad: string[] = [];
    for (const [p, c] of Object.entries(list)) {
      const f = zip.file(`${ROOT}/${p}`);
      if (!f) bad.push(`missing ${p}`);
      else if (sha(await f.async('nodebuffer')) !== c.sha256) bad.push(`changed ${p}`);
    }
    checks.push({ name: 'Every file present and unchanged (checksums)', ok: !bad.length, detail: bad.length ? bad.slice(0, 5).join('; ') : `${Object.keys(list).length} files verified` });
  }
  const countBad: string[] = [];
  for (const t of manifest.tables) {
    const f = zip.file(`${ROOT}/${t.data}`);
    if (!f) { countBad.push(`${t.name}: data missing`); continue; }
    const n = (JSON.parse(await f.async('string')) as { rows: Row[] }).rows.length;
    if (n !== t.rowsInBackup) countBad.push(`${t.name}: ${n} rows, manifest says ${t.rowsInBackup}`);
  }
  checks.push({ name: 'Record counts match the manifest', ok: !countBad.length, detail: countBad.length ? countBad.slice(0, 5).join('; ') : `${manifest.tables.length} tables, ${manifest.totals.records} records` });
  return { manifest, zip, checks, ok: checks.every((c) => c.ok) };
}

async function tableRows(o: Opened, t: string): Promise<{ columns: string[]; rows: Row[] }> {
  const f = o.zip.file(`${ROOT}/01_DATABASE/data/${t}.json`);
  if (!f) return { columns: [], rows: [] };
  const d = JSON.parse(await f.async('string')) as { columns: string[]; rows: Row[] };
  return { columns: d.columns, rows: d.rows };
}

async function liveRows(db: BackupDb, t: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let off = 0; ; off += 2000) {
    const p = await db.rpc<{ rows: Row[] }>('swelect_backup_rows', { p_table: t, p_offset: off, p_limit: 2000 });
    out.push(...p.rows);
    if (p.rows.length < 2000) break;
  }
  return out;
}

export interface RestoreSelection { projectId?: string; tables?: string[] }
interface Step {
  table: string; mode: 'replace' | 'project' | 'upsert' | 'insert_missing'; columns: string[]; pk: string[]; json: string[];
  projectColumn?: string; projectId?: string; keep: string[]; rows: Row[];
}

function defaultMode(t: string): Step['mode'] {
  if (t === 'swelect_users') return 'upsert'; // never removes an account; passwords stay as they are
  if (t === 'swelect_audit_logs') return 'insert_missing'; // history is only ever added to
  return 'replace';
}

async function plan(db: BackupDb, o: Opened, live: Catalog, mode: RestoreMode, sel: RestoreSelection) {
  const m = o.manifest;
  const checks: VerificationCheck[] = [];
  const warnings: string[] = [];
  if (!m.restorable.includes(mode)) throw new Error(`This backup (${m.scope}${m.options.from || m.options.to ? ', date-filtered' : ''}) cannot be used for a ${mode} restore. Allowed: ${m.restorable.join(', ')}`);
  const liveT = new Map(live.tables.map((t) => [t.name, t]));
  const redactedKeys = new Map<string, Set<string>>();
  for (const r of m.redactions) if (r.key) { const s = redactedKeys.get(r.table) ?? new Set<string>(); s.add(r.key); redactedKeys.set(r.table, s); }

  let names: string[] = [];
  const projectTable = (t: ManifestTable) => t.name === 'swelect_projects' || t.columns.includes('project_id') || t.name === 'swelect_settings';
  if (mode === 'complete') names = m.tables.map((t) => t.name);
  else if (mode === 'project') {
    if (!sel.projectId) throw new Error('Choose the project to restore');
    if (!m.projects.some((p) => p.id === sel.projectId)) throw new Error('That project is not in this backup');
    names = m.tables.filter((t) => projectTable(t) && !/(_bak_|_backup_\d|_deleted_\d)/.test(t.name)).map((t) => t.name);
  } else if (mode === 'tables') {
    if (!sel.tables?.length) throw new Error('Choose at least one table to restore');
    const unknown = sel.tables.filter((t) => !m.tables.some((x) => x.name === t));
    if (unknown.length) throw new Error(`Not in this backup: ${unknown.join(', ')}`);
    names = sel.tables;
  } else if (mode === 'configuration') names = m.tables.filter((t) => /(settings|holiday|_users$)/.test(t.name) && !/_deleted_/.test(t.name)).map((t) => t.name);

  const skipped: RestoreTablePreview[] = [];
  const compatBad: string[] = [];
  const steps: Step[] = [];
  for (const name of names) {
    const mt = m.tables.find((t) => t.name === name)!;
    const lt = liveT.get(name);
    if (NEVER.has(name)) { skipped.push({ table: name, mode: 'skip', backupRows: mt.rowsInBackup, liveRows: lt?.rows ?? 0, willAdd: 0, willUpdate: 0, willDelete: 0, unchanged: 0, note: 'never restored (system table)' }); continue; }
    if (!lt) { skipped.push({ table: name, mode: 'skip', backupRows: mt.rowsInBackup, liveRows: 0, willAdd: 0, willUpdate: 0, willDelete: 0, unchanged: 0, note: 'table no longer exists in the database; skipped (structure is never changed by a restore)' }); warnings.push(`${name} is in the backup but not in the database; it is skipped.`); continue; }
    const liveCols = new Set(lt.columns.map((c) => c.name));
    const missingCols = mt.columns.filter((c) => !liveCols.has(c));
    if (missingCols.length) { compatBad.push(`${name}: columns ${missingCols.join(', ')} no longer exist`); continue; }
    const missingRequired = lt.columns.filter((c) => c.notNull && !c.default && !mt.columns.includes(c.name)).map((c) => c.name);
    if (missingRequired.length) { compatBad.push(`${name}: required columns ${missingRequired.join(', ')} are not in the backup`); continue; }
    const { rows } = await tableRows(o, name);
    const redacted = redactedKeys.get(name) ?? new Set<string>();
    const pkOf = (r: Row) => lt.pk.map((k) => r[k]).join('|');
    let use = rows.filter((r) => !redacted.has(pkOf(r)));
    let stepMode: Step['mode'] = defaultMode(name);
    const keep = [...redacted];
    let projectColumn: string | undefined, projectId: string | undefined;
    if (name === 'swelect_settings') {
      use = use.filter((r) => !LIVE_SETTINGS.test(String(r.key)));
      if (mode === 'configuration') stepMode = 'upsert';
      if (mode === 'project') { use = use.filter((r) => String(r.key).includes(sel.projectId!)); stepMode = 'upsert'; }
    }
    if (mode === 'project' && name !== 'swelect_settings') {
      projectColumn = name === 'swelect_projects' ? 'id' : 'project_id';
      projectId = sel.projectId;
      use = use.filter((r) => r[projectColumn!] === projectId);
      if (stepMode === 'replace') stepMode = 'project';
    }
    steps.push({ table: name, mode: stepMode, columns: mt.columns, pk: lt.pk, json: lt.columns.filter((c) => c.isJson && mt.columns.includes(c.name)).map((c) => c.name), projectColumn, projectId, keep, rows: use });
    if (redacted.size) warnings.push(`${name}: ${redacted.size} row(s) holding secrets were not in the backup and are kept as they are now.`);
  }
  checks.push({ name: 'Backup matches the current database structure', ok: !compatBad.length, detail: compatBad.length ? compatBad.join('; ') : `${steps.length} tables compatible` });

  // order parents first, and preview every change
  const ordered = orderTables(steps.map((s) => liveT.get(s.table)!)).map((t) => steps.find((s) => s.table === t.name)!);
  const tables: RestoreTablePreview[] = [];
  const after = new Map<string, Set<string>>(); // table -> primary-key values after the restore
  for (const s of ordered) {
    const lt = liveT.get(s.table)!;
    const live = await liveRows(db, s.table);
    const pkOf = (r: Row) => s.pk.map((k) => r[k]).join('|');
    const scope = s.mode === 'project' ? live.filter((r) => r[s.projectColumn!] === s.projectId) : live;
    const liveBy = new Map(scope.map((r) => [pkOf(r), r]));
    const backBy = new Map(s.rows.map((r) => [pkOf(r), r]));
    let add = 0, upd = 0, same = 0, del = 0;
    if (!s.pk.length) { add = s.rows.length; del = s.mode === 'replace' || s.mode === 'project' ? scope.length : 0; }
    else {
      for (const [k, r] of backBy) { const l = liveBy.get(k); if (!l) add++; else if (s.mode === 'insert_missing' || canon(l, s.columns) === canon(r, s.columns)) same++; else upd++; }
      if (s.mode === 'replace' || s.mode === 'project') for (const k of liveBy.keys()) if (!backBy.has(k) && !s.keep.includes(k)) del++;
    }
    tables.push({ table: s.table, mode: s.mode, backupRows: s.rows.length, liveRows: lt.rows, willAdd: add, willUpdate: upd, willDelete: del, unchanged: same,
      note: s.mode === 'upsert' && s.table === 'swelect_users' ? 'accounts are added or updated, never removed; passwords are not changed' : s.mode === 'insert_missing' ? 'history: only missing entries are added' : undefined });
    const keys = new Set<string>();
    if (s.mode === 'replace') { for (const k of backBy.keys()) keys.add(k); for (const k of s.keep) if (liveBy.has(k)) keys.add(k); }
    else if (s.mode === 'project') { for (const r of live) if (r[s.projectColumn!] !== s.projectId) keys.add(pkOf(r)); for (const k of backBy.keys()) keys.add(k); }
    else { for (const r of live) keys.add(pkOf(r)); for (const k of backBy.keys()) keys.add(k); }
    after.set(s.table, keys);
    if (s.table === 'swelect_users') {
      const liveEmail = new Map(live.map((r) => [String(r.email).toLowerCase(), String(r.id)]));
      const clash = s.rows.filter((r) => liveEmail.has(String(r.email).toLowerCase()) && liveEmail.get(String(r.email).toLowerCase()) !== r.id);
      if (clash.length) checks.push({ name: 'User e-mails do not clash', ok: false, detail: clash.map((r) => r.email).join(', ') });
      const newUsers = s.rows.filter((r) => !live.some((l) => l.id === r.id));
      if (newUsers.length) warnings.push(`${newUsers.length} account(s) will be created without a password (${newUsers.map((r) => r.email).join(', ')}): set a temporary password for them on the Users page.`);
    }
  }

  // foreign keys: every restored child row must point at a parent that exists after the restore
  const fkBad: string[] = [];
  for (const s of ordered) {
    for (const c of liveT.get(s.table)!.constraints.filter((x) => x.type === 'f' && x.refTable)) {
      const cols = c.columns ?? [];
      const parentKeys = after.get(c.refTable!) ?? new Set((await liveRows(db, c.refTable!)).map((r) => (liveT.get(c.refTable!)?.pk ?? ['id']).map((k) => r[k]).join('|')));
      const orphans = s.rows.filter((r) => cols.every((k) => r[k] != null) && !parentKeys.has(cols.map((k) => r[k]).join('|')));
      if (orphans.length) fkBad.push(`${s.table}: ${orphans.length} row(s) point to missing ${c.refTable}`);
    }
    // parents being removed take their children with them (cascade): say so
    if (s.mode === 'replace' || s.mode === 'project') {
      for (const child of live.tables.filter((t) => t.constraints.some((x) => x.type === 'f' && x.refTable === s.table) && !steps.some((x) => x.table === t.name))) {
        const p = tables.find((t) => t.table === s.table);
        if (p?.willDelete) warnings.push(`${child.name} is not part of this restore, but its rows that belong to the ${p.willDelete} removed ${s.table} row(s) will be removed with them.`);
      }
    }
  }
  checks.push({ name: 'Table relationships (foreign keys) are complete', ok: !fkBad.length, detail: fkBad.length ? fkBad.join('; ') : 'every link points to an existing record' });
  return { steps: ordered, tables: [...tables, ...skipped], checks, warnings };
}

async function documentsPlan(db: BackupDb, o: Opened, live: Catalog) {
  const f = o.zip.file(`${ROOT}/03_DOCUMENTS/documents_index.json`);
  const files = f ? (JSON.parse(await f.async('string')) as { files: { bucket: string; name: string; path: string; type: string | null }[] }).files : [];
  const liveSet = new Set((live.storage.list ?? []).map((x) => `${x.bucket}/${x.name}`));
  return { files, willUpload: files.filter((x) => !liveSet.has(`${x.bucket}/${x.name}`)), alreadyThere: files.filter((x) => liveSet.has(`${x.bucket}/${x.name}`)).length };
}

async function load(id: string, db: BackupDb) {
  const { meta, file } = await getFullBackupFile(id, db);
  return { meta, opened: await openBackup(file) };
}

export async function previewRestore(id: string, mode: RestoreMode, sel: RestoreSelection, db = needDb()): Promise<RestorePreview> {
  const { meta, opened } = await load(id, db);
  const live = await readCatalog(db);
  const checks = [...opened.checks];
  let tables: RestoreTablePreview[] = [], warnings: string[] = [];
  const docs = { inBackup: 0, willUpload: 0, alreadyThere: 0 };
  if (mode === 'documents') {
    const d = await documentsPlan(db, opened, live);
    Object.assign(docs, { inBackup: d.files.length, willUpload: d.willUpload.length, alreadyThere: d.alreadyThere });
    if (!d.files.length) warnings.push('This backup has no uploaded files.');
    if (d.alreadyThere) warnings.push(`${d.alreadyThere} file(s) already exist and are left as they are (never overwritten).`);
  } else if (opened.ok) {
    const p = await plan(db, opened, live, mode, sel);
    tables = p.tables; warnings = p.warnings; checks.push(...p.checks);
  }
  const totals = tables.reduce((s, t) => ({ add: s.add + t.willAdd, update: s.update + t.willUpdate, delete: s.delete + t.willDelete }), { add: 0, update: 0, delete: 0 });
  return { backupId: id, backupAt: opened.manifest.createdAt ?? meta.createdAt, mode, ok: checks.every((c) => c.ok), checks, tables, documents: docs, warnings, totals };
}

export interface RestoreResult { safety: FullBackupMeta; tables: { table: string; mode: string; deleted: number; written: number }[]; documents: { uploaded: number; skipped: number } }

export async function applyRestore(id: string, mode: RestoreMode, sel: RestoreSelection, by: string, progress: (pct: number, stage: string) => Promise<void> | void = () => undefined, db = needDb()): Promise<RestoreResult> {
  await progress(3, 'Checking the backup file');
  const { opened } = await load(id, db);
  if (!opened.ok) throw new Error(`The backup failed its checks: ${opened.checks.filter((c) => !c.ok).map((c) => c.detail).join('; ')}`);
  const live = await readCatalog(db);
  const p = mode === 'documents' ? null : await plan(db, opened, live, mode, sel);
  if (p && !p.checks.every((c) => c.ok)) throw new Error(p.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('; '));

  // a fresh backup of the current system first; stop if it is not verified
  await progress(10, 'Taking a fresh backup of the current data first');
  const safety = await createFullBackup({ scope: 'full', trigger: 'pre-restore', by }, (pct, stage) => progress(10 + pct * 0.5, `Safety backup: ${stage}`), db);
  if (safety.summary.status !== 'verified') throw new Error(`The safety backup did not verify (${safety.id}); nothing was restored.`);

  const result: RestoreResult = { safety, tables: [], documents: { uploaded: 0, skipped: 0 } };
  if (p) {
    const job = `RS-${randomUUID()}`;
    try {
      let done = 0;
      const total = p.steps.reduce((s, x) => s + Math.ceil(x.rows.length / 500), 0) || 1;
      for (const s of p.steps) {
        for (let i = 0, seq = 0; i < s.rows.length; i += 500, seq++) {
          await db.insert('swelect_restore_stage', [{ job_id: job, tbl: s.table, seq, rows: s.rows.slice(i, i + 500) }]);
          await progress(62 + (25 * ++done) / total, `Preparing ${s.table}`);
        }
      }
      await progress(90, 'Applying all changes in one transaction');
      const planJson = p.steps.map(({ rows: _rows, ...s }) => s);
      result.tables = await db.rpc('swelect_restore_apply', { p_job: job, p_plan: planJson });
    } catch (e) {
      await db.remove('swelect_restore_stage', { job_id: job }).catch(() => undefined);
      throw new Error(`The restore failed and was rolled back, so nothing was changed. Safety backup ${safety.id} is kept. Reason: ${(e as Error).message}`);
    }
  }
  if (mode === 'complete' || mode === 'documents') {
    const d = await documentsPlan(db, opened, live);
    for (const f of d.willUpload) {
      const z = opened.zip.file(`${ROOT}/${f.path}`);
      if (!z || !db.storage) continue;
      const r = await db.storage.uploadIfMissing(f.bucket, f.name, await z.async('nodebuffer'), f.type ?? undefined);
      if (r === 'uploaded') result.documents.uploaded++; else result.documents.skipped++;
    }
    result.documents.skipped += d.alreadyThere;
  }
  await progress(100, 'Restore complete');
  return result;
}

/** An uploaded backup file: checked, then kept in the history so it can be previewed and restored. */
export async function importBackupFile(file: Buffer, by: string, db = needDb()): Promise<FullBackupMeta> {
  const o = await openBackup(file);
  const m = o.manifest;
  const summary: FullBackupSummary = {
    format: 'swbk1', status: o.ok ? 'verified' : 'failed', scope: m.scope as FullBackupSummary['scope'], trigger: 'uploaded', options: m.options,
    tables: m.tables.length, tablesWithRows: m.tables.filter((t) => t.rowsInBackup > 0).length, records: m.totals.records, projects: m.projects.length,
    documents: m.totals.documents, files: Object.keys(o.zip.files).filter((k) => !o.zip.files[k].dir).length, zipBytes: 0, sha256: createHash('sha256').update(file).digest('hex'),
    checks: o.checks, seconds: 0, restorable: m.restorable, tableNames: m.tables.map((t) => t.name),
  };
  const meta: FullBackupMeta = { id: `FU-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}-${randomUUID().slice(0, 4)}`, createdAt: new Date().toISOString(), createdBy: by, kind: 'full-uploaded', sizeBytes: file.length, summary: { ...summary, options: { ...m.options, from: m.options.from, to: m.options.to } } };
  await saveBackup({ meta, file }, db);
  await prune(db);
  return { ...meta, summary: { ...meta.summary } };
}

export type { CatTable };
