-- Contractor & Payments: amount eligible for payment as per the contract's payment terms (entered on the page).
alter table public.swelect_contract_packages add column if not exists eligible numeric;
