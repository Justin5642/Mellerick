-- ============================================================================
-- GATE TEST for 0132 — trigram search indexes.
--
-- Paste into the Supabase SQL editor AFTER 0132. One DO block; changes
-- nothing. Trust only the final "0132 PASSED" row.
-- Checks each index exists, is valid and ready, is a GIN trigram index on the
-- intended column, and that the planner can use it for an ILIKE '%…%' search.
-- ============================================================================

do $$
declare
  want text[] := array[
    'jobs.title.jobs_title_trgm_idx',
    'jobs.description.jobs_description_trgm_idx',
    'customers.name.customers_name_trgm_idx',
    'customers.company.customers_company_trgm_idx',
    'sites.name.sites_name_trgm_idx',
    'sites.address_line1.sites_address_line1_trgm_idx',
    'sites.suburb.sites_suburb_trgm_idx',
    'invoices.title.invoices_title_trgm_idx',
    'invoices.customer_po.invoices_customer_po_trgm_idx',
    'profiles.full_name.profiles_full_name_trgm_idx'
  ];
  w text;
  parts text[];
  ok boolean;
  plan text;
  line text;
  failures text := '';
begin
  if not exists (select 1 from pg_extension where extname = 'pg_trgm') then
    raise exception '0132 gate FAILED — pg_trgm is not installed';
  end if;

  foreach w in array want loop
    parts := string_to_array(w, '.');
    select exists (
      select 1
        from pg_index i
        join pg_class ic on ic.oid = i.indexrelid
        join pg_class tc on tc.oid = i.indrelid
        join pg_namespace n on n.oid = tc.relnamespace
        join pg_am am on am.oid = ic.relam
        join pg_attribute a on a.attrelid = tc.oid and a.attnum = i.indkey[0]
        join pg_opclass oc on oc.oid = i.indclass[0]
       where n.nspname = 'public' and tc.relname = parts[1] and a.attname = parts[2]
         and ic.relname = parts[3] and am.amname = 'gin' and oc.opcname = 'gin_trgm_ops'
         and i.indisvalid and i.indisready
    ) into ok;
    if not ok then
      failures := failures || format(E'\n  - %s missing, invalid or not a GIN trigram index on %s.%s', parts[3], parts[1], parts[2]);
    end if;
  end loop;

  -- The planner can choose the index for a contains-search (seq scans off so
  -- the answer doesn't depend on how many rows this database happens to have).
  perform set_config('enable_seqscan', 'off', true);
  plan := '';
  for line in execute 'explain select id from public.jobs where title ilike ''%sewer%''' loop
    plan := plan || line || E'\n';
  end loop;
  if plan not ilike '%jobs_title_trgm_idx%' then
    failures := failures || E'\n  - the planner did not use jobs_title_trgm_idx for an ILIKE search';
  end if;
  perform set_config('enable_seqscan', 'on', true);

  if failures <> '' then
    raise exception E'0132 gate FAILED:%', failures;
  end if;
end $$;

select '0132 PASSED' as result;
