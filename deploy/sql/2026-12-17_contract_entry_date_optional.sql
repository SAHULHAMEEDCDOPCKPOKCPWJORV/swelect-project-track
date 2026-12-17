-- A PO entry may have no PO date yet (e.g. a PO list without dates): paid_on (the entry's PO / invoice /
-- payment date) may be empty. Invoices and payments still need their date (checked by the app).
alter table public.swelect_contract_payments alter column paid_on drop not null;
