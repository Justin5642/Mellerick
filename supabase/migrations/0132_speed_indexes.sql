-- ============================================================================
-- Speed: trigram indexes for "contains" search (UX audit Phase 4, Dec 2026).
--
-- STATUS: applied 2026-12-02 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0132_speed_indexes_test.sql, and trust only its final
-- "0132 PASSED" row. Then change this line to applied and add the ledger row
-- ('0132','speed_indexes'). No PowerSync redeploy, no type change.
--
-- WHY. Every search box in the office app filters with ILIKE '%word%'
-- (PostgREST `ilike.*word*`): the Jobs list (job title / description, customer
-- name, site name / street / suburb), Ctrl+K (customers name / company, jobs
-- title, invoices title / customer PO, staff name) and Invoices search. A
-- leading wildcard can't use a btree, so each search read every row of each
-- table. The schema was otherwise already indexed for every page's filters
-- (job_id on every child table, jobs.created_at / scheduled_start / status,
-- job_bookings (job_id, starts_at), time_entries.clock_in …) — measured on a
-- scratch copy with 20k jobs / 200k time entries, see HANDOVER.
--
-- WHAT. pg_trgm (shipped with Supabase; created in the `extensions` schema as
-- Supabase does) and GIN trigram indexes on exactly the searched columns.
-- `create index if not exists`, NOT concurrently (this is pasted into the SQL
-- editor, which runs one transaction). Index-only: no policy, grant, column or
-- data change. Each index is small next to its table and only slows writes to
-- these text columns marginally.
--
-- Idempotent. No temp tables.
-- ============================================================================

create extension if not exists pg_trgm with schema extensions;

-- The operator class lives in `extensions` on Supabase; name it explicitly so
-- the index works whatever the search_path.
create index if not exists jobs_title_trgm_idx on public.jobs using gin (title extensions.gin_trgm_ops);
create index if not exists jobs_description_trgm_idx on public.jobs using gin (description extensions.gin_trgm_ops);
create index if not exists customers_name_trgm_idx on public.customers using gin (name extensions.gin_trgm_ops);
create index if not exists customers_company_trgm_idx on public.customers using gin (company extensions.gin_trgm_ops);
create index if not exists sites_name_trgm_idx on public.sites using gin (name extensions.gin_trgm_ops);
create index if not exists sites_address_line1_trgm_idx on public.sites using gin (address_line1 extensions.gin_trgm_ops);
create index if not exists sites_suburb_trgm_idx on public.sites using gin (suburb extensions.gin_trgm_ops);
create index if not exists invoices_title_trgm_idx on public.invoices using gin (title extensions.gin_trgm_ops);
create index if not exists invoices_customer_po_trgm_idx on public.invoices using gin (customer_po extensions.gin_trgm_ops);
create index if not exists profiles_full_name_trgm_idx on public.profiles using gin (full_name extensions.gin_trgm_ops);

do $$
declare
  n int;
begin
  select count(*) into n
    from pg_index i join pg_class c on c.oid = i.indexrelid
   where c.relname in ('jobs_title_trgm_idx', 'jobs_description_trgm_idx', 'customers_name_trgm_idx',
                       'customers_company_trgm_idx', 'sites_name_trgm_idx', 'sites_address_line1_trgm_idx',
                       'sites_suburb_trgm_idx', 'invoices_title_trgm_idx', 'invoices_customer_po_trgm_idx',
                       'profiles_full_name_trgm_idx')
     and i.indisvalid;
  if n <> 10 then
    raise exception 'ASSERTION FAILED: expected 10 valid trigram indexes, found %', n;
  end if;
end $$;

select '0132 applied' as result;
