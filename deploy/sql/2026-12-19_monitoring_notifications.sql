-- Live activity monitoring and the central monitoring notification feed.
-- Safe to run more than once. Adds columns and tables only; no existing row is changed.
--
-- Security: every table below has row level security on and NO policies, and anon/authenticated
-- have no grants, so only the server (service role) can read or write them. The app's own sign-in
-- checks the account on the server; the recipient of monitoring notifications is fixed to
-- plan@swelectes.com in the server code AND by a CHECK constraint here.

-- 1. Activity history (existing audit log): who did it (name and role), plus indexes for the monitor.
alter table swelect_audit_logs add column if not exists actor_name text;
alter table swelect_audit_logs add column if not exists actor_role text;
create index if not exists swelect_audit_logs_ts_idx on swelect_audit_logs (timestamp desc);
create index if not exists swelect_audit_logs_email_ts_idx on swelect_audit_logs (user_email, timestamp desc);
create index if not exists swelect_audit_logs_project_ts_idx on swelect_audit_logs (project_id, timestamp desc);

-- 2. Central monitoring notifications (one row per event, recipient is always plan@swelectes.com).
create table if not exists swelect_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id text not null references swelect_users(id) on delete cascade,
  recipient_email text not null constraint swelect_notifications_fixed_recipient check (recipient_email = 'plan@swelectes.com'),
  actor_user_id text,
  actor_email text,
  actor_role text,
  audit_log_id text references swelect_audit_logs(id) on delete set null,
  project_id text,
  notification_type text not null,
  title text not null,
  message text not null,
  metadata jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint swelect_notifications_once unique (recipient_user_id, audit_log_id)
);
create index if not exists swelect_notifications_feed_idx on swelect_notifications (recipient_user_id, created_at desc);
create index if not exists swelect_notifications_unread_idx on swelect_notifications (recipient_user_id) where not is_read;

-- 3. What the monitoring account wants to be told about.
create table if not exists swelect_notification_prefs (
  user_id text primary key references swelect_users(id) on delete cascade,
  login_notifications boolean not null default true,
  logout_notifications boolean not null default true,
  project_open_notifications boolean not null default true,
  project_notifications boolean not null default true,
  wbs_notifications boolean not null default true,
  activity_create_notifications boolean not null default true,
  activity_edit_notifications boolean not null default true,
  activity_delete_notifications boolean not null default true,
  schedule_notifications boolean not null default true,
  progress_notifications boolean not null default true,
  completion_notifications boolean not null default true,
  administrative_notifications boolean not null default true,
  browser_notifications_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 4. Devices of the monitoring account that receive push alerts (standard Web Push, no paid service).
create table if not exists swelect_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references swelect_users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists swelect_push_subscriptions_user_idx on swelect_push_subscriptions (user_id);

-- 5. Who has the app open (for "currently active users").
create table if not exists swelect_presence (
  user_id text primary key references swelect_users(id) on delete cascade,
  email text not null,
  last_seen_at timestamptz not null default now(),
  device text
);

-- Locked to the server.
alter table swelect_notifications enable row level security;
alter table swelect_notification_prefs enable row level security;
alter table swelect_push_subscriptions enable row level security;
alter table swelect_presence enable row level security;
revoke all on swelect_notifications, swelect_notification_prefs, swelect_push_subscriptions, swelect_presence from anon, authenticated;
