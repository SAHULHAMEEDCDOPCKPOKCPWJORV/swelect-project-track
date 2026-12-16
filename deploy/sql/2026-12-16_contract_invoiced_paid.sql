-- Contractor & Payments: invoiced and paid amounts per contract (entered on the page; balance = PO value − paid).
alter table public.swelect_contract_packages add column if not exists invoiced numeric;
alter table public.swelect_contract_packages add column if not exists paid numeric;
