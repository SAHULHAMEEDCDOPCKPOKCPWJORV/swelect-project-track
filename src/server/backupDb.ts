// Database access used by the complete backup & restore. Production: the Supabase service-role client.
// Tests can plug in another adapter (a plain Postgres staging database) with setBackupDb().
import { getDb } from './store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface BackupDb {
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
  select(table: string, opts: { columns?: string; eq?: Record<string, string>; inList?: [string, string[]]; like?: [string, string]; order?: [string, 'asc' | 'desc']; limit?: number }): Promise<Row[]>;
  insert(table: string, rows: Row[]): Promise<void>;
  upsert(table: string, rows: Row[], onConflict: string): Promise<void>;
  remove(table: string, eq: Record<string, string>): Promise<void>;
  /** Uploaded files (Supabase Storage). Undefined where storage does not exist. */
  storage?: {
    download(bucket: string, path: string): Promise<Buffer>;
    /** Uploads only if the file does not exist yet; never overwrites. */
    uploadIfMissing(bucket: string, path: string, body: Buffer, contentType?: string): Promise<'uploaded' | 'exists'>;
  };
}

const g = globalThis as unknown as { __swBackupDb?: BackupDb };
export function setBackupDb(db: BackupDb | undefined) { g.__swBackupDb = db; }

export function backupDb(): BackupDb | null {
  if (g.__swBackupDb) return g.__swBackupDb;
  const db = getDb();
  if (!db) return null;
  const fail = (what: string, e: { message: string } | null) => { if (e) throw new Error(`Database error (${what}): ${e.message}`); };
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>) {
      const { data, error } = await db.rpc(fn, args);
      fail(fn, error);
      return data as T;
    },
    async select(table, o) {
      let q = db.from(table).select(o.columns ?? '*');
      for (const [k, v] of Object.entries(o.eq ?? {})) q = q.eq(k, v);
      if (o.inList) q = q.in(o.inList[0], o.inList[1]);
      if (o.like) q = q.like(o.like[0], o.like[1]);
      if (o.order) q = q.order(o.order[0], { ascending: o.order[1] === 'asc' });
      q = q.limit(o.limit ?? 1000);
      const { data, error } = await q;
      fail(`read ${table}`, error);
      return (data ?? []) as unknown as Row[];
    },
    async insert(table, rows) {
      for (let i = 0; i < rows.length; i += 500) { const { error } = await db.from(table).insert(rows.slice(i, i + 500)); fail(`write ${table}`, error); }
    },
    async upsert(table, rows, onConflict) {
      for (let i = 0; i < rows.length; i += 500) { const { error } = await db.from(table).upsert(rows.slice(i, i + 500), { onConflict }); fail(`write ${table}`, error); }
    },
    async remove(table, eq) {
      let q = db.from(table).delete();
      for (const [k, v] of Object.entries(eq)) q = q.eq(k, v);
      const { error } = await q;
      fail(`delete ${table}`, error);
    },
    storage: {
      async download(bucket, path) {
        const { data, error } = await db.storage.from(bucket).download(path);
        if (error || !data) throw new Error(`File ${bucket}/${path} could not be read: ${error?.message ?? 'empty'}`);
        return Buffer.from(await data.arrayBuffer());
      },
      async uploadIfMissing(bucket, path, body, contentType) {
        const { error } = await db.storage.from(bucket).upload(path, body, { upsert: false, contentType });
        if (!error) return 'uploaded';
        if (/exists|duplicate/i.test(error.message)) return 'exists';
        throw new Error(`File ${bucket}/${path} could not be restored: ${error.message}`);
      },
    },
  };
}
