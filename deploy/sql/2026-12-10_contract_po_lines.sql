-- Contractor & Payments: purchase orders and invoices from the company "Project-wise PO report" (10-12-2026).
-- One row per invoice row of the report, matched to a project by its company Project ID. Rows are loaded with
-- "Import PO report" on the page (the first load for Sirungattur 4.4 MW, Sirungattur 3.1 MW, Naranapuram 1.5 MW and
-- Viruksha 3 MW was done from PROJECT_WISE_PO_NEW_REPORT.xlsx; the figures are not kept in this repository).
-- The S.No linked to each PO / entered progress % are in swelect_settings, key contracts.poLinks.<project id>;
-- the last import (file, time, by) in contracts.poImport.<project id>.
-- No existing project, activity or progress value is changed.

create table if not exists public.swelect_contract_po_lines (
  id text primary key,
  project_id text not null references public.swelect_projects(id) on delete cascade,
  line_no int not null default 0,
  vendor text not null,
  po_no text not null,
  po_date text not null default '',
  scope text not null default '',
  po_value numeric(16,2),
  invoice_no text not null default '',
  invoice_date text not null default '',
  invoice_value numeric(16,2),
  payment_value numeric(16,2),
  payment_date text not null default '',
  status text not null default '',
  imported_at timestamptz not null default now(),
  imported_by text
);
create index if not exists swelect_contract_po_lines_project_idx on public.swelect_contract_po_lines (project_id, line_no);
alter table public.swelect_contract_po_lines enable row level security;

-- Later the same day: contracts entered in the app (kept when a new report is imported). The OHTL and
-- "Statutory approvals & CEIG inspection" contracts of the four projects were added this way, linked to the
-- whole section, contractor as on the Contractor packages tab, PO number "NOPO-n" (shown as "PO not issued").
alter table public.swelect_contract_po_lines add column if not exists source text not null default 'report';
