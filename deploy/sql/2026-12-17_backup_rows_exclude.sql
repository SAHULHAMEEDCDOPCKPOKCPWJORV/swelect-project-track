-- Backup: read a page of a table WITHOUT the columns the backup leaves out (secrets, and the contents of
-- earlier backups in swelect_backups.data). Those columns are never read or sent, so large tables page fast
-- (swelect_backups: 4.3 s / 28.5 MB per page before → only the small columns now).
-- New 4-argument version; the 3-argument swelect_backup_rows stays as it is (used by restore).
create or replace function public.swelect_backup_rows(p_table text, p_offset integer, p_limit integer, p_exclude text[])
returns jsonb
language plpgsql
stable
set search_path = public, pg_catalog
as $$
declare
  rel oid;
  ord text;
  cols text;
  jcols text[];
  res jsonb;
begin
  select c.oid into rel from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = p_table;
  if rel is null then raise exception 'Unknown table %', p_table; end if;
  select string_agg(format('%I', a.attname), ', ' order by k.ord) into ord
  from pg_constraint con
  cross join lateral unnest(con.conkey) with ordinality as k(attnum, ord)
  join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
  where con.conrelid = rel and con.contype = 'p';
  if ord is null then ord := 't::text'; end if;
  -- only the columns that are kept (the primary key is always kept: it orders the pages)
  select string_agg(format('%I', a.attname), ', ' order by a.attnum) into cols from pg_attribute a
  where a.attrelid = rel and a.attnum > 0 and not a.attisdropped and not (a.attname::text = any(coalesce(p_exclude, '{}')));
  if cols is null then cols := 'null::text as none'; end if;
  select coalesce(array_agg(a.attname::text), '{}') into jcols from pg_attribute a
  where a.attrelid = rel and a.attnum > 0 and not a.attisdropped and a.atttypid in ('json'::regtype, 'jsonb'::regtype);
  -- Numbers and json values are returned as exact text, so no precision is lost on the way through the app.
  execute format(
    'select jsonb_build_object(''count'', (select count(*) from public.%1$I), ''rows'', coalesce((select jsonb_agg('
    || '(select coalesce(jsonb_object_agg(e.k, case when e.k = any($1) and e.v <> ''null''::jsonb then to_jsonb(e.v::text) '
    || 'when jsonb_typeof(e.v) = ''number'' then to_jsonb(e.v #>> ''{}'') else e.v end), ''{}''::jsonb) from jsonb_each(to_jsonb(t)) e(k, v))'
    || ' order by %2$s) from (select %5$s from public.%1$I t order by %2$s offset %3$s limit %4$s) t), ''[]''::jsonb))',
    p_table, ord, greatest(p_offset, 0), least(greatest(p_limit, 1), 5000), cols
  ) using jcols into res;
  return res;
end;
$$;
revoke all on function public.swelect_backup_rows(text, integer, integer, text[]) from public, anon, authenticated;
grant execute on function public.swelect_backup_rows(text, integer, integer, text[]) to service_role;
