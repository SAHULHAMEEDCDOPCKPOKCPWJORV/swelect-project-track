#!/usr/bin/env node
// Opens a SWELECT complete backup (.zip.enc) outside the app, e.g. to rebuild on a new server.
// Usage:  BACKUP_ENCRYPTION_KEY='<the key>' node scripts/decrypt-backup.mjs <backup.zip.enc> [output.zip]
// Then unzip and run 01_DATABASE/complete_database.sql on an empty PostgreSQL database
// (see 06_BACKUP_INFORMATION/RESTORE_INSTRUCTIONS.txt inside the ZIP). Needs only Node.js 18+.
import { createDecipheriv, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output = input.replace(/\.enc$/, '') + (input.endsWith('.enc') ? '' : '.zip')] = process.argv.slice(2);
const key = process.env.BACKUP_ENCRYPTION_KEY ?? '';
if (!input) { console.error('Usage: BACKUP_ENCRYPTION_KEY=... node scripts/decrypt-backup.mjs <backup.zip.enc> [output.zip]'); process.exit(2); }
if (key.length < 32) { console.error('Set BACKUP_ENCRYPTION_KEY (the same key the app uses).'); process.exit(2); }

const f = readFileSync(input);
if (f.subarray(0, 4).toString() !== 'SWBK' || f[4] !== 1) { console.error('Not a SWELECT encrypted backup (version 1).'); process.exit(1); }
const salt = f.subarray(5, 21), iv = f.subarray(21, 33), tag = f.subarray(f.length - 16);
const d = createDecipheriv('aes-256-gcm', scryptSync(key, salt, 32, { N: 16384, r: 8, p: 1 }), iv);
d.setAuthTag(tag);
let zip;
try { zip = Buffer.concat([d.update(f.subarray(33, f.length - 16)), d.final()]); }
catch { console.error('Could not open: the file is damaged or the key is different.'); process.exit(1); }
writeFileSync(output, zip);
console.log(`OK: ${output} (${(zip.length / 1048576).toFixed(2)} MB). Integrity seal verified.`);
