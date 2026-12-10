// Encryption of complete backups: AES-256-GCM with a key derived (scrypt) from the BACKUP_ENCRYPTION_KEY
// server secret. File layout: "SWBK" | version (1 byte) | salt (16) | iv (12) | ciphertext | auth tag (16).
// The auth tag makes any change to the file (or a wrong key) fail loudly instead of restoring damaged data.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const MAGIC = Buffer.from('SWBK');
const VERSION = 1;
const HEADER = MAGIC.length + 1 + 16 + 12;
const TAG = 16;

export class BackupKeyError extends Error {}

export function backupKey(): string {
  const k = process.env.BACKUP_ENCRYPTION_KEY ?? '';
  if (k.length < 32) throw new BackupKeyError('Backup encryption key is not set up (BACKUP_ENCRYPTION_KEY, at least 32 characters, on the server).');
  return k;
}
export const backupKeyConfigured = () => (process.env.BACKUP_ENCRYPTION_KEY ?? '').length >= 32;

const derive = (secret: string, salt: Buffer) => scryptSync(secret, salt, 32, { N: 16384, r: 8, p: 1 });

export function encryptBackup(plain: Buffer, secret = backupKey()): Buffer {
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', derive(secret, salt), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv, body, c.getAuthTag()]);
}

export const isEncryptedBackup = (b: Buffer) => b.length > HEADER + TAG && b.subarray(0, 4).equals(MAGIC);

export function decryptBackup(file: Buffer, secret = backupKey()): Buffer {
  if (!isEncryptedBackup(file)) throw new Error('This is not a SWELECT encrypted backup file');
  if (file[4] !== VERSION) throw new Error(`Backup file version ${file[4]} is not supported`);
  const salt = file.subarray(5, 21), iv = file.subarray(21, 33);
  const d = createDecipheriv('aes-256-gcm', derive(secret, salt), iv);
  d.setAuthTag(file.subarray(file.length - TAG));
  try {
    return Buffer.concat([d.update(file.subarray(HEADER, file.length - TAG)), d.final()]);
  } catch {
    throw new Error('The backup file could not be opened: it is damaged, or it was made with a different encryption key');
  }
}
