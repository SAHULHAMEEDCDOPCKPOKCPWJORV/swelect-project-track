-- Complete Application Backup & Restore: database helpers.
-- Adds new objects only (3 functions, 1 staging table). Existing tables are not changed.
-- All functions run with the caller's rights and are callable only by the server's service role.

-- 1) Catalog: every table in "public" with exact row counts, columns, keys, constraints, indexes,
--    plus functions, triggers, views and the file-storage totals. Read-only.
create or replace function public.swelect_backup_catalog()
returns jsonb
language plpgsql
stable
set search_path = public, pg_catalog
as $$
declare
  t record;
  n bigint;
  tables jsonb := '[]'::jsonb;
  storage jsonb := jsonb_build_object('available', false, 'buckets', 0, 'files', 0, 'bytes', 0);
begin
  for t in
    select c.oid, c.relname, c.relrowsecurity
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    order by c.relname
  loop
    execute format('select count(*) from public.%I', t.relname) into n;
    tables := tables || jsonb_build_object(
      'name', t.relname,
      'rows', n,
      'bytes', pg_total_relation_size(t.oid),
      'rls', t.relrowsecurity,
      'columns', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'notNull', a.attnotnull,
          'default', pg_get_expr(d.adbin, d.adrelid),
          'isArray', ty.typcategory = 'A',
          'isJson', a.atttypid in ('json'::regtype, 'jsonb'::regtype)
        ) order by a.attnum), '[]'::jsonb)
        from pg_attribute a
        join pg_type ty on ty.oid = a.atttypid
        left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
      ),
      'pk', (
        select coalesce(jsonb_agg(a.attname order by k.ord), '[]'::jsonb)
        from pg_constraint con
        cross join lateral unnest(con.conkey) with ordinality as k(attnum, ord)
        join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
        where con.conrelid = t.oid and con.contype = 'p'
      ),
      'constraints', (
        select coalesce(jsonb_agg(jsonb_build_object('name', con.conname, 'type', con.contype, 'def', pg_get_constraintdef(con.oid),
          'refTable', case when con.contype = 'f' then (select r.relname from pg_class r where r.oid = con.confrelid) end,
          'columns', (select jsonb_agg(a.attname) from unnest(con.conkey) k(attnum) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum)
        ) order by con.contype, con.conname), '[]'::jsonb)
        from pg_constraint con where con.conrelid = t.oid
      ),
      'indexes', (
        select coalesce(jsonb_agg(jsonb_build_object('name', ic.relname, 'def', pg_get_indexdef(i.indexrelid)) order by ic.relname), '[]'::jsonb)
        from pg_index i join pg_class ic on ic.oid = i.indexrelid
        where i.indrelid = t.oid and not exists (select 1 from pg_constraint con where con.conindid = i.indexrelid)
      ),
      'triggers', (
        select coalesce(jsonb_agg(pg_get_triggerdef(tg.oid)), '[]'::jsonb)
        from pg_trigger tg where tg.tgrelid = t.oid and not tg.tgisinternal
      )
    );
  end loop;

  if to_regclass('storage.objects') is not null then
    execute $q$select jsonb_build_object('available', true,
      'buckets', (select count(*) from storage.buckets),
      'files', (select count(*) from storage.objects),
      'bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
      'list', (select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_id, 'name', name, 'size', (metadata->>'size')::bigint, 'type', metadata->>'mimetype', 'updated', updated_at) order by bucket_id, name), '[]'::jsonb) from storage.objects))$q$
      into storage;
  end if;

  return jsonb_build_object(
    'database', current_database(),
    'server', current_setting('server_version'),
    'at', now(),
    'tables', tables,
    'functions', (
      select coalesce(jsonb_agg(jsonb_build_object('name', p.proname, 'def', pg_get_functiondef(p.oid)) order by p.proname), '[]'::jsonb)
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
    ),
    'views', (
      select coalesce(jsonb_agg(jsonb_build_object('name', c.relname, 'def', pg_get_viewdef(c.oid))), '[]'::jsonb)
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
    ),
    'storage', storage
  );
end;
$$;

-- 2) One page of a table's rows, in a stable order, with the table's exact row count taken in the same
--    statement (so the backup can prove nothing was missed). Read-only.
create or replace function public.swelect_backup_rows(p_table text, p_offset integer, p_limit integer)
returns jsonb
language plpgsql
stable
set search_path = public, pg_catalog
as $$
declare
  rel oid;
  ord text;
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
  select coalesce(array_agg(a.attname::text), '{}') into jcols from pg_attribute a
  where a.attrelid = rel and a.attnum > 0 and not a.attisdropped and a.atttypid in ('json'::regtype, 'jsonb'::regtype);
  -- Numbers and json values are returned as exact text, so no precision is lost on the way through the app.
  execute format(
    'select jsonb_build_object(''count'', (select count(*) from public.%1$I), ''rows'', coalesce((select jsonb_agg('
    || '(select coalesce(jsonb_object_agg(e.k, case when e.k = any($1) and e.v <> ''null''::jsonb then to_jsonb(e.v::text) '
    || 'when jsonb_typeof(e.v) = ''number'' then to_jsonb(e.v #>> ''{}'') else e.v end), ''{}''::jsonb) from jsonb_each(to_jsonb(t)) e(k, v))'
    || ' order by %2$s) from (select * from public.%1$I t order by %2$s offset %3$s limit %4$s) t), ''[]''::jsonb))',
    p_table, ord, greatest(p_offset, 0), least(greatest(p_limit, 1), 5000)
  ) using jcols into res;
  return res;
end;
$$;

-- 3) Restore staging: rows of a restore are uploaded here in chunks, then applied in ONE transaction.
create table if not exists public.swelect_restore_stage (
  job_id text not null,
  tbl text not null,
  seq integer not null,
  rows jsonb not null,
  created_at timestamptz not null default now(),
  primary key (job_id, tbl, seq)
);
alter table public.swelect_restore_stage enable row level security;

-- 4) Apply a restore plan atomically. Any error rolls back every table (nothing half-restored).
--    Plan step: { table, mode: replace | project | upsert | insert_missing, columns: [...], pk: [...],
--                 projectColumn, projectId, keep: [pk values never deleted] }
create or replace function public.swelect_restore_apply(p_job text, p_plan jsonb)
returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  step jsonb;
  v_tbl text;
  v_mode text;
  v_cols text;
  v_pk text;
  v_tpk text;
  v_upd text;
  v_rows jsonb;
  v_where text;
  v_keep jsonb;
  v_del bigint;
  v_ins bigint;
  v_out jsonb := '[]'::jsonb;
begin
  for step in select * from jsonb_array_elements(p_plan) loop
    v_tbl := step->>'table';
    v_mode := step->>'mode';
    if v_mode not in ('replace', 'project', 'upsert', 'insert_missing') then
      raise exception 'Unknown restore mode %', v_mode;
    end if;
    if not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = v_tbl) then
      raise exception 'Unknown table %', v_tbl;
    end if;
    if v_tbl in ('swelect_backups', 'swelect_restore_stage') then
      raise exception 'Table % cannot be restored', v_tbl;
    end if;

    select coalesce(jsonb_agg(x.e order by x.seq, x.i), '[]'::jsonb) into v_rows
      from (select s.seq, e.i, e.e from public.swelect_restore_stage s
            cross join lateral jsonb_array_elements(s.rows) with ordinality as e(e, i)
            where s.job_id = p_job and s.tbl = v_tbl) x;

    -- json columns travel as exact JSON text: turn them back into json values
    if jsonb_array_length(coalesce(step->'json', '[]'::jsonb)) > 0 then
      select coalesce(jsonb_agg((select coalesce(jsonb_object_agg(e.k, case when step->'json' ? e.k and jsonb_typeof(e.v) = 'string' then (e.v #>> '{}')::jsonb else e.v end), '{}'::jsonb) from jsonb_each(r) e(k, v))), '[]'::jsonb)
        into v_rows from jsonb_array_elements(v_rows) r;
    end if;
    select string_agg(format('%I', c), ', ') into v_cols from jsonb_array_elements_text(step->'columns') c;
    select string_agg(format('%I', c), ', '), string_agg(format('t.%I', c), ', ') into v_pk, v_tpk
      from jsonb_array_elements_text(coalesce(step->'pk', '[]'::jsonb)) c;
    select string_agg(format('%1$I = excluded.%1$I', c), ', ') into v_upd
      from jsonb_array_elements_text(step->'columns') c
      where c not in (select jsonb_array_elements_text(coalesce(step->'pk', '[]'::jsonb)));
    v_keep := coalesce(step->'keep', '[]'::jsonb);

    execute format('create temp table _swr on commit drop as select * from jsonb_populate_recordset(null::public.%I, $1)', v_tbl) using v_rows;

    v_del := 0;
    if v_mode in ('replace', 'project') then
      v_where := 'true';
      if v_mode = 'project' then
        v_where := format('t.%I = %L', step->>'projectColumn', step->>'projectId');
      end if;
      if v_pk is null then
        execute format('delete from public.%I t where %s', v_tbl, v_where);
      else
        if jsonb_array_length(v_keep) > 0 and jsonb_array_length(step->'pk') = 1 then
          v_where := v_where || format(' and %s::text not in (select jsonb_array_elements_text(%L::jsonb))', v_tpk, v_keep::text);
        end if;
        execute format('delete from public.%I t where %s and (%s) not in (select %s from _swr)', v_tbl, v_where, v_tpk, v_pk);
      end if;
      get diagnostics v_del = row_count;
    end if;

    if v_pk is null then
      execute format('insert into public.%I (%s) select %s from _swr', v_tbl, v_cols, v_cols);
    elsif v_mode = 'insert_missing' or v_upd is null then
      execute format('insert into public.%I (%s) select %s from _swr on conflict (%s) do nothing', v_tbl, v_cols, v_cols, v_pk);
    else
      execute format('insert into public.%I (%s) select %s from _swr on conflict (%s) do update set %s', v_tbl, v_cols, v_cols, v_pk, v_upd);
    end if;
    get diagnostics v_ins = row_count;
    drop table _swr;
    v_out := v_out || jsonb_build_object('table', v_tbl, 'mode', v_mode, 'deleted', v_del, 'written', v_ins);
  end loop;
  delete from public.swelect_restore_stage where job_id = p_job;
  return v_out;
end;
$$;

revoke all on function public.swelect_backup_catalog() from public, anon, authenticated;
revoke all on function public.swelect_backup_rows(text, integer, integer) from public, anon, authenticated;
revoke all on function public.swelect_restore_apply(text, jsonb) from public, anon, authenticated;
revoke all on table public.swelect_restore_stage from anon, authenticated;
grant execute on function public.swelect_backup_catalog() to service_role;
grant execute on function public.swelect_backup_rows(text, integer, integer) to service_role;
grant execute on function public.swelect_restore_apply(text, jsonb) to service_role;
grant all on table public.swelect_restore_stage to service_role;
