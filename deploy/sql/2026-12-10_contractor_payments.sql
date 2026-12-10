-- Contractor & Payments (10-12-2026). Adds two tables and sets up the contractor packages of
-- Naranapuram 1.5 MW, Viruksha 3 MW, Sirungattur 4.4 MW and Sirungattur 3.1 MW.
-- No existing project, activity or progress value is changed.

create table if not exists public.swelect_contract_packages (
  id text primary key,
  project_id text not null references public.swelect_projects(id) on delete cascade,
  sort int not null default 0,
  name text not null,
  contractor text not null default '',
  activity_ids jsonb not null default '[]'::jsonb,
  sections jsonb not null default '[]'::jsonb,
  contract_value numeric(16,2),
  retention_pct numeric(5,2) not null default 5,
  weights jsonb not null default '{}'::jsonb,
  note text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text
);
create index if not exists swelect_contract_packages_project_idx on public.swelect_contract_packages (project_id, sort);
alter table public.swelect_contract_packages enable row level security;

create table if not exists public.swelect_contract_payments (
  id text primary key,
  package_id text not null references public.swelect_contract_packages(id) on delete cascade,
  project_id text not null references public.swelect_projects(id) on delete cascade,
  paid_on text not null,
  ref text not null default '',
  amount numeric(16,2) not null check (amount > 0),
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by text
);
create index if not exists swelect_contract_payments_project_idx on public.swelect_contract_payments (project_id, paid_on);
create index if not exists swelect_contract_payments_package_idx on public.swelect_contract_payments (package_id);
alter table public.swelect_contract_payments enable row level security;

-- Packages: activities are stored by activity ID, looked up here from the S.No given.
create or replace function pg_temp.ids(p text, snos int[]) returns jsonb language sql as $$
  select coalesce(jsonb_agg(activity_id order by s_no), '[]'::jsonb) from public.swelect_activities where project_id = p and s_no = any (snos)
$$;

insert into public.swelect_contract_packages (id, project_id, sort, name, activity_ids, sections, note, updated_by)
select v.id, v.project_id, v.sort, v.name, v.ids, v.sections, v.note, 'setup 10-12-2026'
from (values
  -- Naranapuram 1.5 MW
  ('CP-NAR-1', 'PRJ-9010D411', 1, 'Civil works – MCR, gate, fencing, foundations, roads', pg_temp.ids('PRJ-9010D411', array(select generate_series(88, 97))), '[]'::jsonb, ''),
  ('CP-NAR-2', 'PRJ-9010D411', 2, 'MMS piling & module mounting', pg_temp.ids('PRJ-9010D411', array(select generate_series(98, 103))), '[]'::jsonb, ''),
  ('CP-NAR-3', 'PRJ-9010D411', 3, 'DC side – SCB, DC cabling & terminations', pg_temp.ids('PRJ-9010D411', array(select generate_series(104, 110))), '[]'::jsonb, ''),
  ('CP-NAR-4', 'PRJ-9010D411', 4, 'AC side – earthing, HT cable, erection & control room', pg_temp.ids('PRJ-9010D411', array[111,112,115,116,117,118,119,120,122,123,124,125,126]), '[]'::jsonb, ''),
  ('CP-NAR-5', 'PRJ-9010D411', 5, 'Switchyard & metering yard', pg_temp.ids('PRJ-9010D411', array[113,114,121]), '[]'::jsonb, ''),
  ('CP-NAR-6', 'PRJ-9010D411', 6, 'OHTL – overhead transmission line', '[]'::jsonb, '["OHTL – OVERHEAD TRANSMISSION LINE"]'::jsonb, ''),
  ('CP-NAR-7', 'PRJ-9010D411', 7, 'Statutory approvals & CEIG inspection', '[]'::jsonb, '["STATUTORY APPROVALS & CEIG INSPECTION"]'::jsonb, ''),
  -- Viruksha 3 MW
  ('CP-VIR-1', 'PRJ-BCF235A8', 1, 'Civil works – MCR, gate, fencing, foundations, roads', pg_temp.ids('PRJ-BCF235A8', array(select generate_series(88, 98))), '[]'::jsonb, ''),
  ('CP-VIR-2', 'PRJ-BCF235A8', 2, 'MMS piling & module mounting', pg_temp.ids('PRJ-BCF235A8', array(select generate_series(99, 104))), '[]'::jsonb, ''),
  ('CP-VIR-3', 'PRJ-BCF235A8', 3, 'DC side – SCB, DC cabling & terminations', pg_temp.ids('PRJ-BCF235A8', array(select generate_series(105, 111))), '[]'::jsonb, ''),
  ('CP-VIR-4', 'PRJ-BCF235A8', 4, 'AC side – earthing, HT cable, erection & control room', pg_temp.ids('PRJ-BCF235A8', array[112,113,116,117,118,119,120,121,123,124,125,126,127]), '[]'::jsonb, ''),
  ('CP-VIR-5', 'PRJ-BCF235A8', 5, 'Switchyard & metering yard', pg_temp.ids('PRJ-BCF235A8', array[114,115,122]), '[]'::jsonb, 'Given as 114, 115, 112; S.No 112 (AC side earthing) is in package 4, so 122 (Metering Yard fencing) is used, as in the other projects'),
  ('CP-VIR-6', 'PRJ-BCF235A8', 6, 'OHTL – overhead transmission line', '[]'::jsonb, '["OHTL – OVERHEAD TRANSMISSION LINE"]'::jsonb, ''),
  ('CP-VIR-7', 'PRJ-BCF235A8', 7, 'Statutory approvals & CEIG inspection', '[]'::jsonb, '["STATUTORY APPROVALS & CEIG INSPECTION"]'::jsonb, ''),
  -- Sirungattur 4.4 MW (SYRMA ESG Phase 3)
  ('CP-S44-1', 'PRJ-BF67C4B3', 1, 'Civil works – MCR, gate, fencing, foundations, roads', pg_temp.ids('PRJ-BF67C4B3', array(select generate_series(86, 96))), '[]'::jsonb, ''),
  ('CP-S44-2', 'PRJ-BF67C4B3', 2, 'MMS piling & module mounting', pg_temp.ids('PRJ-BF67C4B3', array(select generate_series(97, 102))), '[]'::jsonb, ''),
  ('CP-S44-3', 'PRJ-BF67C4B3', 3, 'DC side – SCB, DC cabling & terminations', pg_temp.ids('PRJ-BF67C4B3', array(select generate_series(103, 109))), '[]'::jsonb, ''),
  ('CP-S44-4', 'PRJ-BF67C4B3', 4, 'AC side – earthing, HT cable, erection & control room', pg_temp.ids('PRJ-BF67C4B3', array[110,111,114,115,116,117,118,119,121,122,123,124,125]), '[]'::jsonb, ''),
  ('CP-S44-5', 'PRJ-BF67C4B3', 5, 'Switchyard & metering yard', pg_temp.ids('PRJ-BF67C4B3', array[112,113,120]), '[]'::jsonb, ''),
  -- Sirungattur 3.1 MW (ESG GREEN)
  ('CP-S31-1', 'PRJ-C6CE9038', 1, 'Civil works – MCR, gate, fencing, foundations, roads', pg_temp.ids('PRJ-C6CE9038', array(select generate_series(89, 99))), '[]'::jsonb, ''),
  ('CP-S31-2', 'PRJ-C6CE9038', 2, 'MMS piling & module mounting', pg_temp.ids('PRJ-C6CE9038', array(select generate_series(100, 105))), '[]'::jsonb, ''),
  ('CP-S31-3', 'PRJ-C6CE9038', 3, 'DC side – SCB, DC cabling & terminations', pg_temp.ids('PRJ-C6CE9038', array(select generate_series(106, 112))), '[]'::jsonb, ''),
  ('CP-S31-4', 'PRJ-C6CE9038', 4, 'AC side – earthing, HT cable, erection & control room', pg_temp.ids('PRJ-C6CE9038', array[113,114,117,118,119,120,121,122,124,125,126,127,128]), '[]'::jsonb, ''),
  ('CP-S31-5', 'PRJ-C6CE9038', 5, 'Switchyard & metering yard', pg_temp.ids('PRJ-C6CE9038', array[115,116,123]), '[]'::jsonb, 'Not in the list given; added as its own contractor as in the other projects – please confirm'),
  ('CP-S31-6', 'PRJ-C6CE9038', 6, 'OHTL – overhead transmission line', '[]'::jsonb, '["OHTL – OVERHEAD TRANSMISSION LINE"]'::jsonb, ''),
  ('CP-S31-7', 'PRJ-C6CE9038', 7, 'Statutory approvals & CEIG inspection', '[]'::jsonb, '["STATUTORY APPROVALS & CEIG INSPECTION"]'::jsonb, 'Section 7 of the Master Schedule')
) as v(id, project_id, sort, name, ids, sections, note)
on conflict (id) do nothing;

-- Later the same day: value share and work done value are entered per activity (weights and retention are no
-- longer used by the app; their columns are kept, unused).
alter table public.swelect_contract_packages add column if not exists activity_values jsonb not null default '{}'::jsonb;

-- Sirungattur 4.4 MW: OHTL and Statutory approvals & CEIG inspection packages (added 10-12-2026 on request).
insert into public.swelect_contract_packages (id, project_id, sort, name, activity_ids, sections, note, updated_by) values
  ('CP-S44-6', 'PRJ-BF67C4B3', 6, 'OHTL – overhead transmission line', '[]'::jsonb, '["OHTL – OVERHEAD TRANSMISSION LINE"]'::jsonb, '', 'plan@swelectes.com'),
  ('CP-S44-7', 'PRJ-BF67C4B3', 7, 'Statutory approvals & CEIG inspection', '[]'::jsonb, '["STATUTORY APPROVALS & CEIG INSPECTION"]'::jsonb, '', 'plan@swelectes.com')
on conflict (id) do nothing;
