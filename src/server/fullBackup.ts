// Complete Application Backup.
// - Finds every table in the database by itself (no fixed list), exports every row page by page with the table's
//   exact row count from the same database statement, and proves the counts match before calling a backup good.
// - Builds the ZIP layout (01_DATABASE … 06_BACKUP_INFORMATION), checksums every file, encrypts the ZIP
//   (AES-256-GCM, server key), re-opens it to verify, and keeps it in the app's backup table.
// - Never includes passwords: password-hash columns are left out, settings secrets are removed.
// Numbers and JSON values travel as exact text (see swelect_backup_rows), so nothing is rounded.
import { createHash, randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { backupDb, type BackupDb, type Row } from './backupDb';
import { backupKey, backupKeyConfigured, decryptBackup, encryptBackup } from './backupCrypto';
import { textPdf, type PdfLine } from './miniPdf';
import {
  DEFAULT_SCHEDULE, type BackupDashboard, type BackupJob, type BackupSchedule, type BackupScope, type BackupTrigger,
  type FullBackupMeta, type FullBackupSummary, type RestoreMode, type VerificationCheck,
} from '@/lib/fullBackupTypes';

export const ROOT = 'COMPLETE_APPLICATION_BACKUP';
export const FORMAT = 'SWELECT-COMPLETE-BACKUP';
export const FORMAT_VERSION = 1;
const BACKUP_TABLE = 'swelect_backups';
const SETTINGS = 'swelect_settings';
const PAGE = 2000;

// ---------- catalog ----------
export interface CatCol { name: string; type: string; notNull: boolean; default: string | null; isArray: boolean; isJson: boolean }
export interface CatCon { name: string; type: string; def: string; refTable?: string | null; columns?: string[] | null }
export interface CatTable { name: string; rows: number; bytes: number; rls: boolean; columns: CatCol[]; pk: string[]; constraints: CatCon[]; indexes: { name: string; def: string }[]; triggers: string[] }
export interface Catalog {
  database: string; server: string; at: string; tables: CatTable[];
  functions: { name: string; def: string }[]; views: { name: string; def: string }[];
  storage: { available: boolean; buckets: number; files: number; bytes: number; list?: { bucket: string; name: string; size: number | null; type: string | null; updated: string | null }[] };
}

export class BackupUnavailable extends Error {}
export function needDb(): BackupDb {
  const db = backupDb();
  if (!db) throw new BackupUnavailable('Complete backups need the live database (not available in demo mode).');
  return db;
}

export async function readCatalog(db = needDb()): Promise<Catalog> {
  const c = await db.rpc<Catalog>('swelect_backup_catalog', {});
  c.tables = c.tables.map((t) => ({ ...t, rows: Number(t.rows), bytes: Number(t.bytes) }));
  return c;
}

/** Parents before children (foreign keys), otherwise alphabetical. */
export function orderTables(tables: CatTable[]): CatTable[] {
  const names = new Set(tables.map((t) => t.name));
  const deps = new Map(tables.map((t) => [t.name, new Set(t.constraints.filter((c) => c.type === 'f' && c.refTable && c.refTable !== t.name && names.has(c.refTable)).map((c) => c.refTable!))]));
  const out: CatTable[] = [];
  const left = [...tables].sort((a, b) => a.name.localeCompare(b.name));
  while (left.length) {
    const i = left.findIndex((t) => [...deps.get(t.name)!].every((d) => out.some((o) => o.name === d)));
    out.push(...left.splice(i < 0 ? 0 : i, 1));
  }
  return out;
}

// ---------- what never leaves the database ----------
/** Column names that hold credentials. */
export const SECRET_COLUMN = /^(password|password_hash|pass_hash|secret|api_key|apikey|access_token|refresh_token|token)$|_(hash|token|secret)$/i;
/** Keys inside JSON values that hold credentials. */
const SECRET_FIELD = /^(hash|password|passwordhash|password_hash|token|secret|apikey|api_key|accesstoken|access_token|refreshtoken|refresh_token|privatekey|private_key)$/i;
/** Settings rows that are secrets as a whole. */
const SECRET_SETTINGS = new Set(['secrets']);
/** Tables whose rows are earlier backups: their content column is not copied again. */
const BACKUP_CONTENT_COLUMNS: Record<string, string[]> = { [BACKUP_TABLE]: ['data'] };

export interface Redaction { table: string; column?: string; key?: string; what: string }

function stripSecrets(v: unknown): { value: unknown; removed: string[] } {
  const removed: string[] = [];
  const walk = (x: unknown, path: string): unknown => {
    if (Array.isArray(x)) return x.map((y, i) => walk(y, `${path}[${i}]`));
    if (x && typeof x === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, y] of Object.entries(x)) {
        if (SECRET_FIELD.test(k)) { removed.push(`${path}.${k}`.replace(/^\./, '')); continue; }
        o[k] = walk(y, `${path}.${k}`);
      }
      return o;
    }
    return x;
  };
  return { value: walk(v, ''), removed };
}

// ---------- scope ----------
const DATE_COLUMNS = ['timestamp', 'work_date', 'paid_on', 'day', 'at', 'posted_at', 'published_at', 'payment_date', 'invoice_date', 'date'];
const FINANCIAL = /(contract|payment|po_line|invoice|purchase|budget|cost|financ)/i;
const CONFIG = /(settings|holiday|_users$|incharge)/i;
const TEMPORARY = /(_bak_|_backup_\d|_deleted_\d)/i;

export interface BackupOptions { scope: BackupScope; projectId?: string; from?: string; to?: string; trigger: BackupTrigger; by: string }

function tablesInScope(cat: Catalog, o: BackupOptions): CatTable[] {
  const t = cat.tables;
  switch (o.scope) {
    case 'full': case 'database': return t;
    case 'documents': return [];
    case 'project': return t.filter((x) => !TEMPORARY.test(x.name) && (x.name === 'swelect_projects' || x.name === SETTINGS || x.columns.some((c) => c.name === 'project_id')));
    case 'financial': return t.filter((x) => !TEMPORARY.test(x.name) && (FINANCIAL.test(x.name) || x.name === 'swelect_projects' || x.name === SETTINGS));
    case 'configuration': return t.filter((x) => !TEMPORARY.test(x.name) && CONFIG.test(x.name));
  }
}

function rowFilter(t: CatTable, o: BackupOptions): ((r: Row) => boolean) | null {
  const fs: ((r: Row) => boolean)[] = [];
  if (o.scope === 'project' && o.projectId) {
    const pid = o.projectId;
    if (t.name === 'swelect_projects') fs.push((r) => r.id === pid);
    else if (t.name === SETTINGS) fs.push((r) => String(r.key).includes(pid));
    else fs.push((r) => r.project_id === pid);
  }
  if (o.scope === 'financial' && t.name === SETTINGS) fs.push((r) => String(r.key).startsWith('contracts.'));
  if ((o.from || o.to) && t.name !== 'swelect_projects') {
    const col = DATE_COLUMNS.find((c) => t.columns.some((x) => x.name === c));
    if (col) {
      const from = o.from ?? '0000', to = o.to ? `${o.to}￿` : '￿';
      fs.push((r) => r[col] == null || (String(r[col]) >= from && String(r[col]) <= to));
    }
  }
  return fs.length ? (r) => fs.every((f) => f(r)) : null;
}

// ---------- export ----------
interface TableExport {
  t: CatTable; columns: CatCol[]; excluded: { column: string; reason: string }[];
  /** Rows left out on purpose (secret settings). */
  omitted?: number;
  countInDb: number; fetched: number; rows: Row[]; filtered: boolean; attempts: number; ok: boolean; detail: string;
}

async function exportTable(db: BackupDb, t: CatTable, o: BackupOptions, redactions: Redaction[]): Promise<TableExport> {
  const excluded = [
    ...t.columns.filter((c) => SECRET_COLUMN.test(c.name)).map((c) => ({ column: c.name, reason: 'password or secret (never exported)' })),
    ...(BACKUP_CONTENT_COLUMNS[t.name] ?? []).map((c) => ({ column: c, reason: 'contents of earlier backups (kept as their own files)' })),
  ];
  const drop = new Set(excluded.map((e) => e.column));
  const columns = t.columns.filter((c) => !drop.has(c.name));
  let last: TableExport | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const rows: Row[] = [];
    const counts = new Set<number>();
    for (let off = 0; ; off += PAGE) {
      // the left-out columns (secrets, earlier backups' contents) are not even read: large tables page fast
      const page = await db.rpc<{ count: number | string; rows: Row[] }>('swelect_backup_rows', { p_table: t.name, p_offset: off, p_limit: PAGE, p_exclude: [...drop] });
      counts.add(Number(page.count));
      rows.push(...page.rows);
      if (page.rows.length < PAGE) break;
    }
    const countInDb = Math.max(...counts);
    const ok = counts.size === 1 && rows.length === countInDb;
    last = { t, columns, excluded, countInDb, fetched: rows.length, rows, filtered: false, attempts: attempt, ok, detail: ok ? '' : `table changed while it was being copied (database ${[...counts].join('/')} rows, copied ${rows.length})` };
    if (ok) break;
  }
  const ex = last!;
  for (const r of ex.rows) for (const c of drop) delete r[c];
  if (t.name === SETTINGS) {
    const all = ex.rows.length;
    ex.rows = ex.rows.filter((r) => {
      if (SECRET_SETTINGS.has(String(r.key))) { redactions.push({ table: t.name, key: String(r.key), what: 'whole value (secret settings)' }); return false; }
      return true;
    });
    ex.omitted = all - ex.rows.length;
  }
  // remove credential fields inside JSON values
  const jsonCols = columns.filter((c) => c.isJson).map((c) => c.name);
  for (const r of ex.rows) for (const c of jsonCols) {
    if (typeof r[c] !== 'string') continue;
    let parsed: unknown;
    try { parsed = JSON.parse(r[c]); } catch { continue; }
    const s = stripSecrets(parsed);
    if (s.removed.length) {
      r[c] = JSON.stringify(s.value);
      redactions.push({ table: t.name, column: c, key: t.pk.map((k) => r[k]).join('|'), what: s.removed.join(', ') });
    }
  }
  const f = rowFilter(t, o);
  if (f) { ex.rows = ex.rows.filter(f); ex.filtered = true; }
  return ex;
}

// ---------- file writers ----------
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ident = (s: string) => (/^[a-z_][a-z0-9_]*$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`);

function pgArray(v: unknown[]): string {
  return `{${v.map((x) => (x === null ? 'NULL' : Array.isArray(x) ? pgArray(x) : `"${String(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)).join(',')}}`;
}
export function sqlLiteral(v: unknown, c: CatCol): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (c.isArray && Array.isArray(v)) return `${q(pgArray(v))}::${c.type}`;
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return c.type === 'text' ? q(s) : `${q(s)}::${c.type}`;
}

export function schemaSql(cat: Catalog, tables: CatTable[]): string {
  const out: string[] = [
    '-- SWELECT Project Control: database structure',
    `-- Exported ${cat.at} from database "${cat.database}" (PostgreSQL ${cat.server}).`,
    '-- Run on an empty PostgreSQL 15+ database (Supabase or plain). Data: database_data.sql.',
    'SET client_encoding = \'UTF8\';', 'SET check_function_bodies = false;', '',
  ];
  for (const t of tables) {
    const cols = t.columns.map((c) => `  ${ident(c.name)} ${c.type}${c.notNull ? ' NOT NULL' : ''}${c.default ? ` DEFAULT ${c.default}` : ''}`);
    out.push(`CREATE TABLE IF NOT EXISTS public.${ident(t.name)} (\n${cols.join(',\n')}\n);`);
  }
  out.push('');
  for (const kind of ['p', 'u', 'c', 'x', 'f']) {
    for (const t of tables) for (const c of t.constraints.filter((x) => x.type === kind)) {
      if (kind === 'f' && c.refTable && !tables.some((x) => x.name === c.refTable)) continue;
      out.push(`ALTER TABLE public.${ident(t.name)} ADD CONSTRAINT ${ident(c.name)} ${c.def};`);
    }
  }
  out.push('');
  for (const t of tables) for (const i of t.indexes) out.push(`${i.def};`);
  out.push('');
  for (const t of tables) if (t.rls) out.push(`ALTER TABLE public.${ident(t.name)} ENABLE ROW LEVEL SECURITY;`);
  if (cat.functions.length) { out.push('', '-- Functions'); for (const f of cat.functions) out.push(`${f.def.trim()};`, ''); }
  if (cat.views.length) { out.push('-- Views'); for (const v of cat.views) out.push(`CREATE OR REPLACE VIEW public.${ident(v.name)} AS ${v.def.trim().replace(/;$/, '')};`); }
  const trg = tables.flatMap((t) => t.triggers);
  if (trg.length) { out.push('', '-- Triggers'); for (const x of trg) out.push(`${x};`); }
  return `${out.join('\n')}\n`;
}

/** A left-out column that the database requires gets a clear marker (never invented data). */
function omittedMarker(c: CatCol): string | null {
  if (!c.notNull || c.default) return null;
  if (c.isJson) return `${q(JSON.stringify({ omitted: 'not copied into this backup (earlier backup contents or a secret)' }))}::${c.type}`;
  if (c.type === 'text') return q('[not included in backup]');
  return null;
}

function dataSql(ex: TableExport): string {
  if (!ex.rows.length) return `-- ${ex.t.name}: no rows\n`;
  const markers = ex.t.columns.filter((c) => ex.excluded.some((e) => e.column === c.name)).map((c) => ({ c, v: omittedMarker(c) })).filter((x) => x.v);
  const names = [...ex.columns, ...markers.map((m) => m.c)].map((c) => ident(c.name)).join(', ');
  const lines: string[] = [`-- ${ex.t.name}: ${ex.rows.length} rows${markers.length ? ` (left out: ${markers.map((m) => m.c.name).join(', ')})` : ''}`];
  for (let i = 0; i < ex.rows.length; i += 200) {
    const vals = ex.rows.slice(i, i + 200).map((r) => `(${[...ex.columns.map((c) => sqlLiteral(r[c.name], c)), ...markers.map((m) => m.v)].join(', ')})`);
    lines.push(`INSERT INTO public.${ident(ex.t.name)} (${names}) VALUES\n${vals.join(',\n')};`);
  }
  return `${lines.join('\n')}\n`;
}

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csv = (head: string[], rows: unknown[][]) => `﻿${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
const num = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'item';
/** Readable copy of a row: json columns as objects (the exact text stays in 01_DATABASE/data). */
const readable = (r: Row, cols: CatCol[]) => { const o: Row = { ...r }; for (const c of cols) if (c.isJson) o[c.name] = parseJson(o[c.name]); return o; };

// ---------- progress / jobs ----------
type Progress = (pct: number, stage: string) => Promise<void> | void;

export async function getJob(db = needDb()): Promise<BackupJob | null> {
  const [r] = await db.select(SETTINGS, { columns: 'value', eq: { key: 'backup.job' }, limit: 1 });
  return (parseJson(r?.value) as BackupJob) ?? null;
}
export async function setJob(job: BackupJob, db = needDb()) {
  await db.upsert(SETTINGS, [{ key: 'backup.job', value: job, updated_at: new Date().toISOString() }], 'key');
}
/** Starts a job unless another one is still running (a run older than 10 minutes counts as stopped). */
export async function startJob(kind: BackupJob['kind'], by: string, db = needDb()): Promise<BackupJob> {
  const cur = await getJob(db);
  if (cur?.status === 'running' && Date.now() - Date.parse(cur.startedAt) < 10 * 60_000) throw new Error(`A ${cur.kind} is already running (${cur.stage}, ${cur.pct}%). Please wait for it to finish.`);
  const job: BackupJob = { id: `JOB-${randomUUID().slice(0, 8)}`, kind, status: 'running', pct: 0, stage: 'Starting', startedAt: new Date().toISOString(), by };
  await setJob(job, db);
  return job;
}
export function jobProgress(job: BackupJob, db = needDb()): Progress {
  let last = -10, lastStage = '';
  return async (pct, stage) => {
    const p = Math.round(pct);
    if (p - last < 3 && stage.split(' (')[0] === lastStage.split(' (')[0] && p < 100) return;
    last = p; lastStage = stage;
    Object.assign(job, { pct: p, stage });
    await setJob(job, db).catch(() => undefined);
  };
}

// ---------- the backup ----------
export interface BuiltBackup { meta: FullBackupMeta; file: Buffer }

export async function buildBackup(o: BackupOptions, progress: Progress = () => undefined, db = needDb()): Promise<BuiltBackup> {
  const t0 = Date.now();
  backupKey(); // fail early without a key
  const createdAt = new Date().toISOString();
  const id = `FB-${createdAt.slice(0, 19).replace(/\D/g, '')}-${randomUUID().slice(0, 4)}`;
  await progress(2, 'Reading database structure');
  const cat = await readCatalog(db);
  if (o.scope === 'project') {
    if (!o.projectId) throw new Error('Choose the project to back up');
    if (!(await db.select('swelect_projects', { columns: 'id', eq: { id: o.projectId }, limit: 1 })).length) throw new Error('That project was not found');
  }
  const tables = orderTables(tablesInScope(cat, o));
  const zip = new JSZip();
  const files = new Map<string, Buffer>();
  const add = (path: string, content: string | Buffer) => { const b = typeof content === 'string' ? Buffer.from(content, 'utf8') : content; files.set(path, b); zip.file(`${ROOT}/${path}`, b); };
  const redactions: Redaction[] = [];
  const exports: TableExport[] = [];
  const keep = new Map<string, TableExport>();
  const KEEP_FOR_FILES = /^swelect_(projects|activities|settings|users|holidays|company_holidays|reports|site_incharges|manpower_activity|manpower_daily|contract_packages|contract_payments|contract_po_lines|audit_logs)$/;
  const dataParts: string[] = [];
  const rowsOut = new Map<string, number>();

  // 1) every table
  for (const [i, t] of tables.entries()) {
    await progress(5 + (70 * i) / Math.max(1, tables.length), `Exporting ${t.name} (${i + 1} of ${tables.length})`);
    const ex = await exportTable(db, t, o, redactions);
    exports.push(ex);
    add(`01_DATABASE/data/${t.name}.json`, JSON.stringify({ table: t.name, columns: ex.columns.map((c) => c.name), encoding: { numbers: 'text', json: 'text' }, rows: ex.rows }));
    add(`01_DATABASE/tables/${t.name}.csv`, csv(ex.columns.map((c) => c.name), ex.rows.map((r) => ex.columns.map((c) => r[c.name]))));
    dataParts.push(dataSql(ex));
    rowsOut.set(t.name, ex.rows.length);
    if (KEEP_FOR_FILES.test(t.name)) keep.set(t.name, ex);
    else ex.rows = []; // rows are already in the ZIP; free the memory (counts are kept)
  }
  const exported = exports.map((e) => ({ name: e.t.name, rows: rowsOut.get(e.t.name) ?? 0 }));

  if (tables.length) {
    const schema = schemaSql(cat, tables);
    const data = `-- SWELECT Project Control: data (${createdAt})\n-- Password hashes and secrets are not included.\nSET client_encoding = 'UTF8';\nBEGIN;\n\n${dataParts.join('\n')}\nCOMMIT;\n`;
    add('01_DATABASE/database_schema.sql', schema);
    add('01_DATABASE/database_data.sql', data);
    add('01_DATABASE/complete_database.sql', `${schema}\n${data}`);
    add('01_DATABASE/schema.json', json({ database: cat.database, server: cat.server, tables: tables.map(({ rows: _r, bytes: _b, ...t }) => t), functions: cat.functions.map((f) => f.name), views: cat.views }));
    add('01_DATABASE/table_records.csv', csv(['table', 'rows_in_database', 'rows_in_backup', 'filtered', 'columns', 'excluded_columns', 'sha256_data_json'],
      exports.map((e) => [e.t.name, e.countInDb, rowsOut.get(e.t.name), e.filtered ? 'yes' : 'no', e.columns.length, e.excluded.map((x) => x.column).join(' '), sha256(files.get(`01_DATABASE/data/${e.t.name}.json`)!)])));
  }

  // 2) projects
  await progress(76, 'Writing project files');
  const R = (n: string) => keep.get(n)?.rows ?? [];
  const C = (n: string) => keep.get(n)?.columns ?? [];
  const projects = R('swelect_projects');
  const byProject = (n: string, pid: string) => R(n).filter((r) => r.project_id === pid).map((r) => readable(r, C(n)));
  if (projects.length) {
    const pdata = projects.map((p) => ({
      project: readable(p, C('swelect_projects')),
      activities: byProject('swelect_activities', p.id),
      manpower: { daily: byProject('swelect_manpower_daily', p.id), activitySettings: byProject('swelect_manpower_activity', p.id), siteIncharges: byProject('swelect_site_incharges', p.id) },
      contracts: { packages: byProject('swelect_contract_packages', p.id), payments: byProject('swelect_contract_payments', p.id), purchaseOrders: byProject('swelect_contract_po_lines', p.id) },
      settings: R(SETTINGS).filter((s) => String(s.key).includes(p.id)).map((r) => readable(r, C(SETTINGS))),
      historyEntries: R('swelect_audit_logs').filter((r) => r.project_id === p.id).length,
    }));
    add('02_PROJECTS/project_data.json', json(pdata));
    for (const d of pdata) add(`02_PROJECTS/${safeName(String(d.project.project_code || d.project.id))}_${safeName(String(d.project.name))}.json`, json(d));
  }

  // 3) documents (uploaded files)
  const docs: { bucket: string; name: string; size: number; type: string | null; path: string; sha256: string }[] = [];
  const docErrors: string[] = [];
  const wantDocs = o.scope === 'full' || o.scope === 'documents';
  if (wantDocs) {
    const list = cat.storage.list ?? [];
    for (const [i, f] of list.entries()) {
      await progress(78 + (8 * i) / Math.max(1, list.length), `Copying file ${i + 1} of ${list.length}`);
      try {
        if (!db.storage) throw new Error('file storage is not reachable');
        const b = await db.storage.download(f.bucket, f.name);
        const path = `03_DOCUMENTS/${safeName(f.bucket)}/${f.name.split('/').map(safeName).join('/')}`;
        add(path, b);
        docs.push({ bucket: f.bucket, name: f.name, size: b.length, type: f.type, path, sha256: sha256(b) });
      } catch (e) { docErrors.push(`${f.bucket}/${f.name}: ${(e as Error).message}`); }
    }
    add('03_DOCUMENTS/documents_index.json', json({ storageAvailable: cat.storage.available, buckets: cat.storage.buckets, filesInStorage: cat.storage.files, filesInBackup: docs.length, files: docs }));
    if (!list.length) add('03_DOCUMENTS/README.txt', `No uploaded files are stored by the application (file storage: ${cat.storage.buckets} folders, ${cat.storage.files} files at ${cat.at}).\nExcel and PDF reports are generated on demand from the database, which is fully contained in 01_DATABASE.\n`);
  }

  // 4) configuration
  if (keep.has(SETTINGS) || keep.has('swelect_users') || keep.has('swelect_holidays')) {
    await progress(87, 'Writing configuration');
    const settings = R(SETTINGS).map((r) => readable(r, C(SETTINGS)));
    const projectKey = (k: string) => /^(contracts\.|project\.)/.test(k) || projects.some((p) => k.includes(p.id));
    add('04_CONFIGURATION/application_settings.json', json(settings.filter((s) => !projectKey(String(s.key)))));
    add('04_CONFIGURATION/project_settings.json', json(settings.filter((s) => projectKey(String(s.key)))));
    add('04_CONFIGURATION/roles_permissions.json', json({
      note: 'Accounts, roles and access rights. Password hashes are never included: after restoring onto a new server, give each user a new temporary password.',
      users: R('swelect_users').map((r) => readable(r, C('swelect_users'))),
      accessOverrides: parseJson(R(SETTINGS).find((s) => s.key === 'access.users')?.value) ?? {},
    }));
    add('04_CONFIGURATION/holiday_calendars.json', json({ holidays: R('swelect_holidays'), companyHolidays: R('swelect_company_holidays') }));
  }

  // 5) reports
  if (projects.length && (o.scope === 'full' || o.scope === 'project' || o.scope === 'financial')) {
    await progress(89, 'Writing reports');
    for (const p of projects) {
      const code = safeName(String(p.project_code || p.id));
      const acts = R('swelect_activities').filter((a) => a.project_id === p.id).sort((a, b) => num(a.s_no) - num(b.s_no));
      if (acts.length) {
        const w = acts.reduce((s, a) => s + num(a.weightage), 0);
        const prog = w ? acts.reduce((s, a) => s + num(a.weightage) * num(a.progress_percent), 0) / w : 0;
        add(`05_REPORTS/project_reports/${code}_progress.csv`, csv(['S.No', 'Activity ID', 'Activity', 'Section', 'Department', 'Planned start', 'Planned end', 'Actual start', 'Actual end', 'Progress %', 'Weightage', 'Status', 'Delay days'],
          [...acts.map((a) => [a.s_no, a.activity_id, a.activity_name, a.section, a.department, a.planned_start_date, a.planned_end_date, a.actual_start_date, a.actual_end_date, a.progress_percent, a.weightage, a.status, a.delay_days]),
            ['', '', `Overall weighted progress: ${prog.toFixed(2)} %`]]));
      }
      const pk = R('swelect_contract_packages').filter((r) => r.project_id === p.id);
      const pay = R('swelect_contract_payments').filter((r) => r.project_id === p.id);
      const po = R('swelect_contract_po_lines').filter((r) => r.project_id === p.id);
      if (pk.length || po.length || pay.length) {
        add(`05_REPORTS/financial_reports/${code}_contracts.csv`, csv(['Type', 'Contractor / vendor', 'Package / PO', 'Contract / PO value', 'Invoice value', 'Paid', 'Date', 'Status'], [
          ...pk.map((r) => ['Package', r.contractor, r.name, r.contract_value, '', pay.filter((x) => x.package_id === r.id).reduce((s, x) => s + num(x.amount), 0).toFixed(2), '', '']),
          ...po.map((r) => ['PO', r.vendor, r.po_no, r.po_value, r.invoice_value, r.payment_value, r.payment_date || r.invoice_date || r.po_date, r.status]),
          ...pay.map((r) => ['Payment', '', r.package_id, '', '', r.amount, r.paid_on, r.ref]),
        ]));
      }
    }
    if (keep.has('swelect_contract_packages') || keep.has('swelect_contract_po_lines')) {
      add('05_REPORTS/financial_reports/financial_summary.csv', csv(['Project ID', 'Project', 'Packages value', 'Package payments', 'PO value', 'Invoiced', 'PO paid'], projects.map((p) => [
        p.project_code || p.id, p.name,
        R('swelect_contract_packages').filter((r) => r.project_id === p.id).reduce((s, r) => s + num(r.contract_value), 0).toFixed(2),
        R('swelect_contract_payments').filter((r) => r.project_id === p.id).reduce((s, r) => s + num(r.amount), 0).toFixed(2),
        R('swelect_contract_po_lines').filter((r) => r.project_id === p.id).reduce((s, r) => s + num(r.po_value), 0).toFixed(2),
        R('swelect_contract_po_lines').filter((r) => r.project_id === p.id).reduce((s, r) => s + num(r.invoice_value), 0).toFixed(2),
        R('swelect_contract_po_lines').filter((r) => r.project_id === p.id).reduce((s, r) => s + num(r.payment_value), 0).toFixed(2),
      ])));
    }
    if (keep.has('swelect_reports')) add('05_REPORTS/project_reports/saved_reports.json', json(R('swelect_reports').map((r) => readable(r, C('swelect_reports')))));
  }

  // 6) checks before sealing
  await progress(91, 'Verifying');
  const checks: VerificationCheck[] = [];
  const inScope = tablesInScope(cat, o).map((t) => t.name);
  const missing = inScope.filter((n) => !exports.some((e) => e.t.name === n));
  checks.push({ name: 'All tables included', ok: !missing.length, detail: missing.length ? `missing: ${missing.join(', ')}` : `${exports.length} of ${inScope.length} tables` });
  const bad = exports.filter((e) => !e.ok);
  const unfilteredOk = exports.filter((e) => !e.filtered).every((e) => (rowsOut.get(e.t.name) ?? 0) + (e.omitted ?? 0) === e.countInDb);
  const omitted = exports.reduce((n, e) => n + (e.omitted ?? 0), 0);
  checks.push({ name: 'Record counts match the database', ok: !bad.length && unfilteredOk, detail: bad.length ? bad.map((e) => `${e.t.name}: ${e.detail}`).join('; ') : `${exports.reduce((s, e) => s + e.countInDb, 0)} records read, ${exported.reduce((s, e) => s + e.rows, 0)} in backup${omitted ? `, ${omitted} secret setting${omitted === 1 ? '' : 's'} left out on purpose` : ''}${exports.some((e) => e.filtered) ? ' (filtered by project / date range)' : ''}` });
  if (wantDocs) checks.push({ name: 'All uploaded files copied', ok: !docErrors.length && docs.length === (cat.storage.list ?? []).length, detail: docErrors.length ? docErrors.slice(0, 5).join('; ') : `${docs.length} of ${cat.storage.files} files` });
  if (tables.some((t) => t.name === 'swelect_projects') && o.scope !== 'project') checks.push({ name: 'Every project included', ok: projects.length === (cat.tables.find((t) => t.name === 'swelect_projects')?.rows ?? 0), detail: `${projects.length} projects` });
  if (o.scope === 'project') checks.push({ name: 'Project included', ok: projects.length === 1, detail: projects[0] ? String(projects[0].name) : 'not found' });
  const pwLeak = [...files.entries()].filter(([p]) => p.endsWith('.json') || p.endsWith('.sql') || p.endsWith('.csv')).some(([, b]) => /\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}/.test(b.toString('utf8')));
  checks.push({ name: 'No passwords or secrets in the backup', ok: !pwLeak, detail: pwLeak ? 'a password hash was found' : `${exports.flatMap((e) => e.excluded).length} secret columns and ${redactions.length} secret values left out` });

  // 7) information files
  const restorable: RestoreMode[] = o.scope === 'full' ? (o.from || o.to ? ['project', 'tables', 'configuration', 'documents'] : ['complete', 'project', 'tables', 'configuration', 'documents'])
    : o.scope === 'database' ? (o.from || o.to ? ['project', 'tables'] : ['complete', 'project', 'tables', 'configuration'])
    : o.scope === 'project' ? ['project'] : o.scope === 'documents' ? ['documents'] : o.scope === 'financial' ? ['tables'] : ['configuration'];
  const projectName = o.projectId ? String(projects[0]?.name ?? '') : undefined;
  const manifest = {
    app: 'SWELECT Project Control', format: FORMAT, version: FORMAT_VERSION, id, createdAt, createdBy: o.by, trigger: o.trigger, scope: o.scope,
    options: { projectId: o.projectId, projectName, from: o.from, to: o.to }, restorable,
    source: { database: cat.database, server: cat.server, appVersion: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local', catalogAt: cat.at },
    encoding: { numbers: 'exact text', json: 'exact JSON text', note: 'Rows in 01_DATABASE/data/*.json keep numbers and JSON as exact text, so values are restored without rounding.' },
    tables: exports.map((e) => ({ name: e.t.name, rowsInDatabase: e.countInDb, rowsInBackup: rowsOut.get(e.t.name), filtered: e.filtered, pk: e.t.pk, columns: e.columns.map((c) => c.name), jsonColumns: e.columns.filter((c) => c.isJson).map((c) => c.name), excludedColumns: e.excluded, data: `01_DATABASE/data/${e.t.name}.json` })),
    redactions,
    documents: { storageAvailable: cat.storage.available, filesInStorage: cat.storage.files, filesInBackup: docs.length },
    projects: projects.map((p) => ({ id: p.id, name: p.name, code: p.project_code, activities: R('swelect_activities').filter((a) => a.project_id === p.id).length })),
    totals: { tables: exports.length, records: exported.reduce((s, e) => s + e.rows, 0), documents: docs.length },
  };
  add('06_BACKUP_INFORMATION/backup_manifest.json', json(manifest));
  add('06_BACKUP_INFORMATION/backup_version.txt', `${FORMAT} ${FORMAT_VERSION}\nSWELECT Project Control\nBackup ${id}\nCreated ${createdAt} by ${o.by}\nScope: ${o.scope}${o.projectId ? ` (${projectName})` : ''}${o.from || o.to ? ` from ${o.from ?? 'start'} to ${o.to ?? 'today'}` : ''}\nSource database: PostgreSQL ${cat.server}\nApp version: ${manifest.source.appVersion}\n`);
  add('06_BACKUP_INFORMATION/RESTORE_INSTRUCTIONS.txt', [
    'How to restore this backup',
    '',
    'A) Into the app: Backup & Restore Management > Restore > upload this file (or pick it from the history).',
    '   The app checks the file, shows a preview, takes a fresh backup of the current data, then restores in one transaction.',
    '',
    'B) Onto a new server without the original database:',
    '   1. Decrypt: node scripts/decrypt-backup.mjs <file.zip.enc> backup.zip   (needs BACKUP_ENCRYPTION_KEY)',
    '   2. Unzip, then on an empty PostgreSQL database run:  psql "<connection>" -v ON_ERROR_STOP=1 -f 01_DATABASE/complete_database.sql',
    '   3. Check: every table\'s row count equals 01_DATABASE/table_records.csv (rows_in_backup).',
    '   4. Deploy the app pointing at the new database and give every user a new temporary password',
    '      (password hashes are never stored in backups).',
    '',
  ].join('\n'));

  // summary PDF + verification report (content checks), then checksums of every file
  const contentOk = checks.every((c) => c.ok);
  const summary: FullBackupSummary = {
    format: 'swbk1', status: contentOk ? 'verified' : 'failed', scope: o.scope, trigger: o.trigger, options: { projectId: o.projectId, projectName, from: o.from, to: o.to },
    tables: exports.length, tablesWithRows: exported.filter((e) => e.rows > 0).length, records: manifest.totals.records,
    projects: projects.length, documents: docs.length, files: 0, zipBytes: 0, sha256: '', checks, seconds: 0, restorable,
    tableNames: exports.map((e) => e.t.name),
  };
  add('06_BACKUP_INFORMATION/verification_report.json', json({ backupId: id, status: summary.status, checkedAt: new Date().toISOString(), checks, tables: manifest.tables.map((t) => ({ table: t.name, database: t.rowsInDatabase, backup: t.rowsInBackup, filtered: t.filtered })), note: 'After this report the archive is sealed (encrypted) and re-opened; that final check is recorded with the backup in the app.' }));
  summary.files = files.size + 2; // + this PDF and the checksum list
  summary.seconds = Math.round((Date.now() - t0) / 100) / 10;
  add('06_BACKUP_INFORMATION/backup_summary.pdf', summaryPdf(summary, manifest, createdAt, o.by));
  const checksums = Object.fromEntries([...files.entries()].map(([p, b]) => [p, { sha256: sha256(b), bytes: b.length }]));
  add('06_BACKUP_INFORMATION/file_checksums.json', json({ algorithm: 'SHA-256', note: 'Every file in the archive except this one.', files: checksums }));

  // 8) seal: zip, encrypt, then re-open the sealed file and check every file against its checksum
  await progress(93, 'Compressing');
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  await progress(95, 'Encrypting');
  const file = encryptBackup(zipBuf);
  await progress(96, 'Re-opening the sealed file to verify it');
  checks.push(await verifySealed(file, checksums));
  summary.status = checks.every((c) => c.ok) ? 'verified' : 'failed';
  summary.files = files.size;
  summary.zipBytes = zipBuf.length;
  summary.sha256 = sha256(file);
  summary.seconds = Math.round((Date.now() - t0) / 100) / 10;
  await progress(98, 'Saving');
  return { meta: { id, createdAt, createdBy: o.by, kind: `full-${o.trigger}`, sizeBytes: file.length, summary }, file };
}

/** Decrypts a sealed backup and checks every listed file is present and unchanged. */
export async function verifySealed(file: Buffer, checksums: Record<string, { sha256: string }>): Promise<VerificationCheck> {
  try {
    const back = await JSZip.loadAsync(decryptBackup(file));
    let n = 0;
    for (const [p, c] of Object.entries(checksums)) {
      const f = back.file(`${ROOT}/${p}`);
      if (!f) return { name: 'Sealed file re-opened and every checksum matched', ok: false, detail: `missing ${p}` };
      if (sha256(await f.async('nodebuffer')) !== c.sha256) return { name: 'Sealed file re-opened and every checksum matched', ok: false, detail: `checksum differs for ${p}` };
      n++;
    }
    return { name: 'Sealed file re-opened and every checksum matched', ok: true, detail: `${n} files decrypted and matched their SHA-256 checksums` };
  } catch (e) {
    return { name: 'Sealed file re-opened and every checksum matched', ok: false, detail: (e as Error).message };
  }
}

function summaryPdf(s: FullBackupSummary, m: { tables: { name: string; rowsInDatabase: number; rowsInBackup?: number; filtered: boolean }[]; redactions: Redaction[]; projects: { name: string; code: string; activities: number }[] }, at: string, by: string): Buffer {
  const L: PdfLine[] = [
    { text: 'SWELECT Project Control', size: 9, color: [0.3, 0.4, 0.5] },
    { text: 'Complete Application Backup - Summary', size: 18, bold: true, gap: 4 },
    { text: `Status: ${s.status === 'verified' ? 'VERIFIED - every check passed' : 'FAILED - see the checks below; do not rely on this backup'}`, size: 12, bold: true, color: s.status === 'verified' ? [0.05, 0.5, 0.25] : [0.75, 0.1, 0.1], gap: 6 },
    { text: `Created: ${new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' })} IST by ${by}` },
    { text: `Scope: ${s.scope}${s.options.projectName ? ` - ${s.options.projectName}` : ''}${s.options.from || s.options.to ? ` - ${s.options.from ?? 'start'} to ${s.options.to ?? 'today'}` : ''}   Trigger: ${s.trigger}` },
    { text: `Tables: ${s.tables} (${s.tablesWithRows} with rows)   Records: ${s.records}   Projects: ${s.projects}   Uploaded files: ${s.documents}` },
    { text: `Files in archive: ${s.files}   Database read and checked in ${s.seconds} s   Encryption: AES-256-GCM` },
    { text: 'Verification', size: 13, bold: true, gap: 8 },
    ...s.checks.map((c) => ({ text: `${c.ok ? '[PASS]' : '[FAIL]'} ${c.name}: ${c.detail}`, color: (c.ok ? [0.1, 0.12, 0.16] : [0.75, 0.1, 0.1]) as [number, number, number] })),
    { text: 'Projects', size: 13, bold: true, gap: 8 },
    ...(m.projects.length ? m.projects.map((p) => ({ text: `${p.code || '-'}  ${p.name}  (${p.activities} activities)` })) : [{ text: 'None in this backup' }]),
    { text: 'Tables (rows in database / rows in backup)', size: 13, bold: true, gap: 8 },
    ...m.tables.map((t) => ({ text: `${t.name}: ${t.rowsInDatabase} / ${t.rowsInBackup}${t.filtered ? ' (filtered)' : ''}`, size: 9 })),
    { text: 'Left out on purpose', size: 13, bold: true, gap: 8 },
    { text: 'Password hashes, API secrets and tokens are never exported. Rows of earlier backups are not copied again.' },
    ...m.redactions.slice(0, 30).map((r) => ({ text: `${r.table}${r.key ? ` [${r.key}]` : ''}${r.column ? ` ${r.column}` : ''}: ${r.what}`, size: 9 })),
  ];
  return textPdf(L, 'SWELECT complete backup summary');
}

// ---------- storage of backups ----------
const SAVE_RETRY_MS = 4_000;
/** The file is stored in pieces of this size, each in its own row: one big write takes the database too long. */
const PART_BYTES = 1_500_000;
const PART_KIND = 'full-part';
const partId = (id: string, n: number) => `${id}#${String(n).padStart(3, '0')}`;

/** One insert, tried again when the database is busy (first making sure the earlier try was not saved after all). */
async function insertRow(db: BackupDb, row: Row, retryMs: number) {
  for (let attempt = 1; ; attempt++) {
    try { await db.insert(BACKUP_TABLE, [row]); return; } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, retryMs * attempt));
      const there = await db.select(BACKUP_TABLE, { columns: 'id', eq: { id: row.id }, limit: 1 }).catch(() => []);
      if (there.length) return;
    }
  }
}

export async function saveBackup(b: BuiltBackup, db = needDb(), retryMs = SAVE_RETRY_MS) {
  const m = b.meta, base = { created_at: m.createdAt, created_by: m.createdBy };
  const parts = Math.max(1, Math.ceil(b.file.length / PART_BYTES));
  try {
    for (let n = 0; n < parts; n++) {
      const piece = b.file.subarray(n * PART_BYTES, (n + 1) * PART_BYTES);
      await insertRow(db, { ...base, id: partId(m.id, n), kind: PART_KIND, size_bytes: piece.length, summary: {}, data: { b64: piece.toString('base64') } }, retryMs);
    }
    // the backup itself last: it is only listed once all its pieces are stored
    await insertRow(db, { ...base, id: m.id, kind: m.kind, size_bytes: m.sizeBytes, summary: m.summary, data: { format: 'swbk1', parts, sha256: sha256(b.file) } }, retryMs);
  } catch (e) {
    for (let n = 0; n < parts; n++) await db.remove(BACKUP_TABLE, { id: partId(m.id, n) }).catch(() => undefined);
    throw e;
  }
}

export async function createFullBackup(o: BackupOptions, progress?: Progress, db = needDb()): Promise<FullBackupMeta> {
  const b = await buildBackup(o, progress, db);
  await saveBackup(b, db);
  await prune(db);
  await progress?.(100, b.meta.summary.status === 'verified' ? 'Backup complete and verified' : 'Backup finished with problems');
  return b.meta;
}

const metaOf = (r: Row): FullBackupMeta => ({ id: String(r.id), createdAt: String(r.created_at), createdBy: String(r.created_by ?? ''), kind: String(r.kind), sizeBytes: Number(r.size_bytes ?? 0), summary: parseJson(r.summary) as FullBackupSummary });

export async function listFullBackups(db = needDb()): Promise<FullBackupMeta[]> {
  const rows = await db.select(BACKUP_TABLE, { columns: 'id,created_at,kind,created_by,size_bytes,summary', like: ['kind', 'full-%'], order: ['created_at', 'desc'], limit: 1000 });
  return rows.filter((r) => r.kind !== PART_KIND).map(metaOf);
}

export async function getFullBackupFile(id: string, db = needDb()): Promise<{ meta: FullBackupMeta; file: Buffer }> {
  const [r] = await db.select(BACKUP_TABLE, { eq: { id }, limit: 1 });
  if (!r || !String(r.kind).startsWith('full-') || r.kind === PART_KIND) throw new Error('Backup not found');
  const d = parseJson(r.data) as { format?: string; b64?: string; parts?: number; sha256?: string };
  if (d?.format === 'swbk1' && d.parts) {
    const pieces: Buffer[] = [];
    for (let n = 0; n < d.parts; n++) {
      const [p] = await db.select(BACKUP_TABLE, { columns: 'data', eq: { id: partId(id, n) }, limit: 1 });
      const b64 = (parseJson(p?.data) as { b64?: string } | null)?.b64;
      if (!b64) throw new Error(`This backup is incomplete (piece ${n + 1} of ${d.parts} is missing)`);
      pieces.push(Buffer.from(b64, 'base64'));
    }
    const file = Buffer.concat(pieces);
    if (d.sha256 && sha256(file) !== d.sha256) throw new Error('This backup is damaged');
    return { meta: metaOf(r), file };
  }
  if (d?.format !== 'swbk1' || !d.b64) throw new Error('This backup has no file');
  return { meta: metaOf(r), file: Buffer.from(d.b64, 'base64') };
}

export async function getSchedule(db = needDb()): Promise<BackupSchedule> {
  const [r] = await db.select(SETTINGS, { columns: 'value', eq: { key: 'backup.schedule' }, limit: 1 });
  return { ...DEFAULT_SCHEDULE, ...((parseJson(r?.value) as Partial<BackupSchedule>) ?? {}) };
}
export async function setSchedule(s: Partial<BackupSchedule>, db = needDb()): Promise<BackupSchedule> {
  const cur = await getSchedule(db);
  const n = (v: unknown, d: number, max: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? (v as number) : d);
  const next: BackupSchedule = {
    daily: typeof s.daily === 'boolean' ? s.daily : cur.daily,
    weekly: typeof s.weekly === 'boolean' ? s.weekly : cur.weekly,
    monthly: typeof s.monthly === 'boolean' ? s.monthly : cur.monthly,
    weekday: Number.isInteger(s.weekday) && s.weekday! >= 0 && s.weekday! <= 6 ? s.weekday! : cur.weekday,
    keepDaily: n(s.keepDaily, cur.keepDaily, 60), keepWeekly: n(s.keepWeekly, cur.keepWeekly, 52), keepMonthly: n(s.keepMonthly, cur.keepMonthly, 36), keepManual: n(s.keepManual, cur.keepManual, 50),
  };
  await db.upsert(SETTINGS, [{ key: 'backup.schedule', value: next, updated_at: new Date().toISOString() }], 'key');
  return next;
}

/** Retention: newest N of each kind are kept. Failed backups are kept only while no newer good one exists. */
export async function prune(db = needDb()): Promise<string[]> {
  const s = await getSchedule(db);
  const keep: Record<string, number> = { 'full-daily': s.keepDaily, 'full-weekly': s.keepWeekly, 'full-monthly': s.keepMonthly, 'full-manual': s.keepManual, 'full-pre-restore': 5, 'full-uploaded': 5 };
  const all = await listFullBackups(db);
  const removed: string[] = [];
  for (const [kind, n] of Object.entries(keep)) {
    for (const b of all.filter((x) => x.kind === kind).slice(n)) { await db.remove(BACKUP_TABLE, { id: b.id }); removed.push(b.id); }
  }
  // pieces whose backup is gone
  const have = new Set(all.map((b) => b.id).filter((id) => !removed.includes(id)));
  const pieces = await db.select(BACKUP_TABLE, { columns: 'id', eq: { kind: PART_KIND }, limit: 1000 });
  for (const p of pieces) if (!have.has(String(p.id).split('#')[0])) await db.remove(BACKUP_TABLE, { id: String(p.id) });
  return removed;
}

/**
 * Which scheduled backups are due today (called by the daily job). With `made` (the good backups there are), a weekly
 * or monthly one that was missed or failed on its day is made on the next day instead of a week / month later.
 */
export function dueToday(s: BackupSchedule, now = new Date(), made?: { kind: string; createdAt: string }[]): BackupTrigger[] {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const due: BackupTrigger[] = [];
  if (s.monthly && ist.getUTCDate() === 1) due.push('monthly');
  else if (s.weekly && ist.getUTCDay() === s.weekday) due.push('weekly');
  else {
    const day = (t: number) => new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10);
    const lastWeekly = day(now.getTime() - ((ist.getUTCDay() - s.weekday + 7) % 7) * 86400_000);
    const missing = (kind: string, since: string) => !!made && !made.some((b) => b.kind === kind && day(Date.parse(b.createdAt)) >= since);
    if (s.monthly && missing('full-monthly', `${day(now.getTime()).slice(0, 8)}01`)) due.push('monthly');
    else if (s.weekly && missing('full-weekly', lastWeekly)) due.push('weekly');
    else if (s.daily) due.push('daily');
  }
  return due;
}

export async function runScheduledBackups(db = needDb()): Promise<string> {
  if (!backupKeyConfigured()) return 'skipped: encryption key not set';
  const s = await getSchedule(db);
  const out: string[] = [];
  const made = (await listFullBackups(db)).filter((b) => b.summary?.status === 'verified');
  for (const trigger of dueToday(s, new Date(), made)) {
    try {
      const m = await createFullBackup({ scope: 'full', trigger, by: `Automatic (${trigger})` }, undefined, db);
      out.push(`${trigger} ${m.id} ${m.summary.status}`);
    } catch (e) { out.push(`${trigger} failed: ${(e as Error).message}`); }
  }
  return out.join('; ') || 'none due';
}

export async function dashboard(db = needDb()): Promise<BackupDashboard> {
  const [cat, backups, job, schedule, projects] = await Promise.all([
    readCatalog(db), listFullBackups(db), getJob(db), getSchedule(db),
    db.select('swelect_projects', { columns: 'id,name,project_code', order: ['name', 'asc'], limit: 1000 }),
  ]);
  return {
    live: {
      tables: cat.tables.length, records: cat.tables.reduce((s, t) => s + t.rows, 0),
      projects: cat.tables.find((t) => t.name === 'swelect_projects')?.rows ?? 0,
      files: Number(cat.storage.files), fileBytes: Number(cat.storage.bytes),
      databaseBytes: cat.tables.reduce((s, t) => s + t.bytes, 0), at: cat.at,
    },
    backups, totalBackupBytes: backups.reduce((s, b) => s + b.sizeBytes, 0),
    lastSuccess: backups.find((b) => b.summary?.status === 'verified') ?? null,
    job, schedule, keyConfigured: backupKeyConfigured(), available: true,
    projects: projects.map((p) => ({ id: String(p.id), name: String(p.name), code: String(p.project_code ?? '') })),
  };
}
