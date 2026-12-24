// Complete backup building blocks that need no database (the database parts run in tests/staging).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decryptBackup, encryptBackup } from '../../src/server/backupCrypto';
import { textPdf } from '../../src/server/miniPdf';
import { csv, dueToday, orderTables, SECRET_COLUMN, sqlLiteral, type CatCol, type CatTable } from '../../src/server/fullBackup';
import { DEFAULT_SCHEDULE } from '../../src/lib/fullBackupTypes';

const KEY = 'unit-test-key-0123456789-abcdefghijklmnopqrstuvwxyz';

test('encryption round trip; any change or wrong key is refused', () => {
  const plain = Buffer.from('COMPLETE_APPLICATION_BACKUP ₹ ✓ '.repeat(1000));
  const enc = encryptBackup(plain, KEY);
  assert.equal(enc.subarray(0, 4).toString(), 'SWBK');
  assert.ok(!enc.includes(Buffer.from('COMPLETE_APPLICATION_BACKUP')), 'content is not readable');
  assert.deepEqual(decryptBackup(enc, KEY), plain);
  const bad = Buffer.from(enc); bad[100] ^= 1;
  assert.throws(() => decryptBackup(bad, KEY), /damaged|different encryption key/);
  assert.throws(() => decryptBackup(enc, `${KEY}x`), /different encryption key/);
  assert.notDeepEqual(encryptBackup(plain, KEY), enc, 'every file gets its own salt and IV');
});

test('SQL literals keep exact values and escape quotes', () => {
  const col = (type: string, extra: Partial<CatCol> = {}): CatCol => ({ name: 'c', type, notNull: false, default: null, isArray: false, isJson: false, ...extra });
  assert.equal(sqlLiteral(null, col('text')), 'NULL');
  assert.equal(sqlLiteral("it's", col('text')), "'it''s'");
  assert.equal(sqlLiteral('0.74074074074074074074', col('numeric')), "'0.74074074074074074074'::numeric");
  assert.equal(sqlLiteral(true, col('boolean')), 'true');
  assert.equal(sqlLiteral('{"a": 1.10}', col('jsonb', { isJson: true })), `'{"a": 1.10}'::jsonb`);
  assert.equal(sqlLiteral(['A', 'B "c"', null], col('text[]', { isArray: true })), `'{"A","B \\"c\\"",NULL}'::text[]`);
});

test('secret columns are recognised, ordinary ones are not', () => {
  for (const c of ['password_hash', 'password', 'api_key', 'access_token', 'refresh_token', 'webhook_secret', 'pin_hash']) assert.ok(SECRET_COLUMN.test(c), c);
  for (const c of ['must_change_password', 'email', 'token_count', 'hashtag', 'secretary']) assert.ok(!SECRET_COLUMN.test(c), c);
});

test('tables are ordered parents first', () => {
  const t = (name: string, ref?: string): CatTable => ({ name, rows: 0, bytes: 0, rls: true, columns: [], pk: ['id'], indexes: [], triggers: [], constraints: ref ? [{ name: `${name}_fk`, type: 'f', def: '', refTable: ref, columns: ['x'] }] : [] });
  const order = orderTables([t('a_payments', 'b_packages'), t('b_packages', 'c_projects'), t('c_projects'), t('d_other')]).map((x) => x.name);
  assert.ok(order.indexOf('c_projects') < order.indexOf('b_packages') && order.indexOf('b_packages') < order.indexOf('a_payments'), order.join(','));
});

test('CSV: Excel-friendly, quotes and line breaks kept', () => {
  const s = csv(['a', 'b'], [['x,y', 'line1\nline2'], ['say "hi"', null]]);
  assert.ok(s.startsWith('﻿a,b\r\n'));
  assert.ok(s.includes('"x,y","line1\nline2"') && s.includes('"say ""hi""",'));
});

test('summary PDF is a valid multi-page PDF', () => {
  const pdf = textPdf(Array.from({ length: 150 }, (_, i) => ({ text: `Line ${i} – ₹ (test)` })), 'Test');
  const s = pdf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4') && s.trimEnd().endsWith('%%EOF'));
  assert.match(s, /\/Count [3-9]/);
  const xref = Number(s.match(/startxref\n(\d+)/)![1]);
  assert.equal(s.slice(xref, xref + 4), 'xref');
});

test('schedule: monthly on the 1st, weekly on the chosen day, else daily (India time)', () => {
  assert.deepEqual(dueToday(DEFAULT_SCHEDULE, new Date('2026-12-31T20:00:00Z')), ['monthly']); // 1 Jan 01:30 IST
  assert.deepEqual(dueToday(DEFAULT_SCHEDULE, new Date('2026-12-13T02:00:00Z')), ['weekly']); // Sunday
  assert.deepEqual(dueToday(DEFAULT_SCHEDULE, new Date('2026-12-10T02:00:00Z')), ['daily']);
  assert.deepEqual(dueToday({ ...DEFAULT_SCHEDULE, daily: false }, new Date('2026-12-10T02:00:00Z')), []);
  assert.deepEqual(dueToday({ ...DEFAULT_SCHEDULE, monthly: false }, new Date('2026-12-31T20:00:00Z')), ['daily']);
});

test('a missed weekly or monthly backup is made the next day, not a week later', () => {
  const s = { ...DEFAULT_SCHEDULE, daily: false, weekly: true, monthly: false, weekday: 1 };
  const tue = new Date('2026-12-22T00:42:00Z');
  assert.deepEqual(dueToday(s, tue, []), ['weekly'], 'Monday failed');
  assert.deepEqual(dueToday(s, tue, [{ kind: 'full-weekly', createdAt: '2026-12-21T00:42:00Z' }]), []);
  assert.deepEqual(dueToday(s, tue, [{ kind: 'full-weekly', createdAt: '2026-12-14T00:42:00Z' }]), ['weekly']);
  const m = { ...s, monthly: true };
  assert.deepEqual(dueToday(m, tue, []), ['monthly']);
  assert.deepEqual(dueToday(m, tue, [{ kind: 'full-monthly', createdAt: '2026-12-02T00:42:00Z' }]), ['weekly']);
});

test('user@swelectes.com never reaches Contractor & Payments, even with the Admin role', async () => {
  const { canView, levelOf } = await import('../../src/lib/access');
  const { isActualsOnly } = await import('../../src/lib/types');
  const u = { email: 'user@swelectes.com', department: 'PLAN', role: 'Admin', canEdit: true, access: { contracts: 'edit' as const } };
  assert.equal(levelOf(u, 'contracts'), 'none');
  assert.equal(canView(u, 'contracts'), false);
  assert.ok(isActualsOnly(u), 'complete backups (which hold contracts and payments) are refused for this account');
  assert.equal(levelOf({ email: 'plan@swelectes.com', department: 'PLAN', role: 'Admin', canEdit: true }, 'contracts'), 'edit');
});
