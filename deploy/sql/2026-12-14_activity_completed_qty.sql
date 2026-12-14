-- Automatic progress (projects with a progress model): completed quantity per activity and the date an approval
-- milestone was officially received. Nullable, so older backups without these columns still restore.
alter table public.swelect_activities add column if not exists completed_qty numeric;
alter table public.swelect_activities add column if not exists approved_on text;
alter table public.swelect_activities drop constraint if exists swelect_activities_completed_qty_check;
alter table public.swelect_activities add constraint swelect_activities_completed_qty_check check (completed_qty is null or completed_qty >= 0);
