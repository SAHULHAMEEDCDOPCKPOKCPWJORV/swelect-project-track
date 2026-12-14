-- Master Schedule: quantity and unit of measure (UOM) per activity, e.g. 39872 Nos, 2384 Meters, 1 LS.
-- Nullable, so older backups without these columns still restore.
alter table public.swelect_activities add column if not exists quantity numeric;
alter table public.swelect_activities add column if not exists uom text default '';
alter table public.swelect_activities drop constraint if exists swelect_activities_quantity_check;
alter table public.swelect_activities add constraint swelect_activities_quantity_check check (quantity is null or quantity >= 0);
