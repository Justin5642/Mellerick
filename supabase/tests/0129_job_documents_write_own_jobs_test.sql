-- ============================================================================
-- GATE TEST for 0129 — job-documents writes only on jobs you can manage.
--
--   Paste the whole file into the Supabase SQL editor AFTER 0129.
--   Trust only a final "0129 PASSED" row; anything else is a failure.
--
-- ONE DO BLOCK, SELF-UNDOING (pattern: 0116 / 0126). The fixture lives in an
-- inner block that ends by raising a private SQLSTATE, which rolls it back —
-- the storage.objects rows included, so storage.protect_delete never fires;
-- the results survive in local variables.
--
-- Run it BEFORE 0129 too: "crew uploaded to another job" must be reported
-- (the hole). If it isn't, this test isn't reaching the policy.
--
-- Tests the DECISION in SQL (storage.objects rows), not the Storage API; the
-- API inserts as the caller under the same policies.
--
-- Needs an active technician and an active office/admin profile, and the
-- job-documents bucket.
-- ============================================================================

do $$
declare
  tech uuid;
  off  uuid;
  cid  uuid;
  own_job uuid;
  other_job uuid;
  failures text := '';
  ran boolean := false;
  crew_own_ok boolean := false;
  crew_other_ok boolean := false;
  crew_money_ok boolean := false;
  crew_junk_ok boolean := false;
  crew_bare_ok boolean := false;
  crew_upd_own int := 0;
  crew_upd_other int := 0;
  crew_move_ok boolean := false;
  off_other_ok boolean := false;
  off_money_ok boolean := false;
begin
  select id into tech from profiles where role = 'technician' and coalesce(is_active, true) order by full_name limit 1;
  select id into off  from profiles where role in ('office', 'admin') and coalesce(is_active, true) order by role desc, full_name limit 1;
  if tech is null or off is null then
    raise exception '0129 gate FAILED: needs an active technician and an active office/admin profile';
  end if;

  begin
    insert into customers (name) values ('0129 GATE customer') returning id into cid;
    insert into jobs (title, customer_id, status, assigned_to)
    values ('0129 GATE own job', cid, 'pending', tech) returning id into own_job;
    insert into jobs (title, customer_id, status)
    values ('0129 GATE other job', cid, 'pending') returning id into other_job;
    -- An existing file on the other job, for the update probes.
    insert into storage.objects (bucket_id, name) values ('job-documents', other_job || '/0129-existing.pdf');

    -- Crew ---------------------------------------------------------------------------
    perform set_config('request.jwt.claims', json_build_object('sub', tech, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';

    begin
      insert into storage.objects (bucket_id, name, owner_id) values ('job-documents', own_job || '/1700000000_0129-own.pdf', tech::text);
      crew_own_ok := true;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into storage.objects (bucket_id, name, owner_id) values ('job-documents', other_job || '/1700000000_0129-foreign.pdf', tech::text);
      crew_other_ok := true;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into storage.objects (bucket_id, name, owner_id) values ('job-documents', own_job || '/expense-receipt-0129.pdf', tech::text);
      crew_money_ok := true;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into storage.objects (bucket_id, name, owner_id) values ('job-documents', 'not-a-job/0129.pdf', tech::text);
      crew_junk_ok := true;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into storage.objects (bucket_id, name, owner_id) values ('job-documents', own_job::text, tech::text);
      crew_bare_ok := true;
    exception when insufficient_privilege then null;
    end;

    update storage.objects set metadata = '{"t":1}'::jsonb
     where bucket_id = 'job-documents' and name = own_job || '/1700000000_0129-own.pdf';
    get diagnostics crew_upd_own = row_count;
    update storage.objects set metadata = '{"t":1}'::jsonb
     where bucket_id = 'job-documents' and name = other_job || '/0129-existing.pdf';
    get diagnostics crew_upd_other = row_count;
    -- Renaming own file into another job's folder.
    begin
      update storage.objects set name = other_job || '/1700000000_0129-moved.pdf'
       where bucket_id = 'job-documents' and name = own_job || '/1700000000_0129-own.pdf';
      crew_move_ok := found;
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';

    -- Office -------------------------------------------------------------------------
    perform set_config('request.jwt.claims', json_build_object('sub', off, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    begin
      insert into storage.objects (bucket_id, name, owner_id) values ('job-documents', other_job || '/1700000000_0129-office.pdf', off::text);
      off_other_ok := true;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into storage.objects (bucket_id, name, owner_id) values ('job-documents', other_job || '/expense-receipt-0129.pdf', off::text);
      off_money_ok := true;
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';

    ran := true;
    raise exception using errcode = 'ZK129', message = '0129 undo';
  exception
    when sqlstate 'ZK129' then null;
    when others then
      failures := failures || 'scenario run failed: ' || sqlerrm || '; ';
  end;

  if ran then
    if not crew_own_ok then failures := failures || 'crew could not upload to their own job; '; end if;
    if crew_other_ok then failures := failures || 'crew uploaded to another job (the hole); '; end if;
    if crew_money_ok then failures := failures || 'crew uploaded a money-document path; '; end if;
    if crew_junk_ok then failures := failures || 'crew uploaded under a non-job folder; '; end if;
    if crew_bare_ok then failures := failures || 'crew uploaded a bare job-id key; '; end if;
    if crew_upd_own <> 1 then failures := failures || 'crew could not update their own job''s file; '; end if;
    if crew_upd_other <> 0 then failures := failures || 'crew updated another job''s file; '; end if;
    if crew_move_ok then failures := failures || 'crew moved a file into another job; '; end if;
    if not off_other_ok then failures := failures || 'office could not upload to a job they are not on; '; end if;
    if not off_money_ok then failures := failures || 'office could not upload a money document; '; end if;
  end if;

  if failures <> '' then raise exception '0129 gate FAILED: %', failures; end if;
end $$;
select '0129 PASSED' as result;
