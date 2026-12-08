-- ============================================================================
-- Backflow: log a test from a photo of the signed report.
--
-- STATUS: applied 2026-12-08 (gate test passed). Was: Paste this file into the Supabase SQL editor, then
-- supabase/tests/0136_backflow_report_first_test.sql, and trust only its final
-- "0136 PASSED" row. Then change this line to applied, add the ledger row
-- ('0136','backflow_report_first') and regenerate types. THEN redeploy the
-- PowerSync streams (docs/powersync-deploy.md) — backflow_devices now names
-- address_line1 / suburb / postcode, so not before this migration.
--
-- WHY (office, 3 Dec 2026): saving a test report failed because Customer was
-- required (and Site stayed greyed out without one) and the Water Authority
-- Property No. was required but blank on the paper reports. The signed report
-- is the legal record, so it is now photographed first and the form is
-- filled from it; the property is identified by its street address, not a
-- customer; and each test records who to contact so the office can rebook it.
--
-- WHAT THIS CHANGES
--   backflow_devices.customer_id   no longer required.
--   backflow_devices.address_line1 / suburb / postcode   the device's own
--                                  street address (<= 200 / 100 / 10). A
--                                  device must have a customer, a site or a
--                                  street address (backflow_devices_has_place;
--                                  every existing row has a customer).
--   backflow_devices.due_reminder_sent_for  the due date the office was last
--                                  emailed about (the 30-day reminder sends
--                                  once per due date). Written by the server.
--   backflow_tests.report_photo_path  the photo of the signed report, in the
--                                  backflow-certificates bucket at
--                                  <deviceId>/reports/<testId>.<ext>. Uploaded
--                                  by the server after the test row is saved
--                                  as the caller; the bucket's own policies
--                                  (0117) are unchanged.
--   backflow_tests.contact_name / contact_phone / contact_email  the owner /
--                                  site contact the tester recorded (<= 200 /
--                                  50 / 200).
--   Not money. Who may write is the existing RLS (signed-in staff add devices
--   and tests; 0074 keeps delete/deactivate office-only; 0110 hides it all
--   from limited accounts).
--
-- Idempotent. No temp tables. Ends by asserting the end state.
-- ============================================================================

alter table backflow_devices alter column customer_id drop not null;

alter table backflow_devices add column if not exists address_line1 text;
alter table backflow_devices add column if not exists suburb text;
alter table backflow_devices add column if not exists postcode text;
alter table backflow_devices add column if not exists due_reminder_sent_for date;

alter table backflow_devices drop constraint if exists backflow_devices_address_len;
alter table backflow_devices add constraint backflow_devices_address_len check (
  (address_line1 is null or char_length(address_line1) <= 200)
  and (suburb is null or char_length(suburb) <= 100)
  and (postcode is null or char_length(postcode) <= 10)
);
alter table backflow_devices drop constraint if exists backflow_devices_has_place;
alter table backflow_devices add constraint backflow_devices_has_place check (
  customer_id is not null or site_id is not null or nullif(btrim(address_line1), '') is not null
);

alter table backflow_tests add column if not exists report_photo_path text;
alter table backflow_tests add column if not exists contact_name text;
alter table backflow_tests add column if not exists contact_phone text;
alter table backflow_tests add column if not exists contact_email text;

alter table backflow_tests drop constraint if exists backflow_tests_contact_len;
alter table backflow_tests add constraint backflow_tests_contact_len check (
  (contact_name is null or char_length(contact_name) <= 200)
  and (contact_phone is null or char_length(contact_phone) <= 50)
  and (contact_email is null or char_length(contact_email) <= 200)
  and (report_photo_path is null or char_length(report_photo_path) <= 300)
);

comment on column backflow_devices.address_line1 is 'Street address of the device''s property (0136).';
comment on column backflow_devices.due_reminder_sent_for is 'Due date the office was last reminded about (0136, server only).';
comment on column backflow_tests.report_photo_path is 'Photo of the signed test report, backflow-certificates bucket (0136).';
comment on column backflow_tests.contact_name is 'Owner / site contact recorded at the test (0136).';

-- Both tables are granted at table level today; granted explicitly anyway so
-- a future column lockdown keeps them.
grant select, insert, update (address_line1, suburb, postcode) on backflow_devices to authenticated, service_role;
grant select (due_reminder_sent_for) on backflow_devices to authenticated;
grant select, insert, update (due_reminder_sent_for) on backflow_devices to service_role;
grant select, insert, update (report_photo_path, contact_name, contact_phone, contact_email)
  on backflow_tests to authenticated, service_role;

do $$
begin
  if (select is_nullable from information_schema.columns
       where table_schema = 'public' and table_name = 'backflow_devices' and column_name = 'customer_id') <> 'YES' then
    raise exception '0136: backflow_devices.customer_id is still required';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'backflow_devices'
         and column_name in ('address_line1', 'suburb', 'postcode', 'due_reminder_sent_for')) <> 4 then
    raise exception '0136: backflow_devices address / reminder columns missing';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'backflow_tests'
         and column_name in ('report_photo_path', 'contact_name', 'contact_phone', 'contact_email')) <> 4 then
    raise exception '0136: backflow_tests report / contact columns missing';
  end if;
  if (select count(*) from pg_constraint
       where conrelid = 'public.backflow_devices'::regclass
         and conname in ('backflow_devices_address_len', 'backflow_devices_has_place')) <> 2
     or not exists (select 1 from pg_constraint
                     where conrelid = 'public.backflow_tests'::regclass and conname = 'backflow_tests_contact_len') then
    raise exception '0136: checks missing';
  end if;
  if not has_column_privilege('authenticated', 'public.backflow_devices', 'address_line1', 'insert')
     or not has_column_privilege('authenticated', 'public.backflow_tests', 'report_photo_path', 'update')
     or not has_column_privilege('authenticated', 'public.backflow_tests', 'contact_email', 'select') then
    raise exception '0136: authenticated lacks privileges on the new columns';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name in ('backflow_devices', 'backflow_tests')
                and column_name ~* '(amount|price|cost|rate|fee|value|total)') then
    raise exception '0136: a money-named column appeared on a backflow table';
  end if;
end;
$$;

select '0136 applied' as result;
