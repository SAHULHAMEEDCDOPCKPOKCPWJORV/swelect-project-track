// Staging adapter: runs the backup engine against a plain local PostgreSQL through psql (no extra packages).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { BackupDb, Row } from '../../src/server/backupDb';

const PG = ['-h', process.env.PGHOST ?? '/tmp', '-p', process.env.PGPORT ?? '54329', '-U', 'postgres'];

export function psql(db: string, sql: string): string {
  const r = spawnSync('psql', [...PG, '-d', db, '-At', '-q', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n').slice(-3).join(' '));
  return r.stdout.trim();
}
export const psqlFile = (db: string, file: string) => {
  const r = spawnSync('psql', [...PG, '-d', db, '-q', '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(r.stderr.trim().split('\n').slice(-3).join(' '));
};

const lit = (s: string) => { let tag: string; do tag = `$sw${randomBytes(4).toString('hex')}$`; while (s.includes(tag)); return `${tag}${s}${tag}`; };
const id = (s: string) => `"${s.replace(/"/g, '""')}"`;
const val = (v: unknown) => (typeof v === 'number' ? String(v) : typeof v === 'object' && v !== null ? `${lit(JSON.stringify(v))}::jsonb` : lit(String(v)));

export function pgAdapter(db: string): BackupDb {
  const rows = (sql: string) => JSON.parse(psql(db, `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)::text from (${sql}) t`) || '[]') as Row[];
  const write = (table: string, list: Row[], conflict?: string) => {
    if (!list.length) return;
    const cols = [...new Set(list.flatMap((r) => Object.keys(r)))];
    const c = cols.map(id).join(', ');
    const upd = conflict ? cols.filter((x) => !conflict.split(',').includes(x)).map((x) => `${id(x)} = excluded.${id(x)}`).join(', ') : '';
    psql(db, `insert into public.${id(table)} (${c}) select ${c} from jsonb_populate_recordset(null::public.${id(table)}, ${lit(JSON.stringify(list))}::jsonb)${conflict ? ` on conflict (${conflict}) do update set ${upd}` : ''};`);
  };
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>) {
      // p_exclude is a text[] (PostgREST turns a JSON list into an array); everything else object-like is jsonb
      const a = Object.entries(args).map(([k, v]) => `${k} => ${k === 'p_exclude' && Array.isArray(v) ? `array[${v.map((x) => lit(String(x))).join(',')}]::text[]` : val(v)}`).join(', ');
      return JSON.parse(psql(db, `select public.${id(fn)}(${a})::text`)) as T;
    },
    async select(table, o) {
      const where = [
        ...Object.entries(o.eq ?? {}).map(([k, v]) => `${id(k)} = ${lit(v)}`),
        ...(o.inList ? [`${id(o.inList[0])} in (${o.inList[1].map(lit).join(',') || 'null'})`] : []),
        ...(o.like ? [`${id(o.like[0])} like ${lit(o.like[1])}`] : []),
      ];
      const cols = (o.columns ?? '*').split(',').map((c) => (c.trim() === '*' ? '*' : id(c.trim()))).join(', ');
      return rows(`select ${cols} from public.${id(table)}${where.length ? ` where ${where.join(' and ')}` : ''}${o.order ? ` order by ${id(o.order[0])} ${o.order[1]}` : ''} limit ${o.limit ?? 1000}`);
    },
    async insert(table, list) { write(table, list); },
    async upsert(table, list, onConflict) { write(table, list, onConflict); },
    async remove(table, eq) { psql(db, `delete from public.${id(table)} where ${Object.entries(eq).map(([k, v]) => `${id(k)} = ${lit(v)}`).join(' and ')};`); },
  };
}
