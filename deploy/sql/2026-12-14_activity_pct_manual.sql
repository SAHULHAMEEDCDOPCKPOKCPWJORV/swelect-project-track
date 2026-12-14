-- Automatic progress: Progress % typed directly on a quantity row (overrides completed ÷ total until a completed
-- quantity is entered again). Nullable, so older backups restore.
alter table public.swelect_activities add column if not exists pct_manual boolean;
