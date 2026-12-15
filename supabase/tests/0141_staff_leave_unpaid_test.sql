-- ============================================================================
-- GATE TEST for 0141 — unpaid staff leave.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0141_staff_leave_unpaid_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0141.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Trust only the
-- final "0141 PASSED" row. Needs an active technician and an active admin.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  admin_id uuid;
  leave_id uuid := gen_random_uuid();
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
    select id into admin_id from profiles where role = 'admin' and coalesce(is_active, true) limit 1;
    if tech is null or admin_id is null then
      raise exception 'fixture missing: need an active technician and an active admin';
    end if;

    -- ---------------------------------------------------------------- service role (the sync)
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into staff_leave (id, staff_id, leave_type, start_date, end_date, hours, unpaid, xero_leave_application_id)
      values (leave_id, tech, 'other', '2099-01-11', '2099-01-15', 38, true, 'gate-0141-' || leave_id::text);
    select unpaid::text into v from staff_leave where id = leave_id;
    res := res || format('the sync saves unpaid leave|true|%s', coalesce(v, '(none)'));

    insert into staff_leave (staff_id, leave_type, start_date, end_date, hours)
      values (tech, 'sick', '2099-02-01', '2099-02-01', 7.6) returning unpaid::text into v;
    res := res || format('leave typed without it is paid|false|%s', coalesce(v, '(none)'));

    begin
      insert into staff_leave (staff_id, leave_type, start_date, end_date, hours, unpaid)
        values (tech, 'sick', '2099-02-02', '2099-02-02', 7.6, null);
      outcome := 'ALLOWED';
    exception when not_null_violation then outcome := 'REFUSED';
    end;
    res := res || format('unpaid left null|REFUSED|%s', outcome);

    -- ---------------------------------------------------------------- admin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id::text, 'role', 'authenticated')::text, true);
    select count(*) into n from schedule_leave('2099-01-11', '2099-01-15') s where s.staff_id = tech;
    res := res || format('unpaid leave is on the schedule|1|%s', n);
    update staff_leave set unpaid = false where id = leave_id;
    get diagnostics n = row_count;
    res := res || format('admin changes it|1|%s', n);

    -- ---------------------------------------------------------------- technician
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select count(*) into n from staff_leave where id = leave_id;
    res := res || format('technician reads staff_leave rows|0|%s', n);
    update staff_leave set unpaid = true where id = leave_id;
    get diagnostics n = row_count;
    res := res || format('technician changes unpaid|0|%s', n);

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
    raise exception E'0141 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0141 PASSED' as result;
