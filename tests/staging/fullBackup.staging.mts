// Staging acceptance test for the Complete Application Backup & Restore.
// Needs a local PostgreSQL (PGHOST/PGPORT, user postgres). Never touches the live database.
// Run: npx tsx tests/staging/fullBackup.staging.mts
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import JSZip from 'jszip';
import { pgAdapter, psql, psqlFile } from './pgAdapter.mts';
import { setBackupDb } from '../../src/server/backupDb';
import { createFullBackup, getFullBackupFile, readCatalog, ROOT, dueToday, prune, setSchedule, listFullBackups } from '../../src/server/fullBackup';
import { applyRestore, importBackupFile, openBackup, previewRestore } from '../../src/server/fullRestore';
import { decryptBackup } from '../../src/server/backupCrypto';
import { DEFAULT_SCHEDULE } from '../../src/lib/fullBackupTypes';

const DIR = new URL('.', import.meta.url).pathname;
const OUT = process.env.STAGING_OUT ?? '/tmp/swelect-staging-out';
process.env.BACKUP_ENCRYPTION_KEY = randomBytes(36).toString('base64');

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, detail = '') => { if (cond) pass++; else fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const fresh = (db: string, seed = true) => {
  psql('postgres', `drop database if exists ${db}; create database ${db};`);
  psql(db, "do $$ begin if not exists (select 1 from pg_roles where rolname='service_role') then create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; end if; end $$;");
  if (seed) { psqlFile(db, join(DIR, 'schema.sql')); psqlFile(db, join(DIR, '../../deploy/sql/2026-12-10_full_backup.sql')); psqlFile(db, join(DIR, '../../deploy/sql/2026-12-17_backup_rows_exclude.sql')); psqlFile(db, join(DIR, '../../deploy/sql/2026-12-19_monitoring_notifications.sql')); psqlFile(db, join(DIR, 'seed.sql')); }
};
/** Fingerprint of a table's content, leaving out the given columns. */
const fp = (db: string, table: string, skip: string[] = [], where = 'true') => {
  const cols = psql(db, `select string_agg(quote_ident(attname), ',' order by attnum) from pg_attribute where attrelid = 'public.${table}'::regclass and attnum > 0 and not attisdropped and attname <> all(array[${skip.map((s) => `'${s}'`).join(',') || "''"}]::text[])`);
  return psql(db, `select count(*) || ':' || coalesce(md5(string_agg(r::text, '|' order by r::text)), '') from (select ${cols} from public.${table} where ${where}) r`);
};
const tablesOf = (db: string) => psql(db, "select string_agg(relname, ' ' order by relname) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'").split(' ');

// ---------------------------------------------------------------- 1. backup
fresh('source');
const db = pgAdapter('source');
setBackupDb(db);
const before = new Map(tablesOf('source').map((t) => [t, fp('source', t, ['password_hash'])]));
const stages: string[] = [];
const t0 = Date.now(), mem0 = process.memoryUsage().rss;
const meta = await createFullBackup({ scope: 'full', trigger: 'manual', by: 'staging-test' }, (p, s) => { stages.push(`${p}% ${s}`); });
const secs = (Date.now() - t0) / 1000, memMb = (process.memoryUsage().rss - mem0) / 1048576;
ok('Full backup verified', meta.summary.status === 'verified', meta.summary.checks.filter((c) => !c.ok).map((c) => c.detail).join('; '));
for (const c of meta.summary.checks) console.log(`      ${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`);
ok('Progress reported in stages', stages.length > 10 && stages.at(-1)!.startsWith('100%'), `${stages.length} updates`);
const cat = await readCatalog(db);
ok('Every table in the backup', meta.summary.tables === cat.tables.length, `${meta.summary.tables} of ${cat.tables.length}`);
console.log(`      ${meta.summary.records} records, ${meta.summary.files} files, ZIP ${(meta.summary.zipBytes / 1048576).toFixed(2)} MB, encrypted ${(meta.sizeBytes / 1048576).toFixed(2)} MB, ${secs.toFixed(1)} s, +${memMb.toFixed(0)} MB memory`);

// ---------------------------------------------------------------- 2. the file itself
const { file } = await getFullBackupFile(meta.id, db);
const zip = await JSZip.loadAsync(decryptBackup(file));
const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).map((k) => k.replace(`${ROOT}/`, ''));
for (const want of ['01_DATABASE/database_schema.sql', '01_DATABASE/database_data.sql', '01_DATABASE/complete_database.sql', '01_DATABASE/table_records.csv', '02_PROJECTS/project_data.json', '03_DOCUMENTS/documents_index.json', '04_CONFIGURATION/application_settings.json', '04_CONFIGURATION/roles_permissions.json', '04_CONFIGURATION/project_settings.json', '05_REPORTS/financial_reports/financial_summary.csv', '06_BACKUP_INFORMATION/backup_manifest.json', '06_BACKUP_INFORMATION/backup_summary.pdf', '06_BACKUP_INFORMATION/file_checksums.json', '06_BACKUP_INFORMATION/backup_version.txt', '06_BACKUP_INFORMATION/verification_report.json']) ok(`File present: ${want}`, names.includes(want));
ok('Project reports for all 7 projects', names.filter((n) => n.startsWith('05_REPORTS/project_reports/') && n.endsWith('_progress.csv')).length === 7);
const all = (await Promise.all(names.filter((n) => !n.endsWith('.pdf')).map((n) => zip.file(`${ROOT}/${n}`)!.async('string')))).join('\n');
ok('No password hash anywhere in the backup', !/\$2[aby]\$10\$/.test(all));
ok('Unicode, quotes and exact decimals kept', all.includes('₹ ✓') && all.includes("it''s ok") && all.includes('0.74074074074074074074'));
const pdf = await zip.file(`${ROOT}/06_BACKUP_INFORMATION/backup_summary.pdf`)!.async('nodebuffer');
ok('Summary PDF is a PDF', pdf.subarray(0, 5).toString() === '%PDF-' && pdf.includes(Buffer.from('%%EOF')));

// ---------------------------------------------------------------- 3. rebuild a brand-new database from the backup alone
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'complete_database.sql'), await zip.file(`${ROOT}/01_DATABASE/complete_database.sql`)!.async('nodebuffer'));
fresh('rebuilt', false);
psqlFile('rebuilt', join(OUT, 'complete_database.sql'));
const manifest = JSON.parse(await zip.file(`${ROOT}/06_BACKUP_INFORMATION/backup_manifest.json`)!.async('string'));
let same = 0; const diff: string[] = [];
for (const t of manifest.tables as { name: string; rowsInDatabase: number; excludedColumns: { column: string }[] }[]) {
  const skip = ['password_hash', ...t.excludedColumns.map((e) => e.column)];
  if (t.name === 'swelect_backups') { const n = Number(psql('rebuilt', `select count(*) from ${t.name}`)); n === t.rowsInDatabase ? same++ : diff.push(`${t.name} ${n}/${t.rowsInDatabase}`); continue; }
  const where = t.name === 'swelect_settings' ? "key <> 'project.passwords'" : 'true';
  const a = fp('source', t.name, skip, where);
  const b = fp('rebuilt', t.name, skip, where);
  a === b ? same++ : diff.push(`${t.name}: ${a} vs ${b}`);
}
ok('New database rebuilt from complete_database.sql matches the source, table by table', !diff.length, diff.length ? diff.join('; ') : `${same} tables identical (row counts and content fingerprints)`);
const cons = (d: string) => psql(d, "select count(*) from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text <> 'swelect_restore_stage'");
const idx = (d: string) => psql(d, "select count(*) from pg_indexes where schemaname='public' and tablename <> 'swelect_restore_stage'");
ok('Rebuilt structure: same keys, constraints and indexes', cons('rebuilt') === cons('source') && idx('rebuilt') === idx('source'), `${cons('rebuilt')} constraints, ${idx('rebuilt')} indexes, ${psql('rebuilt', "select count(*) from pg_proc where pronamespace='public'::regnamespace")} functions`);
ok('Locked-project settings kept without the hash', psql('rebuilt', "select value::text from swelect_settings where key='project.passwords'").includes('"by"') && !psql('rebuilt', "select value::text from swelect_settings where key='project.passwords'").includes('hash'));

// ---------------------------------------------------------------- 4. integrity protection
const tampered = Buffer.from(file); tampered[Math.floor(tampered.length / 2)] ^= 0xff;
let err = ''; try { await openBackup(tampered); } catch (e) { err = (e as Error).message; }
ok('Tampered file is rejected', /damaged|different encryption key/.test(err), err);
const realKey = process.env.BACKUP_ENCRYPTION_KEY; process.env.BACKUP_ENCRYPTION_KEY = randomBytes(36).toString('base64');
err = ''; try { await openBackup(file); } catch (e) { err = (e as Error).message; }
process.env.BACKUP_ENCRYPTION_KEY = realKey;
ok('Wrong key is rejected', /different encryption key/.test(err), err);

// ---------------------------------------------------------------- 5. project restore
const P = 'PRJ-T3';
const projFp = () => ['swelect_projects', 'swelect_activities', 'swelect_contract_packages', 'swelect_contract_payments', 'swelect_contract_po_lines', 'swelect_manpower_daily'].map((t) => fp('source', t, [], t === 'swelect_projects' ? `id='${P}'` : `project_id='${P}'`)).join(' ');
const otherFp = () => fp('source', 'swelect_activities', [], `project_id<>'${P}'`);
const pBefore = projFp(), oBefore = otherFp();
psql('source', `update swelect_activities set progress_percent = 99, actual_end_date = '2027-01-01' where project_id='${P}' and s_no < 20;
  delete from swelect_activities where project_id='${P}' and s_no between 100 and 110;
  insert into swelect_activities (id,project_id,s_no,activity_id,activity_name,section,department) values ('A-NEW','${P}',999,'CUS-999','Added after backup','7. CONSTRUCTION','SITE');
  update swelect_projects set name = 'Renamed' where id='${P}';
  delete from swelect_contract_packages where project_id='${P}';
  update swelect_activities set remarks = 'other project edit' where project_id='PRJ-T4' and s_no = 1;`);
const pv = await previewRestore(meta.id, 'project', { projectId: P }, db);
const acts = pv.tables.find((t) => t.table === 'swelect_activities')!;
ok('Project preview: checks pass', pv.ok, pv.checks.filter((c) => !c.ok).map((c) => c.detail).join('; '));
ok('Project preview counts', acts.willAdd === 11 && acts.willUpdate === 19 && acts.willDelete === 1, `add ${acts.willAdd}, update ${acts.willUpdate}, delete ${acts.willDelete}`);
const r1 = await applyRestore(meta.id, 'project', { projectId: P }, 'staging-test', undefined, db);
ok('Project restored exactly', projFp() === pBefore);
ok('Other projects untouched (their newer edit kept)', otherFp() !== oBefore && psql('source', "select remarks from swelect_activities where project_id='PRJ-T4' and s_no=1") === 'other project edit');
ok('Safety backup taken first and verified', r1.safety.kind === 'full-pre-restore' && r1.safety.summary.status === 'verified', r1.safety.id);

// ---------------------------------------------------------------- 6. selected tables restore
psql('source', "delete from swelect_holidays; update swelect_news set title = 'changed';");
const pvT = await previewRestore(meta.id, 'tables', { tables: ['swelect_holidays'] }, db);
ok('Tables preview', pvT.tables[0]?.willAdd === 12, JSON.stringify(pvT.tables[0]));
await applyRestore(meta.id, 'tables', { tables: ['swelect_holidays'] }, 'staging-test', undefined, db);
ok('Holidays restored; news (not selected) left alone', fp('source', 'swelect_holidays') === before.get('swelect_holidays') && psql('source', "select count(*) from swelect_news where title='changed'") === '660');

// ---------------------------------------------------------------- 7. failure rolls back everything
psql('source', "delete from swelect_holidays where name = 'Holiday 1';");
const hBefore = fp('source', 'swelect_holidays');
const job = 'RS-FAILTEST';
await db.insert('swelect_restore_stage', [{ job_id: job, tbl: 'swelect_holidays', seq: 0, rows: [] }]);
err = ''; try { await db.rpc('swelect_restore_apply', { p_job: job, p_plan: [{ table: 'swelect_holidays', mode: 'replace', columns: ['date', 'name', 'type'], pk: ['date'], keep: [] }, { table: 'no_such_table', mode: 'replace', columns: [], pk: [] }] }); } catch (e) { err = (e as Error).message; }
ok('Failing restore raises an error', /Unknown table/.test(err), err);
ok('…and nothing was changed (first table not emptied)', fp('source', 'swelect_holidays') === hBefore);
psql('source', `delete from swelect_restore_stage where job_id='${job}'`);
psql('source', "insert into swelect_holidays (date,name) values ('2026-01-15','Holiday 1');");

// ---------------------------------------------------------------- 8. complete restore
psql('source', `delete from swelect_projects where id='PRJ-T7';
  insert into swelect_users (id,email,department,role,name) values ('U9','new@example.test','PLAN','Viewer','New');
  update swelect_users set role='Viewer', password_hash='$2b$10$keepmekeepmekeepmekeepOKEEPMEKEEPMEKEEPMEKEEPMEKEEPM' where id='U2';
  update swelect_settings set value='{"g9":[]}' where key='project.groups';
  insert into swelect_settings (key,value) values ('contracts.poLinks.PRJ-NEW','{}');
  insert into swelect_audit_logs (id,project_id,action) values ('AU-NEW','GLOBAL','TEST');
  update swelect_news set title='changed again';
  delete from swelect_activities_bak_20261204_add;`);
const pvC = await previewRestore(meta.id, 'complete', {}, db);
ok('Complete preview: checks pass', pvC.ok, pvC.checks.filter((c) => !c.ok).map((c) => c.detail).join('; '));
ok('Complete preview shows the deleted project coming back', (pvC.tables.find((t) => t.table === 'swelect_projects')?.willAdd ?? 0) === 1);
ok('Complete preview skips system tables', ['swelect_backups', 'swelect_rate_limits', 'swelect_restore_stage'].every((t) => !pvC.tables.find((x) => x.table === t) || pvC.tables.find((x) => x.table === t)!.mode === 'skip'));
const r2 = await applyRestore(meta.id, 'complete', {}, 'staging-test', undefined, db);
const after = new Map(tablesOf('source').map((t) => [t, fp('source', t, ['password_hash'])]));
const exact = [...before.keys()].filter((t) => !['swelect_backups', 'swelect_rate_limits', 'swelect_restore_stage', 'swelect_users', 'swelect_audit_logs', 'swelect_settings'].includes(t));
const notExact = exact.filter((t) => after.get(t) !== before.get(t));
ok('Complete restore: every data table back to the backup', !notExact.length, notExact.length ? notExact.join(', ') : `${exact.length} tables identical`);
ok('Accounts: restored roles, existing password kept, newer account not removed', psql('source', "select role from swelect_users where id='U2'") === 'Admin' && psql('source', "select password_hash from swelect_users where id='U2'").includes('keepme') && psql('source', "select count(*) from swelect_users where id='U9'") === '1');
ok('History: nothing removed, missing entries added', psql('source', "select count(*) from swelect_audit_logs where id='AU-NEW'") === '1' && Number(psql('source', 'select count(*) from swelect_audit_logs')) >= 8746);
ok('Settings: restored, secret row kept as it is', psql('source', "select value::text from swelect_settings where key='project.groups'").includes('g1') && psql('source', "select value::text from swelect_settings where key='project.passwords'").includes('hash') && psql('source', "select count(*) from swelect_settings where key='contracts.poLinks.PRJ-NEW'") === '0');
console.log(`      written: ${r2.tables.reduce((s, t) => s + Number(t.written), 0)} rows, removed: ${r2.tables.reduce((s, t) => s + Number(t.deleted), 0)} rows, safety ${r2.safety.id}`);

// ---------------------------------------------------------------- 9. other options
for (const scope of ['database', 'project', 'financial', 'configuration', 'documents'] as const) {
  const m = await createFullBackup({ scope, trigger: 'manual', by: 'staging-test', projectId: scope === 'project' ? 'PRJ-T2' : undefined, from: scope === 'financial' ? '2026-11-03' : undefined }, undefined, db);
  ok(`Backup option "${scope}" verified`, m.summary.status === 'verified', `${m.summary.tables} tables, ${m.summary.records} records, restorable: ${m.summary.restorable.join('/')}`);
}
const up = await importBackupFile(file, 'staging-test', db);
ok('Uploaded backup file accepted and verified', up.summary.status === 'verified' && up.kind === 'full-uploaded');
psql('source', "update swelect_users set email='moved@example.test' where id='U1'; update swelect_users set email='admin@example.test' where id='U9';");
const pvX = await previewRestore(meta.id, 'configuration', {}, db);
ok('Clashing e-mail is caught before restoring', !pvX.ok && pvX.checks.some((c) => /clash/.test(c.name)), pvX.checks.filter((c) => !c.ok).map((c) => c.detail).join('; '));

// ---------------------------------------------------------------- 10. schedule + retention
ok('Monthly on the 1st, weekly on the chosen day, otherwise daily', dueToday(DEFAULT_SCHEDULE, new Date('2026-12-31T20:00:00Z'))[0] === 'monthly' && dueToday(DEFAULT_SCHEDULE, new Date('2026-12-13T02:00:00Z'))[0] === 'weekly' && dueToday(DEFAULT_SCHEDULE, new Date('2026-12-10T02:00:00Z'))[0] === 'daily');
await setSchedule({ keepManual: 2 }, db);
const removed = await prune(db);
ok('Retention keeps the newest N per kind', (await listFullBackups(db)).filter((b) => b.kind === 'full-manual').length === 2, `${removed.length} old backups removed`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
