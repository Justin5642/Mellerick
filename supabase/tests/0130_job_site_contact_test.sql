-- ============================================================================
-- GATE TEST for 0130 — jobs' supervisor / site contact.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0130_job_site_contact_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0130.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Trust only the
-- final "0130 PASSED" row. Needs an active technician and an active
-- office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cust uuid := gen_random_uuid();
  job uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  n int;
  v text;
  outcome text;
  r text;
  parts text[];
  failures text := '';
  n_fail int := 0;
begin
  begin
    select id into tech from profiles
     where role = 'technician' and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    select id into office from profiles where role in ('office', 'admin') and coalesce(is_active, true) limit 1;
    if tech is null or office is null then
      raise exception 'fixture missing: need an active technician and an active office/admin user';
    end if;

    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into customers (id, name) values (cust, 'Gate 0130 customer');
    insert into jobs (id, title, customer_id, status, assigned_to) values (job, 'Gate 0130 job', cust, 'pending', tech);
    insert into jobs (id, title, customer_id, status) values (other, 'Gate 0130 other job', cust, 'pending');


    -- ---------------------------------------------------------------- office
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    update jobs set site_contact_name = 'Sam Supervisor', site_contact_phone = '0400 000 000' where id in (job, other);
    get diagnostics n = row_count;
    res := res || format('office sets the contact on two jobs|2|%s', n);

    begin
      update jobs set site_contact_name = repeat('x', 201) where id = job;
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a 201-character name|REFUSED|%s', outcome);
    begin
      update jobs set site_contact_phone = repeat('1', 51) where id = job;
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a 51-character phone|REFUSED|%s', outcome);

    -- ---------------------------------------------------------------- technician
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select site_contact_name into v from jobs where id = job;
    res := res || format('technician on the job reads the contact|Sam Supervisor|%s', coalesce(v, '(none)'));
    update jobs set site_contact_phone = '0411 111 111' where id = job;
    get diagnostics n = row_count;
    res := res || format('technician on the job updates the phone|1|%s', n);
    update jobs set site_contact_name = 'Hijack' where id = other;
    get diagnostics n = row_count;
    res := res || format('technician changes a job they are not on|0|%s', n);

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
    parts[3] := case parts[3] when 't' then 'true' when 'f' then 'false' else parts[3] end;
    if parts[2] is distinct from parts[3] then
      n_fail := n_fail + 1;
      failures := failures || format(E'\n  - %s: expected %s, got %s', parts[1], parts[2], parts[3]);
    end if;
  end loop;
  if n_fail > 0 then
    raise exception E'0130 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0130 PASSED' as result;
