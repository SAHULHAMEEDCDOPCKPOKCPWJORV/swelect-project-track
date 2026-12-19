-- Site photos inside each project. Files live in the private storage folder "site-photos";
-- this table holds who took them, when and for which project. Server-only (RLS on, no policies).
create table if not exists swelect_site_photos (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references swelect_projects(id) on delete cascade,
  path text not null unique,
  thumb_path text,
  file_name text,
  caption text,
  section text,
  source text not null default 'gallery' check (source in ('camera', 'gallery')),
  taken_at timestamptz,
  uploaded_at timestamptz not null default now(),
  uploaded_by_id text references swelect_users(id) on delete set null,
  uploaded_by_email text,
  size_bytes integer,
  width integer,
  height integer
);
create index if not exists swelect_site_photos_project_idx on swelect_site_photos (project_id, uploaded_at desc);
alter table swelect_site_photos enable row level security;
revoke all on swelect_site_photos from anon, authenticated;
