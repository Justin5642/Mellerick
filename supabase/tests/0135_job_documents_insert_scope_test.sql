-- ============================================================================
-- GATE TEST for 0135 — job-documents uploads only on jobs you can manage.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0135_job_documents_insert_scope_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0135.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Uploads run as a
-- real technician and a real office/admin user, under the `authenticated`
-- role, as the app does. Trust only the final "0135 PASSED" row: any failure
-- raises, the editor shows a red error, and nothing is kept.
--
-- Needs an active technician and an active office/admin, and at least one
-- customer (two throwaway jobs are made on it and undone).
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cust uuid;
  own_job uuid := gen_random_uuid();
  other_job uuid := gen_random_uuid();
  outcome text;
  r text;
  parts text[];
  failures text := '';
  n_fail int := 0;
begin
  begin
    select id into tech from profiles
     where role = 'technician' and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    select id into office from profiles
     where role in ('office', 'admin') and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    select id into cust from customers limit 1;
    if tech is null or office is null or cust is null then
      raise exception 'fixture missing: need an active technician, an active office/admin and a customer';
    end if;

    -- ------------------------------------------------------------ fixtures
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into jobs (id, customer_id, title, status) values
      (own_job,   cust, '0135 gate — technician''s job', 'pending'),
      (other_job, cust, '0135 gate — someone else''s job', 'pending');
    insert into job_assignments (job_id, staff_id) values (own_job, tech) on conflict do nothing;

    -- ------------------------------------------------------------ technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    begin
      insert into storage.objects (bucket_id, name) values ('job-documents', own_job::text || '/0135_report.pdf');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician uploads to a job they''re on|ALLOWED|%s', outcome);

    begin
      insert into storage.objects (bucket_id, name) values ('job-documents', own_job::text || '/day-works/signature-0135.png');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician uploads a sign-off on their job|ALLOWED|%s', outcome);

    begin
      insert into storage.objects (bucket_id, name) values ('job-documents', other_job::text || '/0135_report.pdf');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician uploads to a job they aren''t on|BLOCKED|%s', outcome);

    begin
      insert into storage.objects (bucket_id, name) values ('job-documents', 'not-a-job/0135_report.pdf');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician uploads outside any job folder|BLOCKED|%s', outcome);

    begin
      insert into storage.objects (bucket_id, name) values ('job-documents', '0135_report.pdf');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician uploads at the bucket root|BLOCKED|%s', outcome);

    -- ------------------------------------------------------------ office/admin
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    begin
      insert into storage.objects (bucket_id, name) values ('job-documents', other_job::text || '/0135_office.pdf');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('office uploads to any job|ALLOWED|%s', outcome);

    begin
      insert into storage.objects (bucket_id, name) values ('job-documents', other_job::text || '/expense-receipt-0135.pdf');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('office uploads a money document|ALLOWED|%s', outcome);

    perform set_config('role', 'postgres', true);
    raise exception using errcode = 'ZX001', message = 'undo test changes';
  exception when sqlstate 'ZX001' then
    null;
  end;

  if coalesce(array_length(res, 1), 0) = 0 then
    raise exception 'test recorded no scenarios';
  end if;
  foreach r in array res loop
    parts := string_to_array(r, '|');
    if parts[2] is distinct from parts[3] then
      n_fail := n_fail + 1;
      failures := failures || format(E'\n  - %s: expected %s, got %s', parts[1], parts[2], parts[3]);
    end if;
  end loop;
  if n_fail > 0 then
    raise exception E'0135 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
  raise notice '0135 gate: % scenarios passed', array_length(res, 1);
end;
$$;

select '0135 PASSED' as result;
