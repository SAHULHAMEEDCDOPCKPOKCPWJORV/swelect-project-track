-- Master Schedule: an activity marked NA (not applicable) in Progress %. It carries no weightage and is left out of
-- progress, the planned / actual S-curves and the forecast; its Progress % shows "NA". Nullable, so older backups restore.
alter table public.swelect_activities add column if not exists not_applicable boolean;
