-- Contractor & Payments: entries below the vendor table — each row is a PO, an invoice or a payment of a contract.
-- kind: 'po' | 'invoice' | 'payment' (null on older rows = payment).
alter table public.swelect_contract_payments add column if not exists kind text;
