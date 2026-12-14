-- Automatic progress: Completed Qty marked NA. The row is then not quantity based and its Progress % is entered
-- directly (a row whose Total Qty is NA is recognised from the empty total). Nullable, so older backups restore.
alter table public.swelect_activities add column if not exists qty_na boolean;
