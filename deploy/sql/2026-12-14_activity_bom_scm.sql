-- Master Schedule: material quantity from the SCM report (Qty BoM/PR, the total to be supplied), its unit,
-- and the supply status (Not ordered / PO issued / Manufacturing / Ready / MDCC / Dispatched / Delivered).
-- Nullable, so older backups without these columns still restore.
alter table public.swelect_activities add column if not exists bom_qty numeric;
alter table public.swelect_activities add column if not exists bom_uom text default '';
alter table public.swelect_activities add column if not exists scm_status text default '';
alter table public.swelect_activities drop constraint if exists swelect_activities_bom_qty_check;
alter table public.swelect_activities add constraint swelect_activities_bom_qty_check check (bom_qty is null or bom_qty >= 0);
