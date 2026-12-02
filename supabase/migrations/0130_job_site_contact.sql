-- ============================================================================
-- Jobs: a supervisor / site contact.
--
-- STATUS: applied 2026-12-02 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0130_job_site_contact_test.sql, and trust only its final
-- "0130 PASSED" row. Then change this line to applied, add the ledger row
-- ('0130','job_site_contact') and regenerate types. No PowerSync redeploy:
-- the columns reach office devices through office_jobs' `jobs.*`; tech_jobs
-- lists its columns and doesn't name them (nothing on the phone reads them).
--
-- WHY (Emma, 1 Dec 2026): "When putting in a new job — specifically Luxton —
-- we need to add the supervisor. Is it possible to add a site contact or
-- supervisor tab?"
--
-- WHAT THIS ADDS
--   jobs.site_contact_name   free text (<= 200): the builder's supervisor or
--                            whoever to call on site.
--   jobs.site_contact_phone  free text (<= 50).
--   Not money. Who may write them is the existing jobs RLS (office/admin any
--   job; the crew their own jobs — they often learn the supervisor on site).
--   A new invoice for the job takes the name as its Contact / supervisor
--   (0127's invoices.contact_name), which prints as "Attn:".
--
-- Idempotent. No temp tables. Ends by asserting the end state.
-- ============================================================================

alter table jobs add column if not exists site_contact_name text;
alter table jobs add column if not exists site_contact_phone text;

alter table jobs drop constraint if exists jobs_site_contact_name_len;
alter table jobs add constraint jobs_site_contact_name_len
  check (site_contact_name is null or char_length(site_contact_name) <= 200);
alter table jobs drop constraint if exists jobs_site_contact_phone_len;
alter table jobs add constraint jobs_site_contact_phone_len
  check (site_contact_phone is null or char_length(site_contact_phone) <= 50);

comment on column jobs.site_contact_name is
  'Supervisor / site contact for the job (0130). Becomes a new invoice''s Contact / supervisor.';
comment on column jobs.site_contact_phone is 'Supervisor / site contact phone (0130).';

-- jobs has no column-level grants today (table-level privileges cover new
-- columns); granted explicitly anyway so a future column lockdown keeps them.
grant select, insert, update (site_contact_name, site_contact_phone) on jobs to authenticated, service_role;

do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'jobs'
         and column_name in ('site_contact_name', 'site_contact_phone')) <> 2 then
    raise exception '0130: jobs.site_contact_name / site_contact_phone missing';
  end if;
  if not has_column_privilege('authenticated', 'public.jobs', 'site_contact_name', 'update')
     or not has_column_privilege('authenticated', 'public.jobs', 'site_contact_phone', 'select') then
    raise exception '0130: authenticated lacks privileges on the new columns';
  end if;
  if (select count(*) from pg_constraint
       where conrelid = 'public.jobs'::regclass
         and conname in ('jobs_site_contact_name_len', 'jobs_site_contact_phone_len')) <> 2 then
    raise exception '0130: length checks missing';
  end if;
end;
$$;

select '0130 applied' as result;
